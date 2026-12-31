#!/usr/bin/env node
/**
 * split-legacy-output.mjs — 把被多个会话交错写入的旧共享 产出/ 按「归属证据」拆回各会话。
 *
 * 为什么需要：旧版本所有会话都写 <工作区>/产出，后期多个会话同时跑批，
 * 这个目录已经混杂。但每个会话自己的数据中台库（video 表）记着它抓过哪些作品，
 * 这就是归属证据：某作品在哪些会话的库里有，它的分类快照 / 评论表 / 原始数据就归哪些会话。
 * 找视频（Fn1）等无法按作品归属的历史产物，整体归 --owner 指定的会话（默认最早创建的会话）。
 *
 * 只复制、不删除旧目录（旧目录继续作为隔离备份，任何会话都不再读它）。
 * 复制完成后按新路径重建每个会话的线索池 / 流程节点（syncSession）。
 *
 * 用法:
 *   node scripts/split-legacy-output.mjs --from <旧产出目录> [--workspace <工作区>]
 *        [--owner <会话ID>] [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as S from '../lib/store.js';
import * as R from '../lib/run-store.js';

function parseArgs(argv) {
  const o = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) o[k] = true;
    else { o[k] = next; i++; }
  }
  return o;
}
const args = parseArgs(process.argv);
const ws = path.resolve(args.workspace || process.cwd());
const legacy = path.resolve(args.from || '');
if (!args.from || !fs.existsSync(legacy)) { console.error('[split] 缺少或不存在 --from <旧产出目录>'); process.exit(1); }
const dryRun = args['dry-run'] === true;

// ── 1. 会话清单与各会话的归属集合（来自各自的数据中台库）────────────────
const sessionsRoot = path.join(ws, '.leadgen', 'sessions');
const sessions = [];
for (const sid of fs.readdirSync(sessionsRoot)) {
  if (!S.isValidSessionId(sid)) continue;
  const dir = path.join(sessionsRoot, sid);
  if (!fs.statSync(dir).isDirectory()) continue;
  const meta = S.readJson(path.join(dir, 'meta.json'), {}) || {};
  const ids = new Set();
  let dbFile = path.join(dir, 'datahub', 'datahub.db');
  if (fs.existsSync(dbFile)) {
    try {
      const db = new DatabaseSync(dbFile, { readOnly: true });
      for (const row of db.prepare('SELECT aweme_id FROM video').all()) ids.add(String(row.aweme_id));
      db.close();
    } catch (e) { console.error('[split] 读库失败 ' + sid + '：' + String(e.message || e)); }
  }
  sessions.push({ sid, createdAt: String(meta.createdAt || ''), ids, out: S.outRoot(ws, sid) });
}
if (!sessions.length) { console.error('[split] 没有找到任何会话'); process.exit(1); }
sessions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
const owner = args.owner || sessions[0].sid;
if (!sessions.some((s) => s.sid === owner)) { console.error('[split] --owner 不是已有会话：' + owner); process.exit(1); }

function copyFile(src, dst) {
  if (!fs.existsSync(src)) return false;
  if (dryRun) return true;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return true;
}
function copyDir(src, dst) {
  if (!fs.existsSync(src)) return false;
  if (dryRun) return true;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (!fs.existsSync(dst)) copyTree(src, dst);
  return true;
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

// ── 2. 分类快照 → 按作品归属拆给各会话 ─────────────────────────────────
const clsDir = path.join(legacy, '_state', 'classify');
const snapshots = [];
if (fs.existsSync(clsDir)) {
  for (const f of fs.readdirSync(clsDir).filter((x) => x.endsWith('.json'))) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(clsDir, f), 'utf8'));
      snapshots.push({ file: f, folder: String(j.folder || f.replace(/\.json$/, '')), awemeId: String(j.awemeId || '') });
    } catch (e) { /* 跳过坏文件 */ }
  }
}

const stats = {};
for (const s of sessions) stats[s.sid] = { snapshots: 0, folders: 0, reviewQueues: 0, fetchStates: 0, ownerExtras: 0 };

for (const snap of snapshots) {
  let owners = sessions.filter((s) => s.ids.has(snap.awemeId)).map((s) => s.sid);
  if (!owners.length) owners = [owner]; // 无法归属的历史快照 → 会话主人
  for (const sid of owners) {
    const out = S.outRoot(ws, sid);
    if (copyFile(path.join(clsDir, snap.file), path.join(out, '_state', 'classify', snap.file))) stats[sid].snapshots++;
    if (snap.folder && copyDir(path.join(legacy, snap.folder), path.join(out, snap.folder))) stats[sid].folders++;
    if (snap.awemeId && copyFile(path.join(legacy, '_state', snap.awemeId + '.json'), path.join(out, '_state', snap.awemeId + '.json'))) stats[sid].fetchStates++;
  }
}

// ── 3. 分类审核队列 → 跟它对应的视频快照走 ──────────────────────────────
const clsReviewDir = path.join(legacy, '_state', 'reviews', 'classify');
if (fs.existsSync(clsReviewDir)) {
  for (const f of fs.readdirSync(clsReviewDir)) {
    const snap = snapshots
      .filter((s) => s.folder && f.startsWith(s.folder + '-'))
      .sort((a, b) => b.folder.length - a.folder.length)[0];
    if (!snap) continue;
    let owners = sessions.filter((s) => s.ids.has(snap.awemeId)).map((s) => s.sid);
    if (!owners.length) owners = [owner];
    for (const sid of owners) {
      const out = S.outRoot(ws, sid);
      if (copyFile(path.join(clsReviewDir, f), path.join(out, '_state', 'reviews', 'classify', f))) stats[sid].reviewQueues++;
    }
  }
}

// ── 4. 无法按作品归属的（找视频 / 人工清单 / 杂项）→ 会话主人 ──────────────
const ownerOut = S.outRoot(ws, owner);
for (const sub of [path.join('_state', 'find'), path.join('_state', 'reviews', 'fn1'), path.join('_state', 'data')]) {
  if (copyDir(path.join(legacy, sub), path.join(ownerOut, sub))) stats[owner].ownerExtras++;
}
for (const f of ['folders.json', 'search-pacing.json', 'port.txt']) {
  if (copyFile(path.join(legacy, '_state', f), path.join(ownerOut, '_state', f))) stats[owner].ownerExtras++;
}
const snapFolders = new Set(snapshots.map((s) => s.folder));
for (const name of fs.readdirSync(legacy)) {
  if (name === '_state') continue;
  const full = path.join(legacy, name);
  const st = fs.statSync(full);
  if (st.isDirectory()) {
    if (snapFolders.has(name)) continue; // 已按作品归属复制
    if (copyDir(full, path.join(ownerOut, name))) stats[owner].ownerExtras++;
  } else if (name.endsWith('.md') || name.endsWith('.xlsx')) {
    if (copyFile(full, path.join(ownerOut, name))) stats[owner].ownerExtras++;
  }
}

// ── 5. 按新路径重建各会话的线索池 / 流程节点（清掉旧共享产物写进来的污染）──
if (!dryRun) {
  for (const s of sessions) {
    try {
      const r = R.syncSession(ws, s.sid);
      stats[s.sid].leads = (r.leads && r.leads.count) || 0;
      stats[s.sid].videos = r.view && r.view.totals ? r.view.totals.videos : 0;
    } catch (e) { stats[s.sid].syncError = String(e.message || e); }
  }
}

console.log(JSON.stringify({
  ok: true, dryRun, workspace: ws, legacy, owner,
  sessions: sessions.map((s) => ({ sid: s.sid, createdAt: s.createdAt, dbVideos: s.ids.size, out: path.relative(ws, s.out), ...stats[s.sid] })),
}, null, 2));
