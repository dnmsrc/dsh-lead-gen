#!/usr/bin/env node
/**
 * selftest-session-isolation.mjs — 会话隔离自测（不联网、不启动浏览器）。
 *
 * 验证的硬约束：
 *   1. 同一工作区下两个会话的产物根互不相同：<工作区>/.leadgen/sessions/<sid>/产出
 *   2. A 会话的找视频 / 审核队列 / 分类快照 / 线索池，B 会话一律看不到（流程状态、闸门、候选、评论、线索全为空）
 *   3. A 的审核通过 / 逐条审核只改变 A 的闸门与链接，B 不受影响
 *   4. 会话级环境变量各指各的库、审核配置、规则 profile（不共用）
 *   5. 迁移：旧共享 产出 显式迁移到指定会话后，只有该会话能读；目标已有数据时默认拒绝（不混杂）；--dry-run 不改动
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as S from '../lib/store.js';
import * as R from '../lib/run-store.js';
import { approve, decide } from '../lib/video-review.js';
import { buildFlowStatus, readGate } from '../lib/flow-status.js';
import { pendingUrls } from '../lib/flow-runner.js';
import { sessionEnv } from '../lib/session-env.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-session-isolation-'));
const A = 'session-iso-a';
const B = 'session-iso-b';
const stamp = '20261231150000.g1';

function seedFn1(cwd, sid) {
  const dir = path.join(S.outRoot(cwd, sid), '_state', 'reviews', 'fn1');
  fs.mkdirSync(dir, { recursive: true });
  const items = [
    { i: 1, id: '1000000000000000001', desc: '视频甲', url: 'https://www.douyin.com/video/1000000000000000001', kw: 'kw', goalId: 'g1' },
    { i: 2, id: '1000000000000000002', desc: '视频乙', url: 'https://www.douyin.com/video/1000000000000000002', kw: 'kw', goalId: 'g1' },
  ];
  fs.writeFileSync(path.join(dir, stamp + '.queue.json'), JSON.stringify({ point: 'fn1', stamp, goalId: 'g1', goalText: '目标A', total: items.length, items }));
  const findDir = path.join(S.outRoot(cwd, sid), '_state', 'find');
  fs.mkdirSync(findDir, { recursive: true });
  fs.writeFileSync(path.join(findDir, stamp + '.json'), JSON.stringify({
    goalId: 'g1', goalText: '目标A', total: 2, kept: 0, complete: true, createdAt: '2026-12-31T15:00:00+08:00',
    videos: [{ goalId: 'g1', id: '1000000000000000001', url: 'https://www.douyin.com/video/1000000000000000001', desc: '视频甲', author: 'a', cmt: 10, digg: 1, tags: [], kw: 'kw' }],
    keywordLog: [],
  }));
}

function seedClassify(cwd, sid, folder, awemeId) {
  const dir = path.join(S.outRoot(cwd, sid), '_state', 'classify');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, folder + '.json'), JSON.stringify({
    folder, title: folder, author: 'a', awemeId, generatedAt: new Date().toISOString(),
    total: 1, actionable: 1, low: 0, masterXlsx: folder + '-总评论-分类.xlsx',
    rows: [{ code: 'A', grade: 'S', uid: 'u-' + sid, nick: 'n-' + sid, text: '想转行', level: 1, like: 1, cid: 'c-' + sid, time: '', dy: '' }],
  }));
}

try {
  const cwd = path.join(tmp, 'ws');
  fs.mkdirSync(cwd, { recursive: true });

  // ── 1. 路径约定 ───────────────────────────────────────────────────────
  const outA = S.outRoot(cwd, A);
  const outB = S.outRoot(cwd, B);
  outA !== outB && outA.endsWith(path.join('.leadgen', 'sessions', A, '产出')) && outB.endsWith(path.join('.leadgen', 'sessions', B, '产出'))
    ? ok('两个会话的产物根互不相同：' + path.relative(cwd, outA) + ' | ' + path.relative(cwd, outB))
    : bad('产物根没有按会话区分：' + outA + ' / ' + outB);
  !outA.startsWith(path.join(cwd, '产出')) ? ok('会话产物根不在工作区共享 产出/ 下') : bad('产物根仍落在共享 产出/');

  // ── 2. 只给 A 写产物，B 必须完全看不到 ─────────────────────────────────
  seedFn1(cwd, A);
  // A 已经抓过另一条视频（作品 999…），所以 A 的队列里两条都还没抓
  seedClassify(cwd, A, 'folder-A', '1000000000000000999');
  S.ensureSession(cwd, A); S.ensureSession(cwd, B);
  const rA = R.syncSession(cwd, A);
  const viewB0 = R.buildRunView(outB);
  !viewB0.fn1 && viewB0.videos.length === 0 ? ok('B 会话看不到 A 的找视频产物与分类快照') : bad('B 看到了 A 的产物：' + JSON.stringify({ fn1: !!viewB0.fn1, videos: viewB0.videos.length }));
  R.readVideos(outB).length === 0 && R.readComments(outB).length === 0 ? ok('B 的 readVideos / readComments 为空') : bad('B 读到了 A 的视频/评论');
  S.readLeads(cwd, B).length === 0 ? ok('B 会话线索池为空（A 同步出 ' + rA.leads.count + ' 条）') : bad('B 会话线索池被 A 污染：' + S.readLeads(cwd, B).length);
  S.readLeads(cwd, A).length === 1 ? ok('A 会话线索池有 1 条（来自 A 自己的产物）') : bad('A 会话线索池不对');
  readGate(outB, 'fn1') === null && readGate(outA, 'fn1') && readGate(outA, 'fn1').total === 2
    ? ok('闸门按会话读：A 待审 2 条，B 没有队列') : bad('闸门串会话：' + JSON.stringify({ a: readGate(outA, 'fn1'), b: readGate(outB, 'fn1') }));
  const fB = buildFlowStatus(cwd, B, {});
  fB.nodes.find.status === 'idle' && fB.nodes.fetch.status === 'idle' && fB.nodes.candidates.status === 'idle'
    ? ok('B 的全流程状态：找视频/抓取/候选均为未开始') : bad('B 全流程看到了 A 的进度：' + JSON.stringify(fB.nodes));
  const fA = buildFlowStatus(cwd, A, {});
  fA.nodes.find.status === 'done' && fA.nodes.reviewVideo.status === 'pending' && fA.gates.video.total === 2
    ? ok('A 的全流程状态反映 A 自己的产物（候选 2 条、视频筛选待审）') : bad('A 全流程状态不对：' + JSON.stringify(fA.nodes));

  // ── 3. A 的审核只影响 A ────────────────────────────────────────────────
  pendingUrls(cwd, A).length === 0 && pendingUrls(cwd, B).length === 0 ? ok('审核通过前：A / B 都没有待抓链接') : bad('审核前就有待抓：' + JSON.stringify({ a: pendingUrls(cwd, A), b: pendingUrls(cwd, B) }));
  decide(outA, { stamp, i: 2, keep: false, why: '不符合' });
  approve(outA);
  pendingUrls(cwd, A).length === 1 && pendingUrls(cwd, B).length === 0
    ? ok('A 审核通过后：A 有 1 条待抓，B 仍为 0') : bad('审核串会话：' + JSON.stringify({ a: pendingUrls(cwd, A), b: pendingUrls(cwd, B) }));
  readGate(outA, 'fn1').passed === true && readGate(outB, 'fn1') === null
    ? ok('A 的闸门已通过，B 仍无队列') : bad('闸门通过状态串会话');
  const fA2 = buildFlowStatus(cwd, A, {});
  fA2.nodes.fetch.status === 'done' && fA2.nodes.reviewComment.status === 'idle'
    ? ok('A 通过视频筛选后：fetch 完成（来自 A 自己的分类快照）') : bad('A 审核后流程状态不对：' + JSON.stringify(fA2.nodes));

  // ── 4. 会话级环境变量各指各的 ────────────────────────────────────────────
  const envA = sessionEnv(cwd, A);
  const envB = sessionEnv(cwd, B);
  envA.LEADGEN_DATAHUB_DB !== envB.LEADGEN_DATAHUB_DB
    && envA.LEADGEN_DATAHUB_DB.endsWith(path.join(A, 'datahub', 'datahub.db'))
    && envA.LEADGEN_REVIEW_CONFIG !== envB.LEADGEN_REVIEW_CONFIG
    ? ok('会话环境变量：库路径与审核配置各指各的会话目录') : bad('会话环境变量串了：' + JSON.stringify({ a: envA, b: envB }));
  const rcA = S.reviewConfigFile(cwd, A);
  const rcB = S.reviewConfigFile(cwd, B);
  rcA !== rcB && fs.existsSync(rcA) && fs.existsSync(rcB)
    ? ok('每个会话首次准备时都拿到自己的一份 review.json') : bad('会话审核配置没有独立落盘');

  // ── 5. 迁移工具 ───────────────────────────────────────────────────────
  const mig = path.join(ROOT, 'scripts', 'migrate-legacy-output.mjs');
  const legacy = path.join(cwd, '产出');
  fs.mkdirSync(path.join(legacy, '_state', 'reviews', 'fn1'), { recursive: true });
  fs.writeFileSync(path.join(legacy, '_state', 'reviews', 'fn1', '20261230000000.g1.queue.json'), JSON.stringify({ point: 'fn1', stamp: '20261230000000.g1', total: 1, items: [{ i: 1, url: 'u1' }] }));
  const runMig = (argv) => {
    try { return { code: 0, out: execFileSync(process.execPath, [mig, '--workspace', cwd, ...argv], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
    catch (e) { return { code: e.status, out: String(e.stderr || '') + String(e.stdout || '') }; }
  };
  // 5a. 目标会话已有数据 → 拒绝
  const r1 = runMig(['--session', A]);
  r1.code !== 0 && /已有产出/.test(r1.out) && fs.existsSync(legacy) ? ok('目标会话已有产出：默认拒绝迁移（不混杂）') : bad('目标已有数据仍迁移了：' + JSON.stringify(r1).slice(0, 200));
  // 5b. dry-run 不改动
  const r2 = runMig(['--session', 'session-iso-c', '--dry-run']);
  r2.code === 0 && /dry-run/.test(r2.out) && fs.existsSync(legacy) && !fs.existsSync(S.outRoot(cwd, 'session-iso-c')) ? ok('dry-run 不产生任何改动') : bad('dry-run 改动了东西：' + JSON.stringify(r2).slice(0, 200));
  // 5c. 迁移到空会话 C
  const C = 'session-iso-c';
  const r3 = runMig(['--session', C]);
  let j3 = {};
  try { j3 = JSON.parse(r3.out); } catch (e) { j3 = {}; }
  r3.code === 0 && j3.ok && !fs.existsSync(legacy) && fs.existsSync(path.join(S.outRoot(cwd, C), '_state', 'reviews', 'fn1', '20261230000000.g1.queue.json'))
    ? ok('显式迁移到会话 C：旧 产出 消失，数据只在 C 的会话目录里') : bad('迁移结果不对：' + JSON.stringify(r3).slice(0, 300));
  readGate(S.outRoot(cwd, C), 'fn1') && readGate(S.outRoot(cwd, C), 'fn1').total === 1 && readGate(S.outRoot(cwd, A), 'fn1').total === 2
    ? ok('迁移后 C 有旧队列，A 仍只有自己的队列（不串）') : bad('迁移后数据串了');
  const migLog = S.readJson(path.join(S.sessionDir(cwd, C), 'migrations.json'), []);
  Array.isArray(migLog) && migLog.length === 1 ? ok('迁移记录写入会话（可追溯）') : bad('缺少迁移记录');
  // 5d. copy 模式：源目录保留（仅作对照），副本只进目标会话
  fs.mkdirSync(path.join(legacy, '_state', 'reviews', 'fn1'), { recursive: true });
  fs.writeFileSync(path.join(legacy, '_state', 'reviews', 'fn1', '20261230010000.g1.queue.json'), JSON.stringify({ point: 'fn1', stamp: '20261230010000.g1', total: 1, items: [{ i: 1, url: 'u2' }] }));
  const D = 'session-iso-d';
  const r4 = runMig(['--session', D, '--mode', 'copy']);
  r4.code === 0 && fs.existsSync(legacy)
    && fs.existsSync(path.join(S.outRoot(cwd, D), '_state', 'reviews', 'fn1', '20261230010000.g1.queue.json'))
    && !fs.existsSync(path.join(S.outRoot(cwd, A), '_state', 'reviews', 'fn1', '20261230010000.g1.queue.json'))
    ? ok('copy 模式迁移：副本只进指定会话，其它会话看不到') : bad('copy 模式迁移不对：' + JSON.stringify(r4).slice(0, 200));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-session-isolation] 失败 ' + fails.length + ' 项' : '\n[selftest-session-isolation] 全部通过');
process.exitCode = fails.length ? 1 : 0;
