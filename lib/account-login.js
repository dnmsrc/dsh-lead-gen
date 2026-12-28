/**
 * account-login.js — 抖音账号登录：弹一个真实浏览器窗口，让用户自己扫码或密码登录，
 * 登录成功后把账号登记进 <会话>/accounts/accounts.json。
 *
 * 为什么在 Host 进程里跑而不是起子进程：登录是用户交互（最长 5 分钟），
 * 需要实时读 CDP 状态回给前端弹窗；同进程内共享 CDP 客户端最直接。
 * 登录态落在与抓取共享的 profile 目录（skills/douyin-comments 的 .runtime），
 * 所以登录一次之后，抓取工具直接用这份登录态，不会再要求扫码。
 */
import path from 'node:path';
import os from 'node:os';
import { findBrowser } from '../skills/douyin-comments/lib/env.mjs';
import { BrowserSession } from '../skills/douyin-comments/lib/session.mjs';
import { isLoggedIn, waitLogin } from '../skills/douyin-comments/lib/douyin.mjs';
import { profileDir } from '../skills/douyin-comments/lib/cli.mjs';
import * as S from './store.js';

const LOGIN_TIMEOUT_S = 300;
const SELF_URL = 'https://www.douyin.com/user/self';
const USER_INFO_SCRIPT = "(() => { try { const s = localStorage.getItem('user_info'); if (!s) return ''; const o = JSON.parse(s); if (!o || !o.nickname) return ''; return JSON.stringify({ uid: o.uid || '', nickname: o.nickname, avatarUrl: o.avatarUrl || '' }); } catch (e) { return ''; } })()";
const DOM_INFO_SCRIPT = "(() => { const el = document.querySelector('[data-e2e=\"user-info\"]'); if (!el) return ''; const t = el.innerText || ''; const lines = t.split('\\n').map((s) => s.trim()).filter(Boolean); const m = t.match(/抖音号[：:]\\s*(\\S+)/); return JSON.stringify({ nickname: lines[0] || '', douyinId: m ? m[1] : '' }); })()";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** sid -> 一次登录运行的上下文；同一时刻只允许一个登录窗口 */
const runs = new Map();
let active = null;

function idleState() {
  return { status: 'idle', message: '', account: null, error: '', left: 0 };
}

export function loginState(sid) {
  const run = runs.get(sid);
  return run ? { ...run.state } : idleState();
}

/**
 * 启动登录。同步错误（找不到浏览器、另一个会话正在登录）直接抛出，
 * 登录本身异步进行，前端轮询 loginState 拿进度。
 */
export async function startAccountLogin(cwd, sid) {
  const run = runs.get(sid);
  if (run && (run.state.status === 'starting' || run.state.status === 'waiting')) return loginState(sid);
  if (active && active.sid !== sid) {
    throw new Error('另一个会话的登录窗口还开着，请先在那边完成或取消');
  }
  const browser = findBrowser();
  if (!browser) throw new Error('未找到 Chrome / Edge 浏览器，请先安装一个再试');
  const stateDir = S.ensureDir(path.join(S.sessionDir(cwd, sid), 'accounts', 'login'));
  const r = {
    sid,
    state: { status: 'starting', message: '正在打开浏览器…', account: null, error: '', left: LOGIN_TIMEOUT_S },
    session: null,
    cancelled: false,
  };
  runs.set(sid, r);
  active = r;
  // 登录要等用户操作，不阻塞 HTTP 请求
  runFlow(r, cwd, sid, browser, stateDir).catch((e) => {
    const text = String((e && e.message) || e);
    if (!r.cancelled) r.state = { ...r.state, status: 'error', message: text, error: text, left: 0 };
    if (active === r) active = null;
  });
  return loginState(sid);
}

export async function cancelAccountLogin(sid) {
  const r = runs.get(sid);
  if (!r) return idleState();
  r.cancelled = true;
  if (r.session) {
    try { await r.session.close(); } catch (e) { /* 关不掉也不阻塞 */ }
  }
  r.state = { ...r.state, status: 'cancelled', message: '已取消登录' };
  if (active === r) active = null;
  return { ...r.state };
}

async function runFlow(r, cwd, sid, browser, stateDir) {
  try {
    const session = new BrowserSession({
      exe: browser.path,
      profileDir: ensureProfileHome(),
      stateDir,
      headful: true,
      // 本机系统代理指向 127.0.0.1:7890 但代理进程没开时，登录页会直接
      // ERR_PROXY_CONNECTION_FAILED。抖音国内直连即可，登录窗口固定绕过系统代理。
      extraArgs: ['--no-proxy-server'],
    });
    r.session = session;
    await session.start();
    if (r.cancelled) return;
    r.state = { ...r.state, status: 'waiting', message: '浏览器已打开，请在窗口里扫码，或切换到「密码登录」' };
    const { cdp } = await session.open('https://www.douyin.com/');
    await sleep(3000);
    if (r.cancelled) return;
    if (!(await isLoggedIn(cdp))) {
      r.state = { ...r.state, message: '等待扫码或密码登录…' };
      const ok = await waitLogin(cdp, LOGIN_TIMEOUT_S, (n, left) => {
        if (r.cancelled) throw new Error('cancelled');
        if (cdp.closed) throw new Error('浏览器窗口已关闭，请重试');
        r.state = { ...r.state, left };
      });
      if (!ok) throw new Error('5 分钟内没检测到登录，请重试');
    }
    const info = await readSelfInfo(cdp, r);
    const acc = S.upsertAccount(cwd, sid, info);
    r.state = { status: 'success', message: '已添加账号：' + (acc.nickname || acc.uid), account: acc, error: '', left: 0 };
  } catch (e) {
    const text = String((e && e.message) || e);
    if (r.cancelled || text === 'cancelled') r.state = { ...r.state, status: 'cancelled', message: '已取消登录' };
    else r.state = { ...r.state, status: 'error', message: text, error: text, left: 0 };
  } finally {
    if (r.session) {
      try { await r.session.close(); } catch (e) { /* 忽略 */ }
    }
    r.session = null;
    if (active === r) active = null;
  }
}

/** 登录成功后打开个人主页，读昵称与抖音号；localStorage 优先，DOM 兜底 */
async function readSelfInfo(cdp, r) {
  await cdp.send('Page.navigate', { url: SELF_URL }, 30000);
  for (let i = 0; i < 15; i++) {
    await sleep(2000);
    if (r.cancelled) throw new Error('cancelled');
    if (cdp.closed) throw new Error('浏览器窗口已关闭，请重试');
    try {
      const raw = await cdp.eval(USER_INFO_SCRIPT, 15000);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* 页面还在加载，继续等 */ }
  }
  try {
    const raw = await cdp.eval(DOM_INFO_SCRIPT, 15000);
    if (raw) {
      const o = JSON.parse(raw);
      if (o.nickname) return o;
    }
  } catch (e) { /* 忽略 */ }
  throw new Error('已检测到登录，但读取账号信息失败，请重试');
}

/** profileDir() 依赖 USERPROFILE；GUI 进程偶尔没有这个变量，先补上 */
function ensureProfileHome() {
  if (!process.env.USERPROFILE && !process.env.HOME) {
    try { process.env.USERPROFILE = os.homedir(); } catch (e) { /* 忽略 */ }
  }
  return profileDir();
}
