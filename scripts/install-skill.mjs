#!/usr/bin/env node
/**
 * install-skill.mjs — 把仓库里的 skills/douyin-comments 安装到 ~/.agents/skills/
 *
 * 用法: node scripts/install-skill.mjs [--dest <目录>] [--force]
 *   --dest   自定义技能根目录，默认 ~/.agents/skills
 *   --force  目标已存在时直接覆盖，不做备份
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'skills', 'douyin-comments');

const args = process.argv.slice(2);
function argOf(key, fallback) {
  const i = args.indexOf('--' + key);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const destRoot = path.resolve(argOf('dest', path.join(os.homedir(), '.agents', 'skills')));
const dest = path.join(destRoot, 'douyin-comments');
const force = args.includes('--force');

const SKIP = new Set(['.runtime', 'node_modules', '_state', '.git']);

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

if (!fs.existsSync(path.join(SRC, 'SKILL.md'))) {
  console.error('[install] 找不到源目录:', SRC);
  console.error('[install] 请在仓库根目录执行: node scripts/install-skill.mjs');
  process.exit(1);
}

let backup = '';
if (fs.existsSync(dest)) {
  if (force) {
    fs.rmSync(dest, { recursive: true, force: true });
  } else {
    backup = dest + '.bak-' + stamp();
    fs.renameSync(dest, backup);
  }
}

const count = copyDir(SRC, dest);

console.log('[install] 源目录:', SRC);
console.log('[install] 目标:  ', dest);
if (backup) console.log('[install] 旧版本已备份到:', backup);
console.log('[install] 已复制', count, '个文件');
console.log('');
console.log('下一步:');
console.log('  node "' + path.join(dest, 'bin', 'doctor.mjs') + '"');
console.log('  node "' + path.join(dest, 'bin', 'login.mjs') + '"   # 首次需扫码');
console.log('  node "' + path.join(dest, 'bin', 'run.mjs') + '" --url "<作品链接>"');
