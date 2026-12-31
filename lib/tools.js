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
import { buildFeedback, feedbackFor } from '../skills/douyin-comments/lib/review-feedback.mjs';
import * as S from './store.js';
import { sessionEnv } from './session-env.js';

const BIN = path.join(PKG_DIR, 'bin');
const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;
const MAX_TIMEOUT_MS = 60 * 60 * 1000;

/** 当前工具调用所属的会话（有会话上下文才有）；独立调用返回 null */
function sessionOf(exec) {
  const session = exec && exec.agent && exec.agent.session;
  const sid = session && session.id;
  const cwd = session && session.header && session.header.cwd;
  if (!sid || !cwd) return null;
  try {
    return { sid, cwd, dir: S.sessionDir(cwd, sid), outDir: S.outRoot(cwd, sid) };
  } catch (e) { return null; }
}

/** 会话级环境变量：有会话上下文才给（库路径 + 代码目录 + 审核配置），独立调用时保持老行为 */
function sessionEnvFor(exec) {
  const s = sessionOf(exec);
  if (!s) return {};
  try { return sessionEnv(s.cwd, s.sid); } catch (e) { return {}; }
}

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

/** 工具入参 → find.mjs 命令行参数（纯函数，自检直接测它） */
export function buildFindArgs(a = {}, goals = []) {
  const argv = [];
  const gs = Array.isArray(goals) ? goals.filter((g) => g && g.text) : [];
  // 多目标：plans = [{ goalId, keywords, criteria }] → 每个目标一条独立 Fn1（串行、低频执行）
  const plans = Array.isArray(a.plans) ? a.plans
    .filter((p) => p && Array.isArray(p.keywords) && p.keywords.some((k) => String(k || '').trim()))
    .map((p) => {
      const hit = gs.find((g) => g.id === p.goalId);
      return {
        goalId: String(p.goalId || ''),
        goalText: String(p.goalText || (hit && hit.text) || ''),
        keywords: p.keywords.map((k) => String(k).trim()).filter(Boolean),
        criteria: String(p.criteria || ''),
      };
    }) : [];
  if (plans.length) {
    argv.push('--plans-json', JSON.stringify(plans));
  } else if (gs.length) {
    argv.push('--goals-json', JSON.stringify(gs.map((g) => ({ id: g.id || '', text: g.text }))));
    argv.push('--idea', gs.map((g) => g.text).join('；'));
  } else if (a.idea) {
    argv.push('--idea', String(a.idea));
  }
  const keywords = Array.isArray(a.keywords) ? a.keywords.map((k) => String(k).trim()).filter(Boolean) : [];
  if (keywords.length && !plans.length) argv.push('--keywords', keywords.join(','));
  if (a.criteria && !plans.length) argv.push('--criteria', String(a.criteria));
  if (a.pages !== undefined && a.pages !== null) argv.push('--pages', String(a.pages));
  if (a.minCmt !== undefined && a.minCmt !== null) argv.push('--min-cmt', String(a.minCmt));
  if (a.out) argv.push('--out', String(a.out));
  if (a.headful === true) argv.push('--headful');
  return argv;
}

/** 执行 bin 脚本并解析结果；不抛错，失败信息放进返回值 */
export function runBin(script, argv, timeoutMs, extraEnv) {
  const ms = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 10000), MAX_TIMEOUT_MS);
  return new Promise((resolve) => {
    execFile(nodeBin(), [path.join(BIN, script), ...argv], {
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
      timeout: ms,
      windowsHide: true,
      env: { ...process.env, ...(extraEnv || {}) },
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
  async execute(args, exec) {
    const a = args || {};
    if (!a.url) return JSON.stringify({ ok: false, stage: 'input', error: '缺少 url：请给作品链接、分享文案或作品ID' });
    // 有会话上下文时，产出强制落在本会话目录（<工作区>/.leadgen/sessions/<sid>/产出），不写到共享工作区
    const s = sessionOf(exec);
    const r = await runBin('run.mjs', buildFetchArgs(s ? { ...a, out: s.dir } : a), a.timeoutMs, sessionEnvFor(exec));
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
  async execute(args, exec) {
    const a = args || {};
    const hasUrls = Array.isArray(a.urls) && a.urls.some((u) => String(u || '').trim());
    if (!hasUrls && !a.urlsFile) return JSON.stringify({ ok: false, stage: 'input', error: '缺少输入：给 urls 数组或 urlsFile 路径' });
    const s = sessionOf(exec);
    const r = await runBin('batch.mjs', buildBatchArgs(s ? { ...a, out: s.dir } : a), a.timeoutMs, sessionEnvFor(exec));
    if (!r.json) {
      return JSON.stringify({ ok: false, stage: 'run', exitCode: r.exitCode, timedOut: r.timedOut, error: '脚本未输出可解析的结果 JSON', stderrTail: r.stderrTail });
    }
    return JSON.stringify({ ...r.json, _exitCode: r.exitCode, _timedOut: r.timedOut }, null, 2);
  },
});

/**
 * 本次目标（可以多个）的管理入口，给会话里的 AI 用：
 * 找视频前先 list 读目标 → 理解哪些相似、哪些不同 → 分给 Fn1 搜索（规则仍只有一套）。
 */
export const goalsTool = () => ({
  name: 'lead_gen_goals',
  description: '查看 / 管理本次会话的目标（可以多个）：action=list 列出；add 添加；update 修改；remove 删除。目标只描述「想找什么人」；分类、评级、话术始终共用同一套规则。找视频前先 list 读目标。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'add', 'update', 'remove'], description: '默认 list' },
      id: { type: 'string', description: '目标 id（update / remove 必填）' },
      text: { type: 'string', description: '目标内容（add / update 必填）' },
    },
  },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute(args, exec) {
    const a = args || {};
    const session = exec && exec.agent && exec.agent.session;
    const sid = session && session.id;
    const cwd = session && session.header && session.header.cwd;
    if (!sid || !cwd) return JSON.stringify({ ok: false, error: '缺少会话上下文（sessionId / cwd）' });
    S.ensureSession(cwd, sid);
    try {
      const action = a.action || 'list';
      let goal = null;
      if (action === 'add') goal = S.addGoal(cwd, sid, a.text);
      else if (action === 'update') goal = S.updateGoal(cwd, sid, a.id, a.text);
      else if (action === 'remove') S.removeGoal(cwd, sid, a.id);
      else if (action !== 'list') throw new Error('未知 action：' + action);
      return JSON.stringify({ ok: true, goals: S.readGoals(cwd, sid), goal }, null, 2);
    } catch (e) {
      return JSON.stringify({ ok: false, error: String(e.message || e) });
    }
  },
});

/**
 * Fn1 找视频。目标可以有多个：调用方（会话里的 AI）先把本次目标读出来，
 * 自己判断哪些相似（合并成一次搜索）、哪些不同（分开搜），把这一组的目标 id 传给 goalIds。
 * 分类 / 评级规则始终只有会话里那一套，不随目标变化。
 */
export const findTool = () => ({
  name: 'lead_gen_find',
  description: '按目标找视频（Fn1）：读本次会话的目标（可以多个），为每个目标总结自己的筛选关键词，用 plans 传入后每个目标各自一条 Fn1、产出各自的候选视频与审核清单（串行低频执行，避免触发平台限流；后台窗口会暂停懒加载，所以不再并行）。目标相似的可以合并成一个 plan。每个关键词只有 has_more=0 才算全量，结果里 complete 标记是否全量。分类与评级始终只用同一套规则。需要本机浏览器，耗时较长（关键词之间会间隔 25~60 秒）。下一轮找视频前先调用 lead_gen_review_feedback 读取人工审核沉淀（不通过理由、关键词通过率），据此调整关键词与判据。',
  parameters: {
    type: 'object',
    properties: {
      plans: {
        type: 'array',
        description: '多目标：每个元素是一个目标的一组关键词 [{goalId, keywords, criteria?}]；goalId 来自本次目标。不同目标各用各的关键词，串行低频执行、独立产出。',
        items: {
          type: 'object',
          properties: {
            goalId: { type: 'string', description: '目标 id（lead_gen_goals list 可查）' },
            keywords: { type: 'array', items: { type: 'string' }, description: '为这个目标总结的筛选关键词' },
            criteria: { type: 'string', description: '可选：这个目标的审核判据（不填用会话里的 fn1 判据）' },
          },
          required: ['goalId', 'keywords'],
        },
      },
      goalIds: { type: 'array', items: { type: 'string' }, description: '本次搜索覆盖的目标 id（相似的目标可放在一起；不传 = 全部目标）' },
      keywords: { type: 'array', items: { type: 'string' }, description: '搜索关键词；不给则用 profiles/audit.json 的 keywordGroups' },
      pages: { type: 'number', description: '每个关键词最多滚几轮，默认 200' },
      minCmt: { type: 'number', description: '评论数下限' },
      headful: { type: 'boolean', description: '显示浏览器窗口' },
      timeoutMs: { type: 'number', description: '超时毫秒，默认 20 分钟，上限 60 分钟' },
    },
  },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute(args, exec) {
    const a = args || {};
    const session = exec && exec.agent && exec.agent.session;
    const sid = session && session.id;
    const cwd = session && session.header && session.header.cwd;
    if (!sid || !cwd) return JSON.stringify({ ok: false, error: '缺少会话上下文（sessionId / cwd）' });
    S.ensureSession(cwd, sid);
    const all = S.readGoals(cwd, sid);
    if (!all.length) return JSON.stringify({ ok: false, stage: 'input', error: '本次还没有目标：先到「本次目标」页录入（或用 lead_gen_goals add）' });
    let goals = all;
    if (Array.isArray(a.goalIds) && a.goalIds.length) {
      const want = new Set(a.goalIds.map(String));
      goals = all.filter((g) => want.has(g.id));
      if (!goals.length) return JSON.stringify({ ok: false, stage: 'input', error: 'goalIds 与本次目标对不上' });
    }
    if (Array.isArray(a.plans) && a.plans.length) {
      const ids = a.plans.map((p) => String(p && p.goalId || ''));
      const missing = ids.filter((id) => !all.some((g) => g.id === id));
      if (missing.length) return JSON.stringify({ ok: false, stage: 'input', error: 'plans 里的 goalId 不在本次目标里：' + missing.join(', ') });
      const empty = a.plans.filter((p) => !p || !Array.isArray(p.keywords) || !p.keywords.some((k) => String(k || '').trim()));
      if (empty.length) return JSON.stringify({ ok: false, stage: 'input', error: 'plans 里每个目标都要有自己的关键词（keywords 不能为空）' });
      goals = all.filter((g) => ids.includes(g.id));
    }
    const s = sessionOf(exec);
    // 有会话上下文时强制本会话目录：不允许把产出写到共享工作区，避免不同会话互相看到同一份数据
    const outDirArg = s ? s.dir : (a.out || cwd);
    const r = await runBin('find.mjs', buildFindArgs({ ...a, out: outDirArg }, goals), a.timeoutMs, sessionEnvFor(exec));
    if (!r.json) {
      return JSON.stringify({ ok: false, stage: 'run', exitCode: r.exitCode, timedOut: r.timedOut, error: '脚本未输出可解析的结果 JSON', stderrTail: r.stderrTail });
    }
    return JSON.stringify({ ...r.json, _exitCode: r.exitCode, _timedOut: r.timedOut }, null, 2);
  },
});

/**
 * 人工审核沉淀（Fn1 视频筛选）：人工标记「不通过」的示例 + 理由、各关键词的通过/拒绝统计。
 * 下一轮找视频前先读它，把人工纠偏过的口径用到新的关键词与审核判据上。
 */
export const reviewFeedbackTool = () => ({
  name: 'lead_gen_review_feedback',
  description: '读取人工审核沉淀（Fn1 视频筛选），按本次目标分组：人工标记「不通过」的示例与理由（examples）、各关键词的通过/拒绝统计（keywords）。每一轮找视频（lead_gen_find）之前先调用它：从「不通过的理由」里看出上一轮候选偏在哪，据此调整下一轮的关键词与审核判据，让候选更精准。只读本地文件，不启动浏览器。',
  parameters: {
    type: 'object',
    properties: {
      goalIds: { type: 'array', items: { type: 'string' }, description: '只看这些目标 id（不传 = 全部目标）' },
    },
  },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute(args, exec) {
    const a = args || {};
    const session = exec && exec.agent && exec.agent.session;
    const sid = session && session.id;
    const cwd = session && session.header && session.header.cwd;
    if (!sid || !cwd) return JSON.stringify({ ok: false, error: '缺少会话上下文（sessionId / cwd）' });
    S.ensureSession(cwd, sid);
    const all = S.readGoals(cwd, sid);
    let goals = all;
    if (Array.isArray(a.goalIds) && a.goalIds.length) {
      const want = new Set(a.goalIds.map(String));
      goals = all.filter((g) => want.has(g.id));
      if (!goals.length) return JSON.stringify({ ok: false, stage: 'input', error: 'goalIds 与本次目标对不上' });
    }
    const fb = buildFeedback(path.join(S.outRoot(cwd, sid), '_state'));
    const list = goals.map((g) => {
      const f = feedbackFor(fb, { goalId: g.id, goalText: g.text });
      return {
        goalId: g.id,
        goalText: g.text,
        reviewed: f.reviewed,
        dropped: f.dropped,
        examples: f.examples.slice(0, 8),
        keywords: f.keywords.slice(0, 10),
      };
    });
    return JSON.stringify({
      ok: true,
      updatedAt: fb.updatedAt,
      total: fb.total,
      goals: list,
      hint: '把 examples 里「不通过的理由」归纳成下一轮要避开的类型，并据此调整关键词与判据；拒绝率高的关键词考虑替换或删除。',
    }, null, 2);
  },
});
