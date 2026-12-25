/**
 * pipeline.mjs — Fn 1 的完整流程（可被 CLI 和测试直接调用）
 *
 * 抽出来的原因：ESM 模块在同一进程内会被缓存，脚本里改完再 import 拿到的是旧代码，
 * 之前的调试验证被这一点坑过。核心逻辑放库里，CLI 只做参数解析和打印。
 */
import fs from 'node:fs';
import path from 'node:path';
import { outRoot, ensureDir, log, writeJson, PKG_DIR } from './cli.mjs';
import { openSession } from './flow.mjs';
import { searchVideos, HOME } from './search.mjs';
import { loadAuditConfig, auditVideos } from './audit.mjs';
import { UA } from './douyin.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function pickKeywords(cfg, explicit) {
  if (explicit && explicit.length) return explicit;
  const g = (cfg && cfg.keywordGroups) || {};
  const out = [];
  for (const k of Object.keys(g)) for (const w of g[k]) out.push(w);
  return out;
}

export async function runFind(opts) {
  const o = opts || {};
  const idea = String(o.idea || '').trim();
  const cwd = o.out || process.cwd();
  const outDir = ensureDir(outRoot(cwd));
  const stateDir = ensureDir(path.join(outDir, '_state'));
  const cfgFile = o.profile ? path.resolve(o.profile) : path.join(PKG_DIR, 'profiles', 'audit.json');
  const cfg = loadAuditConfig(cfgFile);
  const keywords = pickKeywords(cfg, o.keywords);
  if (!keywords.length) throw new Error('没有关键词：用 --keywords 指定，或在 profiles/audit.json 的 keywordGroups 里配置');
  const maxScroll = Number(o.pages || 200);
  const minCmt = Number(o.minCmt || 0);
  log('关键词', keywords.length, '组；每组最多滚', maxScroll, '轮（滚到 has_more=0 自动停）');

  const all = [];
  const seen = new Set();
  const kwLog = [];
  const { session } = await openSession({ headless: o.headful !== true }, stateDir);
  try {
    const { cdp } = await session.open('about:blank');
    // Network.enable 必须早于第一次导航：实测在导航之后才开启，会漏掉页面随后发出的搜索请求
    await cdp.send('Network.enable');
    await cdp.send('Network.setUserAgentOverride', { userAgent: UA, acceptLanguage: 'zh-CN,zh;q=0.9', platform: 'Win32' });
    for (const kw of keywords) {
      await cdp.send('Page.navigate', { url: HOME }, 30000);
      await sleep(11000);
      log('搜索:', kw);
      try {
        const r = await searchVideos(cdp, kw, { maxScroll, onLog: log });
        let fresh = 0;
        for (const v of r.videos) {
          if (seen.has(v.id)) continue;
          seen.add(v.id);
          v.kw = kw;
          all.push(v);
          fresh++;
        }
        kwLog.push({ kw, got: r.videos.length, fresh, pages: r.log });
        log('  ', r.videos.length, '条，新增', fresh, '条');
      } catch (e) {
        let t = 'n/a';
        try { t = String(await cdp.eval('document.title', 10000)); } catch (e2) { /* 页面可能已崩 */ }
        kwLog.push({ kw, err: String(e.message).slice(0, 120), pageTitle: t });
        log('  失败:', String(e.message).slice(0, 120), '| 当前页:', t);
      }
      await sleep(2500 + Math.floor(Math.random() * 2000));
    }
  } finally {
    await session.close();
  }

  log('候选合计', all.length, '条（去重后）');
  let kept = all;
  if (minCmt > 0) {
    kept = kept.filter((v) => v.cmt >= minCmt);
    log('评论数 >=', minCmt, '过滤后', kept.length, '条');
  }
  kept.sort((a, b) => b.cmt - a.cmt);

  let auditInfo = null;
  if (o.audit) {
    const r = await auditVideos(kept, idea || keywords.join('、'), { config: cfg, onLog: log });
    auditInfo = { ok: r.ok, skipped: !!r.skipped, err: r.err || null, count: r.count || 0 };
    kept = r.audited;
    if (r.skipped) log('AI 审核跳过：', r.err);
    else {
      const before = kept.length;
      kept = kept.filter((v) => v.aiKeep !== false);
      log('AI 审核：', before, '→', kept.length, '条');
    }
  }

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const dir = ensureDir(path.join(stateDir, 'find'));
  const jsonFile = writeJson(path.join(dir, stamp + '.json'), {
    idea, keywords, minCmt, audit: auditInfo, keywordLog: kwLog, total: all.length, kept: kept.length, videos: kept,
  });
  const urlFile = path.join(dir, stamp + '.urls.txt');
  fs.writeFileSync(urlFile, kept.map((v) => v.url).join('\n'), 'utf8');

  return {
    idea, keywords: keywords.length, total: all.length, kept: kept.length,
    audit: auditInfo, jsonFile, urlFile, keywordLog: kwLog,
    top: kept.slice(0, 10).map((v) => ({ desc: v.desc.slice(0, 40), cmt: v.cmt, score: v.aiScore ?? null, why: v.aiWhy ?? null })),
  };
}