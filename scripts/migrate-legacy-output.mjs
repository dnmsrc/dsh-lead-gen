#!/usr/bin/env node
/**
 * migrate-legacy-output.mjs — 把旧的工作区级共享 产出/ 显式迁移到某个会话。
 *
 * 背景：早期版本把全流程产物（找视频 / 审核队列 / 分类快照 / 评论表）写在工作区级的
 *   <工作区>/产出/，所有会话共用一份 → 不同会话看到相同的数据。
 * 现在每个会话的产物只在 <工作区>/.leadgen/sessions/<会话ID>/产出/ 里读写。
 *
 * 迁移规则（硬约束）：
 *   1. 必须显式指定目标会话；不存在"自动挑一个会话"。
 *   2. 目标会话已有产出时拒绝迁移（防止两份数据混在一起），除非 --force 明确覆盖。
 *   3. 默认 move（迁移后旧目录不再存在，任何会话都读不到）；--mode copy 则保留原目录作对照，
 *      但旧目录从此没有任何代码再读取它。
 *   4. 迁移记录写进 <会话目录>/migrations.json，可追溯。
 *
 * 用法:
 *   node scripts/migrate-legacy-output.mjs --session <会话ID> [--workspace <工作区>]
 *        [--from <旧产出目录>] [--mode move|copy] [--dry-run] [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import * as S from '../lib/store.js';
import * as R from '../lib/run-store.js';

function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) o[k] = true;
    else { o[k] = next; i++; }
  }
  return o;
}

const args = parseArgs(process.argv);
const fail = (msg, code = 1) => { console.error('[migrate] ' + msg); process.exit(code); };

const sid = String(args.session || '');
if (!S.isValidSessionId(sid)) fail('缺少或非法 --session（需要 [A-Za-z0-9_-]{1,64}）');
const ws = path.resolve(args.workspace || process.cwd());
const from = args.from ? path.resolve(args.from) : path.join(ws, '产出');
const to = S.outRoot(ws, sid);
const mode = args.mode === 'copy' ? 'copy' : 'move';
const dryRun = args['dry-run'] === true;

if (!fs.existsSync(from)) fail('旧产出目录不存在：' + from);
let targetEntries = [];
try { targetEntries = fs.readdirSync(to); } catch (e) { targetEntries = []; }
if (targetEntries.length && !args.force) {
  fail('目标会话已有产出（' + targetEntries.length + ' 项）：' + to + '\n'
    + '为避免两份数据混在一起已拒绝迁移。确认要覆盖请加 --force（会先删除目标目录）。');
}

const summary = {
  ok: true, dryRun, sessionId: sid, workspace: ws, from, to, mode,
  targetHadData: targetEntries.length > 0,
};

if (dryRun) {
  console.log(JSON.stringify({ ...summary, note: 'dry-run：未做任何改动' }, null, 2));
  process.exit(0);
}

/** 自己写的递归复制：Node 24.14 的 fs.cpSync 在本机 Windows 上会直接崩（0xC0000409），不能用 */
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

S.ensureSession(ws, sid);
fs.mkdirSync(path.dirname(to), { recursive: true });
if (targetEntries.length && args.force) fs.rmSync(to, { recursive: true, force: true });

if (mode === 'move') {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    // 跨盘符等无法 rename：复制后删除源目录
    copyTree(from, to);
    fs.rmSync(from, { recursive: true, force: true });
  }
} else {
  copyTree(from, to);
}

// 迁移记录（可追溯）
const migFile = path.join(S.sessionDir(ws, sid), 'migrations.json');
const prev = S.readJson(migFile, []);
const log = Array.isArray(prev) ? prev : [];
log.push({ at: new Date().toISOString(), from, to, mode });
S.writeJson(migFile, log);

// 按迁移后的产物重建本会话的流程状态 / 线索池
let leads = 0;
let videos = 0;
try {
  const r = R.syncSession(ws, sid);
  leads = (r.leads && r.leads.count) || 0;
  videos = r.view && r.view.totals ? r.view.totals.videos : 0;
} catch (e) { /* 同步失败不影响迁移本身 */ }

summary.videos = videos;
summary.leads = leads;
summary.legacyStillExists = fs.existsSync(from);
if (mode === 'move' && summary.legacyStillExists) {
  summary.warn = '旧目录仍在：可能有其它进程正在写入旧 产出，请检查并停止旧进程';
}
console.log(JSON.stringify(summary, null, 2));
