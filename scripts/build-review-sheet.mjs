/**
 * build-review-sheet.mjs — 从最新一批 Fn1 产物生成「AI 预筛建议 + 人工审核清单」。
 *
 * 注意：AI 预筛只基于标题 / 标签 / 命中关键词（没有抓评论），结论只是建议，
 *       不写 applied、不让人工闸门通过；正式结论仍要人等人工审核后给。
 *
 * 产出：
 *   产出/人工审核清单.md
 *   产出/_state/reviews/fn1/<stamp>.<goalId>.ai-suggest.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
const batchFiles = files.filter((f) => f.startsWith(batch));

const RULES = {
  g1: {
    industry: /土木|工程|工地|施工|造价|设计院|建造师|建筑|中建|中铁|中交|路桥|监理|提桶|工程人/,
    intent: /转行|跑路|不想干|离职|裸辞|失业|辞职|出路|劝退|离开|提桶|混日子|烂在|转|跨行|就业|迷茫|何去何从|结束|真心话/,
  },
  g2: {
    industry: /电气|电工|自动化|PLC|plc|电网|电力|工控|机电|非标|国家电网|装配电工|硬件/,
    intent: /转行|跑路|不想干|离职|裸辞|失业|辞职|出路|劝退|离开|转岗|转型|入行|前景|就业|转|混日子|迷茫|零基础|学/,
  },
};

function judge(goalId, v) {
  const text = [v.desc || '', (v.tags || []).join(' ')].join(' ');
  const rule = RULES[goalId] || RULES.g1;
  const hasInd = rule.industry.test(text);
  const intentHits = (text.match(rule.intent) || []).length;
  // 电气：关键词「电气转行」方向是模糊的——大量结果是「别的行业转行进入电气/电工/PLC」，
  // 不是我们要的「电气从业者想转出」。这里把「转入电气」的标题判为不符合目标。
  const entering = /转行学|转行做|转行干|转行PLC|转行电气|转行自动化|转行电工|转行电力|入行|零基础.{0,8}转|想转行.{0,8}(电工|电气|自动化|PLC)|转行工厂维护电工|非电气.{0,10}转行|转行.{0,6}(自动化|电气工程师|装配电工)/.test(text);
  const leaving = /电气.{0,12}(转行|跑路|离职|辞职|劝退|不想干|转出)|不想再混|离开电气|电气人.{0,8}转行|转行.{0,6}新媒体/.test(text);
  const keep = hasInd && intentHits > 0 && !(goalId === 'g2' && entering && !leaving);
  let score = 0;
  if (hasInd) score += 2;
  score += Math.min(intentHits, 3);
  if (String(v.kw || '').includes('转行')) score += 1;
  if (String(v.desc || '').includes('转行')) score += 1;
  if (String(v.desc || '').includes('跑路')) score += 1;
  const why = keep
    ? (hasInd ? '标题/标签命中行业词' : '') + '；命中诉求词 ' + intentHits + ' 个（' + (text.match(rule.intent) || []).slice(0, 4).join('、') + '）；标题级判断，未看评论区'
    : (goalId === 'g2' && entering && !leaving)
      ? '方向为「转入电气/电工/PLC」（非电气人转出），不符合目标'
      : (hasInd ? '只有行业词，未看到转行/离职等诉求词' : '标题/标签未见行业词');
  return { keep, score, why };
}

const goals = [];
const sections = [];
for (const f of batchFiles) {
  const j = JSON.parse(fs.readFileSync(path.join(findDir, f), 'utf8'));
  const goalId = j.goalId || f.replace(/\.json$/, '');
  const videos = j.videos || [];
  const items = videos.map((v, idx) => {
    const r = judge(goalId, v);
    return { i: idx + 1, id: v.id, desc: v.desc, author: v.author, cmt: v.cmt, kw: v.kw, url: v.url, goalId, ...r };
  });
  const keep = items.filter((x) => x.keep).sort((a, b) => (b.score - a.score) || (b.cmt - a.cmt));
  const drop = items.filter((x) => !x.keep);
  const suggestFile = path.join(OUT, '_state', 'reviews', 'fn1', f.replace(/\.json$/, '.ai-suggest.json'));
  fs.writeFileSync(suggestFile, JSON.stringify({
    stamp: f.replace(/\.json$/, ''), goalId, goalText: j.goalText, reviewedBy: 'agent', note: 'AI 预筛建议（仅标题/标签/关键词），不是人工审核结论，未生效',
    items: items.map((x) => ({ i: x.i, keep: x.keep, score: x.score, why: x.why })),
  }, null, 2), 'utf8');
  goals.push({ goalId, goalText: j.goalText, keywords: j.keywords, total: videos.length, keep: keep.length, suggestFile });
  const lines = [];
  lines.push('## ' + goalId + ' · ' + j.goalText);
  lines.push('');
  lines.push('- 关键词：' + (j.keywords || []).join(' / '));
  lines.push('- 候选：' + videos.length + ' 条；AI 预筛建议保留：' + keep.length + ' 条；待定/建议丢弃：' + drop.length + ' 条');
  lines.push('- 说明：以下排序按「标题命中诉求词多少 → 评论数」，只用于缩小人工审核范围；请点链接进评论区确认。');
  lines.push('');
  lines.push('| 序号 | 标题（截断） | 作者 | 评论 | 命中关键词 | 链接 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const x of keep.slice(0, 15)) {
    const t = String(x.desc || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, 60);
    lines.push('| ' + x.i + ' | ' + t + ' | ' + String(x.author || '').replace(/\|/g, '') + ' | ' + x.cmt + ' | ' + x.kw + ' | [' + x.id + '](' + x.url + ') |');
  }
  lines.push('');
  sections.push(lines.join('\n'));
}
const md = [
  '# 多目标 Fn1 · 人工审核清单（' + batch + '）',
  '',
  '> AI 预筛只基于标题、标签、命中关键词，**没有抓评论**；保留/丢弃都只是建议，不是人工结论。',
  '> 人工审核：逐条点开视频，确认评论区里有没有目标行业、有转行想法的人。',
  '',
].join('\n') + '\n' + sections.join('\n') + '\n';
fs.writeFileSync(path.join(OUT, '人工审核清单.md'), md, 'utf8');
console.log(JSON.stringify({ batch, goals, sheet: path.join(OUT, '人工审核清单.md') }, null, 2));
