#!/usr/bin/env node
/**
 * profiles.mjs — 用户资料后台抓取（异步队列 worker）
 *
 * 抓评论时只把作者入队（profile_task），资料由本脚本在后台慢慢抓：
 *   1. 从数据中台取 pending 任务（按入队时间先后）
 *   2. 复用已登录的浏览器会话，逐个请求公开资料接口（节奏：interval-min ~ interval-max 毫秒）
 *   3. 每批回写 user_profile，并重建线索池（lead_profile 档案并入资料字段）
 *
 * 用法:
 *   node bin/profiles.mjs --out <工作区> [--datahub-db <库路径>] [--limit N]
 *                         [--interval-min 800] [--interval-max 1500] [--retry-errors]
 *                         [--background | --headless] [--max-fail-streak 8]
 * 进度写到 meta.profile_worker；没有可做任务时直接退出（退出码 0）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, workspaceRoot, outRoot, log, printResult, ensureDir } from '../lib/cli.mjs';
import { openSession, ensureLogin } from '../lib/flow.mjs';
import { fetchProfile } from '../lib/douyin.mjs';
import { openDatahub } from '../lib/datahub.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const args = parseArgs(process.argv);
const ws = workspaceRoot(args.out);
const outDir = ensureDir(outRoot(ws));
const stateDir = ensureDir(path.join(outDir, '_state'));

const dh = await openDatahub(ws, args);
if (!dh) {
  console.error('没有数据中台库路径（--datahub-db 或 LEADGEN_DATAHUB_DB），无法处理资料队列');
  process.exit(1);
}
const { db } = dh;

function pidAlive(pid) {
  const n = Number(pid) || 0;
  if (!n) return false;
  try { process.kill(n, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

const lockFile = path.join(path.dirname(dh.file), 'profiles.lock');
try {
  const old = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  if (old && pidAlive(old.pid)) {
    log('已有资料 worker 在运行（PID ' + old.pid + '），本次退出');
    dh.close();
    process.exit(0);
  }
} catch (e) { /* 没有锁或锁文件损坏：继续 */ }
fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');

function setWorkerState(patch) {
  const prev = JSON.parse((db.prepare("SELECT value FROM meta WHERE key='profile_worker'").get() || {}).value || '{}');
  const next = { ...prev, ...patch, pid: process.pid, updatedAt: new Date().toISOString() };
  db.prepare("INSERT INTO meta (key, value) VALUES ('profile_worker', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
  return next;
}

const limit = Number(args.limit) > 0 ? Number(args.limit) : 0;
const iMin = Math.max(0, Number(args['interval-min'] === undefined ? 800 : args['interval-min']));
const iMax = Math.max(iMin, Number(args['interval-max'] === undefined ? 1500 : args['interval-max']));
const maxFailStreak = Math.max(1, Number(args['max-fail-streak'] || 8));

if (args['retry-errors'] === true) {
  const r = dh.ing.requeueFailed(db, new Date().toISOString());
  log('失败任务重新入队：' + r.requeued + ' 条');
}

const stats0 = dh.ing.taskStats(db);
const pending = dh.ing.pendingTasks(db, limit || stats0.pending || 1);
log('资料队列：待抓 ' + stats0.pending + '，已完成 ' + stats0.done + '，失败 ' + stats0.error + '，本次取 ' + pending.length);
if (!pending.length) {
  setWorkerState({ state: 'idle', total: 0, done: 0, ok: 0, error: 0 });
  try { fs.unlinkSync(lockFile); } catch (e) { /* 忽略 */ }
  dh.close();
  printResult({ ok: true, pending: 0, done: 0, ok: 0, error: 0, message: '没有待抓的资料任务' });
  process.exit(0);
}

let session = null;
let reused = false;
let done = 0, ok = 0, error = 0, failStreak = 0, aborted = false;
const startedAt = new Date().toISOString();
setWorkerState({ state: 'running', startedAt, total: pending.length, done: 0, ok: 0, error: 0 });

async function flush(results) {
  if (!results.length) return;
  const nowIso = new Date().toISOString();
  const cur = db.prepare("SELECT value FROM meta WHERE key='rules_version'").get();
  const version = cur ? cur.value : dh.imp.CLASSIFY_VERSION;
  dh.dbm.tx(db, () => {
    dh.ing.applyProfileResults(db, results, nowIso);
    dh.imp.rebuildLeadPool(db, version, nowIso);
  });
  results.length = 0;
}

try {
  const s = await openSession(args, stateDir);
  session = s.session;
  reused = s.session.reused === true;
  const { cdp } = await ensureLogin(session, args);
  log('资料 worker 启动：浏览器调试端口', s.port, reused ? '(复用)' : '(新开)');

  let batch = [];
  for (const t of pending) {
    if (failStreak >= maxFailStreak) { aborted = true; log('连续失败 ' + failStreak + ' 次，提前停止，剩余任务保持 pending'); break; }
    try {
      const row = await fetchProfile(cdp, t.sec_uid);
      batch.push({ sec: t.sec_uid, uid: t.user_id, status: 'ok', row });
      ok++;
      failStreak = 0;
    } catch (e) {
      batch.push({ sec: t.sec_uid, uid: t.user_id, status: 'error', error: String((e && e.message) || e).slice(0, 120) });
      error++;
      failStreak++;
    }
    done++;
    if (batch.length >= 25) {
      await flush(batch);
      setWorkerState({ done, ok, error, state: 'running' });
      log('资料进度 ' + done + '/' + pending.length + '（成功 ' + ok + ' / 失败 ' + error + '）');
    }
    await sleep(iMin + Math.floor(Math.random() * (iMax - iMin + 1)));
  }
  await flush(batch);
  setWorkerState({ state: aborted ? 'aborted' : 'idle', done, ok, error });
  const stats = dh.ing.taskStats(db);
  printResult({ ok: true, aborted, total: pending.length, done, ok, error, tasks: stats });
} catch (e) {
  log('资料 worker 异常：' + String((e && e.message) || e));
  setWorkerState({ state: 'error', done, ok, error, lastError: String((e && e.message) || e).slice(0, 200) });
  printResult({ ok: false, aborted: true, done, ok, error, errorMessage: String((e && e.message) || e) });
  process.exitCode = 1;
} finally {
  try { if (session && !reused) await session.close(); } catch (e) { /* 忽略关闭异常 */ }
  try { fs.unlinkSync(lockFile); } catch (e) { /* 忽略 */ }
  try { dh.close(); } catch (e) { /* 忽略 */ }
}
