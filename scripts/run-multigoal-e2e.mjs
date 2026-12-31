/**
 * run-multigoal-e2e.mjs — 多目标 Fn1 真实端到端测试（会真实联网搜索抖音，串行低频，耗时十几分钟）。
 *
 * 2026-12-28 起：执行方式由并行改为「串行 + 拟人低频」（后台窗口会暂停懒加载导致结果被截断；
 * 并发搜索会触发限流）。每个关键词只有 has_more=0 才算全量，验证 2 会逐个打印是否到底。
 *
 * 步骤：
 *   1) 读本次会话目标（g1 土木 / g2 电气）
 *   2) 为每个目标各自总结一组筛选关键词（互不复用），写进 plans
 *   3) 调用 skills/douyin-comments/bin/find.mjs --plans-json ...（与 lead_gen_find 工具同一条链路）
 *   4) 把真实产物同步进会话（flow / leads）
 *   5) 输出验证项的数据：目标区分、关键词（含是否到底）、串行与隔离、待人工审核清单
 *
 * 用法：node scripts/run-multigoal-e2e.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as S from '../lib/store.js';
import * as R from '../lib/run-store.js';
import { buildFlowStatus } from '../lib/flow-status.js';
import { nodeBin } from '../skills/douyin-comments/lib/cli.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SID = process.env.DSH_SESSION_ID || 'session-ed095f83-9983-4182-b519-34b558b54255';

const goals = S.readGoals(ROOT, SID);
if (goals.length !== 2) throw new Error('本次应有 2 个目标，实际 ' + goals.length);
const g1 = goals[0];
const g2 = goals[1];

// ── 每个目标各自总结的关键词 + 审核判据（由 AI 按目标语义总结，互不复用）──────────
const PLANS = [
  {
    goalId: g1.id,
    goalText: g1.text,
    keywords: ['土木转行', '土木跑路', '工地不想干了'],
    criteria: '这个视频的评论区里，坐着的是不是我们想找的人：土木/建筑/施工/设计院/工程造价从业者或在读生，正在表达行业前景差、降薪、驻外、加班、看不到晋升，并在问路或想学一门技术、想转行。只是围观、玩梗、卖课招生、已经上岸的人，评论区里没有我们要的人。',
  },
  {
    goalId: g2.id,
    goalText: g2.text,
    keywords: ['电气转行', '电气自动化转行', '电气工程转行'],
    criteria: '这个视频的评论区里，坐着的是不是我们想找的人：电气/电力/自动化/电工/电网从业者或在读生，正在表达行业前景差、降薪、驻外、加班、看不到晋升，并在问路或想学一门技术、想转行。只是围观、玩梗、卖课招生、已经上岸的人，评论区里没有我们要的人。',
  },
];

const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
fs.mkdirSync(path.join(ROOT, '测试'), { recursive: true });
const args = [
  path.join(ROOT, 'skills', 'douyin-comments', 'bin', 'find.mjs'),
  '--plans-json', JSON.stringify(PLANS),
  '--out', S.sessionDir(ROOT, SID),
  '--stamp', stamp,
];

console.log('[e2e] 批次:', stamp);
console.log('[e2e] 目标与关键词:');
for (const p of PLANS) console.log('  ', p.goalId, p.goalText, '→', p.keywords.join(' / '));
console.log('[e2e] 启动 find.mjs ...');

const child = spawn(nodeBin(), args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let stdout = '';
let stderr = '';
child.stdout.on('data', (d) => { const s = String(d); stdout += s; process.stdout.write(s); });
child.stderr.on('data', (d) => { const s = String(d); stderr += s; process.stdout.write(s); });

const code = await new Promise((resolve) => child.on('close', (c) => resolve(c)));
console.log('[e2e] find.mjs 退出码:', code);

// 保存原始输出，便于复核
fs.mkdirSync(path.join(ROOT, '测试'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '测试', 'multigoal-e2e-' + stamp + '.log'), '[stdout]\n' + stdout + '\n[stderr]\n' + stderr, 'utf8');

if (code !== 0) {
  console.error('[e2e] find.mjs 失败，退出');
  process.exit(1);
}

// 同步进会话（flow / leads）
R.syncSession(ROOT, SID);
const OUT = S.outRoot(ROOT, SID);
const view = R.buildRunView(OUT);
const flow = buildFlowStatus(ROOT, SID, {});
const fn1 = view.fn1;

// ── 验证输出 ─────────────────────────────────────────────────────────────
console.log('\n===== 验证 1：不同目标的视频筛选与区分 =====');
if (!fn1) { console.log('没有 Fn1 产物'); process.exit(2); }
console.log('批次:', fn1.stamp, '| 并行:', fn1.parallel, '| 目标数:', fn1.runs.length, '| 全部到底:', fn1.complete);
for (const r of fn1.runs) {
  console.log('-', r.goalId, '|', r.goalText);
  console.log('   关键词:', r.keywords.join(' / '));
  console.log('   候选:', r.total, '条 | 审核队列:', r.review.total, '条 | 队列文件:', path.basename(r.review.queueFile || ''));
  console.log('   判据:', String(r.criteria || '').slice(0, 50) + '…');
  console.log('   Top5:');
  for (const c of (r.candidates || []).slice(0, 5)) console.log('     #' + c.i, '[' + c.kw + ']', '评论', c.cmt, '|', String(c.desc || '').replace(/\s+/g, ' ').slice(0, 60));
}

console.log('\n===== 验证 2：关键词质量（每个关键词抓到多少 / 去重后新增多少）=====');
for (const r of fn1.runs) {
  for (const k of r.keywordLog) {
    console.log('-', r.goalId, '|', k.kw, '| 抓到', k.got, '条 | 新增', k.fresh, '条 | 耗时', Math.round((k.ms || 0) / 1000) + 's', '| 是否到底:', k.complete ? '是(has_more=0)' : '否(' + (k.stopReason || '') + ')', k.err ? '| 失败: ' + k.err : '');
  }
}

console.log('\n===== 验证 3：串行与互不干扰（并行已关闭：后台窗口会暂停懒加载，并发搜索会触发限流）=====');
for (const r of fn1.runs) console.log('-', r.goalId, '开始', r.startedAt, '结束', r.finishedAt, '耗时', Math.round(r.durationMs / 1000) + 's');
const a = fn1.runs[0];
const b = fn1.runs[1];
if (a && b) {
  const overlap = new Date(Math.min(new Date(a.finishedAt), new Date(b.finishedAt))) - new Date(Math.max(new Date(a.startedAt), new Date(b.startedAt)));
  console.log('两目标时间窗重叠:', Math.round(overlap / 1000) + 's', overlap > 0 ? '→ 同时在跑' : '→ 没有重叠（串行）');
}
const ids = fn1.runs.map((r) => new Set((r.candidates || []).map((c) => c.id)));
if (ids.length === 2) {
  const inter = [...ids[0]].filter((x) => ids[1].has(x));
  console.log('两目标候选视频 id 交集:', inter.length, inter.length ? inter.join(',') : '(无交叉)');
}
// 每个目标的候选是否只带自己的 goalId
for (const r of fn1.runs) {
  const bad = (r.candidates || []).filter((c) => c.goalId !== r.goalId);
  console.log('-', r.goalId, '候选条数', (r.candidates || []).length, '| goalId 错配:', bad.length);
}
// 审核队列独立性
const qdir = path.join(OUT, '_state', 'reviews', 'fn1');
const qfiles = fs.readdirSync(qdir).filter((f) => f.endsWith('.queue.json')).sort();
console.log('审核队列文件:', qfiles.join(' , '));
for (const f of qfiles) {
  const q = JSON.parse(fs.readFileSync(path.join(qdir, f), 'utf8'));
  const gid = q.goalId || '';
  const wrong = (q.items || []).filter((it) => it.goalId !== gid).length;
  console.log('  ', f, '| goalId:', gid, '| 条目:', (q.items || []).length, '| 串目标条目:', wrong);
}

console.log('\n===== 验证 4：流程状态（人工闸门等待审核）=====');
console.log('reviewVideo:', JSON.stringify(flow.nodes.reviewVideo));
console.log('gates.video:', JSON.stringify(flow.gates.video));
console.log('find:', JSON.stringify(flow.nodes.find));
console.log('fetch:', JSON.stringify(flow.nodes.fetch));

console.log('\n[e2e] 产物目录:', path.join(OUT, '_state', 'find'));
for (const f of fs.readdirSync(path.join(OUT, '_state', 'find'))) console.log('  ', f);
