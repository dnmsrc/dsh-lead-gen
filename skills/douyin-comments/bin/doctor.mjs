#!/usr/bin/env node
/**
 * doctor.mjs — 环境自检（第 0 步，不启动浏览器）
 * 用法: node bin/doctor.mjs [--out <工作区>] [--deep]
 * 检查：Node / WebSocket / 浏览器 / 网络 / 产出目录 / 登录态
 */
import fs from 'node:fs';
import path from 'node:path';
import { nodeInfo, findBrowser, describeBrowserSearch, freePort, portAlive, IS_WIN, IS_MAC } from '../lib/env.mjs';
import { parseArgs, workspaceRoot, outRoot, log, printResult, PKG_DIR, profileDir } from '../lib/cli.mjs';
import { BrowserSession } from '../lib/session.mjs';

const args = parseArgs(process.argv);
const ws = workspaceRoot(args.out);
const outDir = outRoot(ws);
const stateDir = path.join(outDir, '_state');
const checks = [];

function add(name, ok, detail, hint) {
  checks.push({ name, ok, detail: detail || '', hint: hint || '' });
}

const ni = nodeInfo();
add('Node 运行时', ni.ok, 'v' + ni.version + ' @ ' + ni.execPath, ni.ok ? '' : '需要 Node 18 或更高版本');

add('内置 fetch', ni.hasFetch, ni.hasFetch ? '可用' : '缺失', '需要 Node 18+');

add('WebSocket', true, ni.hasGlobalWebSocket ? '原生（Node 22+）' : '内置降级实现（Node 18-21）', '');

let browser = null;
try {
  browser = findBrowser(args.browser);
} catch (e) {
  add('浏览器', false, e.message, '用 --browser <路径> 指定');
}
if (browser) {
  add('浏览器', true, browser.path + '  [' + browser.source + ']', '');
} else if (!checks.some((c) => c.name === '浏览器')) {
  add('浏览器', false, '未找到可用的 Chromium 内核浏览器', '安装 Chrome 或 Edge（Windows 10/11 自带 Edge）；或设置环境变量 DOUYIN_BROWSER');
}

// 网络
let netOk = false;
let netDetail = '';
try {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 12000);
  const r = await fetch('https://www.douyin.com/', { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
  try { await r.arrayBuffer(); } catch (e) {}
  clearTimeout(tid);
  netOk = r.status > 0;
  netDetail = 'HTTP ' + r.status;
} catch (e) {
  netDetail = String(e.message).slice(0, 120);
}
add('抖音可达', netOk, netDetail, netOk ? '' : '检查网络、代理或防火墙');

// 产出目录
let dirOk = false;
let dirDetail = '';
try {
  fs.mkdirSync(outDir, { recursive: true });
  const probe = path.join(outDir, '.write-test');
  fs.writeFileSync(probe, 'ok');
  fs.unlinkSync(probe);
  dirOk = true;
  dirDetail = outDir;
} catch (e) {
  dirDetail = String(e.message).slice(0, 120);
}
add('产出目录可写', dirOk, dirDetail, dirOk ? '' : '检查目录权限或换一个 --out');

// 登录态
const pDir = profileDir();
const profileExists = fs.existsSync(pDir);
let loginState = {};
try { loginState = JSON.parse(fs.readFileSync(path.join(path.dirname(pDir), 'login-state.json'), 'utf8')); } catch (e) {}
const loginAge = loginState.at ? (Date.now() - Number(loginState.at)) / 86400000 : -1;
add('登录态', true, profileExists
  ? (loginAge >= 0
    ? '已有浏览器档案，上次扫码 ' + loginAge.toFixed(1) + ' 天前（约 20 天有效期，过期才需重新扫码）'
    : '已有浏览器档案，未记录扫码时间（实际登录状态在抓取时检测）')
  : '尚未登录（首次运行会自动弹出扫码窗口）', '');

// 深度检查
if (args.deep && browser && dirOk) {
  try {
    const s = new BrowserSession({
      exe: browser.path,
      profileDir: pDir,
      stateDir: path.join(stateDir, 'doctor'),
      headful: false,
    });
    const r = await s.start();
    const { cdp } = await s.open('about:blank');
    const v = await cdp.send('Browser.getVersion', {}, 8000);
    add('浏览器调试通道', true, (v.product || '') + ' | 连接方式 ' + (cdp.ws && cdp.ws.kind ? cdp.ws.kind : 'native'), '');
    await s.close();
  } catch (e) {
    add('浏览器调试通道', false, String(e.message).slice(0, 160), '检查安全软件是否拦截本地调试端口');
  }
}

const okAll = checks.every((c) => c.ok);
const width = Math.max(...checks.map((c) => c.name.length));
for (const c of checks) {
  const tag = c.ok ? '[ OK ]' : '[FAIL]';
  log(tag, c.name.padEnd(width, ' '), c.detail);
  if (!c.ok && c.hint) log('      ', '→', c.hint);
}
if (!okAll) log('存在未通过项，请按提示处理后重试');
else log('环境自检全部通过');

printResult({
  ok: okAll,
  workspace: ws,
  outDir,
  browser: browser ? { path: browser.path, source: browser.source } : null,
  node: { version: ni.version, hasGlobalWebSocket: ni.hasGlobalWebSocket },
  login: profileExists,
  checks,
});
process.exitCode = okAll ? 0 : 1;
