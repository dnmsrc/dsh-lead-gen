/**
 * cli.mjs — 参数解析、日志、路径约定
 * 产出目录约定：<工作区>/产出/<视频名>/
 * 登录态约定：技能目录下的 .runtime/profile（与产出分离，清空产出不会掉登录）
 */
import fs from 'node:fs';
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

/** 浏览器登录态目录：与产出目录解耦，清空产出不影响登录 */
export function profileDir() {
  const env = process.env.DOUYIN_PROFILE;
  return env ? path.resolve(env) : path.join(PKG_DIR, '.runtime', 'profile');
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
