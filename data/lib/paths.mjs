// 数据中台 · 路径约定
// 代码根：本仓库的 data/ 目录（只用于加载 schema 和代码）
// 运行期根：<工作区>/.leadgen/sessions/<会话ID>/datahub/
//   —— 跟着工作区走，按会话隔离，绝不按插件安装目录或 data/ 代码位置推导。
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CODE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidSessionId(sid) {
  return typeof sid === 'string' && SID_RE.test(sid);
}

function findRepoRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'data', 'schema', '001_init.sql'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// 工作区解析：显式参数 > 环境变量 > 从当前目录向上找仓库根 > 代码所在仓库根
export function resolveWorkspace(arg) {
  if (arg) return path.resolve(arg);
  if (process.env.DSH_WORKSPACE) return path.resolve(process.env.DSH_WORKSPACE);
  const found = findRepoRoot(process.cwd());
  if (found) return found;
  return path.resolve(CODE_ROOT, '..');
}

export function resolveSessionId(arg) {
  const sid = arg || process.env.DSH_SESSION_ID;
  if (!isValidSessionId(sid)) {
    throw new Error('缺少或非法会话 ID（需要 [A-Za-z0-9_-]{1,64}）：' + String(sid).slice(0, 80));
  }
  return sid;
}

export function datahubRoot(workspace, sid) {
  if (!workspace) throw new Error('缺少工作区路径');
  if (!isValidSessionId(sid)) throw new Error('非法会话 ID：' + String(sid).slice(0, 80));
  return path.join(path.resolve(workspace), '.leadgen', 'sessions', sid, 'datahub');
}

export function dbFile(workspace, sid) {
  return path.join(datahubRoot(workspace, sid), 'datahub.db');
}

export function reportsDir(workspace, sid) {
  return path.join(datahubRoot(workspace, sid), 'reports');
}
