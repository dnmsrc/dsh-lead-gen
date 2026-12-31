#!/usr/bin/env node
/**
 * run.mjs — 一条命令跑完全流程：环境预检 → 抓取 → 出表 → 分类评级 → 产物自检
 * 用法: node bin/run.mjs --url <分享链接|短链|作品ID> [--out <工作区>] [--reply-days 3]
 * 输出最后一段 JSON：ok=true 表示数据、结构、回归全部通过。
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs, workspaceRoot, log, printResult, PKG_DIR, nodeBin } from '../lib/cli.mjs';

const args = parseArgs(process.argv);
const raw = args.url || args.aweme || args._[0];
if (!raw) {
  console.error('用法: node bin/run.mjs --url <分享链接|短链|作品ID> [--out <工作区>]');
  process.exit(1);
}

/** 允许直接粘贴「复制链接」的整段分享文案 */
function cleanInput(s) {
  const text = String(s || '').trim();
  const u = text.match(/https?:\/\/[^\s"'<>，。、]+/);
  if (u) return u[0];
  const d = text.match(/\d{15,25}/);
  return d ? d[0] : text;
}

const url = cleanInput(raw);
const ws = workspaceRoot(args.out);
const pass = [];
for (const k of ['browser', 'headless', 'background', 'no-login', 'login-timeout', 'max-pages', 'max-reply-pages', 'reply-days']) {
  if (args[k] !== undefined && args[k] !== false) pass.push('--' + k, String(args[k]));
}
for (const k of ['no-replies', 'no-profile']) {
  if (args[k] === true) pass.push('--' + k);
}

function step(script, extra, label) {
  log('第 ' + label + ' 步：' + script);
  const out = execFileSync(nodeBin(), [path.join(PKG_DIR, 'bin', script), ...extra], {
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'inherit'],
    maxBuffer: 128 * 1024 * 1024,
  });
  return JSON.parse(out.trim());
}

function tryStep(script, extra, label) {
  try {
    return { value: step(script, extra, label) };
  } catch (e) {
    const out = String((e && e.stdout) || '').trim();
    if (out.startsWith('{')) { try { return { value: JSON.parse(out) }; } catch (e2) { /* 落到下面 */ } }
    return { error: String((e && e.message) || e).slice(0, 300) };
  }
}

// 第 0 步：环境预检（不启动浏览器）；失败直接停，避免带着坏环境往下跑
let env = null;
if (!args['skip-doctor']) {
  const r = tryStep('doctor.mjs', ['--out', ws], '0');
  env = r.value || { ok: false, checks: [], error: r.error };
  if (env.ok === false) {
    log('环境预检未通过，已停止');
    printResult({ ok: false, stage: 'doctor', env, hint: '按 checks 里未通过的项修复后重跑；浏览器/网络/目录是常见原因' });
    process.exit(1);
  }
}

const f = tryStep('fetch.mjs', ['--url', url, '--out', ws, ...pass], '2');
if (f.error) {
  printResult({ ok: false, stage: 'fetch', error: f.error });
  process.exit(1);
}
const fetched = f.value;

const ex = tryStep('export.mjs', ['--raw', fetched.rawFile, '--out', ws], '3');
if (ex.error) {
  printResult({ ok: false, stage: 'export', error: ex.error });
  process.exit(1);
}
const exported = ex.value;

const step4 = ['--master', exported.masterCsvPath, '--video-dir', exported.videoDir, '--out', ws];
if (exported.snapshotCsvPath) step4.push('--snapshot', exported.snapshotCsvPath);
const cl = tryStep('classify.mjs', step4, '4');
if (cl.error) {
  printResult({ ok: false, stage: 'classify', error: cl.error });
  process.exit(1);
}
const classified = cl.value;

// 第 5 步：产物自检（回归 + 结构 + 树完整性）
const vf = tryStep('verify.mjs', ['--master-xlsx', classified.masterPath, '--master-csv', exported.masterCsvPath, '--aweme-id', String(fetched.awemeId || '')], '5');
const verify = vf.value || { passed: false, checks: [], warnings: [], error: vf.error };

const next = [];
if (!fetched.loggedIn) next.push('当前是游客态，只拿到约 106 条一级评论；扫码后重跑可拿全量');
if (classified.low > 0) next.push('低置信度 ' + classified.low + ' 条，可按「置信度=低」筛选人工复核');
if (verify.warnings && verify.warnings.length) next.push('有父评论已被删除（孤儿），不影响结论，明细见 verify.warnings');
next.push('先按「线索评级」排序看 S 和 A，再抽检「评级依据」里带「继承父评论」的行');

log('完成');
printResult({
  ok: verify.passed === true,
  login: { loggedIn: fetched.loggedIn },
  video: { awemeId: fetched.awemeId, title: fetched.title, folder: exported.folder, videoDir: exported.videoDir },
  data: { fetched: fetched.fetched, newAdded: exported.newAdded, masterTotal: exported.masterTotal, mode: exported.mode, apiTotal: fetched.apiTotal },
  classify: { count: classified.count, low: classified.low, gradeCount: classified.gradeCount, actionable: classified.actionable },
  verify: { passed: verify.passed, warnings: verify.warnings || [], checks: verify.checks || [] },
  files: {
    raw: fetched.rawFile,
    masterXlsx: path.join(exported.videoDir, exported.master),
    masterCsv: exported.masterCsvPath,
    classifyXlsx: classified.masterPath,
    snapshotXlsx: classified.snapshot,
  },
  next,
});
process.exit(verify.passed ? 0 : 1);
