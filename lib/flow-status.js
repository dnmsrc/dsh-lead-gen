/**
 * flow-status.js — 把会话里已有的真实数据折算成全流程图的节点状态。
 *
 * 不新增状态存储：状态完全由本会话的产物（<会话产出>/_state）、会话存储（goals / rules /
 * accounts / leads）和运行中的任务（登录、私信同步）推导。这样图上的颜色不会
 * 和"抓取结果"「线索池」这些页签的数据对不上。
 *
 * 状态语义（与 flow-diagram.svg 里的 data-state 一一对应）：
 *   entity  角色 / 实体（恒蓝，不是进度；只有「你」「AI 助手」两个）
 *   idle    还没经过（灰）
 *   done    已通过 / 已完成（绿）
 *   pending 待审批（黄）
 *   running 正在进行（橙）
 *   error   出错（红）
 *   off     审核闸门关闭（节点隐藏，流程直接走绕行线）
 *
 * 审核闸门（三个审批节点的开关，默认开）：
 *   开  → 流程停在该节点，状态 pending，文案「等待你审核 N 条」；下游一律 idle，
 *         直到有一份「人」给出的完整审核结论（applied.reviewedBy 不是 agent / ai）。
 *   关  → 节点隐藏、状态 off；AI 过一遍即可，下游按产物推进。
 */
import fs from 'node:fs';
import path from 'node:path';
import * as S from './store.js';
import * as R from './run-store.js';

export const FLOW_STATUSES = ['entity', 'idle', 'done', 'pending', 'running', 'error', 'off'];

/** 审核闸门：key 是 flow/state.json 里的节点 id，node 是图上节点，point 是审核产物目录 */
export const FLOW_GATES = [
  { key: 'video', node: 'reviewVideo', point: 'fn1' },
  { key: 'classify', node: 'reviewComment', point: 'classify' },
  { key: 'talk', node: 'reviewTalk', point: 'talk' },
];

/** 某个闸门没通过前，这些下游节点一律显示「还没经过」 */
const DOWNSTREAM = {
  video: ['fetch', 'xlsx', 'reviewComment', 'leads', 'reviewTalk', 'reply', 'sent'],
  classify: ['leads', 'reviewTalk', 'reply', 'sent'],
  talk: ['reply', 'sent'],
};

/**
 * 闸门规则（纯函数，便于单测）：闸门开着且没通过 → 下游一律「还没经过」，
 * 流程就停在这个审批节点上。闸门关掉则不拦（节点隐藏，AI 过一遍即可）。
 */
export function applyGateRules(nodes, gates) {
  for (const g of FLOW_GATES) {
    const gate = gates[g.key];
    if (!gate || !gate.enabled || gate.status !== 'pending') continue;
    for (const id of DOWNSTREAM[g.key]) {
      if (nodes[id]) nodes[id] = { status: 'idle', note: '' };
    }
  }
  return nodes;
}

/** 这些 reviewedBy 不算「人审过」：AI 代审不能让人工闸门通过 */
const NOT_HUMAN = new Set(['agent', 'ai', 'auto', 'assistant', 'llm', 'model', 'bot']);

function isHuman(applied) {
  const by = String((applied && applied.reviewedBy) || '').trim().toLowerCase();
  return !!by && !NOT_HUMAN.has(by);
}

/** 读一个审核点的全部队列与合并结果（队列与 applied 同名 stamp），按"还没审完的"汇总 */
export function readGate(outDir, point) {
  const dir = path.join(outDir, '_state', 'reviews', point);
  let files = [];
  try { files = fs.readdirSync(dir); } catch (e) { return null; }
  const allStamps = Array.from(new Set(files
    .filter((f) => f.endsWith('.queue.json'))
    .map((f) => f.replace(/\.queue\.json$/, '')))).sort();
  if (!allStamps.length) return null;
  // 只统计最新一批（与「抓取结果」页展示的批次一致）：多目标批次文件名为 <批次>.<目标ID>，
  // 旧批次已经不在页面上展示，不能一直把闸门卡在「待审核」。
  // 只对 fn1 生效：它的多目标批次文件名为 <批次>.<目标ID>；classify / talk 的 stamp 各不相同，不按批分组。
  let stamps = allStamps;
  if (point === 'fn1') {
    const batchOf = (s) => { const i = s.indexOf('.'); return i < 0 ? s : s.slice(0, i); };
    const latestBatch = batchOf(allStamps[allStamps.length - 1]);
    stamps = allStamps.filter((s) => batchOf(s) === latestBatch);
  }
  let total = 0;
  let reviewed = 0;
  let pendingTotal = 0;
  let pendingCount = 0;
  let passedCount = 0;
  for (const stamp of stamps) {
    const queue = S.readJson(path.join(dir, stamp + '.queue.json'), null);
    const applied = S.readJson(path.join(dir, stamp + '.applied.json'), null);
    const t = queue ? Number(queue.total) || 0 : 0;
    const rv = applied && applied.stats ? Number(applied.stats.reviewed) || 0 : 0;
    total += t;
    reviewed += rv;
    // 只有「人」给出完整结论才算通过；AI 的结论在人工闸门下不生效
    if (applied && t && rv >= t && isHuman(applied)) passedCount += 1;
    else { pendingCount += 1; pendingTotal += t; }
  }
  return {
    stamps,
    total,
    reviewed,
    pendingTotal,
    pendingCount,
    passedCount,
    passed: total > 0 && pendingCount === 0,
  };
}

export function buildFlowStatus(cwd, sid, runtime = {}) {
  const outDir = S.outRoot(cwd, sid);
  const view = R.buildRunView(outDir);
  const goals = S.readGoals(cwd, sid);
  const accounts = S.readAccounts(cwd, sid);
  const leads = S.readLeads(cwd, sid);
  const rulesIdx = S.readIndex(S.rulesDir(cwd, sid));
  const talkIdx = S.readIndex(S.talkDir(cwd, sid));
  const flow = S.readFlow(cwd, sid);
  const nodes = {};
  const set = (id, status, note) => { nodes[id] = { status, note: note || '' }; };

  // 角色与实体：恒蓝
  set('you', 'entity');
  set('agent', 'entity');

  const fn1 = view.fn1;
  const videos = view.videos || [];

  // ── 输入 ──────────────────────────────────────────────────────────────
  // 目标可以有多个；全流程图里的「目标录入」节点显示目标数量，点击可跳到目标页
  set('goal', goals.length ? 'done' : 'idle', goals.length ? goals.length + ' 个目标' : '');
  set('rules', rulesIdx.versions && rulesIdx.versions.length ? 'done' : 'idle',
    rulesIdx.versions && rulesIdx.versions.length ? 'v' + rulesIdx.current : '');
  set('talk', talkIdx.versions && talkIdx.versions.length ? 'done' : 'idle',
    talkIdx.versions && talkIdx.versions.length ? 'v' + talkIdx.current : '');

  // 登录态：内存里的登录任务优先，其次看有没有登录成功的账号
  const lg = runtime.login || {};
  if (lg.status === 'starting' || lg.status === 'waiting') set('login', 'running', lg.message || '');
  else if (lg.status === 'error') set('login', 'error', lg.error || lg.message || '');
  else if (accounts.length) set('login', 'done', accounts.length + ' 个账号');
  else set('login', 'idle');

  // ── 动作（程序真正去干活的那几步）────────────────────────────────────
  const fn1Runs = (fn1 && fn1.runs) || [];
  set('find', fn1 ? 'done' : 'idle', fn1 ? (fn1Runs.length > 1 ? fn1Runs.length + ' 个目标 · 候选 ' : '候选 ') + (fn1.total || 0) + ' 条' : '');
  set('fetch', videos.length ? 'done' : 'idle', videos.length ? videos.length + ' 个视频' : '');

  const im = runtime.im || {};
  if (im.status === 'starting' || im.status === 'syncing') set('reply', 'running', im.message || '');
  else if (im.status === 'error') set('reply', 'error', im.error || im.message || '');
  else if (im.status === 'done') set('reply', 'done', im.message || '');
  else set('reply', 'idle');

  // ── 输出 ──────────────────────────────────────────────────────────────
  set('candidates', fn1 && fn1.total ? 'done' : 'idle', fn1 && fn1.total ? (fn1Runs.length > 1 ? fn1Runs.length + ' 个目标 · ' : '') + fn1.total + ' 条' : '');
  set('xlsx', videos.some((v) => v.xlsx) ? 'done' : 'idle');
  set('leads', leads.length ? 'done' : 'idle', leads.length ? leads.length + ' 人' : '');
  set('sent', im.status === 'done' ? 'done' : 'idle');

  // ── 审批闸门 ──────────────────────────────────────────────────────────
  const gates = {};
  for (const g of FLOW_GATES) {
    const st = readGate(outDir, g.point);
    const enabled = !(flow.nodes && flow.nodes[g.key] && flow.nodes[g.key].enabled === false);
    gates[g.key] = {
      enabled,
      status: 'idle',
      total: st ? st.total : 0,
      reviewed: st ? st.reviewed : 0,
      pending: st ? st.pendingTotal : 0,
    };
    if (!enabled) { set(g.node, 'off', ''); continue; }
    if (!st || !st.total) { set(g.node, 'idle', ''); continue; }
    if (st.passed) { gates[g.key].status = 'done'; set(g.node, 'done', '已通过 ' + st.reviewed + '/' + st.total); }
    else { gates[g.key].status = 'pending'; set(g.node, 'pending', '等待你审核 ' + st.pendingTotal + ' 条'); }
  }

  // 闸门没通过 → 下游不许显示「已完成」：流程停在这里等审核
  applyGateRules(nodes, gates);

  // ── 自动推进（flow-runner）：通过审核后在后台把下一个节点跑完 ──────────
  // 正在跑 Fn2 时，抓取节点显示「进行中」；中途落盘的分类队列先不算「等你审核」，
  // 等这一轮跑完、停在闸门前再显示待审。
  const run = runtime.runner || null;
  if (run && run.status === 'running' && run.node === 'fetch') {
    set('fetch', 'running', run.message || 'Fn2 抓评论并分类中…');
    if (gates.classify && gates.classify.status === 'pending') {
      gates.classify.status = 'idle';
      set('reviewComment', 'idle', '');
    }
  } else if (run && run.status === 'error' && run.node === 'fetch') {
    set('fetch', 'error', run.message || run.error || 'Fn2 抓评论并分类失败');
  }

  return { nodes, gates, run: run || null, generatedAt: new Date().toISOString() };
}

export default { buildFlowStatus, readGate, applyGateRules, FLOW_STATUSES, FLOW_GATES };
