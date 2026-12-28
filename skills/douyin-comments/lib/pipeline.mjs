/**
 * pipeline.mjs — Fn 1 的完整流程（可被 CLI 和测试直接调用）
 *
 * 抽出来的原因：ESM 模块在同一进程内会被缓存，脚本里改完再 import 拿到的是旧代码，
 * 之前的调试验证被这一点坑过。核心逻辑放库里，CLI 只做参数解析和打印。
 *
 * 多目标（2026-12-28）：调用方给 plans（每个目标一组关键词），每个目标跑一条独立的 Fn1：
 *   - 各开一个页签，并行搜索；每个目标的候选池 / 关键词记录 / 产出文件全部独立；
 *   - 批次号相同、按目标后缀区分：find/<批次>.<目标ID>.json、reviews/fn1/<批次>.<目标ID>.queue.json；
 *   - 一个目标失败不影响其它目标（错误写进该目标自己的结果）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { outRoot, ensureDir, log, writeJson, PKG_DIR } from './cli.mjs';
import { openSession } from './flow.mjs';
import { searchVideos, HOME } from './search.mjs';
import { loadAuditConfig } from './audit.mjs';
import { loadReviewConfig, pointEnabled, buildQueue } from './review.mjs';
import { UA } from './douyin.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/**
 * 入参 → 计划列表（纯函数，自检直接测它）。
 * 有 plans：每个目标一组关键词（多目标并行）。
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

/** 单个目标的 Fn1：独立页签、独立候选池、独立产出与审核队列 */
async function runPlan(ctx) {
  const { session, plan, batch, stateDir, maxScroll, minCmt, rcfg, fn1On, searchFn, timing, parallel } = ctx;
  const tag = plan.goalId || 'single';
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const all = [];
  const seen = new Set();
  const kwLog = [];
  const out = {
    goalId: plan.goalId, goalText: plan.goalText, keywords: plan.keywords, criteria: plan.criteria,
    startedAt, finishedAt: '', durationMs: 0, total: 0, kept: 0,
    jsonFile: '', urlFile: '', review: null, err: '', top: [],
  };
  try {
    // 多目标并行必须各开独立窗口：同窗口的后台页签会被浏览器暂停懒加载，翻不到底
    const { cdp } = await session.open('about:blank', { newWindow: !!parallel });
    // Network.enable 必须早于第一次导航：实测在导航之后才开启，会漏掉页面随后发出的搜索请求
    await cdp.send('Network.enable');
    await cdp.send('Network.setUserAgentOverride', { userAgent: UA, acceptLanguage: 'zh-CN,zh;q=0.9', platform: 'Win32' });
    for (const kw of plan.keywords) {
      // 抖音搜索会偶发空结果（限流）或没捕获到请求：同一个关键词最多再试一次，失败不影响其它关键词
      const maxAttempts = Number(timing.keywordRetries || 2);
      let lastErr = '';
      let done = false;
      for (let attempt = 1; attempt <= maxAttempts && !done; attempt += 1) {
        await cdp.send('Page.navigate', { url: HOME }, 30000);
        await sleep(timing.homeWait);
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
          kwLog.push({ kw, got: (r.videos || []).length, fresh, ms: Date.now() - kt, at: kAt, doneAt: new Date().toISOString(), pages: r.log, attempts: attempt });
          log('[' + tag + ']  ', (r.videos || []).length, '条，新增', fresh, '条');
          done = true;
        } catch (e) {
          lastErr = String(e.message).slice(0, 120);
          let t = 'n/a';
          try { t = String(await cdp.eval('document.title', 10000)); } catch (e2) { /* 页面可能已崩 */ }
          log('[' + tag + '] 失败:', lastErr, '| 当前页:', t);
          if (attempt < maxAttempts) await sleep(timing.retryWait || 8000);
        }
      }
      if (!done) {
        kwLog.push({ kw, err: lastErr, ms: 0, at: '', doneAt: new Date().toISOString(), attempts: maxAttempts });
      }
      await sleep(timing.betweenMin + Math.floor(Math.random() * Math.max(1, timing.betweenMax - timing.betweenMin)));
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
    err: out.err, keywordLog: kwLog, total: all.length, kept: kept.length, videos: kept,
  });
  out.urlFile = path.join(dir, stamp + '.urls.txt');
  fs.writeFileSync(out.urlFile, kept.map((v) => v.url).join('\n'), 'utf8');

  // 审核闸门：每个目标一份待审清单（判据用该目标的 criteria），开关关掉就不建
  if (fn1On) {
    const q = buildQueue(stateDir, 'fn1', stamp, kept.map((v, i) => ({
      i: i + 1, id: v.id, desc: v.desc, author: v.author, cmt: v.cmt, tags: v.tags, url: v.url,
      kw: v.kw || '', goalId: plan.goalId,
    })), { ...rcfg, fn1: { ...rcfg.fn1, criteria: plan.criteria || rcfg.fn1.criteria } },
    { goalId: plan.goalId, goalText: plan.goalText, keywords: plan.keywords });
    out.review = { mode: rcfg.fn1.mode, queueFile: q.file, total: kept.length, stamp };
    log('[' + tag + '] 审核已开启（' + rcfg.fn1.mode + '）：待审', kept.length, '条 →', q.file);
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
  const timing = { homeWait: 11000, betweenMin: 4000, betweenMax: 7000, keywordRetries: 2, retryWait: 8000, ...(o.timing || {}) };
  const rcfg = loadReviewConfig();
  const fn1On = pointEnabled(rcfg, 'fn1');
  const parallel = plans.length > 1;
  log('目标', plans.length, '个' + (parallel ? '（并行：每个目标一个页签）' : '') + '；关键词', plans.map((p) => (p.goalId || 'single') + ':' + p.keywords.join('/')).join(' | '));

  const { session } = await openFn({ headless: o.headful !== true }, stateDir);
  let outs = [];
  try {
    outs = await Promise.all(plans.map((plan) => runPlan({ session, plan, batch, stateDir, maxScroll, minCmt, rcfg, fn1On, searchFn, timing, parallel })));
  } finally {
    await session.close();
  }

  const plansOut = outs.map((p) => ({
    goalId: p.goalId, goalText: p.goalText, keywords: p.keywords, criteria: p.criteria,
    startedAt: p.startedAt, finishedAt: p.finishedAt, durationMs: p.durationMs,
    total: p.total, kept: p.kept, jsonFile: p.jsonFile, urlFile: p.urlFile, review: p.review, err: p.err,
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
