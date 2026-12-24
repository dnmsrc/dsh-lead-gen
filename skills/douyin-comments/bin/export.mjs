#!/usr/bin/env node
/**
 * export.mjs — 第 3 步：原始数据 → 表格（不需要浏览器）
 * 用法: node bin/export.mjs --raw <原始数据.json> [--out <工作区>] [--mode auto|full|increment]
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, workspaceRoot, outRoot, log, printResult, readJson, writeJson, ensureDir } from '../lib/cli.mjs';
import { HEADER, WIDTHS, WRAP_COLS, shortTitle, stamp, toRow, loadMaster, writeCsv, readCsv } from '../lib/table.mjs';
import { resolveVideoDir } from '../lib/video.mjs';
import { buildXlsx } from '../lib/xlsx.mjs';

const args = parseArgs(process.argv);
if (!args.raw) {
  console.error('用法: node bin/export.mjs --raw <原始数据.json> [--out <工作区>]');
  process.exit(1);
}

const ws = workspaceRoot(args.out);
const outDir = ensureDir(outRoot(ws));
const stateDir = ensureDir(path.join(outDir, '_state'));

const raw = readJson(args.raw, null);
if (!raw) { console.error('原始数据读取失败: ' + args.raw); process.exit(1); }

const awemeId = String(raw.awemeId || '');
const shortName = raw.shortTitle || shortTitle(raw.title) || ('作品' + awemeId.slice(-6));
const folder = raw.folder || resolveVideoDir(outDir, awemeId, raw.title || '').folder;
const profiles = raw.profiles || {};
const items = Array.isArray(raw.items) ? raw.items : [];

const videoDir = ensureDir(path.join(outDir, folder));
const dataDir = ensureDir(path.join(outDir, '_state', 'data', folder));
for (const f of fs.readdirSync(videoDir)) {
  if (!f.endsWith('.csv')) continue;
  const src = path.join(videoDir, f);
  const dst = path.join(dataDir, f);
  if (!fs.existsSync(dst)) fs.renameSync(src, dst);
}
const masterCsv = path.join(dataDir, folder + '-总评论.csv');
const masterXlsx = path.join(videoDir, folder + '-总评论.xlsx');

/** 树序：一级评论按时间倒序，其下回复按父子链 + 时间正序 */
function orderRows(rows) {
  const byCid = new Map();
  for (const r of rows) byCid.set(String(r[25]), r);
  const kids = new Map();
  for (const r of rows) {
    if ((Number(r[1]) || 1) === 1) continue;
    const pid = String(r[3] || '');
    const root = String(r[2] || '');
    const key = pid && byCid.has(pid) ? pid : root;
    if (!kids.has(key)) kids.set(key, []);
    kids.get(key).push(r);
  }
  const tops = rows.filter((r) => (Number(r[1]) || 1) === 1)
    .sort((a, b) => String(b[13] || '').localeCompare(String(a[13] || '')));
  const out = [];
  const seen = new Set();
  const walk = (r) => {
    const id = String(r[25]);
    if (seen.has(id)) return;
    seen.add(id);
    out.push(r);
    const ks = (kids.get(id) || []).slice().sort((a, b) => String(a[13] || '').localeCompare(String(b[13] || '')));
    for (const k of ks) walk(k);
  };
  for (const t of tops) walk(t);
  for (const r of rows) if (!seen.has(String(r[25]))) out.push(r);
  return out;
}

const known = loadMaster(masterCsv);
const isFirst = known.size === 0 && !fs.existsSync(masterCsv);
const added = items.filter((m) => !known.has(m.cid));
for (const m of items) known.set(m.cid, toRow(m, 0, profiles[(m.u && m.u.sec) || '']));

const mergedRows = orderRows([...known.values()]);
mergedRows.forEach((r, i) => { r[0] = i + 1; });

writeCsv(masterCsv, HEADER, mergedRows);
fs.writeFileSync(masterXlsx, buildXlsx({ headers: HEADER, rows: mergedRows, sheetName: '总评论', widths: WIDTHS, wrapCols: WRAP_COLS }));

const now = new Date();
const snapName = folder + '-' + stamp(now);
const snapCsv = path.join(dataDir, snapName + '.csv');
const snapXlsx = path.join(videoDir, snapName + '.xlsx');
const snapRows = (isFirst || args.mode === 'full')
  ? mergedRows
  : orderRows(added.map((m, i) => toRow(m, i + 1, profiles[(m.u && m.u.sec) || ''])));
const hasSnapshot = snapRows.length > 0;
if (hasSnapshot) {
  writeCsv(snapCsv, HEADER, snapRows);
  fs.writeFileSync(snapXlsx, buildXlsx({
    headers: HEADER, rows: snapRows,
    sheetName: isFirst ? '全量快照' : '增量快照',
    widths: WIDTHS, wrapCols: WRAP_COLS,
  }));
}

const stateFile = path.join(stateDir, awemeId + '.json');
const prev = readJson(stateFile, { snapshots: [] });
prev.snapshots = prev.snapshots || [];
if (hasSnapshot) {
  prev.snapshots.push({
    file: snapName + '.csv',
    mode: isFirst ? 'full' : 'increment',
    fetched: items.length,
    added: snapRows.length,
    time: now.toISOString(),
  });
}
writeJson(stateFile, {
  awemeId, folder, title: raw.title || '', shortTitle: shortName,
  author: raw.author || '', apiTotal: raw.apiTotal || null,
  replyDays: raw.replyDays === undefined ? null : raw.replyDays,
  loggedIn: raw.loggedIn === true, fetchedAt: raw.fetchedAt || now.toISOString(),
  snapshots: prev.snapshots,
});

const level1 = mergedRows.filter((r) => Number(r[1]) === 1).length;
const result = {
  awemeId, folder, videoDir,
  mode: isFirst ? 'full' : 'increment',
  fetched: items.length,
  apiTotal: raw.apiTotal || null,
  replyDays: raw.replyDays,
  newAdded: isFirst ? items.length : added.length,
  snapshot: hasSnapshot ? snapName + '.xlsx' : null,
  snapshotCsv: hasSnapshot ? snapName + '.csv' : null,
  snapshotCsvPath: hasSnapshot ? snapCsv : null,
  master: folder + '-总评论.xlsx',
  masterCsv: folder + '-总评论.csv',
  masterCsvPath: masterCsv,
  dataDir,
  masterTotal: mergedRows.length,
  topCount: level1,
  replyCount: mergedRows.length - level1,
  xlsxGenerated: true,
};
if (hasSnapshot) {
  log('快照已生成:', snapName + '.xlsx', '| 新增', result.newAdded, '条 | 总表', mergedRows.length, '条');
} else {
  log('本次无新增评论，不生成快照表 | 总表', mergedRows.length, '条');
}
printResult(result);
