/**
 * skill-install.js — 把插件里的技能同步到 DSH 技能目录
 *
 * 为什么需要：装了插件不等于装了技能。DSH 的智能体靠
 * ~/.agents/skills/<name>/SKILL.md 判断「什么时候该触发这个能力」，
 * 只把插件 link 进 profile，技能目录里什么都没有，触发词就不会生效。
 *
 * 策略：SKILL.md 内容一致就跳过；不一致先备份旧目录再覆盖；
 * 失败不阻塞插件启动（技能只影响触发提示，不影响工具本身）。
 *
 * 关键：`.runtime/` 是抖音扫码登录态，几十 MB，且只存在于用户机器上。
 * 早期版本把它和整个目录一起 rename 进备份、copyDir 又跳过它，等于每次同步
 * 都把登录态搬进 `.bak-xxx` 里丢掉（2026-12-24 22:31 真实发生过一次，
 * 用户扫码 1 分钟后就「被过期」）。现在改为：摘出来 → 覆盖 → 放回去。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SRC_DIR = path.join(ROOT, 'skills', 'douyin-comments');
const NAME = 'douyin-comments';
const SKIP = new Set(['.runtime', 'node_modules', '_state', '.git']);

export function defaultDestRoot() {
  return path.join(os.homedir(), '.agents', 'skills');
}

function sha256(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
  catch (e) { return ''; }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  let n = 0;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) n += copyDir(s, d);
    else { fs.copyFileSync(s, d); n++; }
  }
  return n;
}

/** 技能当前状态：是否安装、内容是否与插件内一致 */
export function skillStatus(opts = {}) {
  const destRoot = opts.destRoot || defaultDestRoot();
  const srcDir = opts.srcDir || SRC_DIR;
  const dest = path.join(destRoot, NAME);
  const installed = fs.existsSync(path.join(dest, 'SKILL.md'));
  const upToDate = installed && sha256(path.join(dest, 'SKILL.md')) === sha256(path.join(srcDir, 'SKILL.md'));
  return { installed, path: dest, upToDate };
}

/** 确保技能就位；返回 { changed, copied, backup } */
export function ensureSkillInstalled(opts = {}) {
  const destRoot = opts.destRoot || defaultDestRoot();
  const srcDir = opts.srcDir || SRC_DIR;
  const dest = path.join(destRoot, NAME);
  const now = skillStatus({ destRoot, srcDir });
  if (now.upToDate && !opts.force) return { ...now, changed: false, copied: 0, backup: '' };
  let backup = '';
  let runtime = '';
  const mark = stamp();
  if (fs.existsSync(dest)) {
    const rt = path.join(dest, '.runtime');
    if (fs.existsSync(rt)) {
      runtime = dest + '.runtime-tmp-' + mark;
      fs.renameSync(rt, runtime);
    }
    backup = dest + '.bak-' + mark;
    fs.renameSync(dest, backup);
  }
  const copied = copyDir(srcDir, dest);
  if (runtime) fs.renameSync(runtime, path.join(dest, '.runtime'));
  return { installed: true, path: dest, upToDate: true, changed: true, copied, backup, runtimeRestored: !!runtime };
}

/**
 * 从历史备份目录里把登录态收养回来。
 * 用途：修复「同步时 .runtime 被搬进 .bak-xxx」造成的登录丢失，用户不必重新扫码。
 * 返回 adopted=false 时不会改动任何文件。
 */
export function adoptRuntime(opts = {}) {
  const destRoot = opts.destRoot || defaultDestRoot();
  const dest = path.join(destRoot, NAME);
  const rt = path.join(dest, '.runtime');
  if (fs.existsSync(path.join(rt, 'profile'))) return { adopted: false, reason: 'already-present', path: rt };
  let entries = [];
  try { entries = fs.readdirSync(destRoot); } catch (e) { return { adopted: false, reason: 'no-dest-root' }; }
  let best = '';
  let bestT = 0;
  for (const e of entries) {
    if (!e.startsWith(NAME + '.bak-')) continue;
    const cand = path.join(destRoot, e, '.runtime');
    if (!fs.existsSync(path.join(cand, 'profile'))) continue;
    const t = fs.statSync(cand).mtimeMs;
    if (t > bestT) { bestT = t; best = cand; }
  }
  if (!best) return { adopted: false, reason: 'no-runtime-in-backups' };
  fs.mkdirSync(dest, { recursive: true });
  fs.renameSync(best, rt);
  return { adopted: true, from: best, to: rt };
}