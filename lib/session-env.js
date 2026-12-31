/**
 * session-env.js — 会话级子进程环境（唯一入口）。
 *
 * 技能脚本（fetch / batch / classify / profiles / find …）由宿主按会话拉起时，
 * 必须拿到「这个会话自己的」上下文，绝不能读工作区级共享文件：
 *   LEADGEN_DATAHUB_DB      <会话目录>/datahub/datahub.db
 *   LEADGEN_DATAHUB_LIB     数据中台代码目录（仓库 data/lib，随插件分发）
 *   LEADGEN_REVIEW_CONFIG   <会话目录>/review.json（审核模式，按会话各一份）
 *   DOUYIN_RULES_PROFILE    <会话目录>/rules/active.json（会话当前生效的规则版本物化）
 *
 * 规则物化：把会话 rules/index.json 的 current 版本写到 rules/active.json；
 * 会话还没有任何规则版本时不设该变量（技能回退到内置默认 profile）。
 */
import path from 'node:path';
import * as S from './store.js';
import { dbFile } from '../data/lib/paths.mjs';
import { PKG_DIR } from '../skills/douyin-comments/lib/cli.mjs';

const DATA_LIB = path.resolve(PKG_DIR, '..', '..', 'data', 'lib');

/** 把会话当前生效的规则版本写成技能可加载的 profile 文件；没有版本时返回 '' */
export function materializeRulesProfile(cwd, sid) {
  const dir = S.rulesDir(cwd, sid);
  const idx = S.readIndex(dir);
  const cur = Number(idx.current) || 0;
  if (!cur) return '';
  const ver = (idx.versions || []).find((v) => Number(v.no) === cur);
  if (!ver) return '';
  const payload = S.readJson(path.join(dir, ver.file), null);
  if (!payload || typeof payload !== 'object') return '';
  const out = {};
  for (const k of Object.keys(payload)) { if (k !== '_meta') out[k] = payload[k]; }
  const file = path.join(dir, 'active.json');
  S.writeJson(file, out);
  return file;
}

/** 会话级环境变量（不含 process.env 的继承；调用方自行合并） */
export function sessionEnv(cwd, sid) {
  const env = {
    LEADGEN_DATAHUB_DB: dbFile(cwd, sid),
    LEADGEN_DATAHUB_LIB: DATA_LIB,
    LEADGEN_REVIEW_CONFIG: S.reviewConfigFile(cwd, sid),
  };
  try {
    const rulesFile = materializeRulesProfile(cwd, sid);
    if (rulesFile) env.DOUYIN_RULES_PROFILE = rulesFile;
  } catch (e) { /* 规则物化失败时回退内置默认 profile */ }
  return env;
}

export default { sessionEnv, materializeRulesProfile };
