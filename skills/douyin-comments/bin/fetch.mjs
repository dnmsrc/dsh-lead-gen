#!/usr/bin/env node
/**
 * fetch.mjs — 第 2 步：抓取整棵评论树（一级 + 全部回复 + 用户公开资料），输出原始数据 JSON
 * 用法: node bin/fetch.mjs --url <链接> [--reply-days 3] [--no-replies] [--no-profile] [--out <工作区>]
 *   --reply-days N   只保留最近 N 天的回复（默认 3；0 = 不限）
 *   --no-replies     只抓一级评论
 *   --no-profile     不抓用户主页资料（更快）
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, workspaceRoot, outRoot, log, printResult, writeJson, ensureDir } from '../lib/cli.mjs';
import { resolveAwemeId, readMeta, collectComments, collectProfiles, NOTE_URL } from '../lib/douyin.mjs';
import { openSession, ensureLogin, gotoNote } from '../lib/flow.mjs';
import { resolveVideoDir } from '../lib/video.mjs';
import { readCsv } from '../lib/table.mjs';
import { stamp } from '../lib/table.mjs';
import { openDatahub } from '../lib/datahub.mjs';

const args = parseArgs(process.argv);
const url = args.url || args.aweme || args._[0];
if (!url) {
  console.error('用法: node bin/fetch.mjs --url <短链|作品链接|作品ID> [--reply-days 3] [--no-replies] [--no-profile]');
  process.exit(1);
}

const ws = workspaceRoot(args.out);
const outDir = ensureDir(outRoot(ws));
const stateDir = ensureDir(path.join(outDir, '_state'));
const replyDays = args['reply-days'] === undefined ? 3 : Number(args['reply-days']);
const includeReplies = !args['no-replies'];
const dh = await openDatahub(ws, args);

let session = null;
try {
  const awemeId = await resolveAwemeId(url);
  log('作品ID:', awemeId);

  const s = await openSession(args, stateDir);
  session = s.session;
  const { cdp, loggedIn } = await ensureLogin(session, args);

  await gotoNote(cdp, NOTE_URL(awemeId), 8000);
  const meta = await readMeta(cdp);
  log('作品:', meta.title, '| 作者:', meta.author, '| 页面评论数:', meta.commentCount);

  const preFolder = resolveVideoDir(outDir, awemeId, meta.title).folder;
  const preDataDir = path.join(outDir, '_state', 'data', preFolder);
  const isFirstRun = !fs.existsSync(path.join(preDataDir, preFolder + '-总评论.csv'));
  const effReplyDays = isFirstRun ? 0 : replyDays;
  let knownRoots = [];
  if (!isFirstRun) {
    const csvRows = readCsv(fs.readFileSync(path.join(preDataDir, preFolder + '-总评论.csv'), 'utf8'));
    const h = csvRows[0] || [];
    const ri = h.indexOf('所属一级评论ID');
    const li = h.indexOf('层级');
    const set = new Set();
    for (const row of csvRows.slice(1)) {
      if (Number(row[li]) > 1 && row[ri]) set.add(row[ri]);
    }
    knownRoots = [...set];
  }
  log('模式:', isFirstRun
    ? '首次全量（回复不限时间窗口）'
    : '增量（已抓过的 ' + knownRoots.length + ' 条一级评论只补最近 ' + replyDays + ' 天；没抓过的补全量）');

  const t0 = Date.now();
  const r = await collectComments(cdp, awemeId, {
    maxPages: Number(args['max-pages'] || 200),
    maxReplyPages: Number(args['max-reply-pages'] || 50),
    replyDays: effReplyDays,
    includeReplies,
    knownRoots,
    onLog: log,
  });
  log('一级评论:', r.tops.length, '| 窗口内回复:', r.replies.length, '| 接口 total:', r.apiTotal);
  log('回复窗口: 最近', effReplyDays === 0 ? '不限' : effReplyDays + ' 天', '| 跳过整条(早于窗口)', r.skippedTop, '| 丢弃窗口外回复', r.skippedOld, '| 耗时', Math.round((Date.now() - t0) / 1000) + 's');
  if (r.aborted) log('注意: 回复接口连续失败，已提前停止');
  if (r.listErr) log('注意: 一级评论接口异常', r.listErr);

  const repMap = new Map(r.replies.map((c) => [c.cid, c]));
  const lvMemo = new Map();
  const levelOf = (c) => {
    if (lvMemo.has(c.cid)) return lvMemo.get(c.cid);
    const pid = c.pid || c.root;
    let v = 2;
    if (pid && pid !== c.root && repMap.has(pid)) v = levelOf(repMap.get(pid)) + 1;
    lvMemo.set(c.cid, v);
    return v;
  };

  const byId = new Map();
  for (const t of r.tops) byId.set(t.cid, { ...t, level: 1, root: t.cid, pid: '' });
  for (const c of r.replies) byId.set(c.cid, { ...c, level: levelOf(c) });

  const kids = new Map();
  for (const c of r.replies) {
    const p = c.pid && repMap.has(c.pid) ? c.pid : c.root;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(c.cid);
  }
  const ordered = [];
  const walk = (cid) => {
    const node = byId.get(cid);
    if (!node) return;
    ordered.push(node);
    const ks = (kids.get(cid) || []).slice().sort((a, b) => (byId.get(a).create_time || 0) - (byId.get(b).create_time || 0));
    for (const k of ks) walk(k);
  };
  const topsSorted = r.tops.slice().sort((a, b) => (b.create_time || 0) - (a.create_time || 0));
  for (const t of topsSorted) walk(t.cid);

  // 资料抓取：接入数据中台时默认异步（入队 → 后台 worker），不阻塞评论抓取；
  // 独立 CLI（没传数据中台库路径）仍按老办法同步抓。
  const asyncProfiles = !!dh && args['sync-profiles'] !== true;
  let profiles = {};
  let profileOk = 0;
  const secs = Array.from(new Set(ordered.map((x) => (x.u && x.u.sec) || '').filter(Boolean)));
  if (args['no-profile']) {
    log('按 --no-profile 跳过用户资料');
  } else if (asyncProfiles) {
    log('用户资料: 后台异步（' + secs.length + ' 位作者入队），评论抓取不等资料');
  } else {
    log('抓取用户公开资料:', secs.length, '人');
    profiles = await collectProfiles(cdp, secs, { onLog: log });
    profileOk = Object.keys(profiles).filter((k) => k !== '__aborted' && !profiles[k].err).length;
    log('资料成功:', profileOk, '/', secs.length, profiles.__aborted ? '(触发风控提前停止)' : '');
  }

  const { folder, short, dir } = resolveVideoDir(outDir, awemeId, meta.title);
  const rawDir = ensureDir(path.join(dir, '原始数据'));
  const now = new Date();
  const rawFile = path.join(rawDir, stamp(now) + '.json');

  const payload = {
    awemeId,
    title: meta.title || '',
    shortTitle: short,
    folder,
    author: meta.author || '',
    commentCount: meta.commentCount || '',
    loggedIn,
    apiTotal: r.apiTotal,
    replyDays: effReplyDays,
    cutoff: r.cutoff,
    skippedTop: r.skippedTop,
    skippedOld: r.skippedOld,
    topCount: r.tops.length,
    replyCount: r.replies.length,
    profileOk,
    fetchedAt: now.toISOString(),
    items: ordered,
    profiles,
  };
  writeJson(rawFile, payload);

  // 抓完一个视频即入数据中台：事实层（video / comment）立刻可查；资料任务入队，由后台 worker 慢慢抓。
  let datahub = null;
  if (dh) {
    const nowIso = now.toISOString();
    datahub = dh.dbm.tx(dh.db, () => {
      const r = dh.imp.importVideo(dh.db, { folder, jsonPath: rawFile, json: payload }, nowIso);
      const q = dh.ing.enqueueProfiles(dh.db, awemeId, nowIso);
      dh.db.prepare('INSERT OR REPLACE INTO analysis_run (run_id, kind, version, created_at, note) VALUES (?,?,?,?,?)')
        .run('fetch-' + awemeId + '-' + nowIso, 'fetch', 'fetch-v1', nowIso,
          '抓取评论并入事实层：' + r.unique + ' 条（去重 ' + r.duplicates + '），资料任务入队 ' + q.queued);
      return { file: dh.file, unique: r.unique, duplicates: r.duplicates, queuedProfiles: q.queued, pendingProfiles: q.pending };
    });
    dh.close();
  }

  printResult({
    awemeId, title: meta.title, shortTitle: short, folder, videoDir: dir,
    loggedIn, apiTotal: r.apiTotal,
    topCount: r.tops.length, replyCount: r.replies.length, total: ordered.length,
    replyDays: effReplyDays, skippedTop: r.skippedTop, skippedOld: r.skippedOld,
    profileOk, rawFile,
    datahub,
  });
} finally {
  if (session) await session.close();
}
