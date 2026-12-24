/**
 * tools.js — 插件对外注册的工具
 *
 * 四个工具，分两类：
 *   纯本地（毫秒级、不联网）：lead_gen_status / lead_gen_classify
 *   驱动浏览器（分钟级、联网）：lead_gen_fetch / lead_gen_batch
 *
 * 抓取类工具是 bin/run.mjs 与 bin/batch.mjs 的薄包装，不是另一套实现：
 * 插件调用与命令行调用走同一条链路、同一套金标回归，避免两份逻辑漂移。
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { loadProfile, activeProfilePath } from '../skills/douyin-comments/lib/profile.mjs';
import { classify, CATEGORIES } from '../skills/douyin-comments/lib/rules.mjs';
import { rate, GRADES, DEFAULT_AGE_MAX } from '../skills/douyin-comments/lib/rating.mjs';
import { GOLDEN, RATING_CASES } from '../skills/douyin-comments/lib/golden.mjs';
import { PKG_DIR, nodeBin } from '../skills/douyin-comments/lib/cli.mjs';
import { skillStatus } from './skill-install.js';

const BIN = path.join(PKG_DIR, 'bin');
const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;
const MAX_TIMEOUT_MS = 60 * 60 * 1000;

function text(v) {
  return [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }];
}

/** 从脚本 stdout 取最后一段 JSON（脚本用 JSON.stringify(...,null,2)，是多行） */
export function parseJsonTail(out) {
  const t = String(out || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { /* 后面按行找 */ }
  const lines = t.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i] === '{') {
      try { return JSON.parse(lines.slice(i).join('\n')); } catch (e) { return null; }
    }
  }
  return null;
}

/** 工具入参 → run.mjs 命令行参数（纯函数，自检直接测它） */
export function buildFetchArgs(a = {}) {
  const argv = ['--url', String(a.url || '').trim()];
  if (a.out) argv.push('--out', String(a.out));
  if (a.replyDays !== undefined && a.replyDays !== null) argv.push('--reply-days', String(a.replyDays));
  if (a.noReplies === true) argv.push('--no-replies');
  if (a.noProfile === true) argv.push('--no-profile');
  if (a.noLogin === true) argv.push('--no-login');
  if (a.headless === true) argv.push('--headless');
  if (a.browser) argv.push('--browser', String(a.browser));
  if (a.loginTimeout !== undefined && a.loginTimeout !== null) argv.push('--login-timeout', String(a.loginTimeout));
  return argv;
}

/** 工具入参 → batch.mjs 命令行参数（纯函数，自检直接测它） */
export function buildBatchArgs(a = {}) {
  const urls = Array.isArray(a.urls) ? a.urls.map((u) => String(u).trim()).filter(Boolean) : [];
  const argv = [];
  for (const u of urls) argv.push('--url', u);
  if (a.urlsFile) argv.push('--urls-file', String(a.urlsFile));
  if (a.out) argv.push('--out', String(a.out));
  if (a.interval !== undefined && a.interval !== null) argv.push('--interval', String(a.interval));
  if (a.failFast === true) argv.push('--fail-fast');
  if (a.noReplies === true) argv.push('--no-replies');
  if (a.noProfile === true) argv.push('--no-profile');
  if (a.noLogin === true) argv.push('--no-login');
  if (a.skipDoctor === true) argv.push('--skip-doctor');
  if (a.headless === true) argv.push('--headless');
  if (a.browser) argv.push('--browser', String(a.browser));
  if (a.loginTimeout !== undefined && a.loginTimeout !== null) argv.push('--login-timeout', String(a.loginTimeout));
  if (a.replyDays !== undefined && a.replyDays !== null) argv.push('--reply-days', String(a.replyDays));
  return argv;
}

/** 执行 bin 脚本并解析结果；不抛错，失败信息放进返回值 */
export function runBin(script, argv, timeoutMs) {
  const ms = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 10000), MAX_TIMEOUT_MS);
  return new Promise((resolve) => {
    execFile(nodeBin(), [path.join(BIN, script), ...argv], {
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
      timeout: ms,
      windowsHide: true,
    }, (err, stdout, stderr) => {
      const json = parseJsonTail(stdout);
      resolve({
        exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        timedOut: !!(err && err.killed),
        json,
        stderrTail: String(stderr || '').split(/\r?\n/).filter(Boolean).slice(-10).join('\n'),
      });
    });
  });
}

export const statusTool = () => ({
  name: 'lead_gen_status',
  description: '查看抖音获客助手的规则配置状态：当前 profile、分类体系、评级体系、回归金标条数。',
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute() {
    const p = loadProfile();
    const payload = {
      profile: p.__name,
      profilePath: activeProfilePath(),
      description: p.description || '',
      categories: CATEGORIES.map((c) => c.code + ' ' + c.name + ' (' + c.reply + ')'),
      grades: GRADES.map((g) => g.code + ' ' + g.name + ' -> ' + g.action),
      ageMax: DEFAULT_AGE_MAX,
      golden: { classify: GOLDEN.length, rating: RATING_CASES.length },
      templates: Object.fromEntries(Object.entries(p.templates || {}).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])),
      skill: skillStatus(),
    };
    return JSON.stringify(payload, null, 2);
  },
});

export const classifyTool = () => ({
  name: 'lead_gen_classify',
  description: '对一批抖音评论文本做分类（A/B/C/D/E）与线索评级（S/A/B/C/X）。纯本地规则，不联网。',
  parameters: {
    type: 'object',
    properties: {
      texts: { type: 'array', items: { type: 'string' }, description: '评论文本列表' },
      ageMax: { type: 'number', description: '评级年龄上限，默认取 profile 配置' },
    },
    required: ['texts'],
  },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute(args) {
    const texts = Array.isArray(args && args.texts) ? args.texts : [];
    const ageMax = args && args.ageMax;
    const rows = texts.map((t, i) => {
      const c = classify(t);
      const r = rate({ text: t, category: c.code, rule: c.rule, ageMax });
      return { i, text: String(t).slice(0, 60), category: c.code, grade: r.grade, basis: r.basis, action: r.action };
    });
    const summary = {};
    for (const r of rows) summary[r.grade] = (summary[r.grade] || 0) + 1;
    return JSON.stringify({ total: rows.length, gradeCount: summary, rows }, null, 2);
  },
});

export const fetchTool = () => ({
  name: 'lead_gen_fetch',
  description: '抓取一条抖音作品的完整评论树并出表：预检 → 复用登录态 → 抓评论与用户资料 → 去重出总表 → 分类评级 → 产物自检。需要本机浏览器，耗时数分钟；登录态失效时会弹出扫码窗口。',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '作品链接、抖音分享文案或作品ID' },
      out: { type: 'string', description: '产出根目录，默认当前工作区' },
      replyDays: { type: 'number', description: '回复时间窗（天），0 表示不限；不传则首次全量、之后增量' },
      noReplies: { type: 'boolean', description: '只抓一级评论' },
      noProfile: { type: 'boolean', description: '不抓用户公开资料' },
      noLogin: { type: 'boolean', description: '允许游客态运行（只能拿到约 106 条一级评论）' },
      headless: { type: 'boolean', description: '无头浏览器，用户看不到扫码窗口' },
      browser: { type: 'string', description: '浏览器 exe 路径（自动探测失败时指定）' },
      loginTimeout: { type: 'number', description: '扫码等待秒数，默认 300' },
      timeoutMs: { type: 'number', description: '整体超时毫秒，默认 20 分钟，上限 60 分钟' },
    },
    required: ['url'],
  },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute(args) {
    const a = args || {};
    if (!a.url) return JSON.stringify({ ok: false, stage: 'input', error: '缺少 url：请给作品链接、分享文案或作品ID' });
    const r = await runBin('run.mjs', buildFetchArgs(a), a.timeoutMs);
    if (!r.json) {
      return JSON.stringify({ ok: false, stage: 'run', exitCode: r.exitCode, timedOut: r.timedOut, error: '脚本未输出可解析的结果 JSON', stderrTail: r.stderrTail });
    }
    return JSON.stringify({ ...r.json, _exitCode: r.exitCode, _timedOut: r.timedOut }, null, 2);
  },
});

export const batchTool = () => ({
  name: 'lead_gen_batch',
  description: '批量抓取多条抖音作品并逐条出表：一条失败不中断整批，结果按输入顺序返回。适合把一批候选视频一次喂完。',
  parameters: {
    type: 'object',
    properties: {
      urls: { type: 'array', items: { type: 'string' }, description: '作品链接/分享文案/作品ID 列表' },
      urlsFile: { type: 'string', description: '行式文本文件路径，每行一个链接，# 开头为注释' },
      out: { type: 'string', description: '产出根目录，默认当前工作区' },
      interval: { type: 'number', description: '视频之间的固定间隔秒数，默认 8–15 秒随机' },
      failFast: { type: 'boolean', description: '遇到第一条失败就停' },
      replyDays: { type: 'number', description: '回复时间窗（天），0 表示不限' },
      noReplies: { type: 'boolean', description: '只抓一级评论' },
      noProfile: { type: 'boolean', description: '不抓用户公开资料' },
      noLogin: { type: 'boolean', description: '允许游客态运行' },
      skipDoctor: { type: 'boolean', description: '跳过环境预检' },
      headless: { type: 'boolean', description: '无头浏览器' },
      browser: { type: 'string', description: '浏览器 exe 路径' },
      loginTimeout: { type: 'number', description: '扫码等待秒数' },
      timeoutMs: { type: 'number', description: '整批超时毫秒，默认 20 分钟，上限 60 分钟' },
    },
  },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute(args) {
    const a = args || {};
    const hasUrls = Array.isArray(a.urls) && a.urls.some((u) => String(u || '').trim());
    if (!hasUrls && !a.urlsFile) return JSON.stringify({ ok: false, stage: 'input', error: '缺少输入：给 urls 数组或 urlsFile 路径' });
    const r = await runBin('batch.mjs', buildBatchArgs(a), a.timeoutMs);
    if (!r.json) {
      return JSON.stringify({ ok: false, stage: 'run', exitCode: r.exitCode, timedOut: r.timedOut, error: '脚本未输出可解析的结果 JSON', stderrTail: r.stderrTail });
    }
    return JSON.stringify({ ...r.json, _exitCode: r.exitCode, _timedOut: r.timedOut }, null, 2);
  },
});