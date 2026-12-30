/**
 * pipeline.mjs — Fn 1 的完整流程（可被 CLI 和测试直接调用）
 *
 * 抽出来的原因：ESM 模块在同一进程内会被缓存，脚本里改完再 import 拿到的是旧代码，
 * 之前的调试验证被这一点坑过。核心逻辑放库里，CLI 只做参数解析和打印。
 *
 * 多目标（2026-12-28）：
 *   - 每个目标一组关键词，各自产出独立的候选池 / find 文件 / 审核队列；
 *   - 串行执行（2026-12-28 修正）：之前为了快，多目标并行开多个窗口同时搜。实测后台窗口的
 *     懒加载会被浏览器暂停，翻不到底（只拿到 62/16/17 条却当成全量），而且短时间并发搜索
 *     会触发平台限流（关键词直接返回空结果）。现在改成「一次只跑一个目标、一个关键词」，
 *     并把节奏放慢到接近人的低频操作：
 *       · 关键词之间强制间隔（betweenMin~betweenMax，默认 25~60 秒），用 pacing 文件跨运行生效；
 *       · 搜索失败（空结果/被拦截）后先冷却 retryWait（默认 90 秒）再重试一次；
 *       · 冷却后仍失败就停止剩余关键词，不继续向平台发请求。
 *   - 每个关键词都记录是否「真的到底」（has_more=0）：只有 complete=true 才算全量，
 *     因连续无新增而停下的标为 stopReason='idle'（未到底），不能当全量用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { outRoot, ensureDir, log, writeJson, PKG_DIR } from './cli.mjs';
import { openSession } from './flow.mjs';
import { searchVideos, HOME } from './search.mjs';
import { loadAuditConfig } from './audit.mjs';
import { loadReviewConfig, pointEnabled, buildQueue } from './review.mjs';
import { buildFeedback, feedbackExamples } from './review-feedback.mjs';
import { UA } from './douyin.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const jitter = (min, max) => Math.round(min + Math.random() * Math.max(0, max - min));

export function pickKeywords(cfg, explicit) {
  if (explicit && explicit.length) return explicit;
  const g = (cfg && cfg.keywordGroups) || {};
  const out = [];
  for (const k of Object.keys(g)) for (const w of g[k]) out.push(w);
  return out;
}

/** 本地时间戳 YYYYMMDDHHMMSS（批次号；run-store 按 +08:00 解析） */
export function localStamp(d) {
  const x = d || new Date();
  const p = (n) => String(n).padStart(2, '0');
  return '' + x.getFullYear() + p(x.getMonth() + 1) + p(x.getDate()) + p(x.getHours()) + p(x.getMinutes()) + p(x.getSeconds());
}

function cleanKeywords(v) {
  return (Array.isArray(v) ? v : String(v == null ? '' : v).split(/[,，]/)).map((s) => String(s).trim()).filter(Boolean);
}

function safeKey(s) {
  return String(s == null ? '' : s).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
}

// ── 搜索节奏：跨运行生效的「上次搜索结束时间」────────────────────────────
function readPace(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { return {}; }
}
function writePace(file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ lastSearchAt: new Date().toISOString() }), 'utf8');
  } catch (e) { /* 节奏记录写不进去不阻塞搜索 */ }
}
/** 距上次搜索结束不足 minGapMs 就先等着——这是「低频」的硬约束 */
async function respectPace(file, minGapMs, onLog) {
  if (!minGapMs || minGapMs <= 0) return;
  const p = readPace(file);
  const last = Date.parse(p.lastSearchAt || 0) || 0;
  const wait = last + minGapMs - Date.now();
  if (wait > 50) {
    onLog('  搜索节奏：距上次搜索不足 ' + Math.round(minGapMs / 1000) + ' 秒，等待 ' + Math.ceil(wait / 1000) + ' 秒');
    await sleep(wait);
  }
}

/**
 * 入参 → 计划列表（纯函数，自检直接测它）。
 * 有 plans：每个目标一组关键词。
 * 没有 plans：兼容旧用法，把所有目标合成一次搜索。
 */
export function normalizePlans(o, cfg) {
  const oo = o || {};
  const rawPlans = Array.isArray(oo.plans) ? oo.plans : [];
  if (rawPlans.length) {
    return rawPlans.map((p, i) => {
      const g = p && typeof p === 'object' ? p : {};
      return {
        goalId: String(g.goalId || g.id || ('p' + (i + 1))).trim(),
        goalText: String(g.goalText || g.text || '').trim(),
        keywords: cleanKeywords(g.keywords),
        criteria: String(g.criteria || '').trim(),
      };
    }).filter((p) => p.keywords.length);
  }
  const goals = (Array.isArray(oo.goals) ? oo.goals : [])
    .map((g) => ({ id: String((g && g.id) || ''), text: String((g && g.text) || '').trim() }))
    .filter((g) => g.text);
  const keywords = pickKeywords(cfg, oo.keywords);
  const idea = String(oo.idea || '').trim() || goals.map((g) => g.text).join('；');
  return [{ goalId: goals.length === 1 ? goals[0].id : '', goalText: idea, keywords, criteria: String(oo.criteria || '').trim() }];
}

/** 单个目标的 Fn1：独立候选池、独立产出与审核队列 */
async function runPlan(ctx) {
  const { session, plan, batch, stateDir, maxScroll, minCmt, rcfg, fn1On, searchFn, timing, paceFile } = ctx;
  const tag = plan.goalId || 'single';
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const all = [];
  const seen = new Set();
  const kwLog = [];
  const out = {
    goalId: plan.goalId, goalText: plan.goalText, keywords: plan.keywords, criteria: plan.criteria,
    startedAt, finishedAt: '', durationMs: 0, total: 0, kept: 0, complete: false,
    jsonFile: '', urlFile: '', review: null, err: '', top: [],
  };
  try {
    // 串行：同一个页签，不再开后台窗口（后台窗口的懒加载会被暂停）
    const { cdp } = await session.open('about:blank');
    // Network.enable 必须早于第一次导航：实测在导航之后才开启，会漏掉页面随后发出的搜索请求
    await cdp.send('Network.enable');
    await cdp.send('Network.setUserAgentOverride', { userAgent: UA, acceptLanguage: 'zh-CN,zh;q=0.9', platform: 'Win32' });
    let stopRemaining = '';
    for (const kw of plan.keywords) {
      if (stopRemaining) {
        kwLog.push({ kw, skipped: true, reason: stopRemaining, doneAt: new Date().toISOString(), attempts: 0, complete: false, stopReason: 'skipped' });
        log('[' + tag + '] 跳过关键词:', kw, '（' + stopRemaining + '）');
        continue;
      }
      const maxAttempts = Math.max(1, Number(timing.keywordRetries || 2));
      let lastErr = '';
      let rateLimited = false;
      let blocked = false;
      let done = false;
      let tries = 0;
      for (let attempt = 1; attempt <= maxAttempts && !done; attempt += 1) {
        tries = attempt;
        if (attempt > 1) {
          log('[' + tag + '] 冷却', Math.round(timing.retryWait / 1000), '秒后再试:', kw);
          await sleep(timing.retryWait);
        }
        // 低频：距离上一次搜索结束至少隔 betweenMin~betweenMax
        await respectPace(paceFile, jitter(timing.betweenMin, timing.betweenMax), (m) => log('[' + tag + ']' + m));
        await cdp.send('Page.navigate', { url: HOME }, 30000);
        await sleep(jitter(timing.homeWaitMin, timing.homeWaitMax));
        log('[' + tag + '] 搜索:', kw, attempt > 1 ? '(第 ' + attempt + ' 次尝试)' : '');
        const kt = Date.now();
        const kAt = new Date().toISOString();
        try {
          const r = await searchFn(cdp, kw, { maxScroll, onLog: (m) => log('[' + tag + ']' + m) });
          let fresh = 0;
          for (const v of r.videos || []) {
            if (seen.has(v.id)) continue;
            seen.add(v.id);
            v.kw = kw;
            v.goalId = plan.goalId;
            all.push(v);
            fresh++;
          }
          kwLog.push({
            kw, got: (r.videos || []).length, fresh, ms: Date.now() - kt, at: kAt, doneAt: new Date().toISOString(),
            attempts: attempt, complete: r.complete === true, stopReason: r.stopReason || '', more: r.more, rounds: (r.log || []).length,
            rateLimited: !!r.rateLimited, pages: r.log,
          });
          log('[' + tag + ']  ', (r.videos || []).length, '条，新增', fresh, '条',
            r.complete === true ? '（已到底 has_more=0）' : '（未到底：' + (r.stopReason || '未知') + '，不是全量）');
          done = true;
        } catch (e) {
          lastErr = String(e.message).slice(0, 160);
          rateLimited = !!e.rateLimited || /搜索结果为空/.test(lastErr);
          blocked = !rateLimited;
          let t = 'n/a';
          try { t = String(await cdp.eval('document.title', 10000)); } catch (e2) { /* 页面可能已崩 */ }
          log('[' + tag + '] 失败:', lastErr, '| 当前页:', t);
        }
        writePace(paceFile);
      }
      if (!done) {
        kwLog.push({
          kw, err: lastErr, ms: 0, at: '', doneAt: new Date().toISOString(), attempts: tries,
          complete: false, stopReason: rateLimited ? 'rate-limited' : 'blocked', rateLimited,
        });
        stopRemaining = rateLimited
          ? '触发平台限流，已停止剩余关键词（不再继续请求）'
          : '搜索被拦截（滑块/登录态），已停止剩余关键词';
        log('[' + tag + ']  ', stopRemaining);
      }
    }
  } catch (e) {
    out.err = String((e && e.message) || e).slice(0, 200);
    log('[' + tag + '] 目标失败:', out.err);
  }

  let kept = all;
  if (minCmt > 0) kept = kept.filter((v) => v.cmt >= minCmt);
  kept.sort((a, b) => b.cmt - a.cmt);
  out.total = all.length;
  out.kept = kept.length;
  out.keywordLog = kwLog;
  // 整个目标算不算「全量」：每个关键词都必须 has_more=0 到底
  out.complete = kwLog.length > 0 && kwLog.every((k) => k.complete === true);

  const stamp = batch + (plan.goalId ? '.' + safeKey(plan.goalId) : '');
  const dir = ensureDir(path.join(stateDir, 'find'));
  const finishedAt = new Date().toISOString();
  out.finishedAt = finishedAt;
  out.durationMs = Date.now() - t0;
  out.jsonFile = writeJson(path.join(dir, stamp + '.json'), {
    batch, stamp,
    goalId: plan.goalId, goalText: plan.goalText, idea: plan.goalText || '',
    goals: plan.goalId ? [{ id: plan.goalId, text: plan.goalText }] : [],
    keywords: plan.keywords, criteria: plan.criteria, minCmt, audit: null,
    startedAt, finishedAt, durationMs: out.durationMs,
    err: out.err, complete: out.complete, keywordLog: kwLog, total: all.length, kept: kept.length, videos: kept,
  });
  out.urlFile = path.join(dir, stamp + '.urls.txt');
  fs.writeFileSync(out.urlFile, kept.map((v) => v.url).join('\n'), 'utf8');

  // 审核闸门：每个目标一份待审清单（判据用该目标的 criteria），开关关掉就不建
  if (fn1On) {
    // 人工审核回流：把上一轮「不通过」的示例（标题 + 理由）并入本轮审核队列的 examples，
    // AI 预筛 / 审核 prompt 会带上它们，下一轮判断就按人工纠偏过的口径来。
    const fb = buildFeedback(stateDir);
    const baseExamples = Array.isArray(rcfg.fn1.examples) ? rcfg.fn1.examples : [];
    const examples = feedbackExamples(fb, { goalId: plan.goalId, goalText: plan.goalText }, baseExamples);
    const usedFeedback = examples.length - Math.min(baseExamples.length, examples.length);
    const q = buildQueue(stateDir, 'fn1', stamp, kept.map((v, i) => ({
      i: i + 1, id: v.id, desc: v.desc, author: v.author, cmt: v.cmt, tags: v.tags, url: v.url,
      kw: v.kw || '', goalId: plan.goalId,
    })), { ...rcfg, fn1: { ...rcfg.fn1, criteria: plan.criteria || rcfg.fn1.criteria, examples } },
    { goalId: plan.goalId, goalText: plan.goalText, keywords: plan.keywords });
    out.review = { mode: rcfg.fn1.mode, queueFile: q.file, total: kept.length, stamp, feedbackExamples: usedFeedback };
    log('[' + tag + '] 审核已开启（' + rcfg.fn1.mode + '）：待审', kept.length, '条 →', q.file);
    if (usedFeedback > 0) log('[' + tag + '] 已并入人工审核沉淀示例', usedFeedback, '条（上一轮不通过的理由）');
    log('  审核结论写回后执行: node bin/review.mjs apply --point fn1 --stamp', stamp);
  }

  out.top = kept.slice(0, 10).map((v) => ({ desc: String(v.desc || '').slice(0, 40), cmt: v.cmt, kw: v.kw || '', goalId: v.goalId || '' }));
  return out;
}

export async function runFind(opts, deps = {}) {
  const o = opts || {};
  const searchFn = deps.searchVideos || searchVideos;
  const openFn = deps.openSession || openSession;
  const cwd = o.out || process.cwd();
  const outDir = ensureDir(outRoot(cwd));
  const stateDir = ensureDir(path.join(outDir, '_state'));
  const cfgFile = o.profile ? path.resolve(o.profile) : path.join(PKG_DIR, 'profiles', 'audit.json');
  const cfg = loadAuditConfig(cfgFile);
  const plans = normalizePlans(o, cfg);
  if (!plans.length || !plans.some((p) => p.keywords.length)) {
    throw new Error('没有可执行的计划：每个目标都需要自己的关键词（plans[].keywords），或在 profiles/audit.json 的 keywordGroups 里配置');
  }
  const maxScroll = Number(o.pages || 200);
  const minCmt = Number(o.minCmt || 0);
  const batch = String(o.stamp || localStamp());
  const hw = o.timing && o.timing.homeWait !== undefined ? Number(o.timing.homeWait) : null;
  const timing = {
    homeWaitMin: hw !== null ? hw : 8000,
    homeWaitMax: hw !== null ? hw : 14000,
    betweenMin: 25000, betweenMax: 60000,
    keywordRetries: 2, retryWait: 90000,
    ...(o.timing || {}),
  };
  const paceFile = path.join(stateDir, 'search-pacing.json');
  const rcfg = loadReviewConfig();
  const fn1On = pointEnabled(rcfg, 'fn1');
  const parallel = false;
  log('目标', plans.length, '个（串行：一次只跑一个目标、一个关键词，低频拟人节奏）；关键词', plans.map((p) => (p.goalId || 'single') + ':' + p.keywords.join('/')).join(' | '));

  const { session } = await openFn({ headless: o.headful !== true }, stateDir);
  let outs = [];
  try {
    for (const plan of plans) {
      outs.push(await runPlan({ session, plan, batch, stateDir, maxScroll, minCmt, rcfg, fn1On, searchFn, timing, paceFile }));
    }
  } finally {
    await session.close();
  }

  const plansOut = outs.map((p) => ({
    goalId: p.goalId, goalText: p.goalText, keywords: p.keywords, criteria: p.criteria,
    startedAt: p.startedAt, finishedAt: p.finishedAt, durationMs: p.durationMs,
    total: p.total, kept: p.kept, complete: p.complete,
    jsonFile: p.jsonFile, urlFile: p.urlFile, review: p.review, err: p.err,
    keywordLog: p.keywordLog, top: p.top,
  }));
  const single = plansOut.length === 1 ? plansOut[0] : null;
  return {
    idea: single ? single.goalText : plansOut.map((p) => p.goalText).join('；'),
    goals: plansOut.map((p) => p.goalId),
    keywords: single ? single.keywords.length : plansOut.reduce((s, p) => s + p.keywords.length, 0),
    batch, parallel, plans: plansOut,
    total: plansOut.reduce((s, p) => s + p.total, 0),
    kept: plansOut.reduce((s, p) => s + p.kept, 0),
    audit: null,
    review: single ? single.review : null,
    jsonFile: single ? single.jsonFile : null,
    urlFile: single ? single.urlFile : null,
    keywordLog: single ? single.keywordLog : undefined,
    top: single ? single.top : plansOut.flatMap((p) => p.top.map((t) => ({ ...t, goalId: p.goalId }))),
  };
}
