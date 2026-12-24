#!/usr/bin/env node
/**
 * verify.mjs — 产物自检：一条命令确认这次产出是否真的合格
 * 用法: node bin/verify.mjs --master-xlsx <分类表.xlsx> --master-csv <总评论.csv> [--aweme-id <作品ID>]
 * 输出 passed + 每项检查结果；任何一项失败退出码为 1。
 *
 * 分类回归只在「确认是金标视频」时才比对，避免把「不是同一条视频」误报成回归失败：
 *   - 显式传 --aweme-id 且等于 profile.golden.awemeId → 比对
 *   - 未传 --aweme-id 时，用 CSV 的一级评论条数与金标长度对齐，一致才比对
 *   - 其余情况跳过并写明原因
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs, log, printResult, PKG_DIR, nodeBin } from '../lib/cli.mjs';
import { readCsv } from '../lib/table.mjs';
import { readXlsx } from '../lib/xlsxread.mjs';
import { AWEME_ID, GOLDEN } from '../lib/golden.mjs';

const COMMENT_COLS = 26;
const CLASSIFY_COLS = 30;
const SHEET_COUNT = 8;
const STAT_SHEETS = ['分类统计', '线索评级统计'];
const DV_COLS = ['C', 'X', 'Y', 'AB', 'AD'];

function runSelftest(script, extra) {
  try {
    const out = execFileSync(nodeBin(), [path.join(PKG_DIR, 'bin', script), ...extra], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(out.trim());
  } catch (e) {
    return { error: String(e.message || e).slice(0, 200) };
  }
}

const args = parseArgs(process.argv);
const xlsxPath = args['master-xlsx'];
const csvPath = args['master-csv'];
if (!xlsxPath || !csvPath) {
  console.error('用法: node bin/verify.mjs --master-xlsx <分类表.xlsx> --master-csv <总评论.csv>');
  process.exit(1);
}

const checks = [];
const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail) });

/** 一级评论条数：金标按「时间倒序的前 N 条一级评论」逐条对齐，条数不等就肯定不是同一条视频 */
function countTopLevel(csvPath) {
  try {
    const rows = readCsv(fs.readFileSync(csvPath, 'utf8'));
    const head = rows[0] || [];
    const col = head.indexOf('层级');
    if (col < 0) return -1;
    let n = 0;
    for (const r of rows.slice(1)) if (String(r[col]).trim() === '1') n += 1;
    return n;
  } catch (e) {
    return -1;
  }
}

// 126 条分类金标只对应拍摄视频 7709352954818802085；换视频时必须跳过，
// 否则会把「不是同一条视频」误报成回归失败。
const awemeId = String(args['aweme-id'] || '');
const goldenSize = Array.isArray(GOLDEN) ? GOLDEN.length : 0;
const topLevel = countTopLevel(csvPath);
if (awemeId === AWEME_ID || (!awemeId && goldenSize > 0 && topLevel === goldenSize)) {
  const st1 = runSelftest('classify.mjs', ['--csv', csvPath, '--selftest']);
  add('分类回归', st1.ok === st1.total && st1.total > 0, (st1.error ? st1.error : st1.ok + '/' + st1.total + ' (' + st1.pct + '%)'));
} else if (awemeId && awemeId !== AWEME_ID) {
  add('分类回归', true, '非金标视频（' + awemeId + '），跳过金标比对');
} else {
  add('分类回归', true, '一级评论 ' + topLevel + ' 条 ≠ 金标 ' + goldenSize + ' 条，判定为其他视频，跳过比对；若确为金标视频请核对 --master-csv');
}

const st2 = runSelftest('selftest-rating.mjs', []);
add('评级回归', st2.pass === st2.total && st2.total > 0, (st2.error ? st2.error : st2.pass + '/' + st2.total + ' (' + st2.accuracy + ')'));

let wb = null;
try {
  wb = readXlsx(fs.readFileSync(xlsxPath));
  const main = wb.sheets[0];
  add('分类表列数', main.headers.length === CLASSIFY_COLS, main.headers.length + ' 列（期望 ' + CLASSIFY_COLS + '）');
  add('工作表数量', wb.sheetCount === SHEET_COUNT, wb.sheetCount + ' 个（期望 ' + SHEET_COUNT + '）');
  const dvCols = main.validations.map((v) => String(v.sqref).split(':')[0].replace(/\d+/g, ''));
  add('下拉控件', DV_COLS.every((c) => dvCols.includes(c)), dvCols.join('/') + '（期望 ' + DV_COLS.join('/') + '）');
  add('统计表公式', STAT_SHEETS.every((n) => wb.sheets.some((s) => s.name === n && s.formulaCount > 0)), STAT_SHEETS.join(' + '));
} catch (e) {
  add('分类表可读', false, String(e.message).slice(0, 120));
}

let bodyCount = 0;
try {
  const rows = readCsv(fs.readFileSync(csvPath, 'utf8'));
  const head = rows[0] || [];
  const idx = {};
  head.forEach((h, i) => { idx[h] = i; });
  const body = rows.slice(1);
  bodyCount = body.length;
  const idSet = new Set(body.map((r) => r[idx['评论ID']]));
  const pos = new Map();
  body.forEach((r, i) => pos.set(r[idx['评论ID']], i));
  let orphans = 0;
  let orderBad = 0;
  const orphanSamples = [];
  for (const r of body) {
    const pid = r[idx['父评论ID']];
    if (!pid) continue;
    if (!idSet.has(pid)) {
      orphans += 1;
      if (orphanSamples.length < 3) orphanSamples.push({ cid: r[idx['评论ID']], pid, level: r[idx['层级']], text: String(r[idx['评论内容']] || '').slice(0, 20) });
      continue;
    }
    if (pos.get(pid) > pos.get(r[idx['评论ID']])) orderBad += 1;
  }
  const orphanTolerance = Math.max(2, Math.ceil(body.length * 0.01));
  add('树完整性', orderBad === 0 && orphans <= orphanTolerance, body.length + ' 行，孤儿父ID ' + orphans + '（容差 ' + orphanTolerance + '，父评论多已删除），父后于子 ' + orderBad);
  if (orphanSamples.length) checks.push({ name: '孤儿明细', ok: true, detail: JSON.stringify(orphanSamples) });
  add('评论表列数', head.length === COMMENT_COLS, head.length + ' 列（期望 ' + COMMENT_COLS + '）');
} catch (e) {
  add('评论表可读', false, String(e.message).slice(0, 120));
}

const passed = checks.every((c) => c.ok);
for (const c of checks) log((c.ok ? '[ OK ] ' : '[FAIL] ') + c.name + ' — ' + c.detail);
printResult({ passed, totalRows: bodyCount, warnings: checks.filter((c) => c.name === '孤儿明细').map((c) => c.detail), checks });
process.exit(passed ? 0 : 1);
