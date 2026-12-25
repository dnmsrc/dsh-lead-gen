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

  const auditInfo = null;

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const dir = ensureDir(path.join(stateDir, 'find'));
  const jsonFile = writeJson(path.join(dir, stamp + '.json'), {
    idea, keywords, minCmt, audit: auditInfo, keywordLog: kwLog, total: all.length, kept: kept.length, videos: kept,
  });
  const urlFile = path.join(dir, stamp + '.urls.txt');
  fs.writeFileSync(urlFile, kept.map((v) => v.url).join('\n'), 'utf8');

  // 审核闸门：开关开着就导出待审清单，不在这里过滤。
  // 审核由会话内的 agent（或人）完成，结论写回 result.json 后用 review.mjs apply 合并。
  let reviewInfo = null;
  const rcfg = loadReviewConfig();
  if (pointEnabled(rcfg, 'fn1')) {
    const q = buildQueue(stateDir, 'fn1', stamp, kept.map((v, i) => ({
      i: i + 1, id: v.id, desc: v.desc, author: v.author, cmt: v.cmt, tags: v.tags, url: v.url, kw: v.kw || '',
    })), rcfg);
    reviewInfo = { mode: rcfg.fn1.mode, queueFile: q.file, total: kept.length, stamp };
    log('审核已开启（' + rcfg.fn1.mode + '）：待审', kept.length, '条 →', q.file);
    log('  审核结论写回后执行: node bin/review.mjs apply --point fn1 --stamp', stamp);
  }

  return {
    idea, keywords: keywords.length, total: all.length, kept: kept.length,
    audit: auditInfo, review: reviewInfo, jsonFile, urlFile, keywordLog: kwLog,
    top: kept.slice(0, 10).map((v) => ({ desc: v.desc.slice(0, 40), cmt: v.cmt, score: v.aiScore ?? null, why: v.aiWhy ?? null })),
  };
}