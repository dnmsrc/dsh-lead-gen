#!/usr/bin/env node
/**
 * build-video-catalog.mjs — 从最新一批 Fn1 产物生成「视频目录」与「关键词核对表」。
 *
 * 产出：
 *   产出/视频目录.xlsx   多工作表：全部视频 / 关键词核对 / 每个目标一张
 *   产出/视频目录.md     人读版：关键词核对 + 每个目标的完整视频表（标题、作者、评论、点赞、发布时间、链接、AI 预筛建议）
 *
 * 说明：
 *   - 视频目录列对齐产出模板的字段口径：标题、作者、评论数、点赞数、发布时间（北京时间）、链接；
 *     评论表/分类表的 26 列模板属于 Fn2（每个视频一个 产出/<完整视频名>/ 文件夹），本目录是 Fn1 的输入清单，不是评论表。
 *   - 关键词核对表逐条标出「是否到底 has_more=0」：只有到底的才算全量；未到底/失败的会标出来，
 *     并给出浏览器可直接打开的关键词搜索链接，供人工核对数量。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkbook } from '../skills/douyin-comments/lib/xlsx.mjs';
import * as S from '../lib/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 产物按会话隔离：必须指定会话（--session 或环境变量 DSH_SESSION_ID）
const sidArg = process.argv.indexOf('--session');
const SID = (sidArg > 0 && process.argv[sidArg + 1]) || process.env.DSH_SESSION_ID || '';
if (!S.isValidSessionId(SID)) { console.error('缺少会话 ID：--session <id> 或环境变量 DSH_SESSION_ID'); process.exit(1); }
const OUT = S.outRoot(ROOT, SID);
const findDir = path.join(OUT, '_state', 'find');
const files = fs.readdirSync(findDir).filter((f) => f.endsWith('.json')).sort();
if (!files.length) { console.error('没有 Fn1 产物'); process.exit(1); }
const batch = files[files.length - 1].replace(/\.json$/, '').split('.')[0];
const batchFiles = files.filter((f) => f.startsWith(batch + '.') || f === batch + '.json');

function bjTime(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000 + 8 * 3600 * 1000);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace('T', ' ').slice(0, 19);
}
function stopText(k) {
  if (k.err) return '失败：' + k.err;
  const map = { bottom: '已到底', idle: '未到底（无新增）', 'rate-limited': '触发限流', blocked: '被拦截', skipped: '已跳过', error: '失败', maxScroll: '达到轮数上限' };
  return map[k.stopReason] || k.stopReason || '';
}
function safeCell(v) { return String(v == null ? '' : v); }

const goals = [];
const kwRows = [];
const allRows = [];
for (const f of batchFiles) {
  const j = JSON.parse(fs.readFileSync(path.join(findDir, f), 'utf8'));
  const goalId = j.goalId || f.replace(/\.json$/, '');
  let suggest = {};
  try {
    const s = JSON.parse(fs.readFileSync(path.join(OUT, '_state', 'reviews', 'fn1', f.replace(/\.json$/, '.ai-suggest.json')), 'utf8'));
    for (const it of s.items || []) suggest[it.i] = it;
  } catch (e) { /* 还没有 AI 预筛 */ }
  const rows = (j.videos || []).map((v, idx) => {
    const sg = suggest[idx + 1];
    return {
      goalId, goalText: j.goalText, i: idx + 1, kw: v.kw || '', desc: v.desc || '', author: v.author || '',
      cmt: v.cmt || 0, digg: v.digg || 0, ct: bjTime(v.ct), url: v.url || '',
      suggest: sg ? (sg.keep ? '建议保留' : '建议丢弃') : '未预筛', why: sg ? sg.why || '' : '',
    };
  });
  rows.forEach((r) => allRows.push(r));
  for (const k of j.keywordLog || []) {
    kwRows.push([
      goalId, j.goalText || '', k.kw, k.got == null ? '' : k.got, k.fresh == null ? '' : k.fresh,
      k.complete === true ? '是（has_more=0）' : '否', stopText(k), k.attempts == null ? '' : k.attempts,
      'https://www.douyin.com/search/' + encodeURIComponent(k.kw),
    ]);
  }
  goals.push({ goalId, goalText: j.goalText, keywords: j.keywords || [], complete: j.complete === true, total: rows.length, rows, keywordLog: j.keywordLog || [] });
}

const HEAD = ['目标', '序号', '命中关键词', '标题', '作者', '评论数', '点赞数', '发布时间(北京时间)', '链接', 'AI 预筛建议', '预筛理由'];
const widths = [10, 6, 14, 60, 20, 9, 9, 20, 44, 12, 40];
const wrapCols = [4, 11];
const toArr = (r) => [r.goalId, r.i, r.kw, r.desc, r.author, r.cmt, r.digg, r.ct, r.url, r.suggest, r.why];
const sheets = [
  { name: '全部视频', headers: HEAD, rows: allRows.map(toArr), widths, wrapCols },
  { name: '关键词核对', headers: ['目标', '目标描述', '关键词', '本次抓到条数', '去重后新增', '是否到底', '停止原因', '尝试次数', '浏览器核对链接'], rows: kwRows, widths: [10, 30, 16, 14, 12, 16, 30, 10, 52], wrapCols: [2, 7] },
];
for (const g of goals) {
  sheets.push({
    name: g.goalId + ' ' + String(g.goalText || '').slice(0, 12),
    headers: ['序号', '命中关键词', '标题', '作者', '评论数', '点赞数', '发布时间(北京时间)', '链接', 'AI 预筛建议', '预筛理由'],
    rows: g.rows.map((r) => [r.i, r.kw, r.desc, r.author, r.cmt, r.digg, r.ct, r.url, r.suggest, r.why]),
    widths, wrapCols: [3, 10],
  });
}
fs.writeFileSync(path.join(OUT, '视频目录.xlsx'), buildWorkbook(sheets));

const md = [];
md.push('# 视频目录（Fn1 搜索候选 · 批次 ' + batch + '）');
md.push('');
md.push('> 来源：`产出/_state/find/' + batch + '.*.json`（Fn1 真实产物）。本目录只列搜索到的候选视频，不代表已抓评论。');
md.push('> 字段口径对齐产出模板：标题 / 作者 / 评论数 / 点赞数 / 发布时间（北京时间）/ 链接；评论表 26 列与每个视频一个 `产出/<完整视频名>/` 文件夹属于 Fn2，等人工审核通过后才生成。');
md.push('> 「AI 预筛建议」只基于标题、标签、关键词，未看评论区，不是人工结论。');
md.push('');
md.push('## 一、关键词核对表（人工去浏览器核数量用这张）');
md.push('');
md.push('| 目标 | 关键词 | 本次抓到 | 去重后新增 | 是否到底 | 停止原因 | 浏览器核对链接 |');
md.push('| --- | --- | --- | --- | --- | --- | --- |');
for (const k of kwRows) {
  md.push('| ' + k[0] + ' | ' + k[2] + ' | ' + k[3] + ' | ' + k[4] + ' | ' + k[5] + ' | ' + String(k[6]).replace(/\|/g, '/') + ' | [' + k[2] + '](' + k[8] + ') |');
}
md.push('');
for (const g of goals) {
  md.push('## ' + g.goalId + ' · ' + g.goalText + (g.complete ? '' : '（⚠ 本目标非全量）'));
  md.push('');
  md.push('- 关键词：' + g.keywords.join(' / '));
  md.push('- 候选：' + g.total + ' 条；全量：' + (g.complete ? '是（每个关键词 has_more=0）' : '否（见关键词核对表）'));
  md.push('');
  md.push('| 序号 | 命中关键词 | 标题 | 作者 | 评论 | 点赞 | 发布时间 | AI 预筛 | 链接 |');
  md.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of g.rows) {
    const t = String(r.desc || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, 70);
    md.push('| ' + r.i + ' | ' + r.kw + ' | ' + t + ' | ' + String(r.author || '').replace(/\|/g, '') + ' | ' + r.cmt + ' | ' + r.digg + ' | ' + r.ct + ' | ' + r.suggest + ' | [' + String(r.url).split('/').pop() + '](' + r.url + ') |');
  }
  md.push('');
}
fs.writeFileSync(path.join(OUT, '视频目录.md'), md.join('\n'), 'utf8');

console.log(JSON.stringify({ batch, goals: goals.map((g) => ({ goalId: g.goalId, goalText: g.goalText, total: g.total, complete: g.complete })), totalVideos: allRows.length, xlsx: path.join(OUT, '视频目录.xlsx'), md: path.join(OUT, '视频目录.md') }, null, 2));
