// 数据中台 · 对账校验：逐视频判定评论完整性，并写入 video_fetch_state
import { tx } from './db.mjs';

export function verifyAll(db, sessionId, now = new Date().toISOString()) {
  const videos = db.prepare('SELECT * FROM video ORDER BY aweme_id').all();
  const rows = [];
  const up = db.prepare(`INSERT INTO video_fetch_state (
      aweme_id, comments_status, top_fetched, top_reported, reply_fetched, reply_reported, reply_expected,
      profiles_ok, profiles_error, profiles_unmatched, distinct_authors, note, verified_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(aweme_id) DO UPDATE SET
      comments_status=excluded.comments_status, top_fetched=excluded.top_fetched, top_reported=excluded.top_reported,
      reply_fetched=excluded.reply_fetched, reply_reported=excluded.reply_reported, reply_expected=excluded.reply_expected,
      profiles_ok=excluded.profiles_ok, profiles_error=excluded.profiles_error, profiles_unmatched=excluded.profiles_unmatched,
      distinct_authors=excluded.distinct_authors, note=excluded.note, verified_at=excluded.verified_at`);

  const qTop = db.prepare('SELECT COUNT(*) AS n FROM comment WHERE aweme_id = ? AND is_top = 1');
  const qReply = db.prepare('SELECT COUNT(*) AS n FROM comment WHERE aweme_id = ? AND is_top = 0');
  const qExpected = db.prepare('SELECT COALESCE(SUM(reply_total), 0) AS n FROM comment WHERE aweme_id = ? AND is_top = 1');
  const qAuthors = db.prepare("SELECT COUNT(DISTINCT author_uid) AS n FROM comment WHERE aweme_id = ? AND author_uid IS NOT NULL AND author_uid <> ''");
  const qNoUid = db.prepare("SELECT COUNT(*) AS n FROM comment WHERE aweme_id = ? AND (author_uid IS NULL OR author_uid = '')");
  const qOrphans = db.prepare(`SELECT COUNT(*) AS n FROM comment c WHERE c.aweme_id = ? AND c.is_top = 0
    AND NOT EXISTS (SELECT 1 FROM comment p WHERE p.cid = c.root_cid)`);
  const qMissingRoots = db.prepare(`SELECT COUNT(*) AS n FROM comment t WHERE t.aweme_id = ? AND t.is_top = 1 AND t.reply_total > 0
    AND t.reply_total > (SELECT COUNT(*) FROM comment r WHERE r.aweme_id = t.aweme_id AND r.is_top = 0 AND r.root_cid = t.cid)`);

  tx(db, () => {
    for (const v of videos) {
      const topFetched = qTop.get(v.aweme_id).n;
      const replyFetched = qReply.get(v.aweme_id).n;
      const replyExpected = qExpected.get(v.aweme_id).n;
      const distinctAuthors = qAuthors.get(v.aweme_id).n;
      const noUid = qNoUid.get(v.aweme_id).n;
      const orphans = qOrphans.get(v.aweme_id).n;
      const missingRoots = qMissingRoots.get(v.aweme_id).n;
      const topReported = v.top_count_reported ?? 0;
      const replyReported = v.reply_count_reported ?? 0;
      const topOk = topFetched >= topReported;
      const replyOk = replyFetched >= replyExpected;
      const status = topOk && replyOk ? 'complete' : 'partial';
      const notes = [];
      if (!topOk) notes.push(`一级评论缺 ${topReported - topFetched} 条`);
      if (!replyOk) notes.push(`回复缺 ${replyExpected - replyFetched} 条`);
      if ((v.dup_removed ?? 0) > 0) notes.push(`原始重复 ${v.dup_removed} 条已按评论 ID 去重`);
      if (missingRoots > 0) notes.push(`${missingRoots} 个楼层回复未抓全`);
      if (orphans > 0) notes.push(`${orphans} 条孤儿回复`);
      if (noUid > 0) notes.push(`${noUid} 条评论缺作者 ID`);
      if ((v.profiles_error_count ?? 0) > 0) notes.push(`资料失败 ${v.profiles_error_count} 条`);
      up.run(
        v.aweme_id, status, topFetched, topReported, replyFetched, replyReported, replyExpected,
        v.profiles_ok_count ?? 0, v.profiles_error_count ?? 0, v.profiles_unmatched ?? 0,
        distinctAuthors, notes.join('；') || null, now
      );
      rows.push({
        awemeId: v.aweme_id, folder: v.folder, title: v.short_title || v.title,
        topFetched, topReported, replyFetched, replyReported, replyExpected,
        profilesOk: v.profiles_ok_count ?? 0, profilesError: v.profiles_error_count ?? 0,
        profilesUnmatched: v.profiles_unmatched ?? 0, distinctAuthors,
        missingRoots, orphans, noUid, status, notes: notes.join('；'),
      });
    }
  });

  const totals = {
    videos: videos.length,
    comments: db.prepare('SELECT COUNT(*) AS n FROM comment').get().n,
    uniqueUsers: db.prepare("SELECT COUNT(DISTINCT author_uid) AS n FROM comment WHERE author_uid IS NOT NULL AND author_uid <> ''").get().n,
    profilesOk: db.prepare("SELECT COUNT(*) AS n FROM user_profile WHERE fetch_status = 'ok'").get().n,
    profilesError: db.prepare("SELECT COUNT(*) AS n FROM user_profile WHERE fetch_status = 'error'").get().n,
    leadProfiles: db.prepare('SELECT COUNT(*) AS n FROM lead_profile').get().n,
    leadEvidence: db.prepare('SELECT COUNT(*) AS n FROM lead_evidence').get().n,
    classifications: db.prepare('SELECT COUNT(*) AS n FROM comment_classification').get().n,
  };
  return { sessionId, generatedAt: now, totals, videos: rows };
}
