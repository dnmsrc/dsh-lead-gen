// 数据中台 · 导入器：把各视频原始 JSON 与分类结果规范化写入会话库；可重复执行（幂等）。
// 抓取流程（skills/douyin-comments）直接调用同一套函数，不另写一份入库逻辑。
import fs from 'node:fs';
import path from 'node:path';
import { tx } from './db.mjs';

export const CLASSIFY_VERSION = 'import-classify-v1';
const GRADE_RANK = { S: 5, A: 4, B: 3, C: 2, X: 1 };

function s(v) { return v === null || v === undefined ? null : String(v); }
function i(v, d = null) {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : d;
}
function b(v) { return v ? 1 : 0; }
export function isTopOf(it) {
  return it.level !== undefined && it.level !== null ? Number(it.level) === 1 : !it.pid;
}

export function discoverVideos(outDir) {
  const list = [];
  if (!fs.existsSync(outDir)) return list;
  for (const folder of fs.readdirSync(outDir).sort()) {
    if (folder.startsWith('_') || folder.startsWith('.')) continue;
    const rawDir = path.join(outDir, folder, '原始数据');
    if (!fs.existsSync(rawDir)) continue;
    const files = fs.readdirSync(rawDir).filter((f) => f.endsWith('.json'));
    let best = null;
    for (const f of files) {
      const p = path.join(rawDir, f);
      let j;
      try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { continue; }
      const ts = j.fetchedAt || f;
      if (!best || ts > best.ts) best = { ts, p, j };
    }
    if (best) list.push({ folder, jsonPath: best.p, json: best.j });
  }
  return list;
}

/** 写入一条用户资料（ok 或 error 都写，ok 后重新抓失败不会把好数据覆盖成空） */
export function upsertProfileRow(db, p, fetchedAt, now) {
  const upProfile = db.prepare(`INSERT INTO user_profile (
      user_id, sec_uid, unique_id, nickname, gender, age, city, province, school, signature,
      fans, aweme_count, ent, cv, fetch_status, error, fetched_at, first_seen_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET
      sec_uid=excluded.sec_uid, unique_id=excluded.unique_id, nickname=excluded.nickname,
      gender=excluded.gender, age=excluded.age, city=excluded.city, province=excluded.province,
      school=excluded.school, signature=excluded.signature, fans=excluded.fans,
      aweme_count=excluded.aweme_count, ent=excluded.ent, cv=excluded.cv,
      fetch_status=excluded.fetch_status, error=excluded.error, fetched_at=excluded.fetched_at,
      updated_at=excluded.updated_at`);
  if (p.status === 'ok') {
    const r = p.row;
    upProfile.run(
      p.uid, p.sec, s(r.uniq ?? r.unique_id), s(r.n ?? r.nickname), i(r.gender), i(r.age),
      s(r.city), s(r.province), s(r.school), s(r.sig ?? r.signature),
      i(r.fans, 0), i(r.aweme ?? r.aweme_count, 0), s(r.ent), s(r.cv),
      'ok', null, fetchedAt, now, now
    );
  } else {
    upProfile.run(
      p.uid, p.sec, null, null, null, null, null, null, null, null,
      null, null, null, null, 'error', p.error, fetchedAt, now, now
    );
  }
}

export function importVideo(db, v, now) {
  const { folder, jsonPath, json } = v;
  const awemeId = s(json.awemeId);
  if (!awemeId) throw new Error('缺少 awemeId：' + jsonPath);
  const items = Array.isArray(json.items) ? json.items : [];
  const unique = new Map();
  for (const it of items) if (it && it.cid != null) unique.set(String(it.cid), it);
  const dupRemoved = items.length - unique.size;

  const secToUid = new Map();
  for (const it of unique.values()) {
    const u = it.u || {};
    if (u.sec && u.uid != null) secToUid.set(String(u.sec), String(u.uid));
  }

  const profiles = [];
  let profOk = 0, profErr = 0, profUnmatched = 0;
  for (const [sec, p] of Object.entries(json.profiles || {})) {
    if (sec.startsWith('__')) continue;
    const uid = secToUid.get(sec);
    if (!uid) { profUnmatched++; continue; }
    if (p && typeof p === 'object' && p.err) {
      profErr++;
      profiles.push({ uid, sec, status: 'error', error: String(p.err), row: null });
    } else if (p && typeof p === 'object') {
      profOk++;
      profiles.push({ uid, sec, status: 'ok', error: null, row: p });
    }
  }

  let top = 0, reply = 0;
  for (const it of unique.values()) { if (isTopOf(it)) top++; else reply++; }

  const upVideo = db.prepare(`INSERT INTO video (
      aweme_id, title, short_title, folder, author, logged_in, api_total, reply_days, cutoff,
      skipped_top, skipped_old, top_count_reported, reply_count_reported, profile_ok_reported,
      items_count, unique_count, dup_removed, profiles_ok_count, profiles_error_count, profiles_unmatched,
      fetched_at, first_imported_at, last_imported_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(aweme_id) DO UPDATE SET
      title=excluded.title, short_title=excluded.short_title, folder=excluded.folder, author=excluded.author,
      logged_in=excluded.logged_in, api_total=excluded.api_total, reply_days=excluded.reply_days,
      cutoff=excluded.cutoff, skipped_top=excluded.skipped_top, skipped_old=excluded.skipped_old,
      top_count_reported=excluded.top_count_reported, reply_count_reported=excluded.reply_count_reported,
      profile_ok_reported=excluded.profile_ok_reported, items_count=excluded.items_count,
      unique_count=excluded.unique_count, dup_removed=excluded.dup_removed,
      profiles_ok_count=excluded.profiles_ok_count, profiles_error_count=excluded.profiles_error_count,
      profiles_unmatched=excluded.profiles_unmatched, fetched_at=excluded.fetched_at,
      last_imported_at=excluded.last_imported_at`);
  upVideo.run(
    awemeId, s(json.title), s(json.shortTitle), folder, s(json.author), b(json.loggedIn),
    i(json.apiTotal), i(json.replyDays), i(json.cutoff), i(json.skippedTop), i(json.skippedOld),
    i(json.topCount), i(json.replyCount), i(json.profileOk),
    items.length, unique.size, dupRemoved, profOk, profErr, profUnmatched,
    s(json.fetchedAt), now, now
  );

  const upComment = db.prepare(`INSERT INTO comment (
      cid, aweme_id, root_cid, parent_cid, is_top, level, author_uid, author_nick, author_sec,
      author_uniq, author_sid, author_avatar, text, create_time, digg, reply_total, ip, hot, digged,
      fetched_at, first_seen_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(cid) DO UPDATE SET
      aweme_id=excluded.aweme_id, root_cid=excluded.root_cid, parent_cid=excluded.parent_cid,
      is_top=excluded.is_top, level=excluded.level, author_uid=excluded.author_uid,
      author_nick=excluded.author_nick, author_sec=excluded.author_sec, author_uniq=excluded.author_uniq,
      author_sid=excluded.author_sid, author_avatar=excluded.author_avatar, text=excluded.text,
      create_time=excluded.create_time, digg=excluded.digg, reply_total=excluded.reply_total,
      ip=excluded.ip, hot=excluded.hot, digged=excluded.digged, fetched_at=excluded.fetched_at,
      updated_at=excluded.updated_at`);
  for (const it of unique.values()) {
    const u = it.u || {};
    const topFlag = isTopOf(it);
    upComment.run(
      String(it.cid), awemeId, s(it.root), s(it.pid), topFlag ? 1 : 0, i(it.level),
      s(u.uid), s(u.n), s(u.sec), s(u.uniq), s(u.sid), s(u.av),
      s(it.text), i(it.create_time), i(it.digg, 0), i(it.reply_total, 0), s(it.ip),
      b(it.hot), b(it.digged), s(json.fetchedAt), now, now
    );
  }

  for (const p of profiles) upsertProfileRow(db, p, s(json.fetchedAt), now);

  return {
    folder, awemeId, items: items.length, unique: unique.size, duplicates: dupRemoved,
    top, reply, profilesOk: profOk, profilesError: profErr, profilesUnmatched: profUnmatched,
  };
}

/** 写入一组分类行（cid 必须已在 comment 表里）；返回写入条数 */
export function ingestClassificationRows(db, awemeId, rows, version, now) {
  const up = db.prepare(`INSERT INTO comment_classification (
      cid, aweme_id, version, code, code_name, conf, basis, grade, grade_name, action, days, grade_group, generated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(cid, version) DO UPDATE SET
      aweme_id=excluded.aweme_id, code=excluded.code, code_name=excluded.code_name, conf=excluded.conf,
      basis=excluded.basis, grade=excluded.grade, grade_name=excluded.grade_name, action=excluded.action,
      days=excluded.days, grade_group=excluded.grade_group, generated_at=excluded.generated_at`);
  const hasComment = db.prepare('SELECT 1 AS x FROM comment WHERE cid = ?');
  let n = 0;
  let unmatched = 0;
  for (const r of rows || []) {
    if (!r || r.cid == null) continue;
    const cid = String(r.cid);
    if (!hasComment.get(cid)) { unmatched++; continue; }
    up.run(
      cid, awemeId, version, s(r.code), s(r.name), s(r.conf), s(r.basis), s(r.grade), s(r.gradeName),
      s(r.action), typeof r.days === 'number' ? r.days : null, s(r.group), now
    );
    n++;
  }
  return { rows: n, unmatched };
}

export function importClassifications(db, outDir, version, now) {
  const dir = path.join(outDir, '_state', 'classify');
  const res = { files: 0, rows: 0, unmatchedFiles: 0, unmatchedCids: 0 };
  if (!fs.existsSync(dir)) return res;
  const hasVideo = db.prepare('SELECT 1 AS x FROM video WHERE aweme_id = ?');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const awemeId = s(j.awemeId);
    if (!awemeId || !hasVideo.get(awemeId)) { res.unmatchedFiles++; continue; }
    tx(db, () => {
      const r = ingestClassificationRows(db, awemeId, j.rows || [], version, j.generatedAt || now);
      res.rows += r.rows;
      res.unmatchedCids += r.unmatched;
    });
    res.files++;
  }
  return res;
}

// 线索池：按用户聚合分类结果 + 并入用户资料，形成「档案」（派生层，可重算）。
// 不覆盖 AI 字段（summary / tags / ai_analysis），重算只更新事实与统计。
export function rebuildLeadPool(db, version, now) {
  const stats = db.prepare(`SELECT author_uid AS uid, COUNT(*) AS n, COUNT(DISTINCT aweme_id) AS v,
      MAX(create_time) AS last_t
    FROM comment WHERE author_uid IS NOT NULL AND author_uid <> '' GROUP BY author_uid`).all();
  const ev = db.prepare(`SELECT c.author_uid AS uid, c.cid, c.aweme_id, cl.code, cl.grade, cl.action
    FROM comment c JOIN comment_classification cl ON cl.cid = c.cid AND cl.version = ?
    WHERE c.author_uid IS NOT NULL AND c.author_uid <> ''`).all(version);
  const agg = new Map();
  for (const r of ev) {
    let a = agg.get(r.uid);
    if (!a) { a = { codes: {}, best: null, bestRank: 0 }; agg.set(r.uid, a); }
    if (r.code) a.codes[r.code] = (a.codes[r.code] || 0) + 1;
    const rank = GRADE_RANK[r.grade] || 0;
    if (rank > a.bestRank) { a.bestRank = rank; a.best = r.grade; }
  }
  const delEv = db.prepare('DELETE FROM lead_evidence');
  const insEv = db.prepare(`INSERT OR REPLACE INTO lead_evidence (user_id, cid, aweme_id, code, grade, action, created_at)
    VALUES (?,?,?,?,?,?,?)`);
  const getProf = db.prepare('SELECT * FROM user_profile WHERE user_id = ?');
  const insLp = db.prepare(`INSERT INTO lead_profile (
      user_id, grade, codes, comment_count, video_count, last_comment_time,
      sec_uid, unique_id, nickname, gender, age, city, province, school, signature, fans, aweme_count, ent, cv,
      profile_status, profile_fetched_at, analysis_version, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET
      grade=excluded.grade, codes=excluded.codes, comment_count=excluded.comment_count, video_count=excluded.video_count,
      last_comment_time=excluded.last_comment_time, sec_uid=excluded.sec_uid, unique_id=excluded.unique_id,
      nickname=excluded.nickname, gender=excluded.gender, age=excluded.age, city=excluded.city,
      province=excluded.province, school=excluded.school, signature=excluded.signature, fans=excluded.fans,
      aweme_count=excluded.aweme_count, ent=excluded.ent, cv=excluded.cv,
      profile_status=excluded.profile_status, profile_fetched_at=excluded.profile_fetched_at,
      analysis_version=excluded.analysis_version, updated_at=excluded.updated_at`);
  let profiles = 0;
  for (const st of stats) {
    const a = agg.get(st.uid) || { codes: {}, best: null };
    const p = getProf.get(st.uid) || {};
    insLp.run(
      st.uid, a.best, JSON.stringify(a.codes), st.n, st.v, st.last_t,
      s(p.sec_uid), s(p.unique_id), s(p.nickname), i(p.gender), i(p.age), s(p.city), s(p.province), s(p.school),
      s(p.signature), i(p.fans), i(p.aweme_count), s(p.ent), s(p.cv),
      s(p.fetch_status), s(p.fetched_at), version, now
    );
    profiles++;
  }
  delEv.run();
  for (const r of ev) insEv.run(r.uid, r.cid, r.aweme_id, r.code, r.grade, r.action, now);
  return { profiles, evidence: ev.length };
}
