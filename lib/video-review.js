/**
 * video-review.js — 「视频筛选」（Fn1 候选视频）的人工审核。
 *
 * 两个入口最终落到同一份审核产物上：
 *   · 抓取结果页逐条审核（默认通过；标记不通过必须写理由）
 *   · 全流程「视频筛选」节点的「通过审核」（整批确认：未标记不通过的按通过处理）
 *
 * 落盘沿用技能约定好的审核产物（<会话产出>/_state/reviews/fn1/，由调用方传入 outDir）：
 *   <stamp>.queue.json   候选清单（技能生成）
 *   <stamp>.human.json   人工逐条结论（只记人改过的条目）
 *   <stamp>.result.json  完整人工结论（通过审核时生成）
 *   <stamp>.applied.json 合并结果（流程闸门 readGate 读它判断是否通过）
 *   <stamp>.urls.txt     通过的链接（Fn2 抓评论读它）
 *   feedback.json        人工审核沉淀（按目标聚合不通过示例/理由、关键词通过率，下一轮 Fn1 读它）
 *
 * 状态默认通过：没有人工结论的候选按「通过」处理；只有明确标记「不通过」且写了理由的才被剔除。
 */
import fs from 'node:fs';
import path from 'node:path';
import * as S from './store.js';
import { applyResult, writeApplied } from '../skills/douyin-comments/lib/review.mjs';
import { writeFeedback } from '../skills/douyin-comments/lib/review-feedback.mjs';

const POINT = 'fn1';

function dirOf(outDir) {
  return path.join(outDir, '_state', 'reviews', POINT);
}

/** 人工结论变了就刷新 feedback.json（失败不影响审核本身） */
function refreshFeedback(outDir) {
  try { writeFeedback(path.join(outDir, '_state')); } catch (e) { /* 回流失败不阻塞审核 */ }
}

/** 批次号：多目标批次文件名为 <批次>.<目标ID>，单次运行为 <批次> */
function batchOf(stamp) {
  const s = String(stamp || '');
  const i = s.indexOf('.');
  return i < 0 ? s : s.slice(0, i);
}

/** 该审核点下所有待审队列的 stamp（升序） */
export function listStamps(outDir) {
  let files = [];
  try { files = fs.readdirSync(dirOf(outDir)); } catch (e) { return []; }
  return Array.from(new Set(files
    .filter((f) => f.endsWith('.queue.json'))
    .map((f) => f.replace(/\.queue\.json$/, '')))).sort();
}

/** 最新一批的 stamp（多目标时一批有多个） */
export function latestStamps(outDir) {
  const all = listStamps(outDir);
  if (!all.length) return [];
  const latest = batchOf(all[all.length - 1]);
  return all.filter((s) => batchOf(s) === latest);
}

function readQueue(outDir, stamp) {
  return S.readJson(path.join(dirOf(outDir), stamp + '.queue.json'), null);
}

/** 人工逐条结论：{ "<i>": { keep, why } }；没有结论的候选默认通过 */
export function readDecisions(outDir, stamp) {
  const j = S.readJson(path.join(dirOf(outDir), stamp + '.human.json'), null);
  return j && j.items && typeof j.items === 'object' ? j.items : {};
}

function writeDecisions(outDir, stamp, items) {
  return S.writeJson(path.join(dirOf(outDir), stamp + '.human.json'), {
    point: POINT, stamp, reviewedBy: 'user', updatedAt: new Date().toISOString(), items,
  });
}

/**
 * 按人工结论生成某个 stamp 的完整审核产物：
 * result.json（全部条目都有结论）+ applied.json（闸门读它）+ urls.txt（通过的链接）。
 */
function applyStamp(outDir, stamp, q, dec) {
  const items = q.items.map((it) => {
    const d = dec[String(it.i)];
    const keep = !(d && d.keep === false);
    return { i: Number(it.i), keep, why: keep ? '' : String((d && d.why) || '').trim() };
  });
  const result = { point: POINT, stamp, reviewedBy: 'user', updatedAt: new Date().toISOString(), items };
  const applied = applyResult(q, result);
  applied.point = POINT;
  applied.stamp = stamp;
  applied.reviewedBy = 'user';
  S.writeJson(path.join(dirOf(outDir), stamp + '.result.json'), result);
  writeApplied(path.join(outDir, '_state'), POINT, stamp, applied);
  fs.writeFileSync(path.join(dirOf(outDir), stamp + '.urls.txt'), applied.kept.map((x) => x.url).join('\n'), 'utf8');
  return applied;
}

/**
 * 逐条审核：keep=true 通过；keep=false 不通过（why 必填）。
 * 只写 human.json；闸门是否通过仍由全流程的「通过审核」决定。
 * 如果这一批已经「通过审核」过，再改某一条会同步刷新 applied / urls，保持两边一致。
 */
export function decide(outDir, body) {
  const b = body || {};
  const stamp = String(b.stamp || '');
  const i = Number(b.i);
  const keep = b.keep !== false && b.keep !== 'false';
  const why = String(b.why == null ? '' : b.why).trim();
  if (!stamp) throw new Error('缺少批次 stamp');
  if (!Number.isFinite(i)) throw new Error('缺少候选序号 i');
  const q = readQueue(outDir, stamp);
  if (!q) throw new Error('找不到待审核清单：' + stamp);
  if (!(q.items || []).some((x) => Number(x.i) === i)) throw new Error('候选序号不存在：' + i);
  if (!keep && !why) throw new Error('审核不通过时必须填写理由');
  const items = readDecisions(outDir, stamp);
  items[String(i)] = keep ? { keep: true, why: '' } : { keep: false, why };
  writeDecisions(outDir, stamp, items);
  let applied = null;
  if (fs.existsSync(path.join(dirOf(outDir), stamp + '.applied.json'))) applied = applyStamp(outDir, stamp, q, items);
  refreshFeedback(outDir);
  return { stamp, i, decision: items[String(i)], applied: applied ? applied.stats : null };
}

/**
 * 整批「通过审核」：给最新一批候选全部下结论（默认通过，不通过的剔除），
 * 写出 result.json / applied.json / urls.txt，闸门 readGate 随之通过。
 */
export function approve(outDir) {
  const stamps = latestStamps(outDir);
  if (!stamps.length) throw new Error('还没有待审核的候选视频');
  const out = [];
  for (const stamp of stamps) {
    const q = readQueue(outDir, stamp);
    if (!q || !Array.isArray(q.items) || !q.items.length) continue;
    const applied = applyStamp(outDir, stamp, q, readDecisions(outDir, stamp));
    out.push({ stamp, stats: applied.stats });
  }
  if (!out.length) throw new Error('还没有待审核的候选视频');
  refreshFeedback(outDir);
  return { stamps: out };
}

export default { listStamps, latestStamps, readDecisions, decide, approve };
