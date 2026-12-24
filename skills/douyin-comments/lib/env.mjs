/**
 * env.mjs — 运行环境探测与跨平台适配
 * 目标：同一份代码在任意 Windows / macOS / Linux 上自动找到可用的 Chromium 内核浏览器。
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

export const IS_WIN = process.platform === 'win32';
export const IS_MAC = process.platform === 'darwin';
export const IS_LINUX = process.platform === 'linux';

export function nodeInfo() {
  const version = process.versions.node;
  const major = Number(version.split('.')[0]);
  return {
    version, major,
    hasFetch: typeof globalThis.fetch === 'function',
    hasGlobalWebSocket: typeof globalThis.WebSocket === 'function',
    execPath: process.execPath,
    ok: major >= 18 && typeof globalThis.fetch === 'function',
  };
}

function which(cmd) {
  try {
    const bin = IS_WIN ? 'where' : 'which';
    const out = execFileSync(bin, [cmd], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out.split(/\r?\n/)[0] || null;
  } catch { return null; }
}

function winRoots() {
  const roots = new Set();
  for (const k of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)', 'LOCALAPPDATA', 'PROGRAMFILES']) {
    const v = process.env[k];
    if (v) roots.add(v);
  }
  // 环境变量缺失时按常见盘符兜底（不依赖具体机器）
  for (const d of ['C:', 'D:', 'E:', 'F:']) {
    roots.add(d + '\\Program Files');
    roots.add(d + '\\Program Files (x86)');
    roots.add(d + '\\Users\\Public\\AppData\\Local');
  }
  return [...roots];
}

const WIN_RELS = [
  'Google\\Chrome\\Application\\chrome.exe',
  'Microsoft\\Edge\\Application\\msedge.exe',
  'Microsoft\\EdgeCore\\msedge.exe',
  'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  'Chromium\\Application\\chrome.exe',
  'Vivaldi\\Application\\vivaldi.exe',
  'Google\\Chrome Beta\\Application\\chrome.exe',
];

const MAC_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi',
];

const LINUX_CMDS = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser', 'vivaldi-stable'];

/**
 * 探测可用浏览器。
 * 优先级：显式参数 > 环境变量 > 标准安装路径 > PATH 查找
 * @returns {{path:string, source:string, name:string}|null}
 */
export function findBrowser(explicitPath) {
  const tryFile = (p, source) => (p && fs.existsSync(p) ? { path: p, source, name: path.basename(p) } : null);

  if (explicitPath) {
    const hit = tryFile(explicitPath, 'cli --browser');
    if (hit) return hit;
    throw new Error('指定的浏览器路径不存在: ' + explicitPath);
  }
  for (const k of ['DOUYIN_BROWSER', 'CHROME_PATH', 'PUPPETEER_EXECUTABLE_PATH']) {
    const hit = tryFile(process.env[k], 'env ' + k);
    if (hit) return hit;
  }

  const candidates = [];
  if (IS_WIN) {
    for (const root of winRoots()) for (const rel of WIN_RELS) candidates.push(path.join(root, rel));
  } else if (IS_MAC) {
    candidates.push(...MAC_CANDIDATES);
  }
  for (const p of candidates) {
    const hit = tryFile(p, 'standard install');
    if (hit) return hit;
  }

  const cmds = IS_WIN ? ['chrome', 'msedge', 'brave'] : LINUX_CMDS;
  for (const cmd of cmds) {
    const p = which(cmd);
    const hit = tryFile(p, 'PATH ' + cmd);
    if (hit) return hit;
  }
  return null;
}

export function describeBrowserSearch() {
  if (IS_WIN) return 'Windows 标准安装路径（Chrome / Edge / Brave / Chromium / Vivaldi，系统与用户目录）+ PATH';
  if (IS_MAC) return 'macOS /Applications 下的 Chrome / Edge / Chromium / Brave / Vivaldi';
  return 'PATH 中的 google-chrome / chromium / microsoft-edge / brave-browser';
}

/** 取一个系统分配的空闲端口 */
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

export async function portAlive(port, timeoutMs = 1500) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 1200);
      const r = await fetch('http://127.0.0.1:' + port + '/json/version', { signal: ctrl.signal });
      clearTimeout(tid);
      if (r.ok) return await r.json();
    } catch (e) { /* 端口未就绪 */ }
    await new Promise((r) => setTimeout(r, 350));
  }
  return null;
}

/**
 * 跨平台启动浏览器（后台脱离）
 * Windows 上直接 spawn 可执行文件即可，不需要 cmd /c start
 */
export function launchBrowser(exe, args, opts = {}) {
  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: !!opts.hide,
  });
  child.unref();
  return child.pid;
}

export function homeDir() { return os.homedir(); }
export function tmpDir() { return os.tmpdir(); }
