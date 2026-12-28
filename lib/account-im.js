/**
 * account-im.js — 抖音私信同步。
 *
 * 为什么走浏览器 DOM 而不是接口：私信接口是 protobuf（imapi.douyin.com/v3/message/get_user_message），
 * 请求体与响应体都是二进制协议，签名/参数随版本变化；而消息面板的 DOM 结构稳定，
 * 会话项（昵称/最后一条/时间/未读）和对话气泡（我发的 / 对方发的）都能直接读出来。
 * 代价是慢：打开页面约 8 秒，每个会话约 4 秒。
 *
 * 数据落点：<会话>/accounts/im/<accountId>.json
 *   { accountId, nickname, syncedAt, conversations: [{ key, nickname, avatar, lastText, lastAtText, lastAt, unread, messages: [...] }] }
 */
import path from 'node:path';
import os from 'node:os';
import { findBrowser } from '../skills/douyin-comments/lib/env.mjs';
import { BrowserSession } from '../skills/douyin-comments/lib/session.mjs';
import { isLoggedIn } from '../skills/douyin-comments/lib/douyin.mjs';
import { profileDir } from '../skills/douyin-comments/lib/cli.mjs';
import * as S from './store.js';

const SELF_URL = 'https://www.douyin.com/user/self?from_tab_name=main';
const MAX_CONVS = 30;
const MAX_MSGS = 30;
const PAGE_WAIT_MS = 8000;
const PANEL_WAIT_MS = 4200;
const CHAT_WAIT_MS = 3800;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** sid -> 一次同步运行的上下文；同一时刻只允许一个同步 */
const runs = new Map();
let active = null;

function idleState() {
  return { status: 'idle', message: '', done: 0, total: 0, accountId: '', error: '', syncedAt: '' };
}

export function imState(sid) {
  const run = runs.get(sid);
  return run ? { ...run.state } : idleState();
}

export function imFile(cwd, sid, accountId) {
  return path.join(S.sessionDir(cwd, sid), 'accounts', 'im', String(accountId).replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
}

export function readIm(cwd, sid, accountId) {
  return S.readJson(imFile(cwd, sid, accountId), null);
}

/** 账号列表用的摘要：不把全部消息塞进 /accounts 响应 */
export function imSummary(cwd, sid, accountId) {
  const d = readIm(cwd, sid, accountId);
  if (!d || !Array.isArray(d.conversations)) return null;
  const convs = d.conversations;
  let unread = 0;
  for (const c of convs) unread += Number(c.unread) || 0;
  // 页面只显示「有多少条」：收到的是私信，我发出去的是回复
  let fromThem = 0;
  let fromMe = 0;
  for (const c of convs) {
    for (const m of (c.messages || [])) {
      if (m.from === 'me') fromMe += 1;
      else fromThem += 1;
    }
  }
  const last = convs.slice().sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')))[0] || null;
  return {
    syncedAt: d.syncedAt || '',
    conversations: convs.length,
    unread,
    fromThem,
    fromMe,
    total: fromThem + fromMe,
    lastNickname: last ? last.nickname : '',
    lastText: last ? last.lastText : '',
    lastAtText: last ? last.lastAtText : '',
    lastFromMe: last ? !!last.lastFromMe : false,
  };
}

/**
 * 启动私信同步。同步错误（没浏览器、账号不存在）直接抛出；
 * 同步本身异步进行，前端轮询 imState 拿进度。
 */
export async function startImSync(cwd, sid, accountId) {
  const run = runs.get(sid);
  if (run && (run.state.status === 'starting' || run.state.status === 'syncing')) return imState(sid);
  if (active && active.sid !== sid) throw new Error('另一个会话正在同步私信，请稍后再试');
  const acc = S.readAccounts(cwd, sid).find((a) => a.id === accountId);
  if (!acc) throw new Error('账号不存在：' + String(accountId || ''));
  const browser = findBrowser();
  if (!browser) throw new Error('未找到 Chrome / Edge 浏览器，请先安装一个再试');
  const stateDir = S.ensureDir(path.join(S.sessionDir(cwd, sid), 'accounts', 'im', '.run'));
  const r = {
    sid,
    state: { status: 'starting', message: '正在打开抖音…', done: 0, total: 0, accountId: acc.id, error: '', syncedAt: '' },
    session: null,
    cancelled: false,
  };
  runs.set(sid, r);
  active = r;
  runFlow(r, cwd, sid, acc, browser, stateDir).catch((e) => {
    const text = String((e && e.message) || e);
    if (!r.cancelled) r.state = { ...r.state, status: 'error', message: text, error: text };
    if (active === r) active = null;
  });
  return imState(sid);
}

export async function cancelImSync(sid) {
  const r = runs.get(sid);
  if (!r) return idleState();
  r.cancelled = true;
  if (r.session) {
    try { await r.session.close(); } catch (e) { /* 关不掉也不阻塞 */ }
  }
  r.state = { ...r.state, status: 'cancelled', message: '已取消同步' };
  if (active === r) active = null;
  return { ...r.state };
}

async function runFlow(r, cwd, sid, acc, browser, stateDir) {
  try {
    const session = new BrowserSession({
      exe: browser.path,
      profileDir: ensureProfileHome(),
      stateDir,
      headful: false,
      extraArgs: ['--no-proxy-server'],
    });
    r.session = session;
    await session.start();
    const { cdp } = await session.open(SELF_URL);
    await sleep(PAGE_WAIT_MS);
    if (r.cancelled) throw new Error('cancelled');
    if (!(await isLoggedIn(cdp))) throw new Error('登录态已失效，请重新添加账号');

    const box = await rectOf(cdp, '[data-e2e="im-entry"]');
    if (!box || !box.w) throw new Error('页面上没找到「消息」入口');
    await clickAt(cdp, box.x + box.w / 2, box.y + box.h / 2);
    await sleep(PANEL_WAIT_MS);
    if (r.cancelled) throw new Error('cancelled');

    const convs = await readConversations(cdp);
    if (!convs.length) throw new Error('没有读到私信会话（可能这个账号还没有私信）');
    const total = Math.min(convs.length, MAX_CONVS);
    r.state = { ...r.state, status: 'syncing', message: '共 ' + total + ' 个会话，正在读取对话…', total };

    const out = [];
    for (let i = 0; i < total; i++) {
      if (r.cancelled) throw new Error('cancelled');
      if (cdp.closed) throw new Error('浏览器已关闭');
      const c = convs[i];
      // 上一轮进入对话后，会话列表被对话层盖住；先点返回箭头回到列表，再点下一个会话
      if (i > 0) {
        const back = await rectOf(cdp, 'svg[class*=backBtn]');
        if (back && back.w > 0) {
          await clickAt(cdp, back.x + back.w / 2, back.y + back.h / 2);
          await sleep(1800);
        }
      }
      const b = await rectOf(cdp, '[data-e2e="conversation-item"]', i);
      if (b && b.w > 0) await clickAt(cdp, b.x + b.w / 2, b.y + b.h / 2);
      await sleep(CHAT_WAIT_MS);
      const msgs = await readMessages(cdp);
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      out.push({
        key: (c.nickname || '') + '|' + (c.avatar || ''),
        nickname: c.nickname,
        avatar: c.avatar,
        lastText: c.lastText,
        lastAtText: c.timeText,
        lastAt: parseImTime(c.timeText),
        unread: c.unread,
        lastFromMe: last ? last.from === 'me' : false,
        messages: msgs.slice(-MAX_MSGS).map((m) => ({ ...m, at: parseImTime(m.timeText) })),
      });
      r.state = { ...r.state, done: i + 1, message: '已读取 ' + (i + 1) + ' / ' + total + ' 个会话' };
    }

    const data = {
      accountId: acc.id,
      nickname: acc.nickname || '',
      syncedAt: new Date().toISOString(),
      conversations: out.sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || ''))),
    };
    S.writeJson(imFile(cwd, sid, acc.id), data);
    r.state = { status: 'done', message: '已同步 ' + out.length + ' 个会话', done: total, total, accountId: acc.id, error: '', syncedAt: data.syncedAt };
  } catch (e) {
    const text = String((e && e.message) || e);
    if (r.cancelled || text === 'cancelled') r.state = { ...r.state, status: 'cancelled', message: '已取消同步' };
    else r.state = { ...r.state, status: 'error', message: text, error: text };
  } finally {
    if (r.session) {
      try { await r.session.close(); } catch (e) { /* 忽略 */ }
    }
    r.session = null;
    if (active === r) active = null;
  }
}

async function rectOf(cdp, sel, index) {
  const i = Number(index) || 0;
  const j = await cdp.eval(
    'JSON.stringify((() => { const e = document.querySelectorAll(' + JSON.stringify(sel) + ')[' + i + ']; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })())',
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

function convScript() {
  return 'JSON.stringify((() => {'
    + ' const out = [];'
    + ' for (const el of document.querySelectorAll("[data-e2e=\\"conversation-item\\"]")) {'
    + '  const tw = el.querySelector("[class*=titleWrapper]");'
    + '  const nameEl = tw ? tw.querySelector("div") : null;'
    + '  const img = el.querySelector("img");'
    + '  const pre = el.querySelector("pre");'
    + '  const timeEl = el.querySelector("[class*=timeStr]");'
    + '  const unEl = el.querySelector("[class*=UnReadCountdigitsNumberPop]");'
    + '  out.push({'
    + '   nickname: nameEl ? (nameEl.textContent || "").trim() : "",'
    + '   timeText: timeEl ? (timeEl.textContent || "").trim() : "",'
    + '   lastText: pre ? (pre.textContent || "").trim() : "",'
    + '   unread: unEl ? Number((unEl.textContent || "0").trim()) || 0 : 0,'
    + '   avatar: img ? img.src : ""'
    + '  });'
    + ' }'
    + ' return out;'
    + '})())';
}

async function readConversations(cdp) {
  const raw = await cdp.eval(convScript(), 30000);
  try { return JSON.parse(raw) || []; } catch (e) { return []; }
}

function msgScript() {
  return 'JSON.stringify((() => {'
    + ' const out = [];'
    + ' let lastTime = "";'
    + ' for (const el of document.querySelectorAll("[data-message-id]")) {'
    + '  const content = el.querySelector("[data-e2e=\\"msg-item-content\\"]");'
    + '  const timeEl = el.querySelector("[class*=timeLayout]");'
    + '  const text = content ? (content.innerText || "").trim() : "";'
    + '  const tt = timeEl ? (timeEl.textContent || "").trim() : "";'
    + '  if (tt) lastTime = tt;'
    + '  if (!text) continue;'
    // 方向：文本消息看气泡 class；视频/卡片消息看有没有对方头像
    + '  const hasText = !!el.querySelector("[class*=MessageItemTextcontainer]");'
    + '  const textMe = hasText && !!el.querySelector("[class*=MessageItemTextisFromMe]");'
    + '  const hasAvatar = !!el.querySelector(".commonIMAvataravatarContainer");'
    + '  const from = hasText ? (textMe ? "me" : "them") : (hasAvatar ? "them" : "me");'
    + '  const hasImg = !!el.querySelector("img,video");'
    + '  out.push({'
    + '   id: el.getAttribute("data-message-id"),'
    + '   from: from,'
    + '   type: hasText ? "text" : (hasImg ? "video" : "card"),'
    + '   text: text.slice(0, 500),'
    + '   timeText: tt || lastTime'
    + '  });'
    + ' }'
    + ' return out;'
    + '})())';
}

async function readMessages(cdp) {
  const raw = await cdp.eval(msgScript(), 30000);
  try {
    const arr = JSON.parse(raw) || [];
    return arr.filter((m) => m.text);
  } catch (e) { return []; }
}

/**
 * 抖音私信的时间显示：昨天 17:29 / 周三 / 12/18 / 2026-12-26 10:13。
 * 返回 ISO 字符串；解析不了返回空串（前端显示原文）。
 */
export function parseImTime(text, now) {
  const base = now ? new Date(now) : new Date();
  const s = String(text || '').trim();
  if (!s) return '';
  const hm = s.match(/(\d{1,2}):(\d{2})/);
  const time = hm ? { h: Number(hm[1]), m: Number(hm[2]) } : null;
  let d = null;
  if (s.indexOf('昨天') === 0) {
    d = new Date(base);
    d.setDate(d.getDate() - 1);
  } else if (s.indexOf('今天') === 0) {
    d = new Date(base);
  } else if (/^周[一二三四五六日天]/.test(s)) {
    const idx = '日一二三四五六'.indexOf(s[1] === '天' ? '日' : s[1]);
    const target = idx;
    d = new Date(base);
    const diff = (d.getDay() - target + 7) % 7;
    d.setDate(d.getDate() - diff);
  } else if (/^\d{1,2}\/\d{1,2}$/.test(s)) {
    const m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
    d = new Date(base.getFullYear(), Number(m[1]) - 1, Number(m[2]));
    if (d.getTime() > base.getTime() + 86400000) d.setFullYear(d.getFullYear() - 1);
  } else if (/^\d{4}[-\/]\d{1,2}[-\/]\d{1,2}/.test(s)) {
    const m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
    d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  } else if (hm) {
    d = new Date(base);
  } else {
    return '';
  }
  if (time) d.setHours(time.h, time.m, 0, 0);
  else d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

/** profileDir() 依赖 USERPROFILE；GUI 进程偶尔没有这个变量，先补上 */
function ensureProfileHome() {
  if (!process.env.USERPROFILE && !process.env.HOME) {
    try { process.env.USERPROFILE = os.homedir(); } catch (e) { /* 忽略 */ }
  }
  return profileDir();
}
