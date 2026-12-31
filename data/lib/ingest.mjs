// 数据中台 · 抓取流程写入器（按视频增量）
// 抓取流程（skills/douyin-comments）与后台资料 worker 直接调用这里的函数；
// 所有写入按主键幂等，重复抓取只会更新、不会产生重复行。
import { tx } from './db.mjs';
import { upsertProfileRow } from './importer.mjs';

/** 资料任务入队：该视频评论作者里还没有资料、也还没有任务的人，各建一条 pending 任务 */
export function enqueueProfiles(db, awemeId, now = new Date().toISOString()) {
  const rows = db.prepare(`
    SELECT DISTINCT c.author_uid AS uid, c.author_sec AS sec
    FROM comment c
    LEFT JOIN user_profile p ON p.user_id = c.author_uid
    LEFT JOIN profile_task t ON t.sec_uid = c.author_sec
    WHERE c.aweme_id = ? AND c.author_uid IS NOT NULL AND c.author_uid <> ''
      AND c.author_sec IS NOT NULL AND c.author_sec <> ''
      AND (p.user_id IS NULL OR p.fetch_status <> 'ok')
      AND t.sec_uid IS NULL
  `).all(awemeId);
  const ins = db.prepare(`INSERT OR IGNORE INTO profile_task
      (sec_uid, user_id, aweme_id, status, attempts, last_error, created_at, updated_at)
    VALUES (?, ?, ?, 'pending', 0, NULL, ?, ?)`);
  let queued = 0;
  for (const r of rows) {
    const res = ins.run(r.sec, r.uid, awemeId, now, now);
    if (res.changes) queued++;
  }
  return { queued, pending: pendingCount(db) };
}

export function pendingCount(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM profile_task WHERE status = 'pending'").get().n;
}

export function pendingTasks(db, limit = 50) {
  const n = Math.max(1, Number(limit) || 50);
  return db.prepare("SELECT sec_uid, user_id, aweme_id FROM profile_task WHERE status = 'pending' ORDER BY created_at, sec_uid LIMIT ?").all(n);
}

/** 回写一批资料抓取结果：ok/error 都写 user_profile，同时更新任务状态 */
export function applyProfileResults(db, results, now = new Date().toISOString()) {
  const upTask = db.prepare(`UPDATE profile_task SET status = ?, attempts = attempts + 1, last_error = ?, updated_at = ?
    WHERE sec_uid = ?`);
  let ok = 0, error = 0;
  for (const r of results || []) {
    if (!r || !r.sec) continue;
    upsertProfileRow(db, { uid: r.uid, sec: r.sec, status: r.status, error: r.error || null, row: r.row || null }, now, now);
    if (r.status === 'ok') { ok++; upTask.run('done', null, now, r.sec); }
    else { error++; upTask.run('error', String(r.error || 'unknown').slice(0, 200), now, r.sec); }
  }
  return { ok, error, pending: pendingCount(db) };
}

/** 失败任务重新入队（人工/定时重试用） */
export function requeueFailed(db, now = new Date().toISOString()) {
  const res = db.prepare("UPDATE profile_task SET status = 'pending', updated_at = ? WHERE status = 'error'").run(now);
  return { requeued: res.changes };
}

export function taskStats(db) {
  const rows = db.prepare('SELECT status, COUNT(*) AS n FROM profile_task GROUP BY status').all();
  const out = { pending: 0, done: 0, error: 0, total: 0 };
  for (const r of rows) { out[r.status] = r.n; out.total += r.n; }
  return out;
}

export { tx };
