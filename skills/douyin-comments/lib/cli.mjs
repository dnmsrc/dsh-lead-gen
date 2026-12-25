/**
 * cli.mjs — 参数解析、日志、路径约定
 * 产出目录约定：<工作区>/产出/<视频名>/
 * 登录态约定：技能目录下的 .runtime/profile（与产出分离，清空产出不会掉登录）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LIB_DIR = path.join(PKG_DIR, 'lib');

export function log(...a) { console.error('[douyin]', ...a); }

export function stripQuotes(s) {
  const v = String(s);
  if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
    return v.slice(1, -1);
  }
  return v;
}

export function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 2; i < argv.length; i++) {
    const a = stripQuotes(argv[i]);
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const key = stripQuotes(a.slice(2));
    const next = argv[i + 1] === undefined ? undefined : stripQuotes(argv[i + 1]);
    if (next === undefined || next.startsWith('--')) { o[key] = true; }
    else { o[key] = next; i++; }
  }
  return o;
}

export function workspaceRoot(explicit) {
  if (explicit) return path.resolve(explicit);
  return process.cwd();
}

export function outRoot(workspace) {
  return path.join(workspace, '产出');
}

/**
 * 浏览器登录态目录：与产出目录解耦，清空产出不影响登录。
 * 查找顺序：DOUYIN_PROFILE → 已安装技能位的 .runtime（与技能共享同一份登录） → 包内 .runtime。
 * 插件从仓库加载时 PKG_DIR 是仓库路径，靠第二条复用用户已经扫码的登录态，不会要求重复扫码。
 */
export function profileDir() {
  const env = process.env.DOUYIN_PROFILE;
  if (env) return path.resolve(env);
  // 不能只信环境变量：插件子进程 / 沙箱里 USERPROFILE 可能为空，
  // 一为空就会退回仓库内 profile，表现成「明明扫码了却说没登录」。
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  const inPkg = path.join(PKG_DIR, '.runtime', 'profile');
  if (home) {
    const installed = path.join(home, '.agents', 'skills', 'douyin-comments', '.runtime', 'profile');
    if (installed !== inPkg && fs.existsSync(installed)) return installed;
  }
  return inPkg;
}

/**
 * 真正的 node 可执行文件。
 * DSH 插件跑在 Electron 主进程里，process.execPath 指向 Harness 的 exe；
 * 直接拿它跑 .mjs 会启动一个 Electron 实例而不是执行脚本，所以子进程一律走这里。
 */
export function nodeBin() {
  const env = process.env.DSH_NODE || process.env.NODE_BIN;
  if (env && fs.existsSync(env)) return env;
  if (/^node(\.exe)?$/i.test(path.basename(process.execPath))) return process.execPath;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  if (home) {
    const root = path.join(home, '.dsh', 'dsh-runtimes');
    try {
      for (const d of fs.readdirSync(root).sort()) {
        const p = path.join(root, d, 'dependencies', 'node', 'bin', 'node.exe');
        if (fs.existsSync(p)) return p;
      }
    } catch (e) { /* 没有就回退 */ }
  }
  return process.execPath;
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

export function writeJson(file, obj) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
  return file;
}

export function printResult(obj) {
  console.log(JSON.stringify(obj, null, 2));
}
