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
 *   8. 下一步：视频筛选待审 → 拒绝（不绕过闸门）
 *   9. 下一步：闸门已通过但自动推进没跑 → 点按钮开始；完成后停在评论复核；再点提示先审核
 *  10. 下一步：宿主重启导致落盘 running 显示「已中断」→ 续跑只抓没抓过的
 *  11. 下一步：Fn2 失败后重试成功
 *  12. 下一步：评论复核已通过、没有待抓 → 继续推进到当前可执行最后一步
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import * as S from '../lib/store.js';
import { approve } from '../lib/video-review.js';
import { buildFlowStatus } from '../lib/flow-status.js';
import { startAdvance, waitAdvance, flowRunState, ensureAdvance, pendingUrls, runFn2, manualAdvance } from '../lib/flow-runner.js';

const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-advance-'));
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(name, urls, sid) {
  const cwd = path.join(tmpRoot, name);
  const dir = path.join(S.outRoot(cwd, sid), '_state', 'reviews', 'fn1');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = '20261230120000.g1';
  const items = urls.map((u, i) => ({ i: i + 1, id: u.id, desc: '视频' + (i + 1), author: 'a', cmt: 10, tags: [], url: u.url, kw: 'kw', goalId: 'g1' }));
  fs.writeFileSync(path.join(dir, stamp + '.queue.json'), JSON.stringify({ point: 'fn1', stamp, total: items.length, items }));
  return { cwd, stamp };
}

/** 模拟 Fn2 的产出：一份分类快照 + 一份分类审核队列 */
function writeClassify(outDir, folder, awemeId, rows) {
  const dir = path.join(outDir, '_state', 'classify');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, folder + '.json'), JSON.stringify({
    folder, title: folder, author: 'a', awemeId, generatedAt: new Date().toISOString(),
    total: rows.length, actionable: rows.filter((r) => r.grade === 'S' || r.grade === 'A').length, low: 0,
    masterXlsx: folder + '-总评论-分类.xlsx', rows,
  }));
  const rdir = path.join(outDir, '_state', 'reviews', 'classify');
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
    const sid = 'session-advance-gate';
    const { cwd } = setup('gate', [U1], sid);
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
    const sid = 'session-advance-main';
    const { cwd } = setup('main', [U1, U2], sid);
    approve(S.outRoot(cwd, sid));
    let calls = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    const fake = async (c, s, urls, onProgress) => {
      calls.push(urls.slice());
      onProgress && onProgress({ total: urls.length, done: 0, current: 1 });
      writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]);
      onProgress && onProgress({ total: urls.length, done: 1, current: 2 });
      await gate;
      writeClassify(S.outRoot(c, s), 'v2', U2.id, [ROW2]);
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
    pendingUrls(cwd, sid).length === 0 ? ok('已抓过的视频不再重复抓（pendingUrls=0）') : bad('pendingUrls 没过滤已抓的：' + JSON.stringify(pendingUrls(cwd, sid)));

    // 再点一次通过审核：不重复抓
    approve(S.outRoot(cwd, sid));
    startAdvance(cwd, sid, { runFn2: fake });
    await waitAdvance(sid);
    calls.length === 1 ? ok('再次通过审核不会重复抓已抓过的视频（Fn2 只跑了 1 次）') : bad('重复推进了 Fn2：' + calls.length + ' 次');
    flowRunState(cwd, sid).status === 'waiting_review' ? ok('重复推进后仍停在评论复核') : bad('重复推进后状态不对：' + JSON.stringify(flowRunState(cwd, sid)));
  }

  // ── 3. 评论复核审核关 → 不在那里停 ──────────────────────────────────
  {
    const sid = 'session-advance-off';
    const { cwd } = setup('off', [U1], sid);
    approve(S.outRoot(cwd, sid));
    S.writeFlow(cwd, sid, { nodes: { classify: { enabled: false } } });
    startAdvance(cwd, sid, {
      runFn2: async (c, s) => { writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]); return { code: 0, ok: true, succeeded: 1, failed: 0 }; },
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
    const sid = 'session-advance-fail';
    const { cwd } = setup('fail', [U1], sid);
    approve(S.outRoot(cwd, sid));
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
    const sid = 'session-advance-partial';
    const { cwd } = setup('partial', [U1, U2], sid);
    approve(S.outRoot(cwd, sid));
    startAdvance(cwd, sid, {
      runFn2: async (c, s, urls) => { writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]); return { code: 1, ok: false, succeeded: 1, failed: 1 }; },
    });
    await waitAdvance(sid);
    const st = flowRunState(cwd, sid);
    st.status === 'waiting_review' && /Fn2 有 1 个视频失败/.test(st.message) ? ok('Fn2 部分失败：停在评论复核并说明失败数（' + st.message + '）') : bad('部分失败状态不对：' + JSON.stringify(st));
    pendingUrls(cwd, sid).length === 1 && pendingUrls(cwd, sid)[0] === U2.url ? ok('失败的视频留在待抓列表里（可再推进）') : bad('待抓列表不对：' + JSON.stringify(pendingUrls(cwd, sid)));
  }

  // ── 6. 轮询自愈：闸门已通过、推进还没开始过 ───────────────────────────
  {
    const sid = 'session-advance-heal';
    const { cwd } = setup('heal', [U1], sid);
    approve(S.outRoot(cwd, sid));
    let calls = 0;
    const fake = async (c, s) => { calls += 1; writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]); return { code: 0, ok: true, succeeded: 1, failed: 0 }; };
    ensureAdvance(cwd, sid, { runFn2: fake });
    await waitAdvance(sid);
    calls === 1 && flowRunState(cwd, sid).status === 'waiting_review'
      ? ok('闸门已通过但还没推进过：轮询 flow-status 时自动开始')
      : bad('轮询自愈没生效：' + JSON.stringify({ calls, st: flowRunState(cwd, sid) }));
  }

  // ── 7. runFn2：进度解析（阶段/细动作/日志/PID）+ 参数 ───────────────────
  {
    const sid = 'session-advance-parse';
    const { cwd } = setup('parse', [U1, U2], sid);
    const seen = [];
    const spawnArgs = [];
    const fakeSpawn = (cmd, argv) => {
      spawnArgs.push(argv.slice());
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.pid = 4242;
      setTimeout(() => {
        child.stderr.write('[douyin] 批次 20261230：2 条\n');
        child.stderr.write('[douyin] 第 1/2 条：' + U1.url + '\n');
        child.stderr.write('[douyin] 第 0 步：doctor.mjs\n');
        child.stderr.write('[douyin] 第 2 步：fetch.mjs\n');
        child.stderr.write('[douyin] 回复进度 10 / 100\n');
        child.stderr.write('[douyin] 第 4 步：classify.mjs\n');
        child.stderr.write('[douyin]   结果：ok  mode=full  新增=10  总数=10\n');
        child.stderr.write('[douyin] 第 2/2 条：' + U2.url + '\n');
        child.stderr.write('[douyin]   结果：ok  mode=full  新增=5  总数=5\n');
        child.stdout.end(JSON.stringify({ ok: true, total: 2, succeeded: 2, failed: 0, items: [] }));
        child.emit('close', 0);
      }, 5);
      return child;
    };
    const res = await runFn2(cwd, sid, [U1.url, U2.url], (p) => seen.push(p), fakeSpawn, { args: ['--headless'] });
    res.ok === true && res.succeeded === 2 && res.failed === 0 ? ok('runFn2 解析结果 JSON（成功 2 / 失败 0）') : bad('runFn2 结果不对：' + JSON.stringify(res));
    const items = seen.filter((p) => p.type === 'item');
    const stages = seen.filter((p) => p.type === 'stage');
    const details = seen.filter((p) => p.type === 'detail');
    const results = seen.filter((p) => p.type === 'result');
    items.length === 2 && items[0].index === 1 && items[0].total === 2 && items[0].id === U1.id && items[1].index === 2 && items[1].id === U2.id
      ? ok('runFn2 进度解析：第 1/2 条 → 第 2/2 条（带作品 ID）') : bad('runFn2 条目进度解析不对：' + JSON.stringify(items));
    stages.map((s) => s.stage).join(',') === 'doctor,fetch,classify'
      ? ok('runFn2 阶段解析：环境预检 → 抓取评论与用户资料 → 分类与评级') : bad('runFn2 阶段解析不对：' + JSON.stringify(stages));
    details.some((d) => d.detail === '抓取回复 10/100')
      ? ok('runFn2 细动作解析：抓取回复 10/100') : bad('runFn2 细动作解析不对：' + JSON.stringify(details));
    results.length === 2 && results.every((r) => r.ok === true)
      ? ok('runFn2 结果事件：两条都成功') : bad('runFn2 结果事件不对：' + JSON.stringify(results));
    seen.some((p) => p.type === 'spawn' && p.pid === 4242) && seen.filter((p) => p.type === 'log').length >= 6
      ? ok('runFn2 上报子进程 PID 与日志行') : bad('runFn2 缺 spawn/log 事件：' + JSON.stringify(seen.slice(0, 4)));
    spawnArgs[0] && spawnArgs[0].includes('--headless')
      ? ok('runFn2 把额外参数（--headless）传给 batch.mjs') : bad('runFn2 没把 --headless 传给 batch.mjs：' + JSON.stringify(spawnArgs[0]));
    const file = path.join(S.sessionDir(cwd, sid), 'flow', 'fn2-urls.txt');
    fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).length === 2
      ? ok('待抓链接写成 batch.mjs 的 --urls-file 输入') : bad('fn2-urls.txt 不对');
  }
  // ── 8. 下一步：视频筛选待审 → 拒绝 ────────────────────────────────
  {
    const sid = 'session-advance-manual-gate';
    const { cwd } = setup('manual-gate', [U1], sid);
    let calls = 0;
    const out = manualAdvance(cwd, sid, { runFn2: async () => { calls += 1; return { code: 0, ok: true, succeeded: 1, failed: 0 }; } });
    out.ok === false && out.code === 'video_gate' && /视频筛选/.test(out.error) && calls === 0 && flowRunState(cwd, sid).status === 'idle'
      ? ok('下一步：视频筛选待审 → 拒绝且不启动 Fn2（' + out.error + '）')
      : bad('视频筛选待审时下一步不对：' + JSON.stringify({ out, calls }));
  }

  // ── 9. 下一步：通过审核但自动推进没跑 → 点按钮开始 ────────────────
  {
    const sid = 'session-advance-manual-main';
    const { cwd } = setup('manual-main', [U1, U2], sid);
    approve(S.outRoot(cwd, sid));
    let calls = [];
    const fake = async (c, s, urls, onProgress) => {
      calls.push(urls.slice());
      onProgress && onProgress({ total: urls.length, done: 0, current: 1 });
      writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]);
      writeClassify(S.outRoot(c, s), 'v2', U2.id, [ROW2]);
      return { code: 0, ok: true, succeeded: urls.length, failed: 0 };
    };
    const out = manualAdvance(cwd, sid, { runFn2: fake });
    out.ok === true && out.run && out.run.status === 'running'
      ? ok('下一步：闸门已通过且有待抓视频 → 立即开始推进')
      : bad('下一步没有开始推进：' + JSON.stringify(out));
    const again = manualAdvance(cwd, sid, { runFn2: fake });
    again.ok === true && again.alreadyRunning === true && calls.length === 1
      ? ok('推进中再点「下一步」：不重复启动')
      : bad('推进中重复启动了：' + JSON.stringify(again));
    await waitAdvance(sid);
    const st = flowRunState(cwd, sid);
    st.status === 'waiting_review' && st.node === 'reviewComment' && calls.length === 1
      ? ok('手动推进跑完：停在评论复核（' + st.message + '）')
      : bad('手动推进跑完后状态不对：' + JSON.stringify({ st, calls: calls.length }));
    const blocked = manualAdvance(cwd, sid, { runFn2: fake });
    blocked.ok === false && blocked.code === 'waiting_review' && /评论复核/.test(blocked.error) && calls.length === 1
      ? ok('停在评论复核时再点「下一步」：提示先审核，不绕过闸门也不重复抓')
      : bad('评论复核待审时下一步不对：' + JSON.stringify(blocked));
  }

  // ── 10. 下一步：落盘 running（宿主重启中断）→ 续跑只抓没抓过的 ────
  {
    const sid = 'session-advance-manual-interrupt';
    const { cwd } = setup('manual-interrupt', [U1, U2], sid);
    approve(S.outRoot(cwd, sid));
    const dir = path.join(S.sessionDir(cwd, sid), 'flow');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({
      status: 'running', node: 'fetch', message: 'Fn2 抓评论并分类：1/2 个视频',
      startedAt: '2026-12-30T00:00:00Z', updatedAt: '2026-12-30T00:00:01Z', done: 1, total: 2,
    }));
    writeClassify(S.outRoot(cwd, sid), 'v1', U1.id, [ROW1]);
    const interrupted = flowRunState(cwd, sid);
    interrupted.status === 'error' && /中断/.test(interrupted.error)
      ? ok('宿主重启后：落盘的 running 显示为「已中断」')
      : bad('中断状态识别不对：' + JSON.stringify(interrupted));
    let urls = null;
    const out = manualAdvance(cwd, sid, {
      runFn2: async (c, s, u) => { urls = u.slice(); writeClassify(S.outRoot(c, s), 'v2', U2.id, [ROW2]); return { code: 0, ok: true, succeeded: 1, failed: 0 }; },
    });
    await waitAdvance(sid);
    out.ok === true && urls && urls.length === 1 && urls[0] === U2.url
      ? ok('下一步从断点续跑：只抓还没抓过的 1 个视频')
      : bad('续跑没有跳过已抓视频：' + JSON.stringify({ out, urls }));
    flowRunState(cwd, sid).status === 'waiting_review' ? ok('续跑完成后停在评论复核') : bad('续跑后状态不对：' + JSON.stringify(flowRunState(cwd, sid)));
  }

  // ── 11. 下一步：Fn2 失败后重试成功 ────────────────────────────────
  {
    const sid = 'session-advance-manual-retry';
    const { cwd } = setup('manual-retry', [U1], sid);
    approve(S.outRoot(cwd, sid));
    let n = 0;
    const fake = async (c, s) => {
      n += 1;
      if (n === 1) return { code: 2, ok: false, succeeded: 0, failed: 0, error: 'urls-file 不存在' };
      writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]);
      return { code: 0, ok: true, succeeded: 1, failed: 0 };
    };
    startAdvance(cwd, sid, { runFn2: fake });
    await waitAdvance(sid);
    flowRunState(cwd, sid).status === 'error' ? ok('Fn2 失败后状态为 error') : bad('第一次失败状态不对');
    const out = manualAdvance(cwd, sid, { runFn2: fake });
    await waitAdvance(sid);
    out.ok === true && n === 2 && flowRunState(cwd, sid).status === 'waiting_review'
      ? ok('失败后点「下一步」：重试成功并停在评论复核')
      : bad('失败后手动重试不对：' + JSON.stringify({ out, n, st: flowRunState(cwd, sid) }));
  }

  // ── 12. 下一步：评论复核已通过、没有待抓 → 继续推进到最后一步 ────
  {
    const sid = 'session-advance-manual-continue';
    const { cwd } = setup('manual-continue', [U1], sid);
    approve(S.outRoot(cwd, sid));
    startAdvance(cwd, sid, { runFn2: async (c, s) => { writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]); return { code: 0, ok: true, succeeded: 1, failed: 0 }; } });
    await waitAdvance(sid);
    const rdir = path.join(S.outRoot(cwd, sid), '_state', 'reviews', 'classify');
    const qfile = fs.readdirSync(rdir).find((f) => f.endsWith('.queue.json'));
    const stamp = qfile.replace(/\.queue\.json$/, '');
    const queue = JSON.parse(fs.readFileSync(path.join(rdir, qfile), 'utf8'));
    fs.writeFileSync(path.join(rdir, stamp + '.applied.json'), JSON.stringify({ reviewedBy: 'user', stats: { total: queue.total, reviewed: queue.total } }));
    const before = buildFlowStatus(cwd, sid, { runner: flowRunState(cwd, sid) });
    before.gates.classify.status === 'done' ? ok('评论复核通过后：classify 闸门 done') : bad('评论复核通过识别不对：' + JSON.stringify(before.gates.classify));
    const out = manualAdvance(cwd, sid, {});
    await waitAdvance(sid);
    const st = flowRunState(cwd, sid);
    out.ok === true && st.status === 'done' && /回复并同步/.test(st.message)
      ? ok('审核通过后点「下一步」：继续推进到当前可执行最后一步（' + st.message + '）')
      : bad('审核通过后下一步状态不对：' + JSON.stringify({ out, st }));
  }

  // ── 13. 实时进度：PID、当前视频、阶段、细动作、日志写入状态并落盘 ──
  {
    const sid = 'session-advance-progress';
    const { cwd } = setup('progress', [U1, U2], sid);
    approve(S.outRoot(cwd, sid));
    let release;
    const gate = new Promise((r) => { release = r; });
    const fake = async (c, s, urls, onProgress) => {
      onProgress({ type: 'spawn', pid: 7777 });
      onProgress({ type: 'item', index: 1, total: 2, url: U1.url, id: U1.id });
      onProgress({ type: 'stage', stage: 'fetch', stageLabel: '抓取评论与用户资料' });
      onProgress({ type: 'detail', detail: '抓取回复 10/100' });
      onProgress({ type: 'log', line: '[douyin] 回复进度 10 / 100' });
      await gate;
      writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]);
      writeClassify(S.outRoot(c, s), 'v2', U2.id, [ROW2]);
      return { code: 0, ok: true, succeeded: urls.length, failed: 0 };
    };
    startAdvance(cwd, sid, { runFn2: fake });
    await tick(); await tick();
    const st = flowRunState(cwd, sid);
    st.status === 'running' && st.current === 1 && st.currentId === U1.id && st.currentUrl === U1.url && st.pid === 7777
      && st.stageLabel === '抓取评论与用户资料' && st.detail === '抓取回复 10/100'
      && Array.isArray(st.logs) && st.logs.length >= 1 && st.logs[st.logs.length - 1].m === '回复进度 10 / 100'
      && /0\/2/.test(st.message) && /正在第 1 个/.test(st.message)
      ? ok('实时进度：当前第 1 个、PID、阶段、细动作、日志、进度 1/2')
      : bad('实时进度状态不对：' + JSON.stringify(st));
    await new Promise((r) => setTimeout(r, 380));
    const disk = JSON.parse(fs.readFileSync(path.join(S.sessionDir(cwd, sid), 'flow', 'run.json'), 'utf8'));
    disk.status === 'running' && disk.pid === 7777 && disk.currentId === U1.id && Array.isArray(disk.logs) && disk.logs.length >= 1
      ? ok('进度实时落盘 run.json（节流尾写：PID、当前视频、日志都在）')
      : bad('run.json 没有实时落盘进度：' + JSON.stringify(disk));
    release();
    await waitAdvance(sid);
    flowRunState(cwd, sid).status === 'waiting_review' ? ok('进度用例跑完后正常停在评论复核') : bad('进度用例收尾状态不对');
  }

  // ── 14. 中断原因：落盘 running 但进程已死 / 进程还活着 ──────────────
  {
    const sid = 'session-advance-interrupt-why';
    const { cwd } = setup('interrupt-why', [U1], sid);
    approve(S.outRoot(cwd, sid));
    const dir = path.join(S.sessionDir(cwd, sid), 'flow');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({
      status: 'running', node: 'fetch', pid: 999999, done: 3, total: 10, stageLabel: '抓取评论与用户资料',
      logs: [{ t: '10:00:00', m: '回复进度 5 / 10' }], updatedAt: new Date().toISOString(),
    }));
    const dead = flowRunState(cwd, sid);
    dead.status === 'error' && /中断/.test(dead.error) && /抓取进程已退出/.test(dead.error) && dead.stale === true && dead.alive === false
      && dead.done === 3 && dead.stageLabel === '抓取评论与用户资料'
      ? ok('落盘 running 但进程已死 → 中断，并说明是抓取进程退出（保留中断前的进度与阶段）')
      : bad('进程已死的中断识别不对：' + JSON.stringify(dead));
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({
      status: 'running', node: 'fetch', pid: process.pid, done: 1, total: 10, updatedAt: new Date().toISOString(),
    }));
    const alive = flowRunState(cwd, sid);
    alive.status === 'error' && alive.alive === true && /仍在后台运行/.test(alive.error)
      ? ok('落盘 running 且进程仍在 → 说明「原抓取进程仍在后台运行」')
      : bad('进程仍存活的中断识别不对：' + JSON.stringify(alive));
    const out = manualAdvance(cwd, sid, { runFn2: async () => ({ code: 0, ok: true, succeeded: 1, failed: 0 }) });
    out.ok === false && out.code === 'orphan_running' && /仍在后台运行/.test(out.error)
      ? ok('原抓取进程还在跑时点「下一步」：拒绝重复启动并说明原因')
      : bad('orphan_running 没拦住：' + JSON.stringify(out));
  }

  // ── 15. 后台浏览器：默认 --headless；登录态不可用时自动改用最小化窗口重试 ──
  {
    const sid = 'session-advance-bg';
    const { cwd } = setup('bg', [U1], sid);
    approve(S.outRoot(cwd, sid));
    const opts = [];
    let calls = 0;
    const fake = async (c, s, urls, onProgress, sp, o) => {
      calls += 1; opts.push(o || {});
      if (calls === 1) return { code: 2, ok: false, succeeded: 0, failed: 0, error: '后台无窗口模式下未检测到登录态：需要重新扫码登录' };
      writeClassify(S.outRoot(c, s), 'v1', U1.id, [ROW1]);
      return { code: 0, ok: true, succeeded: 1, failed: 0 };
    };
    startAdvance(cwd, sid, { runFn2: fake });
    await waitAdvance(sid);
    opts.length === 2 && JSON.stringify(opts[0].args) === JSON.stringify(['--headless']) && JSON.stringify(opts[1].args) === JSON.stringify(['--background'])
      ? ok('后台浏览器：先 --headless 无窗口运行；登录态不可用时自动改用 --background（屏幕外窗口）重试')
      : bad('后台浏览器参数/回退不对：' + JSON.stringify({ opts, calls }));
    flowRunState(cwd, sid).status === 'waiting_review' && calls === 2
      ? ok('后台模式回退后抓取成功，停在评论复核') : bad('回退后状态不对：' + JSON.stringify(flowRunState(cwd, sid)));
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-advance] 失败 ' + fails.length + ' 项' : '\n[selftest-advance] 全部通过');
process.exitCode = fails.length ? 1 : 0;
