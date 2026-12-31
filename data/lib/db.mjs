// 数据中台 · 连接与事务
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CODE_ROOT, datahubRoot } from './paths.mjs';

const SCHEMA_DIR = path.join(CODE_ROOT, 'schema');

/**
 * 按文件名顺序应用 schema/*.sql，并记录到 meta.migration:<file>，保证每个迁移只执行一次。
 * 001 全是 CREATE IF NOT EXISTS（可重复执行）；002 起的 ALTER TABLE 只跑一次。
 */
function applyMigrations(db) {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const files = fs.readdirSync(SCHEMA_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const key = 'migration:' + f;
    const done = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    if (done) continue;
    db.exec(fs.readFileSync(path.join(SCHEMA_DIR, f), 'utf8'));
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, new Date().toISOString());
  }
  const version = String(files.length);
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('schema_version', version);
}

function openFile(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  applyMigrations(db);
  return db;
}

export function openDb(workspace, sid) {
  const root = datahubRoot(workspace, sid);
  const file = path.join(root, 'datahub.db');
  const db = openFile(file);
  return { db, file, root };
}

/** 按库文件路径直接打开（技能侧 / 后台 worker 用，路径由宿主传入，不再推导） */
export function openDbFile(file) {
  const abs = path.resolve(file);
  const db = openFile(abs);
  return { db, file: abs, root: path.dirname(abs) };
}

// 支持嵌套：最外层 BEGIN/COMMIT，内层用 SAVEPOINT
const depthOf = new WeakMap();

export function tx(db, fn) {
  const depth = depthOf.get(db) || 0;
  if (depth === 0) db.exec('BEGIN IMMEDIATE');
  else db.exec(`SAVEPOINT sp_${depth}`);
  depthOf.set(db, depth + 1);
  try {
    const out = fn();
    if (depth === 0) db.exec('COMMIT');
    else db.exec(`RELEASE sp_${depth}`);
    return out;
  } catch (err) {
    try {
      if (depth === 0) db.exec('ROLLBACK');
      else db.exec(`ROLLBACK TO sp_${depth}; RELEASE sp_${depth}`);
    } catch { /* 忽略回滚异常 */ }
    throw err;
  } finally {
    depthOf.set(db, depth);
  }
}
