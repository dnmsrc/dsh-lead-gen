-- 数据中台 · 会话库结构 v1（SQLite）
-- 约定：
--   * 事实层（video / comment / user_profile）按主键幂等 upsert，不物理删除；
--   * 业务状态与事实分开（comment_classification / video_fetch_state）；
--   * 线索池是派生层（lead_profile / lead_evidence），可重算，不覆盖事实。

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 视频（一次导入一条）
CREATE TABLE IF NOT EXISTS video (
  aweme_id             TEXT PRIMARY KEY,
  title                TEXT,
  short_title          TEXT,
  folder               TEXT,
  author               TEXT,
  logged_in            INTEGER,
  api_total            INTEGER,
  reply_days           INTEGER,
  cutoff               INTEGER,
  skipped_top          INTEGER,
  skipped_old          INTEGER,
  top_count_reported   INTEGER,
  reply_count_reported INTEGER,
  profile_ok_reported  INTEGER,
  items_count          INTEGER,
  unique_count         INTEGER,
  dup_removed          INTEGER,
  profiles_ok_count    INTEGER,
  profiles_error_count INTEGER,
  profiles_unmatched   INTEGER,
  fetched_at           TEXT,
  first_imported_at    TEXT NOT NULL,
  last_imported_at     TEXT NOT NULL
);

-- 评论事实（含回复）：评论 ID 为主键
CREATE TABLE IF NOT EXISTS comment (
  cid            TEXT PRIMARY KEY,
  aweme_id       TEXT NOT NULL REFERENCES video(aweme_id),
  root_cid       TEXT,           -- 所在楼层的一级评论 ID
  parent_cid     TEXT,           -- 直接父评论 ID（一级评论为空）
  is_top         INTEGER NOT NULL, -- 1 一级评论 / 0 回复
  level          INTEGER,        -- 原始 level 字段（层级深度）
  author_uid     TEXT,
  author_nick    TEXT,
  author_sec     TEXT,
  author_uniq    TEXT,
  author_sid     TEXT,
  author_avatar  TEXT,
  text           TEXT,
  create_time    INTEGER,        -- unix 秒
  digg           INTEGER,
  reply_total    INTEGER,        -- 该评论的回复总数（接口给出）
  ip             TEXT,
  hot            INTEGER,
  digged         INTEGER,
  fetched_at     TEXT,
  first_seen_at  TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comment_aweme  ON comment(aweme_id, is_top);
CREATE INDEX IF NOT EXISTS idx_comment_root   ON comment(root_cid);
CREATE INDEX IF NOT EXISTS idx_comment_author ON comment(author_uid);
CREATE INDEX IF NOT EXISTS idx_comment_time   ON comment(aweme_id, create_time);

-- 用户资料事实：用户 ID 为主键
CREATE TABLE IF NOT EXISTS user_profile (
  user_id        TEXT PRIMARY KEY,
  sec_uid        TEXT,
  unique_id      TEXT,
  nickname       TEXT,
  gender         INTEGER,
  age            INTEGER,
  city           TEXT,
  province       TEXT,
  school         TEXT,
  signature      TEXT,
  fans           INTEGER,
  aweme_count    INTEGER,
  ent            TEXT,
  cv             TEXT,
  fetch_status   TEXT NOT NULL,  -- ok / error
  error          TEXT,
  fetched_at     TEXT,
  first_seen_at  TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_sec ON user_profile(sec_uid);

-- 视频评论集合的规则判定（按版本保存；同一评论可有多版）
CREATE TABLE IF NOT EXISTS comment_classification (
  cid         TEXT NOT NULL,
  aweme_id    TEXT NOT NULL,
  version     TEXT NOT NULL,
  code        TEXT,
  code_name   TEXT,
  conf        TEXT,
  basis       TEXT,
  grade       TEXT,
  grade_name  TEXT,
  action      TEXT,
  days        REAL,
  grade_group TEXT,
  generated_at TEXT,
  PRIMARY KEY (cid, version)
);
CREATE INDEX IF NOT EXISTS idx_cls_aweme ON comment_classification(aweme_id, version);

-- 线索池：用户档案（派生层，可重算）
CREATE TABLE IF NOT EXISTS lead_profile (
  user_id          TEXT PRIMARY KEY,
  grade            TEXT,           -- 最高评级 S/A/B/C/X
  codes            TEXT,           -- JSON：各类别评论数 {"A":2,"B":1}
  comment_count    INTEGER,
  video_count      INTEGER,
  last_comment_time INTEGER,
  summary          TEXT,           -- AI 摘要（后续）
  tags             TEXT,           -- JSON 数组（后续）
  ai_analysis      TEXT,           -- JSON（后续）
  analysis_version TEXT,
  updated_at       TEXT NOT NULL
);

-- 线索证据：把线索结论指回评论
CREATE TABLE IF NOT EXISTS lead_evidence (
  user_id    TEXT NOT NULL,
  cid        TEXT NOT NULL,
  aweme_id   TEXT NOT NULL,
  code       TEXT,
  grade      TEXT,
  action     TEXT,
  created_at TEXT,
  PRIMARY KEY (user_id, cid)
);

-- 导入 / 规则 / AI 运行记录
CREATE TABLE IF NOT EXISTS analysis_run (
  run_id         TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,  -- import / rule / ai
  version        TEXT,
  model          TEXT,
  prompt_version TEXT,
  input_hash     TEXT,
  created_at     TEXT NOT NULL,
  note           TEXT
);

-- 视频抓取状态（由校验器写入）
CREATE TABLE IF NOT EXISTS video_fetch_state (
  aweme_id            TEXT PRIMARY KEY REFERENCES video(aweme_id),
  comments_status     TEXT NOT NULL,  -- complete / partial
  top_fetched         INTEGER,
  top_reported        INTEGER,
  reply_fetched       INTEGER,
  reply_reported      INTEGER,
  reply_expected      INTEGER,
  profiles_ok         INTEGER,
  profiles_error      INTEGER,
  profiles_unmatched  INTEGER,
  distinct_authors    INTEGER,
  note                TEXT,
  verified_at         TEXT NOT NULL
);

-- 用户 × 视频 出现关系（视图，从评论事实直接聚合）
CREATE VIEW IF NOT EXISTS v_user_video AS
SELECT author_uid AS user_id,
       aweme_id,
       COUNT(*) AS comment_count,
       SUM(is_top) AS top_count,
       SUM(CASE WHEN is_top = 0 THEN 1 ELSE 0 END) AS reply_count,
       MIN(create_time) AS first_comment_at,
       MAX(create_time) AS last_comment_time
FROM comment
WHERE author_uid IS NOT NULL AND author_uid <> ''
GROUP BY author_uid, aweme_id;
