/**
 * flow.mjs — 公共流程：启动会话、确保登录
 */
import path from 'node:path';
import { findBrowser, describeBrowserSearch } from './env.mjs';
import { BrowserSession } from './session.mjs';
import { isLoggedIn, waitLogin } from './douyin.mjs';
import { log, profileDir, readJson, writeJson } from './cli.mjs';

export async function openSession(args, stateDir) {
  let browser = null;
  try { browser = findBrowser(args.browser); } catch (e) { throw e; }
  if (!browser) {
    throw new Error('未找到 Chromium 内核浏览器。' + describeBrowserSearch() + '。请安装 Chrome/Edge，或用 --browser <exe路径> 指定，或设置环境变量 DOUYIN_BROWSER');
  }
  log('浏览器:', browser.path, '[' + browser.source + ']');
  const session = new BrowserSession({
    exe: browser.path,
    profileDir: profileDir(),
    stateDir,
    headful: !args.headless,
    background: args.background === true,
  });
  const r = await session.start();
  log('调试端口', r.port, r.reused ? '(复用已打开的浏览器)' : '(已启动新浏览器)');
  return { session, browser, port: r.port };
}

/** 登录态缓存：记录上次扫码时间，判断「短时间内不必再登录」 */
const LOGIN_TTL_DAYS = 20;
const loginStateFile = () => path.join(path.dirname(profileDir()), 'login-state.json');
const readLoginState = () => readJson(loginStateFile(), null) || {};
const writeLoginState = (info) => writeJson(loginStateFile(), { ...readLoginState(), ...info });

/** 打开抖音首页并确保登录；返回可复用的页面 */
export async function ensureLogin(session, args) {
  const { cdp } = await session.open('https://www.douyin.com/');
  await new Promise((r) => setTimeout(r, 3000));

  const st = readLoginState();
  const ageDays = st.at ? (Date.now() - Number(st.at)) / 86400000 : -1;

  if (await isLoggedIn(cdp)) {
    if (!st.at || ageDays > 0.04) writeLoginState({ at: Date.now(), ok: true });
    log('登录状态: 已登录' + (ageDays >= 0 ? '（本地登录态，上次扫码 ' + ageDays.toFixed(1) + ' 天前，约 ' + Math.max(0, LOGIN_TTL_DAYS - ageDays).toFixed(0) + ' 天后过期）' : ''));
    return { cdp, loggedIn: true };
  }

  // 最近登录过：页面可能还没挂上 cookie，多等几秒再判，避免误弹扫码窗口
  if (ageDays >= 0 && ageDays < LOGIN_TTL_DAYS) {
    for (let i = 0; i < 3; i += 1) {
      await new Promise((r) => setTimeout(r, 2500));
      if (await isLoggedIn(cdp)) {
        log('登录状态: 已登录（页面加载完成后命中，无需扫码）');
        return { cdp, loggedIn: true };
      }
    }
    log('本地登录态已失效（上次扫码 ' + ageDays.toFixed(1) + ' 天前），需要重新扫码');
  }
  if (args['no-login']) {
    log('未登录（--no-login），游客态通常只能拿到前约 126 条一级评论');
    return { cdp, loggedIn: false };
  }
  if (args.headless) {
    // 无窗口模式没法扫码，别干等 300 秒登录超时
    throw new Error('后台无窗口模式下未检测到登录态：需要重新扫码登录，请在「账号与设置」里登录（或改用有头模式）');
  }

  const timeout = Number(args['login-timeout'] || 300);
  console.error('');
  console.error('==========================================================');
  console.error('  请在打开的浏览器窗口中扫码登录抖音');
  console.error('  登录成功后脚本自动继续，最长等待 ' + timeout + ' 秒');
  console.error('==========================================================');
  const ok = await waitLogin(cdp, timeout, (n, left) => {
    if (n % 4 === 0) log('等待扫码中，剩余', left, '秒');
  });
  if (!ok) throw new Error('登录超时（' + timeout + ' 秒内未检测到登录态）。请重跑并完成扫码');
  log('登录成功');
  writeLoginState({ at: Date.now(), ok: true });
  return { cdp, loggedIn: true };
}

export async function gotoNote(cdp, noteUrl, waitMs) {
  await cdp.send('Page.navigate', { url: noteUrl }, 30000);
  await new Promise((r) => setTimeout(r, waitMs || 6000));
}
