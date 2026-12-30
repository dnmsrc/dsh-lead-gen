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
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as S from './store.js';
import * as R from './run-store.js';
import { buildFlowStatus } from './flow-status.js';
import { latestStamps } from './video-review.js';
import { nodeBin, PKG_DIR } from '../skills/douyin-comments/lib/cli.mjs';

/** sid -> { state, done } 正在跑（或刚跑完）的一次推进 */
const runs = new Map();

function stateFile(cwd, sid) {
  return path.join(S.sessionDir(cwd, sid), 'flow', 'run.json');
}

function idleState() {
  return { status: 'idle', node: '', message: '', startedAt: '', updatedAt: '', finishedAt: '', done: 0, total: 0, ok: 0, failed: 0, error: '' };
}

/** 当前推进状态：内存优先，其次读落盘（宿主重启后落盘里还写着 running 的就是中断了） */
export function flowRunState(cwd, sid) {
  const r = runs.get(sid);
  if (r) return { ...r.state };
  const disk = S.readJson(stateFile(cwd, sid), null);
  if (!disk || typeof disk !== 'object') return idleState();
  if (disk.status === 'running') {
    return {
      ...disk,
      status: 'error',
      error: '自动推进被中断（宿主重启或进程退出）',
      message: '自动推进被中断：点「通过审核」可重新推进（已抓过的视频会跳过）',
    };
  }
  return disk;
}

/** 最新一批审核通过的链接（各目标 urls.txt 合并去重） */
export function approvedUrls(cwd) {
  const out = [];
  const dir = path.join(cwd, '产出', '_state', 'reviews', 'fn1');
  for (const stamp of latestStamps(cwd)) {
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
export function pendingUrls(cwd) {
  const done = new Set(R.readVideos(cwd).map((v) => String(v.awemeId || '')).filter(Boolean));
  return approvedUrls(cwd).filter((u) => {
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
 * 跑 Fn2 批处理：batch.mjs --urls-file <文件> --out <工作区>。
 * 进度从 stderr 的「第 i/N 条」「结果：ok|fail」行里读；结果 JSON 从 stdout 读。
 */
export function runFn2(cwd, sid, urls, onProgress, spawnFn) {
  const dir = S.ensureDir(path.join(S.sessionDir(cwd, sid), 'flow'));
  const file = path.join(dir, 'fn2-urls.txt');
  fs.writeFileSync(file, urls.join('\n') + '\n', 'utf8');
  const script = path.join(PKG_DIR, 'bin', 'batch.mjs');
  return new Promise((resolve) => {
    let child;
    try {
      child = (spawnFn || spawn)(nodeBin(), [script, '--urls-file', file, '--out', cwd], {
        cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      resolve({ code: -1, ok: false, error: String((e && e.message) || e) });
      return;
    }
    let out = '';
    let err = '';
    let buf = '';
    let succeeded = 0;
    let failed = 0;
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => {
      err += String(d);
      buf += String(d);
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        const m = line.match(/第\s*(\d+)\/(\d+)\s*条/);
        if (m && onProgress) onProgress({ total: Number(m[2]), done: Math.max(0, Number(m[1]) - 1), current: Number(m[1]) });
        const r = line.match(/结果：(ok|fail)/);
        if (r) { if (r[1] === 'ok') succeeded += 1; else failed += 1; }
      }
    });
    child.on('error', (e) => {
      resolve({ code: -1, ok: false, error: String((e && e.message) || e), stderrTail: err.slice(-300) });
    });
    child.on('close', (code) => {
      const json = parseTail(out);
      const ok = code === 0;
      resolve({
        code,
        ok,
        json,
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
  const set = (patch) => {
    Object.assign(st, patch);
    st.updatedAt = new Date().toISOString();
    try { S.writeJson(stateFile(cwd, sid), st); } catch (e) { /* 落盘失败不影响推进 */ }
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
    const todo = pendingUrls(cwd);
    if (todo.length) {
      set({ node: 'fetch', done: 0, total: todo.length, message: 'Fn2 抓评论并分类：0/' + todo.length + ' 个视频' });
      const fn2 = deps.runFn2 || runFn2;
      const res = await fn2(cwd, sid, todo, (p) => {
        if (p && p.total) set({ done: p.done, total: p.total, message: 'Fn2 抓评论并分类：' + p.done + '/' + p.total + ' 个视频' });
      }, deps.spawn);
      const succeeded = Number(res && res.succeeded) || 0;
      const failed = Number(res && res.failed) || 0;
      if (!res || (res.code !== 0 && succeeded === 0)) {
        const detail = String((res && (res.error || res.stderrTail)) || '').slice(0, 160);
        set({
          status: 'error',
          error: detail || ('batch 退出码 ' + (res && res.code)),
          message: 'Fn2 抓评论并分类失败' + (detail ? '：' + detail : ''),
        });
        return;
      }
      set({ ok: succeeded, failed, done: st.total, total: st.total });
    }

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
      });
      return;
    }
    set({
      status: 'done',
      node: '',
      message: '已自动推进到当前可执行的最后一步：下一步「回复并同步」尚未接入自动执行'
        + (st.failed ? '（Fn2 有 ' + st.failed + ' 个视频失败）' : ''),
    });
  } catch (e) {
    set({ status: 'error', error: String((e && e.message) || e), message: '自动推进失败：' + String((e && e.message) || e) });
  } finally {
    st.finishedAt = new Date().toISOString();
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
 * 手动下一步（页面按钮）：由用户显式触发，执行当前可执行的下一个节点。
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
  const flow = buildFlowStatus(cwd, sid, { runner: flowRunState(cwd, sid) });
  const video = (flow.gates || {}).video || {};
  if (video.enabled !== false && video.status === 'pending') {
    return {
      ok: false, code: 'video_gate',
      error: '视频筛选还没通过审核：请先点「视频筛选」→「通过审核」（或关闭该审核开关），再点「手动下一步」',
    };
  }
  const todo = pendingUrls(cwd);
  const block = firstBlockingGate(flow);
  if (!todo.length && block) {
    return {
      ok: false, code: 'waiting_review', node: block.node,
      error: '已停在「' + block.label + '」：等待你审核 ' + block.pending + ' 条。审核通过（或关闭该审核开关）后再点「手动下一步」',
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
  if (!pendingUrls(cwd).length) return;
  startAdvance(cwd, sid, deps);
}

export default { flowRunState, approvedUrls, pendingUrls, videoIdOf, runFn2, startAdvance, waitAdvance, manualAdvance, ensureAdvance };
