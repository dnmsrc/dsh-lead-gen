#!/usr/bin/env node
// 数据中台 · 自测：幂等、去重、完整性判定、线索池聚合、会话隔离
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, tx } from '../lib/db.mjs';
import { discoverVideos, importVideo, importClassifications, rebuildLeadPool, CLASSIFY_VERSION } from '../lib/importer.mjs';
import { verifyAll } from '../lib/verifier.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'datahub-selftest-'));
let passed = 0;
function check(name, cond, detail = '') {
  assert.ok(cond, `${name} 失败 ${detail}`);
  passed++;
  console.log(`  ✓ ${name}`);
}
function u(uid, sec, nick) { return { n: nick, uid, sec, uniq: `dy-${uid}`, sid: '1', av: '' }; }

try {
  const outDir = path.join(tmp, '产出');
  const rawA = path.join(outDir, '视频A', '原始数据');
  const rawB = path.join(outDir, '视频B', '原始数据');
  const cls = path.join(outDir, '_state', 'classify');
  fs.mkdirSync(rawA, { recursive: true });
  fs.mkdirSync(rawB, { recursive: true });
  fs.mkdirSync(cls, { recursive: true });

  const t2 = { cid: 't2', text: '评论2', create_time: 120, digg: 1, reply_total: 0, ip: '重庆', hot: false, digged: false, u: u('u1', 'sec1', '甲'), level: 1, root: 't2', pid: '' };
  fs.writeFileSync(path.join(rawA, '20260101-000000.json'), JSON.stringify({
    awemeId: '111', title: '视频A', shortTitle: 'A', author: '作者A', loggedIn: true, apiTotal: 10, replyDays: 0, cutoff: 0,
    skippedTop: 0, skippedOld: 0, topCount: 2, replyCount: 1, profileOk: 1, fetchedAt: '2026-01-01T00:00:00.000Z',
    items: [
      { cid: 't1', text: '评论1', create_time: 100, digg: 2, reply_total: 1, ip: '四川', hot: false, digged: false, u: u('u1', 'sec1', '甲'), level: 1, root: 't1', pid: '' },
      { cid: 'r1', text: '回复1', create_time: 110, digg: 0, reply_total: 0, ip: '四川', hot: false, digged: false, u: u('u2', 'sec2', '乙'), level: 2, root: 't1', pid: 't1' },
      t2, t2,
    ],
    profiles: {
      sec1: { n: '甲', gender: 1, age: -1, city: '成都', province: '四川', sig: '签名', fans: 5, aweme: 3, school: '', ent: '', cv: '' },
      sec2: { err: 'timeout' },
      __aborted: true,
    },
  }));
  fs.writeFileSync(path.join(rawB, '20260101-000000.json'), JSON.stringify({
    awemeId: '222', title: '视频B', shortTitle: 'B', author: '作者B', loggedIn: true, apiTotal: 5, replyDays: 0, cutoff: 0,
    skippedTop: 0, skippedOld: 0, topCount: 1, replyCount: 0, profileOk: 0, fetchedAt: '2026-01-01T00:00:00.000Z',
    items: [
      { cid: 't3', text: '评论3', create_time: 200, digg: 0, reply_total: 2, ip: '北京', hot: false, digged: false, u: u('u3', 'sec3', '丙'), level: 1, root: 't3', pid: '' },
    ],
    profiles: {},
  }));
  fs.writeFileSync(path.join(cls, 'A.json'), JSON.stringify({
    awemeId: '111', generatedAt: '2026-01-01T00:01:00.000Z',
    rows: [
      { cid: 't1', code: 'A', name: 'A-强意向', grade: 'A', gradeName: 'A-高意向', action: '主动', days: 1, group: '近3天' },
      { cid: 'r1', code: 'B', name: 'B-意向', grade: 'B', gradeName: 'B-意向', action: '跟进', days: 2, group: '近3天' },
      { cid: 't2', code: 'C', name: 'C-附和', grade: 'C', gradeName: 'C-观察', action: '不主动', days: 0.1, group: '近3天' },
    ],
  }));

  const ws = tmp;
  const videos = discoverVideos(outDir);
  check('发现 2 个视频', videos.length === 2, `实际 ${videos.length}`);

  // 第一次导入
  const a = openDb(ws, 'selftest-a');
  const stats = videos.map((v) => tx(a.db, () => importVideo(a.db, v, '2026-01-01T00:00:00.000Z')));
  check('视频A 重复条目被去重', stats[0].items === 4 && stats[0].unique === 3 && stats[0].duplicates === 1, JSON.stringify(stats[0]));
  tx(a.db, () => importClassifications(a.db, outDir, CLASSIFY_VERSION, '2026-01-01T00:00:00.000Z'));
  tx(a.db, () => rebuildLeadPool(a.db, CLASSIFY_VERSION, '2026-01-01T00:00:00.000Z'));
  const r1 = verifyAll(a.db, 'selftest-a', '2026-01-01T00:00:00.000Z');
  const va = r1.videos.find((v) => v.awemeId === '111');
  const vb = r1.videos.find((v) => v.awemeId === '222');
  check('视频A 评论完整', va.status === 'complete', JSON.stringify(va));
  check('视频A 回复数对齐', va.replyFetched === 1 && va.replyExpected === 1, JSON.stringify(va));
  check('视频B 判为部分（缺回复）', vb.status === 'partial' && vb.replyFetched === 0 && vb.replyExpected === 2, JSON.stringify(vb));
  check('线索池 3 个用户档案', r1.totals.leadProfiles === 3, JSON.stringify(r1.totals));
  check('线索证据 3 条', r1.totals.leadEvidence === 3, JSON.stringify(r1.totals));
  const lp = a.db.prepare("SELECT * FROM lead_profile WHERE user_id = 'u1'").get();
  check('用户 u1 最高评级 A', lp.grade === 'A', lp.grade);
  check('用户 u1 评论 2 条、视频 1 个', lp.comment_count === 2 && lp.video_count === 1, JSON.stringify(lp));
  check('用户 u1 类别计数 A:1 C:1', lp.codes === '{"A":1,"C":1}', lp.codes);
  const pf = a.db.prepare("SELECT fetch_status, nickname, age FROM user_profile WHERE user_id = 'u1'").get();
  check('用户 u1 资料 ok', pf.fetch_status === 'ok' && pf.nickname === '甲' && pf.age === -1, JSON.stringify(pf));
  const pe = a.db.prepare("SELECT fetch_status FROM user_profile WHERE user_id = 'u2'").get();
  check('用户 u2 资料 error', pe.fetch_status === 'error', JSON.stringify(pe));

  // 第二次导入：幂等
  const before = { ...r1.totals };
  for (const v of videos) tx(a.db, () => importVideo(a.db, v, '2026-01-01T01:00:00.000Z'));
  tx(a.db, () => importClassifications(a.db, outDir, CLASSIFY_VERSION, '2026-01-01T01:00:00.000Z'));
  tx(a.db, () => rebuildLeadPool(a.db, CLASSIFY_VERSION, '2026-01-01T01:00:00.000Z'));
  const r2 = verifyAll(a.db, 'selftest-a', '2026-01-01T01:00:00.000Z');
  check('重复导入后计数不变（幂等）', JSON.stringify(r2.totals) === JSON.stringify(before), `${JSON.stringify(before)} → ${JSON.stringify(r2.totals)}`);
  check('首次导入时间未被覆盖', a.db.prepare("SELECT first_imported_at, last_imported_at FROM video WHERE aweme_id = '111'").get().first_imported_at === '2026-01-01T00:00:00.000Z');

  // 会话隔离
  const b = openDb(ws, 'selftest-b');
  check('另一会话是空库', b.db.prepare('SELECT COUNT(*) AS n FROM video').get().n === 0);
  check('两库文件不同', a.file !== b.file && fs.existsSync(a.file) && fs.existsSync(b.file));
  check('运行期库在工作区 .leadgen/sessions/<sid>/datahub 下', a.file === path.join(ws, '.leadgen', 'sessions', 'selftest-a', 'datahub', 'datahub.db'), a.file);
  a.db.close();
  b.db.close();
  console.log(`\n全部通过：${passed} 项`);
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
}
