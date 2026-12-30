#!/usr/bin/env node
/**
 * selftest-advance.mjs — 「通过审核后自动推进下一个节点」的逻辑自测（不启动 dsh、不联网、不碰真实产出）。
 *
 * 覆盖：
 *   1. 视频筛选还没通过：不往下走，停在「等待你审核视频筛选」
 *   2. 通过审核 → 自动跑 Fn2（只抓还没抓过的通过链接）→ 抓取节点「进行中」→ 完成后同步线索池，
 *      停在「评论复核」闸门（审核开）
 *   3. 评论复核审核关 → 不在那里停，继续到流程可执行的最后一步
 *   4. Fn2 失败 → 抓取节点「出错」，不自动重试
 *   5. Fn2 部分失败 → 停在评论复核并说明失败数，剩余链接可再推进
 *   6. flow-status 轮询自愈：闸门已通过但还没推进过 → 自动开始
 *   7. runFn2 进度解析（batch.mjs 的 stderr 行）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import * as S from '../lib/store.js';
import { approve } from '../lib/video-review.js';
import { buildFlowStatus } from '../lib/flow-status.js';
import { startAdvance, waitAdvance, flowRunState, ensureAdvance, pendingUrls, runFn2 } from '../lib/flow-runner.js';

const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-advance-'));
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(name, urls) {
  const cwd = path.join(tmpRoot, name);
  const dir = path.join(cwd, '产出', '_state', 'reviews', 'fn1');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = '20261230120000.g1';
  const items = urls.map((u, i) => ({ i: i + 1, id: u.id, desc: '视频' + (i + 1), author: 'a', cmt: 10, tags: [], url: u.url, kw: 'kw', goalId: 'g1' }));
  fs.writeFileSync(path.join(dir, stamp + '.queue.json'), JSON.stringify({ point: 'fn1', stamp, total: items.length, items }));
  return { cwd, stamp };
}

/** 模拟 Fn2 的产出：一份分类快照 + 一份分类审核队列 */
function writeClassify(cwd, folder, awemeId, rows) {
  const dir = path.join(cwd, '产出', '_state', 'classify');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, folder + '.json'), JSON.stringify({
    folder, title: folder, author: 'a', awemeId, generatedAt: new Date().toISOString(),
    total: rows.length, actionable: rows.filter((r) => r.grade === 'S' || r.grade === 'A').length, low: 0,
    masterXlsx: folder + '-总评论-分类.xlsx', rows,
  }));
  const rdir = path.join(cwd, '产出', '_state', 'reviews', 'classify');
  fs.mkdirSync(rdir, { recursive: true });
  fs.writeFileSync(path.join(rdir, folder + '-20261230120000.queue.json'), JSON.stringify({
    point: 'classify', stamp: folder + '-20261230120000', total: rows.length,
    items: rows.map((r, i) => ({ i: i + 1, text: r.text, got: r.code })),
  }));
}

const U1 = { id: '1000000000000000001', url: 'https://www.douyin.com/video/1000000000000000001' };
const U2 = { id: '1000000000000000002', url: 'https://www.douyin.com/video/1000000000000000002' };
const ROW1 = { code: 'A', grade: 'S', uid: 'u1', nick: 'n1', text: '想转行学编程', level: 1, like: 1, cid: 'c1', time: '', dy: '' };
const ROW2 = { code: 'B', grade: 'B', uid: 'u2', nick: 'n2', text: '同感', level: 1, like: 1, cid: 'c2', time: '', dy: '' };

try {
  // ── 1. 视频筛选闸门待审：不推进 ───────────────────────────────────────
  {
    const { cwd } = setup('gate', [U1]);
    const sid = 'session-advance-gate';
    let called = 0;
    startAdvance(cwd, sid, { runFn2: async () => { called += 1; return { code: 0, ok: true, succeeded: 1, failed: 0 }; } });
    await waitAdvance(sid);
    const st = flowRunState(cwd, sid);
    st.status === 'waiting_review' && st.node === 'reviewVideo' && /视频筛选/.test(st.message) && called === 0
      ? ok('视频筛选待审：不往下走（' + st.message + '）')
      : bad('视频筛选待审却推进了：' + JSON.stringify(st));
  }

  // ── 2. 通过审核 → 自动跑 Fn2 → 停在评论复核 ───────────────────────────
  {
    const { cwd } = setup('main', [U1, U2]);
    const sid = 'session-advance-main';
    approve(cwd);
    let calls = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    const fake = async (c, s, urls, onProgress) => {
      calls.push(urls.slice());
      onProgress && onProgress({ total: urls.length, done: 0, current: 1 });
      writeClassify(c, 'v1', U1.id, [ROW1]);
      onProgress && onProgress({ total: urls.length, done: 1, current: 2 });
      await gate;
      writeClassify(c, 'v2', U2.id, [ROW2]);
      return { code: 0, ok: true, succeeded: urls.length, failed: 0 };
    };
    const started = startAdvance(cwd, sid, { runFn2: fake });
    started.status === 'running' ? ok('通过审核后立即开始推进（running）') : bad('startAdvance 初始状态不对：' + JSON.stringify(started));
    const t0 = Date.now();
    while (!calls.length && Date.now() - t0 < 2000) await tick();
    const mid = flowRunState(cwd, sid);
    const fs1 = buildFlowStatus(cwd, sid, { runner: mid });
    mid.status === 'running' && mid.node === 'fetch' && fs1.nodes.fetch.status === 'running' && /1\/2/.test(fs1.nodes.fetch.note)
      ? ok('抓评论进行中：节点 running，进度 ' + fs1.nodes.fetch.note)
      : bad('抓评论进行中状态不对：' + JSON.stringify({ mid, fetch: fs1.nodes.fetch }));
    fs1.nodes.reviewComment.status === 'idle' && fs1.gates.classify.status === 'idle'
      ? ok('抓取还没跑完：评论复核不提前显示「待你审核」') : bad('抓取中评论复核就显示待审了：' + JSON.stringify(fs1.nodes.reviewComment));
    release();
    await waitAdvance(sid);
    const fin = flowRunState(cwd, sid);
    fin.status === 'waiting_review' && fin.node === 'reviewComment' && /评论复核/.test(fin.message) && /等待你审核 2 条/.test(fin.message)
      ? ok('Fn2 跑完停在下一个审核节点：' + fin.message)
      : bad('跑完没有停在评论复核：' + JSON.stringify(fin));
    const fs2 = buildFlowStatus(cwd, sid, { runner: fin });
    fs2.nodes.fetch.status === 'done' && fs2.nodes.xlsx.status === 'done' && fs2.nodes.reviewComment.status === 'pending' && fs2.gates.classify.status === 'pending'
      ? ok('全流程状态：抓评论 done / 分类 Excel done / 评论复核 pending')
      : bad('跑完后的流程状态不对：' + JSON.stringify(fs2.nodes));
    fs2.run && fs2.run.status === 'waiting_review' && fs2.nodes.leads.status === 'idle'
      ? ok('跑完后线索池等下游仍被评论复核闸门拦着（等待审核）') : bad('下游闸门状态不对：' + JSON.stringify(fs2.nodes.leads));
    S.readLeads(cwd, sid).length === 1 ? ok('会话线索池已同步（S 级 1 人）') : bad('线索池没同步：' + JSON.stringify(S.readLeads(cwd, sid)));
    pendingUrls(cwd).length === 0 ? ok('已抓过的视频不再重复抓（pendingUrls=0）') : bad('pendingUrls 没过滤已抓的：' + JSON.stringify(pendingUrls(cwd)));

    // 再点一次通过审核：不重复抓
    approve(cwd);
    startAdvance(cwd, sid, { runFn2: fake });
    await waitAdvance(sid);
    calls.length === 1 ? ok('再次通过审核不会重复抓已抓过的视频（Fn2 只跑了 1 次）') : bad('重复推进了 Fn2：' + calls.length + ' 次');
    flowRunState(cwd, sid).status === 'waiting_review' ? ok('重复推进后仍停在评论复核') : bad('重复推进后状态不对：' + JSON.stringify(flowRunState(cwd, sid)));
  }

  // ── 3. 评论复核审核关 → 不在那里停 ──────────────────────────────────
  {
    const { cwd } = setup('off', [U1]);
    const sid = 'session-advance-off';
    approve(cwd);
    S.writeFlow(cwd, sid, { nodes: { classify: { enabled: false } } });
    startAdvance(cwd, sid, {
      runFn2: async (c) => { writeClassify(c, 'v1', U1.id, [ROW1]); return { code: 0, ok: true, succeeded: 1, failed: 0 }; },
    });
    await waitAdvance(sid);
    const st = flowRunState(cwd, sid);
    const fs3 = buildFlowStatus(cwd, sid, { runner: st });
    st.status === 'done' && /回复并同步/.test(st.message) && fs3.nodes.leads.status === 'done' && fs3.nodes.reviewComment.status === 'off'
      ? ok('评论复核审核关：不停，推进到可执行最后一步（' + st.message + '）')
      : bad('评论复核审核关时状态不对：' + JSON.stringify({ st, nodes: fs3.nodes }));
  }

  // ── 4. Fn2 失败 ───────────────────────────────────────────────────────
  {
    const { cwd } = setup('fail', [U1]);
    const sid = 'session-advance-fail';
    approve(cwd);
    let calls = 0;
    startAdvance(cwd, sid, { runFn2: async () => { calls += 1; return { code: 2, ok: false, succeeded: 0, failed: 0, error: 'urls-file 不存在' }; } });
    await waitAdvance(sid);
    const st = flowRunState(cwd, sid);
    const fs4 = buildFlowStatus(cwd, sid, { runner: st });
    st.status === 'error' && /Fn2 抓评论并分类失败/.test(st.message) && /urls-file 不存在/.test(st.message) && fs4.nodes.fetch.status === 'error'
      ? ok('Fn2 失败：抓取节点 error，错误信息带上原因')
      : bad('Fn2 失败状态不对：' + JSON.stringify({ st, fetch: fs4.nodes.fetch }));
    ensureAdvance(cwd, sid);
    await tick();
    calls === 1 ? ok('失败后轮询不会自动重试（等人点通过审核）') : bad('失败后被自动重试了：' + calls);
  }

  // ── 5. Fn2 部分失败 ───────────────────────────────────────────────────
  {
    const { cwd } = setup('partial', [U1, U2]);
    const sid = 'session-advance-partial';
    approve(cwd);
    startAdvance(cwd, sid, {
      runFn2: async (c, s, urls) => { writeClassify(c, 'v1', U1.id, [ROW1]); return { code: 1, ok: false, succeeded: 1, failed: 1 }; },
    });
    await waitAdvance(sid);
    const st = flowRunState(cwd, sid);
    st.status === 'waiting_review' && /Fn2 有 1 个视频失败/.test(st.message) ? ok('Fn2 部分失败：停在评论复核并说明失败数（' + st.message + '）') : bad('部分失败状态不对：' + JSON.stringify(st));
    pendingUrls(cwd).length === 1 && pendingUrls(cwd)[0] === U2.url ? ok('失败的视频留在待抓列表里（可再推进）') : bad('待抓列表不对：' + JSON.stringify(pendingUrls(cwd)));
  }

  // ── 6. 轮询自愈：闸门已通过、推进还没开始过 ───────────────────────────
  {
    const { cwd } = setup('heal', [U1]);
    const sid = 'session-advance-heal';
    approve(cwd);
    let calls = 0;
    const fake = async (c) => { calls += 1; writeClassify(c, 'v1', U1.id, [ROW1]); return { code: 0, ok: true, succeeded: 1, failed: 0 }; };
    ensureAdvance(cwd, sid, { runFn2: fake });
    await waitAdvance(sid);
    calls === 1 && flowRunState(cwd, sid).status === 'waiting_review'
      ? ok('闸门已通过但还没推进过：轮询 flow-status 时自动开始')
      : bad('轮询自愈没生效：' + JSON.stringify({ calls, st: flowRunState(cwd, sid) }));
  }

  // ── 7. runFn2：进度解析 + 参数 ────────────────────────────────────────
  {
    const { cwd } = setup('parse', [U1, U2]);
    const sid = 'session-advance-parse';
    const seen = [];
    const fakeSpawn = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.pid = 4242;
      setTimeout(() => {
        child.stderr.write('[douyin] 批次 20261230：2 条\n');
        child.stderr.write('[douyin] 第 1/2 条：' + U1.url + '\n');
        child.stderr.write('[douyin]   结果：ok  mode=full  新增=10  总数=10\n');
        child.stderr.write('[douyin] 第 2/2 条：' + U2.url + '\n');
        child.stderr.write('[douyin]   结果：ok  mode=full  新增=5  总数=5\n');
        child.stdout.end(JSON.stringify({ ok: true, total: 2, succeeded: 2, failed: 0, items: [] }));
        child.emit('close', 0);
      }, 5);
      return child;
    };
    const res = await runFn2(cwd, sid, [U1.url, U2.url], (p) => seen.push(p), fakeSpawn);
    res.ok === true && res.succeeded === 2 && res.failed === 0 ? ok('runFn2 解析结果 JSON（成功 2 / 失败 0）') : bad('runFn2 结果不对：' + JSON.stringify(res));
    seen.length === 2 && seen[0].total === 2 && seen[0].done === 0 && seen[1].done === 1
      ? ok('runFn2 进度解析：0/2 → 1/2') : bad('runFn2 进度解析不对：' + JSON.stringify(seen));
    const file = path.join(S.sessionDir(cwd, sid), 'flow', 'fn2-urls.txt');
    fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).length === 2
      ? ok('待抓链接写成 batch.mjs 的 --urls-file 输入') : bad('fn2-urls.txt 不对');
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-advance] 失败 ' + fails.length + ' 项' : '\n[selftest-advance] 全部通过');
process.exitCode = fails.length ? 1 : 0;
