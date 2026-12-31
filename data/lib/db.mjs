// 数据中台 · 连接与事务
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CODE_ROOT, datahubRoot } from './paths.mjs';

export function openDb(workspace, sid) {
  const root = datahubRoot(workspace, sid);
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, 'datahub.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  const schema = fs.readFileSync(path.join(CODE_ROOT, 'schema', '001_init.sql'), 'utf8');
  db.exec(schema);
  db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1')").run();
  return { db, file, root };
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
