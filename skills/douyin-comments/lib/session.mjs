/**
 * session.mjs — 浏览器会话管理：启动、复用、登录窗口、关闭
 * 与具体机器无关：浏览器路径由 env.mjs 探测，端口由系统分配。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { launchBrowser, portAlive, freePort, IS_WIN } from './env.mjs';

/** 同一 user-data-dir 被旧实例占用时，Chrome 会静默把新进程转交给旧实例，导致 CDP 连错目标。启动前先清掉占用者。 */
export function killProfileUsers(dir) {
  if (!IS_WIN) return;
  try {
    const q = String(dir).replace(/'/g, "''");
    execSync('powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq \'chrome.exe\' } | Where-Object { $_.CommandLine -and $_.CommandLine.Contains(\'' + q + '\') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"', { stdio: 'ignore', timeout: 40000 });
  } catch (e) { /* 没有占用者就算了 */ }
}
import { connectEndpoint, openTarget, CDP } from './cdp.mjs';

export const BROWSER_FLAGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-blink-features=AutomationControlled',
  '--disable-features=Translate,MediaRouter,OptimizationHints',
  '--window-size=1440,1400',
  '--hide-crash-restore-bubble',
  '--password-store=basic',
];

export class BrowserSession {
  constructor(opts) {
    this.exe = opts.exe;
    this.port = 0;
    this.profileDir = opts.profileDir;
    this.stateDir = opts.stateDir;
    this.headful = opts.headful !== false;
    this.background = opts.background === true;
    this.reused = false;
    this.pages = [];
    this.extraArgs = Array.isArray(opts.extraArgs) ? opts.extraArgs : [];
  }

  get endpoint() { return 'http://127.0.0.1:' + this.port; }

  get portFile() { return path.join(this.stateDir, 'port.txt'); }

  readPort() {
    try {
      const v = Number(fs.readFileSync(this.portFile, 'utf8').trim());
      return v || 0;
    } catch (e) { return 0; }
  }

  writePort(p) {
    try { fs.mkdirSync(this.stateDir, { recursive: true }); fs.writeFileSync(this.portFile, String(p), 'utf8'); } catch (e) {}
  }

  /** 启动浏览器；若已有可用调试端口则复用 */
  async start() {
    const saved = this.readPort();
    if (saved && (await portAlive(saved, 1500))) {
      this.port = saved;
      this.reused = true;
      return { port: this.port, reused: true };
    }
    killProfileUsers(this.profileDir);
    await new Promise((r) => setTimeout(r, 800));
    fs.mkdirSync(this.profileDir, { recursive: true });
    const port = await freePort();
    const args = ['--remote-debugging-port=' + port, '--user-data-dir=' + this.profileDir, ...BROWSER_FLAGS, ...this.extraArgs];
    if (!this.headful) args.push('--headless=new');
    else if (this.background) args.push('--window-position=-32000,-32000');
    if (!IS_WIN) args.push('--disable-dev-shm-usage');
    args.push('about:blank');
    launchBrowser(this.exe, args, { hide: !this.headful });
    const info = await portAlive(port, 45000);
    if (!info) throw new Error('浏览器启动失败：调试端口未就绪（检查安全软件拦截 / 浏览器是否被策略禁用）');
    this.port = port;
    this.writePort(port);
    return { port: this.port, reused: false };
  }

  /**
   * 新开一个页面。默认是同窗口页签；newWindow=true 时开独立窗口。
   * 多目标并行必须用独立窗口：实测同一窗口的页签只有前台那个能继续懒加载，
   * 后台页签会停在首屏（has_more=1、连续 6 轮无新增），结果被悄悄截断。
   */
  async open(url, opts) {
    const o = opts || {};
    if (!o.newWindow) {
      const { cdp, target } = await openTarget(this.endpoint, url);
      this.pages.push(cdp);
      return { cdp, target };
    }
    const { cdp: browser } = await connectEndpoint(this.endpoint, 8000);
    let targetId = '';
    try {
      const r = await browser.send('Target.createTarget', { url, newWindow: true }, 15000);
      targetId = r.targetId;
    } finally {
      browser.close();
    }
    const list = await (await fetch(this.endpoint + '/json/list')).json();
    const target = list.find((x) => x.id === targetId);
    if (!target) throw new Error('新建独立窗口失败：找不到 target');
    const cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.connect(15000);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    this.pages.push(cdp);
    return { cdp, target };
  }

  async close() {
    for (const p of this.pages) { try { p.close(); } catch (e) {} }
    this.pages = [];
    try {
      const { cdp } = await connectEndpoint(this.endpoint, 4000);
      await cdp.send('Browser.close', {}, 4000).catch(() => {});
      cdp.close();
    } catch (e) { /* 浏览器可能已退出 */ }
    try { fs.unlinkSync(this.portFile); } catch (e) {}
  }
}
