/**
 * run-store.js — Fn1 / Fn2 的真实产物 → 会话里能看的数据。
 *
 * 产物根是「会话自己的产出目录」（store.outRoot(cwd, sid) = <会话目录>/产出），
 * 不是工作区级共享的 产出/：不同会话绝不互相看到对方的找视频 / 审核 / 分类产物。
 *
 * Fn1（找视频）落在 <会话产出>/_state/find/<stamp>.json，
 *   审核清单 / 结论在 <会话产出>/_state/reviews/fn1/<stamp>.*.json|txt；
 * Fn2（抓评论 → 分类）由 classify.mjs 额外写一份机器可读快照
 *   <会话产出>/_state/classify/<视频目录名>.json。
 *
 * 这里只做「读 + 汇总 + 同步进会话」：流程节点状态和线索池都从真实产物推导，
 * 不编造数字。同步动作是幂等的，可反复调用。
 */
import fs from 'node:fs';
import path from 'node:path';
import * as S from './store.js';

const CATS = ['A', 'B', 'C', 'D', 'E'];
const GRADES = ['S', 'A', 'B', 'C', 'X'];

function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function listJson(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch (e) { return []; }
}

/** 20261227014212 → 2026-12-27T01:42:12+08:00（批次号是本地时间）；多目标批次形如 20261227014212.g1 */
function stampToIso(stamp) {
  const s = String(stamp || '');
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
  if (!m) return '';
  return m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + '+08:00';
}

/** 批次号：多目标文件名为 <批次>.<目标ID>，单次为 <批次> */
function batchOf(stamp) {
  const s = String(stamp || '');
  const i = s.indexOf('.');
  return i < 0 ? s : s.slice(0, i);
}

function emptyCounts(keys) {
  const o = {};
  for (const k of keys) o[k] = 0;
  return o;
}

/** 读一次 Fn1 的批次文件（不含审核结论） */
function readFind(outDir, stamp) {
  const file = path.join(outDir, '_state', 'find', stamp + '.json');
  const j = readJsonSafe(file, null);
  if (!j) return null;
  return {
    stamp,
    goalId: String(j.goalId || ''),
    goalText: String(j.goalText || j.idea || ''),
    criteria: String(j.criteria || ''),
    startedAt: String(j.startedAt || ''),
    finishedAt: String(j.finishedAt || ''),
    durationMs: Number(j.durationMs) || 0,
    err: String(j.err || ''),
    idea: String(j.idea || ''),
    goals: Array.isArray(j.goals) ? j.goals.map((g) => ({ id: String(g.id || ''), text: String(g.text || '') })) : [],
    keywords: Array.isArray(j.keywords) ? j.keywords : [],
    minCmt: Number(j.minCmt) || 0,
    total: Number(j.total) || 0,
    kept: Number(j.kept) || 0,
    complete: j.complete === true,
    createdAt: stampToIso(stamp),
    videos: Array.isArray(j.videos) ? j.videos.map((v) => ({
      goalId: String(v.goalId || j.goalId || ''),
      id: String(v.id || ''),
      url: String(v.url || ''),
      desc: String(v.desc || ''),
      author: String(v.author || ''),
      cmt: Number(v.cmt) || 0,
      digg: Number(v.digg) || 0,
      ct: Number(v.ct) || 0,
      fans: Number(v.fans) || 0,
      tags: Array.isArray(v.tags) ? v.tags : [],
      kw: String(v.kw || ''),
    })) : [],
    keywordLog: Array.isArray(j.keywordLog) ? j.keywordLog.map((k) => ({
      kw: k.kw || '', got: Number(k.got) || 0, fresh: Number(k.fresh) || 0, err: k.err || '', ms: Number(k.ms) || 0,
      attempts: Number(k.attempts) || 0, complete: k.complete === true, stopReason: String(k.stopReason || ''),
      rateLimited: !!k.rateLimited, skipped: !!k.skipped, more: k.more, rounds: Number(k.rounds) || 0,
    })) : [],
  };
}

/** 读一次 Fn1 的审核结论：清单 + 结论 + 通过的链接 */
function readReview(outDir, stamp) {
  const dir = path.join(outDir, '_state', 'reviews', 'fn1');
  const queue = readJsonSafe(path.join(dir, stamp + '.queue.json'), null);
  const applied = readJsonSafe(path.join(dir, stamp + '.applied.json'), null);
  let urls = [];
  try {
    urls = fs.readFileSync(path.join(dir, stamp + '.urls.txt'), 'utf8')
      .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch (e) { urls = []; }
  const stats = applied && applied.stats ? applied.stats : null;
  // 人工逐条结论（默认通过；不通过的带理由）——抓取结果页的「审核」按钮读写它
  const human = readJsonSafe(path.join(dir, stamp + '.human.json'), null);
  const decisions = human && human.items && typeof human.items === 'object' ? human.items : {};
  return {
    mode: queue && queue.mode ? String(queue.mode) : '',
    total: queue ? Number(queue.total) || 0 : 0,
    reviewed: stats ? Number(stats.reviewed) || 0 : 0,
    kept: urls.length,
    dropped: stats ? Number(stats.dropped) || 0 : 0,
    urls,
    decisions,
    // 候选级审核结论：i → {keep, why, score}
    verdicts: applied ? Object.fromEntries((applied.kept || []).concat(applied.dropped || []).map((x) => [Number(x.i), {
      keep: !!x.keep, why: String(x.why || ''), score: Number(x.score) || 0, reviewed: !!x.reviewed,
    }])) : {},
    hasQueue: !!queue,
    hasApplied: !!applied,
  };
}

/** 读 Fn2 的分类快照（每个视频一份） */
function readVideo(outDir, file) {
  const dir = path.join(outDir, '_state', 'classify');
  const j = readJsonSafe(path.join(dir, file), null);
  if (!j) return null;
  const rows = Array.isArray(j.rows) ? j.rows : [];
  const grades = emptyCounts(GRADES);
  const cats = emptyCounts(CATS);
  for (const r of rows) {
    if (GRADES.indexOf(r.grade) >= 0) grades[r.grade] += 1;
    if (CATS.indexOf(r.code) >= 0) cats[r.code] += 1;
  }
  const topLevel = rows.filter((r) => Number(r.level) === 1).length;
  return {
    folder: String(j.folder || file.replace(/\.json$/, '')),
    title: String(j.title || j.folder || ''),
    author: String(j.author || ''),
    awemeId: String(j.awemeId || ''),
    generatedAt: String(j.generatedAt || ''),
    fetchedAt: String(j.fetchedAt || ''),
    total: rows.length,
    topLevel,
    replies: rows.length - topLevel,
    categories: cats,
    grades,
    actionable: (Number(j.actionable) || 0) || (grades.S + grades.A),
    low: Number(j.low) || 0,
    xlsx: String(j.masterXlsx || ''),
    rows,
  };
}

export function readVideos(outDir) {
  const dir = path.join(outDir, '_state', 'classify');
  const out = [];
  for (const f of listJson(dir)) {
    const v = readVideo(outDir, f);
    if (v) out.push(v);
  }
  out.sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)));
  return out;
}

/** 汇总给 UI 的总览（不含评论明细） */
export function buildRunView(outDir) {
  const findDir = path.join(outDir, '_state', 'find');
  const stamps = listJson(findDir).map((f) => f.replace(/\.json$/, '')).sort();
  // 多目标：同一批次 <批次>.<目标ID> 归为一组，取最新一批；单次运行的旧文件（只有批次号）也兼容
  const latestBatch = stamps.length ? batchOf(stamps[stamps.length - 1]) : '';
  const batchStamps = latestBatch ? stamps.filter((s) => batchOf(s) === latestBatch) : [];
  const runs = batchStamps.map((stamp) => {
    const find = readFind(outDir, stamp);
    if (!find) return null;
    const review = readReview(outDir, stamp);
    return {
      stamp, goalId: find.goalId, goalText: find.goalText, idea: find.idea, goals: find.goals,
      keywords: find.keywords, criteria: find.criteria, minCmt: find.minCmt,
      startedAt: find.startedAt, finishedAt: find.finishedAt, durationMs: find.durationMs, err: find.err,
      total: find.total, kept: find.kept, complete: find.complete, createdAt: find.createdAt, keywordLog: find.keywordLog,
      candidates: find.videos.map((v, i) => ({ i: i + 1, ...v, verdict: review.verdicts[i + 1] || null, decision: review.decisions[i + 1] || null })),
      review,
    };
  }).filter(Boolean);
  const fn1 = runs.length ? {
    stamp: latestBatch, parallel: runs.length > 1,
    goals: runs.map((r) => ({ id: r.goalId, text: r.goalText })),
    keywords: Array.from(new Set(runs.flatMap((r) => r.keywords))),
    total: runs.reduce((s, r) => s + r.total, 0),
    kept: runs.reduce((s, r) => s + ((r.review && r.review.kept) || 0), 0),
    createdAt: runs[0].createdAt,
    complete: runs.every((r) => r.complete === true),
    runs,
    // 兼容旧读取方：候选按目标顺序拼在一起，每条带 goalId / goalText
    candidates: runs.flatMap((r) => r.candidates.map((c) => ({ ...c, goalId: r.goalId, goalText: r.goalText }))),
    review: {
      mode: runs[0].review.mode,
      total: runs.reduce((s, r) => s + r.review.total, 0),
      reviewed: runs.reduce((s, r) => s + r.review.reviewed, 0),
      kept: runs.reduce((s, r) => s + r.review.kept, 0),
      dropped: runs.reduce((s, r) => s + r.review.dropped, 0),
      hasQueue: runs.some((r) => r.review.hasQueue),
      hasApplied: runs.some((r) => r.review.hasApplied),
    },
  } : null;
  const videos = readVideos(outDir);
  const totals = {
    candidates: fn1 ? fn1.total : 0,
    kept: fn1 ? fn1.kept : 0,
    videos: videos.length,
    comments: videos.reduce((s, v) => s + v.total, 0),
    topLevel: videos.reduce((s, v) => s + v.topLevel, 0),
    replies: videos.reduce((s, v) => s + v.replies, 0),
    actionable: videos.reduce((s, v) => s + v.actionable, 0),
    grades: emptyCounts(GRADES),
    categories: emptyCounts(CATS),
  };
  for (const v of videos) {
    for (const k of GRADES) totals.grades[k] += v.grades[k];
    for (const k of CATS) totals.categories[k] += v.categories[k];
  }
  return {
    fn1,
    videos: videos.map((v) => ({
      folder: v.folder, title: v.title, author: v.author, awemeId: v.awemeId,
      generatedAt: v.generatedAt, fetchedAt: v.fetchedAt,
      total: v.total, topLevel: v.topLevel, replies: v.replies,
      categories: v.categories, grades: v.grades, actionable: v.actionable, low: v.low, xlsx: v.xlsx,
    })),
    totals,
  };
}

/** 评论明细（可按视频 / 评级 / 分类过滤），给 UI 的展开与线索池用 */
export function readComments(outDir, folder) {
  if (folder) {
    const v = readVideo(outDir, folder + '.json');
    return v ? v.rows : [];
  }
  const out = [];
  for (const v of readVideos(outDir)) {
    for (const r of v.rows) out.push({ ...r, folder: v.folder, videoTitle: v.title });
  }
  return out;
}

/** 从分类结果推导线索池：评级 S / A 的评论作者 */
function buildLeads(videos) {
  const byKey = new Map();
  const now = new Date().toISOString();
  for (const v of videos) {
    for (const r of v.rows) {
      const grade = String(r.grade || '');
      if (grade !== 'S' && grade !== 'A') continue;
      const uid = String(r.uid || r.sec || ('cid:' + (r.cid || r.no)));
      const hit = byKey.get(uid);
      const item = hit || {
        uid,
        nickname: String(r.nick || ''),
        verdict: grade,
        tags: [String(r.code || ''), String(r.name || '')].filter(Boolean),
        videos: [],
        updatedAt: now,
        createdAt: now,
      };
      if (!item.videos.some((x) => x.folder === v.folder)) {
        item.videos.push({ folder: v.folder, title: v.title, grade });
      }
      if (!item.text || grade === 'S') {
        item.text = String(r.text || '');
        item.like = Number(r.like) || 0;
        item.commentTime = String(r.time || '');
        item.commentId = String(r.cid || '');
        item.douyinId = String(r.dy || '');
      }
      if (grade === 'S') item.verdict = 'S';
      byKey.set(uid, item);
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const w = (x) => (x.verdict === 'S' ? 2 : 1);
    return (w(b) - w(a)) || String(b.commentTime).localeCompare(String(a.commentTime));
  });
}

/**
 * 把真实产物同步进会话：流程节点状态、目标、线索池。
 * 返回 { view, flow, leads }。
 */
export function syncSession(cwd, sid) {
  const outDir = S.outRoot(cwd, sid);
  const view = buildRunView(outDir);
  const videos = readVideos(outDir);
  const fn1 = view.fn1;
  const prev = S.readFlow(cwd, sid);
  const now = new Date().toISOString();
  const nodes = { ...prev.nodes };
  const setNode = (id, status, note) => {
    nodes[id] = { ...(nodes[id] || {}), status, note, updatedAt: now };
  };
  if (fn1) {
    setNode('video', 'done', 'Fn1：候选 ' + fn1.total + ' 条，审核保留 ' + ((fn1.review && fn1.review.kept) || 0) + ' 条');
  } else {
    setNode('video', 'idle', '');
  }
  if (videos.length) {
    setNode('classify', 'done', 'Fn2：' + videos.length + ' 个视频 · ' + view.totals.comments + ' 条评论 · 需跟进 ' + view.totals.actionable + ' 条');
  } else {
    setNode('classify', 'idle', '');
  }
  const flow = S.writeFlow(cwd, sid, { nodes });
  const leads = buildLeads(videos);
  S.writeLeads(cwd, sid, leads);
  // 目标由「本次目标」页统一管理；同步不再自动往目标里写内容
  return { view, flow, leads: { count: leads.length } };
}

export default { buildRunView, readVideos, readComments, syncSession };
