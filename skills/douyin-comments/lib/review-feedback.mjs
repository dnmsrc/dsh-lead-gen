/**
 * review-feedback.mjs — 人工审核结论回流（Fn1 视频筛选）。
 *
 * 为什么存在：人工在「抓取结果」逐条审核时写下的「审核不通过的理由」，
 * 过去只用于本批次剔除与留档，下一轮找视频不会知道上一轮为什么被否掉。
 * 这里把人工结论沉淀成「按目标的筛选经验」：
 *   · 不通过示例（标题 + 理由）→ 下一轮 Fn1 审核队列的 examples（AI 预筛 prompt 自动带上）
 *   · 关键词通过 / 拒绝统计 → 下一轮换词时参考（lead_gen_review_feedback 工具读取）
 *
 * 产物：<stateDir>/reviews/fn1/feedback.json（工作区级，按目标聚合）
 * 只认人工结论：result.json 的 reviewedBy 必须是人；未整批通过时取 human.json 里已标记的条目。
 */
import fs from 'node:fs';
import path from 'node:path';

export const POINT = 'fn1';
const MAX_EXAMPLES = 8;
const MAX_KEYWORDS = 10;
const MAX_QUEUE_EXAMPLES = 20;
const NOT_HUMAN = new Set(['agent', 'ai', 'auto', 'assistant', 'llm', 'model', 'bot']);

function dirOf(stateDir) {
  return path.join(stateDir, 'reviews', POINT);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function isHuman(by) {
  const b = String(by || '').trim().toLowerCase();
  return !!b && !NOT_HUMAN.has(b);
}

/** 收集人工审核结论：优先 result.json（整批通过后完整），否则 human.json 里已标记的条目。 */
export function collectDecisions(stateDir) {
  const dir = dirOf(stateDir);
  let files = [];
  try { files = fs.readdirSync(dir); } catch (e) { return []; }
  const stamps = Array.from(new Set(files
    .filter((f) => f.endsWith('.queue.json'))
    .map((f) => f.replace(/\.queue\.json$/, '')))).sort();
  const out = [];
  for (const stamp of stamps) {
    const q = readJson(path.join(dir, stamp + '.queue.json'), null);
    if (!q || !Array.isArray(q.items)) continue;
    const result = readJson(path.join(dir, stamp + '.result.json'), null);
    const human = readJson(path.join(dir, stamp + '.human.json'), null);
    const decided = {};
    if (result && Array.isArray(result.items) && isHuman(result.reviewedBy)) {
      for (const it of result.items) decided[String(it.i)] = { keep: it.keep !== false, why: String(it.why || '').trim() };
    } else if (human && human.items && typeof human.items === 'object') {
      for (const k of Object.keys(human.items)) {
        const d = human.items[k];
        if (d) decided[String(k)] = { keep: d.keep !== false, why: String(d.why || '').trim() };
      }
    }
    const goalId = String(q.goalId || '');
    const goalText = String(q.goalText || '');
    const key = goalText || goalId || '_';
    for (const it of q.items) {
      const d = decided[String(it.i)];
      if (!d) continue;
      out.push({
        stamp, i: Number(it.i), key, goalId, goalText,
        desc: String(it.desc || ''),
        kw: String(it.kw || ''),
        tags: Array.isArray(it.tags) ? it.tags.map(String) : [],
        keep: d.keep,
        why: d.keep ? '' : d.why,
      });
    }
  }
  return out;
}

/**
 * 按目标聚合：每个目标给出 reviewed / dropped / examples（不通过示例，新→旧，标题去重）
 * / keywords（关键词通过、拒绝、拒绝率）。不跨目标混用。
 */
export function buildFeedback(stateDir) {
  const decisions = collectDecisions(stateDir);
  const goals = {};
  for (const d of decisions) {
    const g = goals[d.key] || (goals[d.key] = {
      goalKey: d.key, goalId: d.goalId, goalText: d.goalText,
      reviewed: 0, dropped: 0, examples: [], keywords: {},
    });
    g.reviewed += 1;
    if (!d.keep) {
      g.dropped += 1;
      if (d.why) g.examples.push({ desc: d.desc, why: d.why, kw: d.kw, tags: d.tags, stamp: d.stamp, i: d.i });
    }
    if (d.kw) {
      const k = g.keywords[d.kw] || (g.keywords[d.kw] = { kw: d.kw, keep: 0, drop: 0 });
      if (d.keep) k.keep += 1; else k.drop += 1;
    }
  }
  for (const key of Object.keys(goals)) {
    const g = goals[key];
    const seen = new Set();
    const ex = [];
    for (let i = g.examples.length - 1; i >= 0; i -= 1) {
      const e = g.examples[i];
      if (!e.desc || seen.has(e.desc)) continue;
      seen.add(e.desc);
      ex.push(e);
      if (ex.length >= MAX_EXAMPLES) break;
    }
    g.examples = ex;
    g.keywords = Object.values(g.keywords)
      .map((k) => ({ ...k, dropRate: Math.round((k.drop / Math.max(1, k.keep + k.drop)) * 100) / 100 }))
      .sort((a, b) => (b.drop - a.drop) || (b.dropRate - a.dropRate))
      .slice(0, MAX_KEYWORDS);
  }
  return {
    updatedAt: new Date().toISOString(),
    point: POINT,
    total: { decisions: decisions.length, dropped: decisions.filter((d) => !d.keep).length },
    goals,
  };
}

/** 生成并落盘 feedback.json；返回聚合结果 */
export function writeFeedback(stateDir) {
  const fb = buildFeedback(stateDir);
  const file = path.join(dirOf(stateDir), 'feedback.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(fb, null, 2) + '\n', 'utf8');
  return fb;
}

/** 读 feedback.json；没有就现算一份（不写盘） */
export function readFeedback(stateDir) {
  return readJson(path.join(dirOf(stateDir), 'feedback.json'), null) || buildFeedback(stateDir);
}

/** 按目标取沉淀：优先目标文本，其次目标 id；匹配不到返回空，不把别的目标的经验混进来。 */
export function feedbackFor(feedback, goal) {
  const g = goal || {};
  const list = Object.values((feedback && feedback.goals) || {});
  const text = String(g.goalText || '').trim();
  const id = String(g.goalId || '').trim();
  let hit = text ? list.find((x) => x.goalText === text) : null;
  if (!hit && id) hit = list.find((x) => x.goalId === id && (!x.goalText || x.goalText === text));
  return hit || { goalKey: '', goalId: '', goalText: '', reviewed: 0, dropped: 0, examples: [], keywords: [] };
}

/** 下一轮审核队列的 examples：配置里原有示例 + 人工不通过沉淀（keep:false）。 */
export function feedbackExamples(feedback, goal, existing, max) {
  const lim = Number(max) || MAX_QUEUE_EXAMPLES;
  const base = Array.isArray(existing) ? existing : [];
  const seen = new Set(base.map((e) => String((e && e.desc) || '')));
  const out = base.slice(0, lim);
  for (const e of feedbackFor(feedback, goal).examples) {
    if (out.length >= lim) break;
    if (!e.desc || seen.has(e.desc)) continue;
    seen.add(e.desc);
    out.push({ keep: false, desc: e.desc, why: e.why });
  }
  return out;
}

export default { collectDecisions, buildFeedback, writeFeedback, readFeedback, feedbackFor, feedbackExamples };
