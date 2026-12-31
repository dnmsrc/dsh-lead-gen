#!/usr/bin/env node
// 数据中台 · 抓取对接自测（不启动浏览器、不联网）：
//   schema 迁移 / 事实直写幂等 / 资料队列 / 资料回写并入档案 / 分类版本 / 技能侧写入桥
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, openDbFile, tx } from '../data/lib/db.mjs';
import { importVideo, ingestClassificationRows, rebuildLeadPool } from '../data/lib/importer.mjs';
import { enqueueProfiles, pendingTasks, pendingCount, applyProfileResults, taskStats, requeueFailed } from '../data/lib/ingest.mjs';
import { openDatahub } from '../skills/douyin-comments/lib/datahub.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'datahub-selftest-'));
let passed = 0;
function check(name, cond, detail = '') {
  assert.ok(cond, `${name} 失败 ${detail}`);
  passed++;
  console.log(`  ✓ ${name}`);
}
const u = (uid, sec, nick) => ({ n: nick, uid, sec, uniq: `dy-${uid}`, sid: '1', av: '' });
const now = '2026-01-02T00:00:00.000Z';

try {
  // ── 1. schema 迁移 ───────────────────────────────────────────────────
  const a = openDb(tmp, 'selftest-a');
  const ver = a.db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  check('schema_version 升到 2', ver && ver.value === '2', JSON.stringify(ver));
  const cols = a.db.prepare('PRAGMA table_info(lead_profile)').all().map((c) => c.name);
  check('lead_profile 并入档案字段', cols.includes('nickname') && cols.includes('city') && cols.includes('profile_status'));
  check('profile_task 表已建', !!a.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='profile_task'").get());
  a.db.close();
  const a2 = openDb(tmp, 'selftest-a'); // 再次打开：迁移不会重复执行（ALTER TABLE 不会报错）
  check('重复打开不重跑迁移', a2.db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'migration:%'").get().n === 2);
  const db = a2.db;

  // ── 2. 抓取流程直写事实层 ─────────────────────────────────────────────
  const raw = {
    awemeId: '111', title: '视频A', shortTitle: 'A', folder: 'A', author: '作者A', loggedIn: true, apiTotal: 10,
    replyDays: 0, cutoff: 0, skippedTop: 0, skippedOld: 0, topCount: 2, replyCount: 1, profileOk: 0,
    fetchedAt: '2026-01-02T00:00:00.000Z',
    items: [
      { cid: 't1', text: '评论1', create_time: 100, digg: 2, reply_total: 1, ip: '四川', hot: false, digged: false, u: u('u1', 'sec1', '甲'), level: 1, root: 't1', pid: '' },
      { cid: 'r1', text: '回复1', create_time: 110, digg: 0, reply_total: 0, ip: '四川', hot: false, digged: false, u: u('u2', 'sec2', '乙'), level: 2, root: 't1', pid: 't1' },
      { cid: 't2', text: '评论2', create_time: 120, digg: 1, reply_total: 0, ip: '重庆', hot: false, digged: false, u: u('u1', 'sec1', '甲'), level: 1, root: 't2', pid: '' },
      { cid: 't2', text: '评论2', create_time: 120, digg: 1, reply_total: 0, ip: '重庆', hot: false, digged: false, u: u('u1', 'sec1', '甲'), level: 1, root: 't2', pid: '' },
    ],
    profiles: {},
  };
  const r1 = tx(db, () => importVideo(db, { folder: 'A', jsonPath: '(direct)', json: raw }, now));
  check('事实层写入：去重后 3 条', r1.unique === 3 && r1.duplicates === 1, JSON.stringify(r1));
  check('评论表 3 行', db.prepare('SELECT COUNT(*) AS n FROM comment').get().n === 3);
  tx(db, () => importVideo(db, { folder: 'A', jsonPath: '(direct)', json: raw }, '2026-01-02T01:00:00.000Z'));
  check('重复抓取幂等：仍 3 行', db.prepare('SELECT COUNT(*) AS n FROM comment').get().n === 3);

  // ── 3. 资料任务入队 ───────────────────────────────────────────────────
  const q1 = tx(db, () => enqueueProfiles(db, '111', now));
  check('两位作者入队', q1.queued === 2 && q1.pending === 2, JSON.stringify(q1));
  const q2 = tx(db, () => enqueueProfiles(db, '111', now));
  check('重复入队不新增', q2.queued === 0 && q2.pending === 2, JSON.stringify(q2));
  check('pendingTasks 取到 2 条', pendingTasks(db, 10).length === 2 && pendingCount(db) === 2);

  // ── 4. 资料回写 + 档案并入 ────────────────────────────────────────────
  const res = tx(db, () => applyProfileResults(db, [
    { sec: 'sec1', uid: 'u1', status: 'ok', row: { n: '甲', gender: 1, age: 30, city: '成都', province: '四川', sig: '签名', fans: 12, aweme: 3, school: '川大' } },
    { sec: 'sec2', uid: 'u2', status: 'error', error: '页面请求失败(eval_timeout)' },
  ], now));
  check('资料回写：1 成功 1 失败，队列清空', res.ok === 1 && res.error === 1 && res.pending === 0, JSON.stringify(res));
  check('任务状态：done 1 / error 1', taskStats(db).done === 1 && taskStats(db).error === 1);
  const pf = db.prepare("SELECT fetch_status, nickname, city, age FROM user_profile WHERE user_id='u1'").get();
  check('user_profile 写入成功', pf.fetch_status === 'ok' && pf.nickname === '甲' && pf.city === '成都' && pf.age === 30, JSON.stringify(pf));

  // 分类 + 线索池
  tx(db, () => ingestClassificationRows(db, '111', [
    { cid: 't1', code: 'A', name: 'A-强意向', grade: 'A', gradeName: 'A-高意向', action: '主动', days: 1, group: '近3天' },
    { cid: 'r1', code: 'B', name: 'B-意向', grade: 'B', gradeName: 'B-意向', action: '跟进', days: 2, group: '近3天' },
    { cid: 't2', code: 'C', name: 'C-附和', grade: 'C', gradeName: 'C-观察', action: '不主动', days: 0.1, group: '近3天' },
  ], 'rules-test', now));
  tx(db, () => rebuildLeadPool(db, 'rules-test', now));
  const lp = db.prepare("SELECT * FROM lead_profile WHERE user_id='u1'").get();
  check('档案并入资料：昵称/城市/资料状态', lp.nickname === '甲' && lp.city === '成都' && lp.profile_status === 'ok', JSON.stringify({ n: lp.nickname, c: lp.city, s: lp.profile_status }));
  check('档案评级与证据：u1 最高 A，2 条证据', lp.grade === 'A' && db.prepare("SELECT COUNT(*) AS n FROM lead_evidence WHERE user_id='u1'").get().n === 2);

  // AI 字段不被重算覆盖
  db.prepare("UPDATE lead_profile SET summary='已有摘要', tags='[\"a\"]', ai_analysis='{\"x\":1}' WHERE user_id='u1'").run();
  tx(db, () => rebuildLeadPool(db, 'rules-test', now));
  const lp2 = db.prepare("SELECT summary, tags, ai_analysis FROM lead_profile WHERE user_id='u1'").get();
  check('重算线索池不覆盖 AI 字段', lp2.summary === '已有摘要' && lp2.tags === '["a"]' && lp2.ai_analysis === '{"x":1}', JSON.stringify(lp2));

  // 失败任务可重入队
  const rq = tx(db, () => requeueFailed(db, now));
  check('失败任务可重新入队', rq.requeued === 1 && pendingCount(db) === 1, JSON.stringify(rq));
  // 已有 ok 资料的人不再入队
  const q3 = tx(db, () => enqueueProfiles(db, '111', now));
  check('已有 ok 资料的人不再入队', q3.queued === 0, JSON.stringify(q3));

  // ── 5. 技能侧写入桥（环境变量传库路径）────────────────────────────────
  process.env.LEADGEN_DATAHUB_DB = a2.file;
  process.env.LEADGEN_DATAHUB_LIB = path.resolve('data', 'lib');
  const bridge = await openDatahub(tmp, {});
  check('技能侧能打开同一会话库', !!bridge && bridge.file === a2.file, bridge && bridge.file);
  const r2 = bridge.dbm.tx(bridge.db, () => bridge.imp.importVideo(bridge.db, {
    folder: 'B', jsonPath: '(direct)',
    json: { ...raw, awemeId: '222', title: '视频B', items: [{ cid: 't9', text: 'x', create_time: 5, digg: 0, reply_total: 0, ip: '', hot: false, digged: false, u: u('u9', 'sec9', '丙'), level: 1, root: 't9', pid: '' }], profiles: {} },
  }, now));
  check('技能侧直写事实层', r2.unique === 1 && bridge.db.prepare('SELECT COUNT(*) AS n FROM comment').get().n === 4);
  bridge.close();
  db.close();

  console.log(`\n全部通过：${passed} 项`);
} finally {
  delete process.env.LEADGEN_DATAHUB_DB;
  delete process.env.LEADGEN_DATAHUB_LIB;
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
}
