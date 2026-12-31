/**
 * flow-runner.js — 「通过审核」之后的自动推进（全流程的自动执行引擎）。
 *
 * 为什么放在 Host 进程：通过审核是页面上的一次点击，Host 是唯一一直在的执行者；
 * 让它在后台把下一个节点的任务直接跑完（不用人再去会话里喊 AI 一次），
 * 跑到下一个需要人审核的闸门就停下等结论。
 *
 * 现在的可执行节点：
 *   video 闸门通过 → fetch（Fn2 抓评论并分类：batch.mjs --urls-file，只抓还没抓过的通过链接）
 *   → syncSession（分类 Excel / 线索池按真实产物重算）
 *   → classify 闸门：开着且待审 → 停（waiting_review）；关着或已通过 → 继续
 *   → talk 闸门：同上
 *   → reply（Fn3 回复 + Fn4 同步）尚未接入自动执行 → done（停在这里并说明）
 *
 * 状态落盘：<会话>/flow/run.json（flow-status 读它显示「进行中」与进度）。
 * 进度不是只看「跑完几条」：batch 的每一步（预检/抓取/导出/分类/自检）、
 * 每一条抓取日志、当前第几个视频、进程 PID 与心跳都实时写进 run.json，
 * 前端据此显示进度条、当前阶段与实时日志，并在没有进程干活时标红说明原因。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as S from './store.js';
import * as R from './run-store.js';
import { buildFlowStatus } from './flow-status.js';
import { latestStamps } from './video-review.js';
import { nodeBin, PKG_DIR } from '../skills/douyin-comments/lib/cli.mjs';
import { sessionEnv } from './session-env.js';

/**
 * 会话级环境变量：数据中台库路径 + 代码目录 + 本会话审核配置，
 * 传给技能子进程（抓取/分类/资料 worker 共用）。
 */
export function datahubEnv(cwd, sid) {
  return sessionEnv(cwd, sid);
}

/** 资料抓取 worker：后台进程（detached），不阻塞流程；有 pending 任务才会干活 */
export function startProfileWorker(cwd, sid, spawnFn) {
  try {
    const env = datahubEnv(cwd, sid);
    if (!fs.existsSync(env.LEADGEN_DATAHUB_DB)) return { started: false, reason: 'no-db' };
    const child = (spawnFn || spawn)(nodeBin(), [
      path.join(PKG_DIR, 'bin', 'profiles.mjs'), '--out', S.sessionDir(cwd, sid), '--datahub-db', env.LEADGEN_DATAHUB_DB,
    ], {
      cwd, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ...env },
    });
    child.unref();
    return { started: true, pid: child.pid || 0 };
  } catch (e) {
    return { started: false, reason: String((e && e.message) || e) };
  }
}

/** sid -> { state, done } 正在跑（或刚跑完）的一次推进 */
const runs = new Map();

function stateFile(cwd, sid) {
  return path.join(S.sessionDir(cwd, sid), 'flow', 'run.json');
}

function idleState() {
  return {
    status: 'idle', node: '', message: '', startedAt: '', updatedAt: '', finishedAt: '', done: 0, total: 0, ok: 0, failed: 0, error: '',
    current: 0, currentUrl: '', currentId: '', stage: '', stageLabel: '', detail: '', lastLine: '', logs: [], pid: 0, heartbeatAt: '', lastResultOk: null,
  };
}

/** 进程是否还活着（用于识别「落盘还写着 running、但干活的进程已经没了」的中断） */
function pidAlive(pid) {
  const n = Number(pid) || 0;
  if (!n) return false;
  try { process.kill(n, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

/** 当前推进状态：内存优先，其次读落盘（宿主重启后落盘里还写着 running 的就是中断了） */
export function flowRunState(cwd, sid) {
  const r = runs.get(sid);
  if (r) return { ...r.state };
  const disk = S.readJson(stateFile(cwd, sid), null);
  if (!disk || typeof disk !== 'object') return idleState();
  if (disk.status === 'running') {
    const alive = pidAlive(disk.pid);
    const why = alive
      ? '宿主重启导致进度监听断开（原抓取进程 PID ' + disk.pid + ' 仍在后台运行，请等它结束后再点「下一步」）'
      : (disk.pid ? '抓取进程已退出（PID ' + disk.pid + '），可能是宿主重启、被系统终止或异常退出' : '宿主重启或进程退出');
    return {
      ...disk,
      status: 'error',
      error: '任务中断：' + why,
      message: '任务已中断：' + why + '。点「下一步」可续跑（已抓过的视频会跳过）',
      stale: true,
      alive: alive,
    };
  }
  return disk;
}

/** 最新一批审核通过的链接（各目标 urls.txt 合并去重）——只读本会话的产出 */
export function approvedUrls(cwd, sid) {
  const outDir = S.outRoot(cwd, sid);
  const out = [];
  const dir = path.join(outDir, '_state', 'reviews', 'fn1');
  for (const stamp of latestStamps(outDir)) {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, stamp + '.urls.txt'), 'utf8'); } catch (e) { text = ''; }
    for (const line of text.split(/\r?\n/)) {
      const u = line.trim();
      if (u) out.push(u);
    }
  }
  return Array.from(new Set(out));
}

/** 从链接里取作品 ID（https://www.douyin.com/video/<id> 或纯数字 ID） */
export function videoIdOf(url) {
  const s = String(url || '');
  const m = s.match(/\/(?:video|note)\/(\d{15,25})/) || s.match(/modal_id=(\d{15,25})/) || s.match(/^(\d{15,25})$/);
  return m ? m[1] : '';
}

/** 审核通过、但还没抓到分类快照的视频链接（已抓过的跳过 → 可重复推进、可续跑） */
export function pendingUrls(cwd, sid) {
  const outDir = S.outRoot(cwd, sid);
  const done = new Set(R.readVideos(outDir).map((v) => String(v.awemeId || '')).filter(Boolean));
  return approvedUrls(cwd, sid).filter((u) => {
    const id = videoIdOf(u);
    return !(id && done.has(id));
  });
}

function parseTail(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { /* 下面按最后一段再试 */ }
  const i = t.lastIndexOf('\n{');
  if (i >= 0) { try { return JSON.parse(t.slice(i + 1)); } catch (e) { return null; } }
  return null;
}

/**
 * 跑 Fn2 批处理：batch.mjs --urls-file <文件> --out <会话目录>（产出落 <会话目录>/产出，按会话隔离）。
 * 进度从 stderr 逐行读：第 i/N 条、第 k 步、单条内部日志、结果：ok|fail；结果 JSON 从 stdout 读。
 * 进度事件（onProgress）：
 *   { type:'spawn', pid }            子进程已启动
 *   { type:'item', index, total, url, id }   开始抓第 index 条
 *   { type:'stage', step, stage, stageLabel } 单条内的步骤（预检/抓取/导出/分类/自检）
 *   { type:'detail', detail }        单条内部的细动作（翻页、抓回复 i/N、抓资料 i/N…）
 *   { type:'log', line }             一行原始日志
 *   { type:'result', ok }            一条跑完（成功/失败）
 *   { type:'heartbeat' }             定时心跳（证明进程还活着）
 */
const STAGE_LABEL = {
  'doctor.mjs': ['doctor', '环境预检'],
  'fetch.mjs': ['fetch', '抓取评论与用户资料'],
  'export.mjs': ['export', '导出评论表格'],
  'classify.mjs': ['classify', '分类与评级'],
  'verify.mjs': ['verify', '产物自检'],
};

const HEARTBEAT_MS = 15000;
const LOG_KEEP = 80;

/** 单条抓取内部日志 → 一句人话的当前动作（进度面板的「当前阶段」） */
export function detailOf(line) {
  const s = String(line || '').replace(/^\[douyin\]\s*/, '').trim();
  let m;
  if ((m = s.match(/作品ID[:：]\s*(\d+)/))) return '解析视频（' + m[1] + '）';
  if (/调试端口/.test(s)) return s.indexOf('复用') >= 0 ? '复用后台浏览器' : '启动后台浏览器';
  if (/^浏览器[:：]/.test(s)) return '启动后台浏览器';
  if (/登录状态|登录成功|等待扫码/.test(s)) return s.slice(0, 120);
  if (/^作品[:：]/.test(s)) return '读取视频信息';
  if (/一级评论翻页完成/.test(s)) return s;
  if (/需要抓回复/.test(s)) return s;
  if ((m = s.match(/回复进度\s+(\d+)\s*\/\s*(\d+)/))) return '抓取回复 ' + m[1] + '/' + m[2];
  if (/抓取用户公开资料/.test(s)) return s;
  if ((m = s.match(/用户资料进度\s+(\d+)\s*\/\s*(\d+)/))) return '抓取用户资料 ' + m[1] + '/' + m[2];
  if (/资料成功/.test(s)) return s;
  if (/一级评论[:：]/.test(s)) return '整理评论数据';
  if (/等待\s+\d+s/.test(s)) return s;
  if (/环境预检未通过/.test(s)) return s;
  if (/批次\s+\d+/.test(s)) return '批次已启动';
  if (/完成$/.test(s)) return '单条处理完成';
  return '';
}

export function runFn2(cwd, sid, urls, onProgress, spawnFn, opts) {
  const dir = S.ensureDir(path.join(S.sessionDir(cwd, sid), 'flow'));
  const file = path.join(dir, 'fn2-urls.txt');
  fs.writeFileSync(file, urls.join('\n') + '\n', 'utf8');
  const script = path.join(PKG_DIR, 'bin', 'batch.mjs');
  const extraArgs = Array.isArray(opts && opts.args) ? opts.args : [];
  return new Promise((resolve) => {
    let child;
    try {
      child = (spawnFn || spawn)(nodeBin(), [script, '--urls-file', file, '--out', S.sessionDir(cwd, sid), ...extraArgs], {
        cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...datahubEnv(cwd, sid) },
      });
    } catch (e) {
      resolve({ code: -1, ok: false, error: String((e && e.message) || e) });
      return;
    }
    const emit = (p) => { try { onProgress && onProgress(p); } catch (e) { /* 进度回调失败不影响抓取 */ } };
    let out = '';
    let err = '';
    let buf = '';
    let succeeded = 0;
    let failed = 0;
    const hb = setInterval(() => emit({ type: 'heartbeat' }), HEARTBEAT_MS);
    hb.unref && hb.unref();
    emit({ type: 'spawn', pid: child.pid || 0 });
    const handleLine = (raw) => {
      const line = String(raw).trim();
      if (!line) return;
      emit({ type: 'log', line });
      let m;
      if ((m = line.match(/第\s*(\d+)\/(\d+)\s*条[：:]\s*(.+)$/))) {
        emit({ type: 'item', index: Number(m[1]), total: Number(m[2]), url: m[3].trim(), id: videoIdOf(m[3]) });
        return;
      }
      if ((m = line.match(/第\s*(\d+)\s*步[：:]\s*([\w.-]+)/))) {
        const st = STAGE_LABEL[m[2]] || ['', '处理中'];
        emit({ type: 'stage', step: Number(m[1]), stage: st[0], stageLabel: st[1] });
        return;
      }
      if (/结果：(ok|fail)/.test(line)) { emit({ type: 'result', ok: /结果：ok/.test(line) }); return; }
      const detail = detailOf(line);
      if (detail) emit({ type: 'detail', detail });
    };
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => {
      err += String(d);
      if (err.length > 8000) err = err.slice(-4000);
      buf += String(d);
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        const r = line.match(/结果：(ok|fail)/);
        if (r) { if (r[1] === 'ok') succeeded += 1; else failed += 1; }
        handleLine(line);
      }
    });
    child.on('error', (e) => {
      clearInterval(hb);
      resolve({ code: -1, ok: false, error: String((e && e.message) || e), stderrTail: err.slice(-300) });
    });
    child.on('close', (code) => {
      clearInterval(hb);
      if (buf.trim()) handleLine(buf);
      const json = parseTail(out);
      const ok = code === 0;
      resolve({
        code,
        ok,
        json,
        error: json && json.error ? String(json.error) : '',
        succeeded: json ? Number(json.succeeded) || 0 : succeeded,
        failed: json ? Number(json.failed) || 0 : failed,
        stderrTail: err.split(/\r?\n/).filter(Boolean).slice(-6).join('\n'),
      });
    });
  });
}

/** 下一个「开着且待审」的闸门（按流程顺序）；没有就返回 null */
function firstBlockingGate(flow) {
  const g = (flow && flow.gates) || {};
  for (const [key, node, label] of [['classify', 'reviewComment', '评论复核'], ['talk', 'reviewTalk', '话术审核']]) {
    const gate = g[key];
    if (!gate || gate.enabled === false || gate.status !== 'pending') continue;
    return { node, label, pending: Number(gate.pending) || 0 };
  }
  return null;
}

async function advanceLoop(cwd, sid, r, deps) {
  const st = r.state;
  let lastWrite = 0;
  let writeTimer = null;
  const flush = () => {
    lastWrite = Date.now();
    writeTimer = null;
    try { S.writeJson(stateFile(cwd, sid), st); } catch (e) { /* 落盘失败不影响推进 */ }
  };
  const set = (patch, throttle) => {
    Object.assign(st, patch);
    st.updatedAt = new Date().toISOString();
    const now = Date.now();
    if (throttle && now - lastWrite < 300) {
      if (!writeTimer) writeTimer = setTimeout(flush, 300 - (now - lastWrite));
      return;
    }
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
    flush();
  };
  const pushLog = (line) => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const t = p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    const m = String(line).replace(/^\[douyin\]\s*/, '').slice(0, 300);
    st.logs = (Array.isArray(st.logs) ? st.logs : []).concat([{ t: t, m: m }]).slice(-LOG_KEEP);
    st.lastLine = m;
  };
  const progress = (p) => {
    if (!p) return;
    if (!p.type) {
      // 兼容旧的进度回调 { total, done, current }
      if (p.total) set({ done: p.done, total: p.total, message: 'Fn2 抓评论并分类：' + p.done + '/' + p.total + ' 个视频' }, true);
      return;
    }
    if (p.type === 'spawn') { if (p.pid) set({ pid: p.pid }, true); return; }
    if (p.type === 'heartbeat') { set({ heartbeatAt: new Date().toISOString() }, true); return; }
    if (p.type === 'log') { pushLog(p.line); set({}, true); return; }
    if (p.type === 'item') {
      const done = Math.max(0, (Number(p.index) || 1) - 1);
      set({
        current: Number(p.index) || 0, currentUrl: String(p.url || ''), currentId: String(p.id || ''),
        stage: 'open', stageLabel: '打开视频页面', detail: '', done: done, total: Number(p.total) || st.total,
        message: 'Fn2 抓评论并分类：' + done + '/' + (Number(p.total) || st.total) + ' 个视频（正在第 ' + (Number(p.index) || 0) + ' 个）',
      }, true);
      return;
    }
    if (p.type === 'stage') { set({ stage: String(p.stage || ''), stageLabel: String(p.stageLabel || ''), detail: '' }, true); return; }
    if (p.type === 'detail') { set({ detail: String(p.detail || '') }, true); return; }
    if (p.type === 'result') { set({ lastResultOk: !!p.ok, detail: p.ok ? '本条完成，准备下一条' : '本条失败，继续下一条' }, true); return; }
  };
  try {
    // 视频筛选闸门还没通过（人还没给结论）：不往下走
    const flow0 = buildFlowStatus(cwd, sid, {});
    const vg = (flow0.gates || {}).video || {};
    if (vg.enabled !== false && vg.status === 'pending') {
      set({ status: 'waiting_review', node: 'reviewVideo', message: '等待你审核视频筛选（' + (Number(vg.pending) || 0) + ' 条）' });
      return;
    }
    // ── 节点 fetch（Fn2 抓评论并分类）──────────────────────────────────
    const todo = pendingUrls(cwd, sid);
    if (todo.length) {
      set({
        node: 'fetch', done: 0, total: todo.length, ok: 0, failed: 0, current: 0, currentUrl: '', currentId: '',
        stage: 'start', stageLabel: '准备启动批次', detail: '', logs: [], lastLine: '', pid: 0, heartbeatAt: '', lastResultOk: null,
        message: 'Fn2 抓评论并分类：0/' + todo.length + ' 个视频',
      }, true);
      const fn2 = deps.runFn2 || runFn2;
      const fn2Opts = deps.fn2Opts || { args: ['--headless'] };
      let res = await fn2(cwd, sid, todo, progress, deps.spawn, fn2Opts);
      const failedWith = (r) => !r || (r.code !== 0 && (Number(r.succeeded) || 0) === 0);
      const reasonOf = (r) => String((r && (r.error || r.stderrTail)) || '');
      if (failedWith(res) && /登录|扫码|login/i.test(reasonOf(res)) && !deps.fn2Opts) {
        // 后台无窗口模式下登录态不可用（没法扫码）→ 自动改用「屏幕外窗口」的有头模式重试一次
        pushLog('后台无窗口模式下登录态不可用，改用屏幕外窗口重试');
        set({ message: '后台无窗口模式下登录态不可用，正在改用屏幕外窗口重试…' }, true);
        const todo2 = pendingUrls(cwd, sid);
        res = await fn2(cwd, sid, todo2.length ? todo2 : todo, progress, deps.spawn, { args: ['--background'] });
      }
      const succeeded = Number(res && res.succeeded) || 0;
      const failed = Number(res && res.failed) || 0;
      if (!res || (res.code !== 0 && succeeded === 0)) {
        const detail = String((res && (res.error || res.stderrTail)) || '').slice(0, 160);
        set({
          status: 'error',
          error: detail || ('batch 退出码 ' + (res && res.code)),
          message: 'Fn2 抓评论并分类失败' + (detail ? '：' + detail : ''),
          stageLabel: '', detail: '',
        }, true);
        return;
      }
      set({ ok: succeeded, failed, done: st.total, total: st.total, stageLabel: '', detail: '' }, true);
    }

    // 评论抓完：启动后台资料 worker（异步，不阻塞后续节点）；worker 自己判断有没有任务
    const pw = deps.profileWorker || startProfileWorker;
    const pwRes = pw(cwd, sid);
    if (pwRes && pwRes.started) pushLog('资料抓取已在后台启动（PID ' + pwRes.pid + '）');

    // ── 同步会话（分类 Excel / 线索池按真实产物重算）────────────────────
    R.syncSession(cwd, sid);

    // ── 下一个闸门 ─────────────────────────────────────────────────────
    const flow = buildFlowStatus(cwd, sid, {});
    const block = firstBlockingGate(flow);
    if (block) {
      set({
        status: 'waiting_review',
        node: block.node,
        message: '已停在「' + block.label + '」：等待你审核 ' + block.pending + ' 条'
          + (st.failed ? '（Fn2 有 ' + st.failed + ' 个视频失败）' : ''),
      }, true);
      return;
    }
    set({
      status: 'done',
      node: '',
      message: '已自动推进到当前可执行的最后一步：下一步「回复并同步」尚未接入自动执行'
        + (st.failed ? '（Fn2 有 ' + st.failed + ' 个视频失败）' : ''),
    }, true);
  } catch (e) {
    set({ status: 'error', error: String((e && e.message) || e), message: '自动推进失败：' + String((e && e.message) || e) }, true);
  } finally {
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
    st.finishedAt = new Date().toISOString();
    st.stageLabel = st.status === 'running' ? st.stageLabel : '';
    st.detail = st.status === 'running' ? st.detail : '';
    try { S.writeJson(stateFile(cwd, sid), st); } catch (e) { /* 忽略 */ }
  }
}

/**
 * 审核通过后调用：启动下一个节点的任务（后台推进，不阻塞 HTTP）。
 * 已经在跑就直接返回当前状态，不会重复起第二次。
 */
export function startAdvance(cwd, sid, deps = {}) {
  const cur = runs.get(sid);
  if (cur && cur.state.status === 'running') return { ...cur.state };
  const now = new Date().toISOString();
  const st = { ...idleState(), status: 'running', message: '正在自动推进下一个节点…', startedAt: now, updatedAt: now };
  const r = { state: st, done: null };
  runs.set(sid, r);
  try { S.writeJson(stateFile(cwd, sid), st); } catch (e) { /* 忽略 */ }
  r.done = advanceLoop(cwd, sid, r, deps).then(() => ({ ...r.state }));
  return { ...st };
}

/** 等一次推进跑完（测试用） */
export function waitAdvance(sid) {
  const r = runs.get(sid);
  return r && r.done ? r.done : Promise.resolve(r ? { ...r.state } : null);
}

/**
 * 下一步（页面按钮）：由用户显式触发，执行当前可执行的下一个节点。
 *
 * 与自动推进互补，共用同一引擎 startAdvance，区别只在触发时机：
 *   自动：通过审核后立即开始 / flow-status 轮询自愈（仅 idle 状态）
 *   手动：任何非 running 状态都能点（未开始、失败、被中断、停在闸门后已审核……），用于解卡
 *
 * 不绕过人工闸门：视频筛选还没通过、或停在评论复核 / 话术审核且没有可抓的视频时，
 * 返回明确原因而不是硬往下走。
 */
export function manualAdvance(cwd, sid, deps = {}) {
  const cur = runs.get(sid);
  if (cur && cur.state.status === 'running') return { ok: true, alreadyRunning: true, run: { ...cur.state } };
  const st = flowRunState(cwd, sid);
  if (st.status === 'error' && st.stale && st.alive) {
    return { ok: false, code: 'orphan_running', error: '上一次抓取进程（PID ' + st.pid + '）仍在后台运行，请等它结束后再点「下一步」' };
  }
  const flow = buildFlowStatus(cwd, sid, { runner: st });
  const video = (flow.gates || {}).video || {};
  if (video.enabled !== false && video.status === 'pending') {
    return {
      ok: false, code: 'video_gate',
      error: '视频筛选还没通过审核：请先点「视频筛选」→「通过审核」（或关闭该审核开关），再点「下一步」',
    };
  }
  const todo = pendingUrls(cwd, sid);
  const block = firstBlockingGate(flow);
  if (!todo.length && block) {
    return {
      ok: false, code: 'waiting_review', node: block.node,
      error: '已停在「' + block.label + '」：等待你审核 ' + block.pending + ' 条。审核通过（或关闭该审核开关）后再点「下一步」',
    };
  }
  const run = startAdvance(cwd, sid, deps);
  return { ok: true, run };
}

/**
 * flow-status 轮询时的自愈：闸门已通过、还有没抓的视频、但推进还没开始过
 * （例如通过审核时宿主还没重启到新代码）→ 直接开始推进。
 */
export function ensureAdvance(cwd, sid, deps = {}) {
  const cur = runs.get(sid);
  if (cur && cur.state.status === 'running') return;
  const st = flowRunState(cwd, sid);
  if (st.status === 'running' || st.status === 'error' || st.status === 'done' || st.status === 'waiting_review') return;
  const flow = buildFlowStatus(cwd, sid, {});
  const video = (flow.gates || {}).video || {};
  if (video.status !== 'done') return;
  if (!pendingUrls(cwd, sid).length) return;
  startAdvance(cwd, sid, deps);
}

export default { flowRunState, approvedUrls, pendingUrls, videoIdOf, runFn2, startAdvance, waitAdvance, manualAdvance, ensureAdvance, datahubEnv, startProfileWorker };
