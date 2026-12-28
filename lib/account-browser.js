/**
 * account-browser.js — 快捷入口：把已登录的抖音窗口直接开给用户自己看。
 *
 * 与 account-login.js 的区别：
 *   登录 = 打开窗口 → 等用户扫码 → 读账号信息 → 关窗；
 *   这里 = 打开窗口 → 直接停在消息面板 → **不关窗**，交给用户自己翻私信和回复。
 * 所以窗口是长期存在的：只有用户关掉窗口、调用 closeAccountBrowser 或超过 TTL 才释放。
 */
import path from 'node:path';
import os from 'node:os';
import { findBrowser, portAlive } from '../skills/douyin-comments/lib/env.mjs';
import { BrowserSession } from '../skills/douyin-comments/lib/session.mjs';
import { isLoggedIn } from '../skills/douyin-comments/lib/douyin.mjs';
import { profileDir } from '../skills/douyin-comments/lib/cli.mjs';
import * as S from './store.js';

const SELF_URL = 'https://www.douyin.com/user/self?from_tab_name=main';
const PAGE_WAIT_MS = 8000;
const PANEL_WAIT_MS = 4000;
const TTL_S = 30 * 60;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** sid -> { state, session, timer }；同一会话只留一个窗口 */
const runs = new Map();

function idleState() {
  return { status: 'idle', message: '', accountId: '', openedAt: '', error: '' };
}

export function browserState(sid) {
  const r = runs.get(sid);
  return r ? { ...r.state } : idleState();
}

/** 关掉窗口（用户点「关闭」或换账号时） */
export async function closeAccountBrowser(sid) {
  const r = runs.get(sid);
  if (!r) return idleState();
  if (r.timer) { clearInterval(r.timer); r.timer = null; }
  if (r.session) {
    try { await r.session.close(); } catch (e) { /* 窗口可能已被用户关掉 */ }
  }
  r.state = { ...r.state, status: 'closed', message: '已关闭浏览器窗口' };
  runs.delete(sid);
  return { ...r.state };
}

/**
 * 打开（或复用）这个会话的抖音窗口，并停在消息面板。
 * 已有可用窗口时直接返回 ready，不重复启动浏览器。
 */
export async function openAccountBrowser(cwd, sid, accountId) {
  const prev = runs.get(sid);
  if (prev && prev.state.status === 'ready') {
    const alive = prev.session ? await portAlive(prev.session.port, 1200) : false;
    if (alive) return { ...prev.state, message: '窗口已经开着，切到抖音窗口就行' };
  }
  if (prev) await closeAccountBrowser(sid);

  const acc = S.readAccounts(cwd, sid).find((a) => a.id === accountId);
  if (!acc) throw new Error('账号不存在：' + String(accountId || ''));
  const browser = findBrowser();
  if (!browser) throw new Error('未找到 Chrome / Edge 浏览器，请先安装一个再试');

  const stateDir = S.ensureDir(path.join(S.sessionDir(cwd, sid), 'accounts', 'browser'));
  const r = {
    sid,
    state: { status: 'opening', message: '正在打开浏览器…', accountId: acc.id, openedAt: '', error: '' },
    session: null,
    timer: null,
  };
  runs.set(sid, r);
  runFlow(r, acc, browser, stateDir).catch((e) => {
    const text = String((e && e.message) || e);
    r.state = { ...r.state, status: 'error', message: text, error: text };
  });
  return { ...r.state };
}

async function runFlow(r, acc, browser, stateDir) {
  const session = new BrowserSession({
    exe: browser.path,
    profileDir: ensureProfileHome(),
    stateDir,
    headful: true,
    // 系统代理没开时抖音会 ERR_PROXY_CONNECTION_FAILED，固定直连
    extraArgs: ['--no-proxy-server'],
  });
  r.session = session;
  await session.start();
  const { cdp } = await session.open(SELF_URL);
  await sleep(PAGE_WAIT_MS);
  if (!(await isLoggedIn(cdp))) throw new Error('登录态已失效，请点「添加账号」重新登录');

  // 直接停在消息面板：打开后用户看到的就是私信列表，不用自己找入口
  try {
    const box = await rectOf(cdp, '[data-e2e="im-entry"]');
    if (box && box.w) {
      await clickAt(cdp, box.x + box.w / 2, box.y + box.h / 2);
      await sleep(PANEL_WAIT_MS);
    }
  } catch (e) { /* 入口没找到就停在主页，用户自己点 */ }

  r.state = {
    status: 'ready',
    message: '浏览器窗口已打开，可以直接看私信和回复',
    accountId: acc.id,
    openedAt: new Date().toISOString(),
    error: '',
  };
  // 用户自己关窗后端口消失：定时回收，避免状态一直显示「已打开」
  r.timer = setInterval(async () => {
    const alive = await portAlive(session.port, 800);
    if (!alive) {
      r.state = { ...r.state, status: 'closed', message: '窗口已关闭' };
      runs.delete(r.sid);
    }
  }, 5000);
  if (typeof r.timer.unref === 'function') r.timer.unref();
}

async function rectOf(cdp, sel) {
  const j = await cdp.eval(
    'JSON.stringify((() => { const e = document.querySelector(' + JSON.stringify(sel) + '); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })())',
    15000
  );
  return j ? JSON.parse(j) : null;
}

async function clickAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, 15000);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, 15000);
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, 15000);
}

/** profileDir() 依赖 USERPROFILE；GUI 进程偶尔没有这个变量，先补上 */
function ensureProfileHome() {
  if (!process.env.USERPROFILE && !process.env.HOME) {
    try { process.env.USERPROFILE = os.homedir(); } catch (e) { /* 忽略 */ }
  }
  return profileDir();
}
