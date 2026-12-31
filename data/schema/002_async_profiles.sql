-- 数据中台 · 002：异步资料队列 + 线索档案字段
--
-- 资料抓取从「抓评论时同步抓」改为：抓完评论 → 作者入队 → 后台 worker 抓 → 回写档案。
-- 线索池（lead_profile）从「只有评级统计」升级为「用户档案」：把 user_profile 的资料字段并进来。

CREATE TABLE IF NOT EXISTS profile_task (
  sec_uid     TEXT PRIMARY KEY,
  user_id     TEXT,
  aweme_id    TEXT,                             -- 首次入队的视频（溯源用）
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending / done / error
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_task_status ON profile_task(status, created_at);

ALTER TABLE lead_profile ADD COLUMN sec_uid TEXT;
ALTER TABLE lead_profile ADD COLUMN unique_id TEXT;
ALTER TABLE lead_profile ADD COLUMN nickname TEXT;
ALTER TABLE lead_profile ADD COLUMN gender INTEGER;
ALTER TABLE lead_profile ADD COLUMN age INTEGER;
ALTER TABLE lead_profile ADD COLUMN city TEXT;
ALTER TABLE lead_profile ADD COLUMN province TEXT;
ALTER TABLE lead_profile ADD COLUMN school TEXT;
ALTER TABLE lead_profile ADD COLUMN signature TEXT;
ALTER TABLE lead_profile ADD COLUMN fans INTEGER;
ALTER TABLE lead_profile ADD COLUMN aweme_count INTEGER;
ALTER TABLE lead_profile ADD COLUMN ent TEXT;
ALTER TABLE lead_profile ADD COLUMN cv TEXT;
ALTER TABLE lead_profile ADD COLUMN profile_status TEXT;
ALTER TABLE lead_profile ADD COLUMN profile_fetched_at TEXT;
