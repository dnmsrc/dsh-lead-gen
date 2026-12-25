/**
 * review.mjs — 审核闸门（AI 审核 / 人工审核，可开关）
 *
 * 为什么存在：2026-12-25 确认，纯规则在 A/B/C/D/E 上都有误判，
 * 根因不是规则引擎写得差，是「评论分类细则」起步样本太少、考虑的情形太少。
 * 所以前期把 AI 审核 + 人工审核做成开关，全量过一遍，用审核结论反哺规则；
 * 等细则稳定后把开关关掉，回到纯确定性规则。这不是长期形态，是补课。
 *
 * 两个审核点：
 *   fn1      候选视频 → 值不值得抓评论（反哺 Fn1 筛选规则）
 *   classify 评论分类 → 判得对不对（反哺分类细则）
 *
 * 产物：产出/_state/reviews/<point>/<stamp>.queue.json  ← 待审清单
 *       产出/_state/reviews/<point>/<stamp>.result.json ← 审核结论（agent/人写回）
 *       产出/_state/reviews/<point>/<stamp>.applied.json ← 合并后最终结果
 * 每一次审核都是可回看的训练样本，learn 从里面提规则建议。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, writeJson, PKG_DIR } from './cli.mjs';

const DEFAULT_CFG = {
  fn1: { mode: 'off', criteria: '', examples: [], minCmt: 0 },
  classify: { mode: 'off', criteria: '', examples: [] },
  learn: { auto: false, minSamples: 5 },
};

export const MODES = ['off', 'ai', 'manual', 'both'];

export function loadReviewConfig(file) {
  const f = file || path.join(PKG_DIR, 'profiles', 'review.json');
  let j = {};
  try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { j = {}; }
  const out = { ...DEFAULT_CFG, ...j };
  for (const k of ['fn1', 'classify']) out[k] = { ...DEFAULT_CFG[k], ...(j[k] || {}) };
  out.learn = { ...DEFAULT_CFG.learn, ...(j.learn || {}) };
  return out;
}

export function pointEnabled(cfg, point) {
  const m = (cfg && cfg[point] && cfg[point].mode) || 'off';
  return m !== 'off';
}

export function reviewsDir(stateDir, point) {
  return ensureDir(path.join(stateDir, 'reviews', point));
}

/** 生成待审清单。items 至少含 i / id / desc / why-able 的字段 */
export function buildQueue(stateDir, point, stamp, items, cfg) {
  const c = (cfg && cfg[point]) || {};
  const queue = {
    point,
    stamp,
    mode: c.mode || 'off',
    createdAt: new Date().toISOString(),
    criteria: c.criteria || '',
    examples: c.examples || [],
    total: items.length,
    items,
  };
  const f = path.join(reviewsDir(stateDir, point), stamp + '.queue.json');
  writeJson(f, queue);
  return { file: f, queue };
}

export function loadJsonFile(f) {
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

/**
 * 合并审核结论。result.items 形如 [{i, keep, score, why}]
 * 返回 { kept, dropped, stats }，未审核到的条目按 keep 处理（不丢数据）。
 */
export function applyResult(queue, result) {
  const byI = new Map();
  for (const r of result.items || []) byI.set(Number(r.i), r);
  const kept = [];
  const dropped = [];
  let reviewed = 0;
  for (const it of queue.items || []) {
    const r = byI.get(Number(it.i));
    if (!r) { kept.push({ ...it, reviewed: false }); continue; }
    reviewed++;
    const row = { ...it, keep: !!r.keep, score: Number(r.score) || 0, why: String(r.why || ''), reviewed: true };
    if (row.keep) kept.push(row); else dropped.push(row);
  }
  return {
    kept,
    dropped,
    stats: { total: (queue.items || []).length, reviewed, kept: kept.length, dropped: dropped.length, unreviewed: kept.filter((x) => !x.reviewed).length },
  };
}

/** 把合并结果落盘，并返回最终 url 列表 */
export function writeApplied(stateDir, point, stamp, applied) {
  const f = path.join(reviewsDir(stateDir, point), stamp + '.applied.json');
  writeJson(f, applied);
  return f;
}

/**
 * 从一次审核里提规则建议。只提建议，不直接改配置——
 * 直接改会让「规则为什么变成这样」失去可追溯性。
 */
/**
 * 从一次审核里提规则建议。
 *
 * 关键：不能按绝对次数排序。第一版就栽在这里——
 * drop 的 11 条里有 6 条带「土木工程」标签，绝对次数会把它推成排除规则，
 * 而它同时是 keep 里出现最多的标签。次数高只说明这个词泛用，不说明它有区分度。
 * 所以按「keep 率 - drop 率」的差（lift）排序，只在区分度显著时才给建议。
 */
export function learnFrom(queue, result, opts) {
  const o = opts || {};
  const minSamples = Number((o.cfg && o.cfg.learn && o.cfg.learn.minSamples) || 5);
  const byI = new Map();
  for (const r of result.items || []) byI.set(Number(r.i), r);
  const kT = {};
  const dT = {};
  const kW = {};
  const dW = {};
  const kA = {};
  const dA = {};
  let kn = 0;
  let dn = 0;
  const bump = (m, k) => { if (k) m[k] = (m[k] || 0) + 1; };
  for (const it of queue.items || []) {
    const r = byI.get(Number(it.i));
    if (!r) continue;
    const keep = !!r.keep;
    if (keep) kn++; else dn++;
    const tags = it.tags || [];
    const words = String(it.desc || '').split(/[\s#,.，。！!？?、]+/).filter((x) => x.length >= 2 && x.length <= 8);
    bump(keep ? kA : dA, String(it.author || '').trim());
    for (const t of tags) bump(keep ? kT : dT, t);
    for (const w of words) bump(keep ? kW : dW, w);
  }
  const K = Math.max(1, kn);
  const D = Math.max(1, dn);
  function diff(kMap, dMap) {
    const keys = new Set(Object.keys(kMap).concat(Object.keys(dMap)));
    const rows = [];
    for (const k of keys) {
      const kc = kMap[k] || 0;
      const dc = dMap[k] || 0;
      const kr = kc / K;
      const dr = dc / D;
      rows.push({ word: k, n: kc + dc, keepRate: Math.round(kr * 100) / 100, dropRate: Math.round(dr * 100) / 100, lift: Math.round((kr - dr) * 100) / 100 });
    }
    return rows;
  }
  const tags = diff(kT, dT);
  const words = diff(kW, dW);
  const authors = diff(kA, dA);
  const exclude = (rows) => rows.filter((x) => x.dropRate >= 0.3 && x.keepRate <= 0.1).sort((a, b) => a.lift - b.lift);
  const include = (rows) => rows.filter((x) => x.keepRate >= 0.3 && x.dropRate <= 0.1 && x.n >= 3).sort((a, b) => b.lift - a.lift);
  const suggest = {
    point: queue.point,
    stamp: queue.stamp,
    samples: kn + dn,
    keep: kn,
    drop: dn,
    excludeAuthors: exclude(authors),
    excludeTags: exclude(tags),
    excludeWords: exclude(words),
    includeTags: include(tags),
    includeWords: include(words),
    note: kn + dn < minSamples ? '样本不足 ' + minSamples + ' 条，建议先积累再改规则' : '',
    method: '按 keep 率-drop 率 排序，绝对次数只作为样本量参考',
  };
  return suggest;
}
