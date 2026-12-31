#!/usr/bin/env node
// 数据中台 · 对账校验入口
// 用法：node data/scripts/verify.mjs [--workspace <路径>] [--session <会话ID>] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../lib/db.mjs';
import { resolveWorkspace, resolveSessionId, datahubRoot } from '../lib/paths.mjs';
import { verifyAll } from '../lib/verifier.mjs';

const argv = process.argv.slice(2);
function opt(name) { const k = argv.indexOf(name); return k >= 0 ? argv[k + 1] : undefined; }

const workspace = resolveWorkspace(opt('--workspace'));
const sid = resolveSessionId(opt('--session'));
const now = new Date().toISOString();
const { db, file } = openDb(workspace, sid);
const report = verifyAll(db, sid, now);
report.workspace = workspace;
report.db = file;

const reports = path.join(datahubRoot(workspace, sid), 'reports');
fs.mkdirSync(reports, { recursive: true });
const stamp = now.replace(/[-:.]/g, '').slice(0, 15);
const rp = path.join(reports, `verify-${stamp}.json`);
fs.writeFileSync(rp, JSON.stringify(report, null, 2));
db.close();

if (argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const t = report.totals;
  console.log(`数据中台对账  会话=${sid}`);
  console.log(`视频 ${t.videos} | 评论 ${t.comments} | 评论者 ${t.uniqueUsers} | 资料 ok ${t.profilesOk} / err ${t.profilesError} | ` +
    `线索档案 ${t.leadProfiles} | 证据 ${t.leadEvidence} | 分类 ${t.classifications}`);
  console.log('');
  for (const v of report.videos) {
    const mark = v.status === 'complete' ? '✓ 评论完成' : '✗ 部分';
    console.log(`${mark}  ${v.awemeId}`);
    console.log(`    一级评论 ${v.topFetched}/${v.topReported}  回复 ${v.replyFetched}/${v.replyExpected}（上报 ${v.replyReported}）  ` +
      `评论者 ${v.distinctAuthors}  资料 ok ${v.profilesOk} / err ${v.profilesError}`);
    if (v.notes) console.log(`    备注：${v.notes}`);
  }
  console.log('');
  console.log(`报告：${rp}`);
}
