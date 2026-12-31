#!/usr/bin/env node
/**
 * selftest-multigoal.mjs — 多目标 Fn1 的自测（不联网、不起浏览器）。
 *
 * 2026-12-28：执行方式由「并行」改为「串行 + 低频节奏」（并行窗口会暂停懒加载导致结果被截断，
 * 短时间并发搜索也会触发平台限流）。覆盖：
 *   1. normalizePlans：每个目标一组关键词（plans），不串关键词
 *   2. 串行：两个目标的搜索依次进行（事件不交错），一个目标的关键词跑完才轮到下一个
 *   3. 隔离：候选池 / find 文件 / 审核队列 / 判据 全部按目标分开，视频只带自己的 goalId
 *   4. 失败隔离：一个目标失败不影响另一个目标；被限流/拦截后停止剩余关键词
 *   5. 全量标记：关键词 complete=true 才算全量；目标 complete 要求每个关键词都到底
 *   6. 节奏文件：search-pacing.json 记录上次搜索时间，跨运行生效
 *   7. run-store：buildRunView 按批次聚合多个目标，候选带 goalId / goalText
 *   8. 工具契约：lead_gen_find plans → --plans-json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runFind, normalizePlans } from '../skills/douyin-comments/lib/pipeline.mjs';
import { buildRunView } from '../lib/run-store.js';
import { buildFindArgs } from '../lib/tools.js';

const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const check = (cond, m) => (cond ? ok(m) : bad(m));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-multigoal-test-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假浏览器：不启动 Chrome，只满足 pipeline 的调用
function fakeSession() {
  const cdp = { send: async () => ({}), eval: async () => 'stub' };
  return {
    async open() { return { cdp }; },
    async close() {},
  };
}

const plans = [
  { goalId: 'g1', goalText: '找到土木行业有转行想法的人', keywords: ['土木转行', '土木跑路'], criteria: '土木判据' },
  { goalId: 'g2', goalText: '找到电气行业想要转行的人', keywords: ['电气转行', '电气劝退'], criteria: '电气判据' },
];

console.log('[selftest-multigoal] 多目标 Fn1（串行 + 低频节奏）');
try {
  // ── 1. normalizePlans ────────────────────────────────────────────────
  const norm = normalizePlans({ plans }, {});
  check(norm.length === 2 && norm[0].keywords.join() === '土木转行,土木跑路' && norm[1].keywords.join() === '电气转行,电气劝退', 'normalizePlans：每个目标保留自己的关键词，不混用');
  check(norm[0].criteria === '土木判据' && norm[1].criteria === '电气判据', 'normalizePlans：每个目标保留自己的审核判据');
  const legacy = normalizePlans({ goals: [{ id: 'g1', text: '旧目标' }], keywords: ['土木转行'] }, {});
  check(legacy.length === 1 && legacy[0].goalId === 'g1' && legacy[0].keywords[0] === '土木转行', '旧用法（goals + keywords）仍合成一次搜索');

  // ── 2. 串行 + 隔离 ───────────────────────────────────────────────────
  const events = [];
  const t0 = Date.now();
  const searchVideos = async (cdp, kw) => {
    events.push({ kw, type: 'start', t: Date.now() - t0 });
    await sleep(120);
    events.push({ kw, type: 'end', t: Date.now() - t0 });
    // 每个关键词返回 2 条该行业自己的视频
    const ind = kw.indexOf('土木') === 0 ? 'civil' : 'elec';
    return {
      videos: [
        { id: ind + '-' + kw + '-1', desc: kw + ' 视频1', ct: 0, cmt: 50, digg: 1, play: 1, share: 0, author: 'a', sec: '', fans: 0, tags: [], url: 'https://www.douyin.com/video/' + ind + '1' },
        { id: ind + '-' + kw + '-2', desc: kw + ' 视频2', ct: 0, cmt: 10, digg: 1, play: 1, share: 0, author: 'b', sec: '', fans: 0, tags: [], url: 'https://www.douyin.com/video/' + ind + '2' },
      ],
      log: [{ r: 0, fresh: 2, more: 0 }],
      complete: true, stopReason: 'bottom', more: 0,
    };
  };
  const r = await runFind({ out: tmp, plans, timing: { homeWait: 0, betweenMin: 0, betweenMax: 0 }, stamp: '20261228120000' }, {
    openSession: async () => ({ session: fakeSession() }),
    searchVideos,
  });
  const elapsed = Date.now() - t0;
  check(r.parallel === false && r.plans.length === 2, 'runFind：返回 2 个目标，parallel=false（串行）');
  // 串行证据：每个 end 之后才有下一个 start，事件严格不交错
  const starts = events.filter((e) => e.type === 'start').sort((a, b) => a.t - b.t);
  const ends = events.filter((e) => e.type === 'end').sort((a, b) => a.t - b.t);
  let interleaved = false;
  for (let i = 1; i < starts.length; i++) if (starts[i].t < ends[i - 1].t) interleaved = true;
  check(!interleaved && starts.length === 4 && ends.length === 4, '4 个关键词严格串行：上一个结束后才开始下一个');
  // 串行需要 ≥ 4×120 = 480ms
  check(elapsed >= 470, '串行耗时 ' + elapsed + 'ms ≥ 串行下限 480ms');
  check(r.plans[0].complete === true && r.plans[1].complete === true, '每个关键词 complete=true 时目标才算全量');
  check(r.plans[0].keywordLog.every((k) => k.complete === true), 'keywordLog 记录每个关键词的 complete');

  check(r.plans[0].total === 4 && r.plans[1].total === 4, '每个目标各自 4 条候选（2 关键词 × 2 条）');
  const f1 = JSON.parse(fs.readFileSync(r.plans[0].jsonFile, 'utf8'));
  const f2 = JSON.parse(fs.readFileSync(r.plans[1].jsonFile, 'utf8'));
  check(f1.goalId === 'g1' && f2.goalId === 'g2', 'find 文件按目标分开：' + path.basename(r.plans[0].jsonFile) + ' / ' + path.basename(r.plans[1].jsonFile));
  check(f1.videos.every((v) => v.goalId === 'g1' && /^土木/.test(v.kw)) && f2.videos.every((v) => v.goalId === 'g2' && /^电气/.test(v.kw)), '候选视频只带自己的 goalId 与关键词，互不串池');
  check(f1.videos.every((v) => v.id.indexOf('civil') === 0) && f2.videos.every((v) => v.id.indexOf('elec') === 0), '两个目标的视频集合没有交叉');

  const q1 = JSON.parse(fs.readFileSync(r.plans[0].review.queueFile, 'utf8'));
  const q2 = JSON.parse(fs.readFileSync(r.plans[1].review.queueFile, 'utf8'));
  check(q1.goalId === 'g1' && q2.goalId === 'g2' && q1.stamp !== q2.stamp, '审核队列按目标分开：' + q1.stamp + ' / ' + q2.stamp);
  check(q1.criteria === '土木判据' && q2.criteria === '电气判据', '每个目标的审核判据独立');
  check(q1.items.every((it) => it.goalId === 'g1') && q2.items.every((it) => it.goalId === 'g2'), '待审清单里的条目只属于自己目标');

  // ── 3. 失败隔离 ──────────────────────────────────────────────────────
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-multigoal-fail-'));
  try {
    const r2 = await runFind({ out: tmp2, plans, timing: { homeWait: 0, betweenMin: 0, betweenMax: 0, retryWait: 0 }, stamp: '20261228120001' }, {
      openSession: async () => ({ session: fakeSession() }),
      searchVideos: async (cdp, kw) => {
        if (/^土木/.test(kw)) throw new Error('模拟：该目标被滑块拦截');
        await sleep(30);
        return { videos: [{ id: 'e-' + kw, desc: kw, ct: 0, cmt: 5, digg: 0, play: 0, share: 0, author: 'x', sec: '', fans: 0, tags: [], url: 'u-' + kw }], log: [] };
      },
    });
    check(r2.plans[0].total === 0 && /滑块/.test(r2.plans[0].keywordLog[0].err), 'g1 失败：错误记在 g1 自己的 keywordLog');
    check(r2.plans[1].total === 2 && !r2.plans[1].err, 'g2 不受影响：照常产出 2 条候选');
    check(r2.plans[0].keywordLog.some((k) => k.skipped), '被拦截后跳过剩余关键词，不继续请求平台');
    check(fs.existsSync(path.join(tmp2, '产出', '_state', 'search-pacing.json')), '节奏文件落盘，跨运行生效');
    check(fs.existsSync(r2.plans[0].jsonFile) && fs.existsSync(r2.plans[1].jsonFile), '两个目标各自落盘，互不覆盖');
  } finally { fs.rmSync(tmp2, { recursive: true, force: true }); }

  // ── 4. run-store 聚合 ────────────────────────────────────────────────
  const view = buildRunView(path.join(tmp, '产出'));
  check(!!view.fn1 && view.fn1.runs.length === 2 && view.fn1.parallel === true, 'buildRunView：同一批次聚合 2 个目标（parallel）');
  check(view.fn1.total === 8 && view.fn1.candidates.length === 8, '汇总候选 8 条');
  check(view.fn1.runs.every((x) => x.goalId && x.goalText && x.keywords.length), '每个目标保留 goalId / goalText / 关键词');
  check(view.fn1.candidates.every((c) => c.goalId && c.goalText), '汇总后的候选带 goalId / goalText');
  const g1c = view.fn1.candidates.filter((c) => c.goalId === 'g1');
  const g2c = view.fn1.candidates.filter((c) => c.goalId === 'g2');
  check(g1c.length === 4 && g2c.length === 4 && g1c.every((c) => c.id.indexOf('civil') === 0) && g2c.every((c) => c.id.indexOf('elec') === 0), '界面层按目标区分候选，不混');

  // ── 5. 工具契约 ──────────────────────────────────────────────────────
  const argv = buildFindArgs({ plans: [{ goalId: 'g1', keywords: ['土木转行'], criteria: '土木判据' }] }, plans.map((p) => ({ id: p.goalId, text: p.goalText })));
  check(argv[0] === '--plans-json' && JSON.parse(argv[1])[0].goalId === 'g1' && JSON.parse(argv[1])[0].goalText === '找到土木行业有转行想法的人', 'buildFindArgs：plans → --plans-json（带目标文本）');
  check(!argv.includes('--keywords') && !argv.includes('--goals-json'), 'plans 模式下不再带旧的 --keywords / --goals-json');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-multigoal] 失败 ' + fails.length + ' 项' : '\n[selftest-multigoal] 全部通过');
process.exitCode = fails.length ? 1 : 0;
