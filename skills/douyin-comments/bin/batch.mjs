#!/usr/bin/env node
/**
 * batch.mjs — 批量入口：上游「筛选视频」小功能循环喂链接，本脚本逐条跑完单视频全流程。
 *
 * 与 run.mjs 的分工：run.mjs 管一条，batch.mjs 管一批。单条逻辑完全复用 run.mjs，不重复实现。
 *
 * 输入（三选一或混用，自动合并去重）：
 *   --urls-file <txt>   每行一个链接/分享文案/作品ID，# 开头为注释，空行忽略
 *   --url <链接>        可重复，等价于文件里多一行
 *   --stdin             从标准输入读，便于管道：list | batch.mjs --stdin
 *
 * 输出：stdout 只出最后一段 JSON（批次契约），日志全走 stderr。
 * 退出码：0 全部成功 / 1 有失败 / 2 输入或环境错误（一条都没跑）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, workspaceRoot, outRoot, log, printResult, PKG_DIR, writeJson, nodeBin } from '../lib/cli.mjs';

const args = parseArgs(process.argv);
const ws = workspaceRoot(args.out);

function nowStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

/** 支持同一个开关出现多次（parseArgs 只保留最后一个，这里自己扫一遍） */
function collectAll(key) {
  const out = [];
  for (let i = 2; i < process.argv.length; i++) {
    const a = String(process.argv[i]);
    if (a === '--' + key) { if (process.argv[i + 1] !== undefined) { out.push(process.argv[i + 1]); i++; } }
    else if (a.startsWith('--' + key + '=')) out.push(a.slice(key.length + 3));
  }
  return out;
}

// ---- 1. 收集输入 ----
const raw = [];
for (const v of collectAll('url')) raw.push(v);
if (args['urls-file']) {
  const f = path.resolve(String(args['urls-file']));
  if (!fs.existsSync(f)) {
    printResult({ ok: false, stage: 'input', error: 'urls-file 不存在: ' + f, total: 0, succeeded: 0, failed: 0, items: [] });
    process.exit(2);
  }
  raw.push(...fs.readFileSync(f, 'utf8').split(/\r?\n/));
}
if (args.stdin) raw.push(...fs.readFileSync(0, 'utf8').split(/\r?\n/));

const list = [];
const seen = new Set();
let ignored = 0;
for (const line of raw) {
  const s = String(line).trim();
  if (!s || s.startsWith('#')) { ignored++; continue; }
  if (seen.has(s)) { ignored++; continue; }
  seen.add(s);
  list.push(s);
}

const limit = args.limit !== undefined ? Math.max(1, Number(args.limit) || 1) : 0;
const todo = limit ? list.slice(0, limit) : list;

if (todo.length === 0) {
  printResult({ ok: false, stage: 'input', error: '没有可处理的链接（--urls-file / --url / --stdin 至少要给一个）', total: 0, succeeded: 0, failed: 0, items: [] });
  process.exit(2);
}

// ---- 2. 透传给 run.mjs 的参数（白名单，避免把批量专用参数漏下去） ----
const pass = [];
for (const k of ['browser', 'headless', 'background', 'login-timeout', 'max-pages', 'max-reply-pages', 'reply-days']) {
  if (args[k] !== undefined && args[k] !== false) pass.push('--' + k, String(args[k]));
}
for (const k of ['no-login', 'no-replies', 'no-profile', 'skip-doctor']) {
  if (args[k] === true) pass.push('--' + k);
}

// ---- 3. 视频间隔：默认 8–15 秒随机，避免连续请求触发风控 ----
const fixedGap = args.interval !== undefined ? Math.max(0, Number(args.interval) * 1000) : null;
const maxGap = args['interval-max'] !== undefined ? Math.max(0, Number(args['interval-max']) * 1000) : null;
function nextGap() {
  if (fixedGap !== null && maxGap === null) return fixedGap;
  const lo = fixedGap !== null ? fixedGap : 8000;
  const hi = maxGap !== null ? Math.max(lo, maxGap) : (fixedGap !== null ? fixedGap : 15000);
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function parseTail(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { /* 下面按最后一段再试 */ }
  const i = t.lastIndexOf('\n{');
  if (i >= 0) { try { return JSON.parse(t.slice(i + 1)); } catch (e) { return null; } }
  return null;
}

// ---- 4. 逐条跑，单条失败不中断 ----
const batchId = nowStamp();
const items = [];
log('批次 ' + batchId + '：' + todo.length + ' 条（已去重/忽略 ' + ignored + ' 行）');

for (let i = 0; i < todo.length; i++) {
  const input = todo[i];
  const t0 = Date.now();
  log('第 ' + (i + 1) + '/' + todo.length + ' 条：' + input);

  let stdout = '';
  let stderrTail = '';
  let parsed = null;
  try {
    stdout = execFileSync(nodeBin(), [path.join(PKG_DIR, 'bin', 'run.mjs'), '--url', input, '--out', ws, ...pass], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch (e) {
    stdout = String((e && e.stdout) || '');
    stderrTail = String((e && e.stderr) || (e && e.message) || '').slice(0, 300);
  }
  parsed = parseTail(stdout);

  const it = {
    index: i,
    input,
    ok: false,
    stage: 'run',
    awemeId: null,
    title: null,
    mode: null,
    newAdded: null,
    masterTotal: null,
    gradeCount: null,
    actionable: null,
    files: null,
    error: null,
    elapsedMs: Date.now() - t0,
  };
  if (parsed) {
    it.ok = parsed.ok === true;
    it.stage = parsed.stage || 'done';
    it.error = parsed.error || null;
    if (parsed.video) { it.awemeId = parsed.video.awemeId || null; it.title = parsed.video.title || null; }
    if (parsed.data) { it.mode = parsed.data.mode || null; it.newAdded = parsed.data.newAdded; it.masterTotal = parsed.data.masterTotal; }
    if (parsed.classify) { it.gradeCount = parsed.classify.gradeCount || null; it.actionable = parsed.classify.actionable; }
    if (parsed.files) it.files = { masterXlsx: parsed.files.masterXlsx || null, classifyXlsx: parsed.files.classifyXlsx || null, masterCsv: parsed.files.masterCsv || null };
  } else {
    it.error = stderrTail || '无法解析 run.mjs 输出';
  }
  items.push(it);
  log('  结果：' + (it.ok ? 'ok' : 'fail(' + it.stage + ')') + '  mode=' + it.mode + '  新增=' + it.newAdded + '  总数=' + it.masterTotal);

  if (!it.ok && args['fail-fast'] === true) {
    log('命中 --fail-fast，停止后续条目');
    break;
  }
  if (i < todo.length - 1) {
    const gap = nextGap();
    if (gap > 0) { log('  等待 ' + Math.round(gap / 1000) + 's'); await new Promise((r) => setTimeout(r, gap)); }
  }
}

// ---- 5. 批次清单留档，便于上游事后核对 ----
const succeeded = items.filter((x) => x.ok).length;
const failed = items.length - succeeded;
const manifest = writeJson(path.join(outRoot(ws), '_state', 'batches', batchId + '.json'), {
  batchId,
  createdAt: new Date().toISOString(),
  workspace: ws,
  input: { requested: todo.length, received: list.length, ignoredLines: ignored, limited: limit ? true : false },
  summary: { total: items.length, succeeded, failed },
  items,
});

printResult({
  ok: failed === 0,
  batchId,
  manifest,
  total: items.length,
  succeeded,
  failed,
  items,
});
process.exit(failed === 0 ? 0 : 1);
