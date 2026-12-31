/**
 * datahub.js — 数据中台会话库的自动准备
 *
 * 会话首次被触达时，在工作区里准备数据中台库：
 *   <工作区>/.leadgen/sessions/<会话ID>/datahub/datahub.db（含全部表结构）
 * 数据中台代码随插件包分发（package.json files 包含 data）。
 * 失败不阻塞插件主流程，但会打印错误，便于沙箱/新机器排查。
 */
import { openDb } from '../data/lib/db.mjs';

export function ensureDatahub(cwd, sid) {
  const { db, file } = openDb(cwd, sid);
  try { db.close(); } catch (e) { /* 忽略关闭异常 */ }
  return file;
}
