#!/usr/bin/env node
// 数据中台 · 导入入口
// 用法：node data/scripts/import.mjs [--workspace <路径>] [--session <会话ID>] [--out <产出目录>] [--no-classify] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { openDb, tx } from '../lib/db.mjs';
import { resolveWorkspace, resolveSessionId, datahubRoot } from '../lib/paths.mjs';
import { discoverVideos, importVideo, importClassifications, rebuildLeadPool, CLASSIFY_VERSION } from '../lib/importer.mjs';

const argv = process.argv.slice(2);
function opt(name) { const k = argv.indexOf(name); return k >= 0 ? argv[k + 1] : undefined; }

const workspace = resolveWorkspace(opt('--workspace'));
const sid = resolveSessionId(opt('--session'));
const outDir = path.resolve(opt('--out') || path.join(workspace, '产出'));
const now = new Date().toISOString();
const { db, file } = openDb(workspace, sid);
const videos = discoverVideos(outDir);
if (!videos.length) { console.error(`未在 ${outDir} 找到任何视频原始数据`); process.exit(1); }

const report = { sessionId: sid, workspace, outDir, startedAt: now, videos: [], classification: null, leadPool: null };
for (const v of videos) {
  report.videos.push(tx(db, () => importVideo(db, v, now)));
}
if (!argv.includes('--no-classify')) {
  report.classification = tx(db, () => importClassifications(db, outDir, CLASSIFY_VERSION, now));
  report.leadPool = tx(db, () => rebuildLeadPool(db, CLASSIFY_VERSION, now));
  tx(db, () => {
    db.prepare('INSERT OR REPLACE INTO analysis_run (run_id, kind, version, created_at, note) VALUES (?,?,?,?,?)')
      .run(`import-${now}`, 'import', CLASSIFY_VERSION, now, `导入 ${videos.length} 个视频`);
  });
}
report.finishedAt = new Date().toISOString();

const reports = path.join(datahubRoot(workspace, sid), 'reports');
fs.mkdirSync(reports, { recursive: true });
const stamp = now.replace(/[-:.]/g, '').slice(0, 15);
const rp = path.join(reports, `import-${stamp}.json`);
fs.writeFileSync(rp, JSON.stringify(report, null, 2));
db.close();

if (argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`数据中台导入完成  会话=${sid}`);
  console.log(`数据库：${file}`);
  console.log(`导入 ${report.videos.length} 个视频（原始条目 → 去重后）：`);
  for (const v of report.videos) {
    console.log(`  ${v.awemeId}  ${String(v.items).padStart(5)} → ${String(v.unique).padStart(5)} 条（重复 ${v.duplicates}）  ` +
      `一级评论 ${v.top} / 回复 ${v.reply}  资料 ok ${v.profilesOk} / err ${v.profilesError} / 未匹配 ${v.profilesUnmatched}`);
  }
  if (report.classification) {
    const c = report.classification;
    console.log(`分类结果：${c.files} 个文件、${c.rows} 行（未匹配文件 ${c.unmatchedFiles}、未匹配评论 ${c.unmatchedCids}）`);
    console.log(`线索池初始版本：用户档案 ${report.leadPool.profiles} 个、证据 ${report.leadPool.evidence} 条`);
  }
  console.log(`报告：${rp}`);
}
