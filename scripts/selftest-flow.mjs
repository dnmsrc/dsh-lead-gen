#!/usr/bin/env node
/**
 * selftest-flow.mjs — 全流程审核闸门的逻辑自测（不启动 dsh、不碰真实产出）。
 *
 * 覆盖：
 *   1. readGate：只有人给的完整结论才算通过；AI 的结论在人工闸门下不生效
 *   2. applyGateRules：闸门开着且待审 → 下游全部回到「还没经过」；关掉则不拦
 *   3. 技能的 review.mjs apply：manual 模式下拒绝 agent 结论
 *   4. 流程图资产：绕行线齐全且默认隐藏；候选清单不再写死「待你审核」；箭头方向是 你→视频筛选
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readGate, applyGateRules } from '../lib/flow-status.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-selftest-'));

try {
  // ── 1. readGate ────────────────────────────────────────────────────────
  const dir = path.join(tmp, '产出', '_state', 'reviews', 'fn1');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = '20260101000000';
  const write = (f, o) => fs.writeFileSync(path.join(dir, stamp + '.' + f + '.json'), JSON.stringify(o));
  write('queue', { point: 'fn1', stamp, total: 2, items: [{ i: 1, url: 'u1', desc: 'a' }, { i: 2, url: 'u2', desc: 'b' }] });
  write('applied', { point: 'fn1', stamp, reviewedBy: 'agent', stats: { total: 2, reviewed: 2, kept: 2 } });
  const agent = readGate(path.join(tmp, '产出'), 'fn1');
  agent && agent.passed === false && agent.pendingTotal === 2
    ? ok('AI 的结论不算人审过：闸门仍待审 ' + agent.pendingTotal + ' 条')
    : bad('AI 结论被误判为通过：' + JSON.stringify(agent));

  write('applied', { point: 'fn1', stamp, reviewedBy: 'agent', stats: { total: 2, reviewed: 1, kept: 1 } });
  const partial = readGate(path.join(tmp, '产出'), 'fn1');
  partial && partial.passed === false ? ok('只审了一半不算通过') : bad('只审一半却通过：' + JSON.stringify(partial));

  write('applied', { point: 'fn1', stamp, reviewedBy: 'user', stats: { total: 2, reviewed: 2, kept: 2 } });
  const human = readGate(path.join(tmp, '产出'), 'fn1');
  human && human.passed === true ? ok('人给出完整结论：闸门通过') : bad('人审完整结论未通过：' + JSON.stringify(human));

  // ── 2. applyGateRules ─────────────────────────────────────────────────
  const mkNodes = () => {
    const n = {};
    for (const id of ['find', 'candidates', 'fetch', 'xlsx', 'reviewVideo', 'reviewComment', 'leads', 'reviewTalk', 'reply', 'sent']) n[id] = { status: 'done', note: id };
    return n;
  };
  const gates = (over) => ({ video: { enabled: true, status: 'idle' }, classify: { enabled: true, status: 'idle' }, talk: { enabled: true, status: 'idle' }, ...over });

  const n1 = applyGateRules(mkNodes(), gates({ video: { enabled: true, status: 'pending' } }));
  ['fetch', 'xlsx', 'reviewComment', 'leads', 'reviewTalk', 'reply', 'sent'].every((id) => n1[id].status === 'idle')
    && n1.candidates.status === 'done' && n1.find.status === 'done'
    ? ok('视频闸门待审：下游 7 个节点全部回到「还没经过」，候选清单保留')
    : bad('视频闸门没拦住下游：' + JSON.stringify(n1));

  const n2 = applyGateRules(mkNodes(), gates({ video: { enabled: false, status: 'pending' } }));
  n2.fetch.status === 'done' ? ok('视频闸门关闭：不拦，下游照常推进') : bad('闸门关闭仍拦截：' + JSON.stringify(n2.fetch));

  const n3 = applyGateRules(mkNodes(), gates({ classify: { enabled: true, status: 'pending' } }));
  n3.xlsx.status === 'done' && n3.leads.status === 'idle' && n3.reply.status === 'idle'
    ? ok('评论闸门待审：分类 Excel 保留，线索池及之后回到「还没经过」')
    : bad('评论闸门拦截范围不对：' + JSON.stringify(n3));

  const n4 = applyGateRules(mkNodes(), gates({ talk: { enabled: true, status: 'pending' } }));
  n4.leads.status === 'done' && n4.reply.status === 'idle' && n4.sent.status === 'idle'
    ? ok('话术闸门待审：回复与回复记录回到「还没经过」')
    : bad('话术闸门拦截范围不对：' + JSON.stringify(n4));

  const n5 = applyGateRules(mkNodes(), gates({ video: { enabled: true, status: 'done' } }));
  n5.fetch.status === 'done' && n5.sent.status === 'done' ? ok('视频闸门已通过：下游照常推进') : bad('闸门已通过却仍拦截');

  // ── 3. review.mjs apply 的人工闸门 ────────────────────────────────────
  const cfg = path.join(tmp, 'review.manual.json');
  fs.writeFileSync(cfg, JSON.stringify({ fn1: { mode: 'manual', criteria: '', examples: [] }, classify: { mode: 'off' }, talk: { mode: 'off' }, learn: { auto: false, minSamples: 5 } }));
  const runApply = (by) => {
    fs.writeFileSync(path.join(dir, stamp + '.result.json'), JSON.stringify({ point: 'fn1', stamp, reviewedBy: by, items: [{ i: 1, keep: true, why: 'ok' }] }));
    try {
      const out = execFileSync(process.execPath, [path.join(ROOT, 'skills/douyin-comments/bin/review.mjs'), 'apply', '--point', 'fn1', '--stamp', stamp, '--out', tmp, '--config', cfg], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { code: 0, out };
    } catch (e) {
      return { code: e.status, out: String(e.stderr || '') + String(e.stdout || '') };
    }
  };
  const r1 = runApply('agent');
  r1.code !== 0 && /人工审核|不能代审/.test(r1.out) ? ok('manual 模式下 agent 结论被拒绝（exit ' + r1.code + '）') : bad('manual 模式下 agent 结论没被拒绝：' + JSON.stringify(r1).slice(0, 300));
  const r2 = runApply('user');
  r2.code === 0 ? ok('manual 模式下用户结论可以 apply') : bad('用户结论 apply 失败：' + JSON.stringify(r2).slice(0, 300));

  // ── 4. 流程图资产 ─────────────────────────────────────────────────────
  const svg = fs.readFileSync(path.join(ROOT, 'lib/flow-diagram.svg'), 'utf8');
  const missing = [];
  for (const gate of ['reviewVideo', 'reviewComment', 'reviewTalk']) {
    if (!svg.includes('data-bypass-for="' + gate + '"')) missing.push('缺绕行线 ' + gate);
    if (!svg.includes('data-bypass-label-for="' + gate + '"')) missing.push('缺绕行线标签 ' + gate);
  }
  missing.length ? bad('绕行线不全：' + missing.join('；')) : ok('三个闸门各有一条绕行线 + 标签');
  const hidden = (svg.match(/data-bypass-for="[^"]+"[^>]*style="display:none"/g) || []).length;
  hidden === 3 ? ok('绕行线默认隐藏（3 条）') : bad('绕行线默认应隐藏 3 条，实际 ' + hidden);

  const youEdge = svg.match(/<path[^>]*data-edge-from="you"[^>]*data-edge-to="reviewVideo"[^>]*>/);
  const backEdge = svg.match(/<path[^>]*data-edge-from="reviewVideo"[^>]*data-edge-to="you"[^>]*>/);
  youEdge && !backEdge ? ok('箭头方向：你 → 视频筛选（无反向边）') : bad('运营人与视频筛选的连线方向不对');

  const cand = svg.match(/<g id="node-candidates"[\s\S]*?<\/g>/);
  const candSub = cand && (cand[0].match(/data-node-sublabel="([^"]*)"/) || [])[1];
  candSub && !/待你审核/.test(candSub) ? ok('候选视频清单的静态文案不再是「待你审核」：' + candSub) : bad('候选视频清单仍写死待审核：' + candSub);

  const vbFull = svg.match(/data-vb-full="([^"]+)"/);
  const vbOff = svg.match(/data-vb-no-gates="([^"]+)"/);
  vbFull && vbOff && vbFull[1] !== vbOff[1] ? ok('画布提供全闸门 / 全关闭两套 viewBox：' + vbFull[1] + ' | ' + vbOff[1]) : bad('缺少 viewBox 配置');
  svg.includes('data-vb-full="0 0 1132 668"') ? ok('画布已裁掉底部空白（776 → 668）') : bad('画布高度不是 668：' + (vbFull && vbFull[1]));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-flow] 失败 ' + fails.length + ' 项' : '\n[selftest-flow] 全部通过');
process.exitCode = fails.length ? 1 : 0;
