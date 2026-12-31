/**
 * profile.mjs — 规则配置加载器
 *
 * 设计要点：分类词表、评级阈值、回归金标、话术模板都属于**用户业务资产**，
 * 不进公开仓库。本模块负责从 profiles/ 目录加载，引擎代码只认结构、不认内容。
 *
 * 加载优先级（先命中先用）：
 *   1. 显式参数 <path 或 name>
 *   2. 环境变量 DOUYIN_RULES_PROFILE
 *   3. profiles/default.json      ← 用户自己的配置（.gitignore）
 *   4. profiles/example.json      ← 仓库自带的通用示例
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PROFILES_DIR = path.join(PKG_DIR, 'profiles');

const cache = new Map();

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** 把 ['pattern','flags'] 转成正则；普通字符串按无 flags 处理 */
export function toRe(v) {
  if (v instanceof RegExp) return v;
  if (Array.isArray(v)) return new RegExp(v[0], v[1] || '');
  return new RegExp(String(v));
}

/** 整表转换：{ key: ['p','i'] } -> { key: /p/i } */
export function toReMap(obj) {
  const out = {};
  for (const k of Object.keys(obj || {})) out[k] = toRe(obj[k]);
  return out;
}

function candidatePaths(arg) {
  const list = [];
  if (arg) list.push(/[\\/]|\.json$/.test(arg) ? path.resolve(arg) : path.join(PROFILES_DIR, arg + '.json'));
  const env = process.env.DOUYIN_RULES_PROFILE;
  if (env) list.push(/[\\/]|\.json$/.test(env) ? path.resolve(env) : path.join(PROFILES_DIR, env + '.json'));
  list.push(path.join(PROFILES_DIR, 'default.json'));
  list.push(path.join(PROFILES_DIR, 'example.json'));
  return list;
}

/** 校验：缺字段直接报错，避免静默降级到错误分类 */
export function validate(profile) {
  const errs = [];
  if (!profile || typeof profile !== 'object') errs.push('profile 不是对象');
  else {
    if (!profile.categories || typeof profile.categories !== 'object') errs.push('缺少 categories');
    if (!profile.rules || typeof profile.rules !== 'object') errs.push('缺少 rules');
    if (!profile.rating || typeof profile.rating !== 'object') errs.push('缺少 rating');
  }
  if (errs.length) throw new Error('profile 校验失败: ' + errs.join('; '));
  return profile;
}

/** 加载 profile；同名结果缓存，改文件后需 reload */
export function loadProfile(arg) {
  const key = arg || '<default>';
  if (cache.has(key)) return cache.get(key);
  for (const p of candidatePaths(arg)) {
    if (fs.existsSync(p)) {
      const prof = validate(readJson(p));
      prof.__path = p;
      prof.__name = prof.name || path.basename(p, '.json');
      cache.set(key, prof);
      return prof;
    }
  }
  throw new Error('找不到规则 profile。请确认 profiles/example.json 存在，或用 DOUYIN_RULES_PROFILE 指定');
}

export function reloadProfile(arg) {
  cache.clear();
  return loadProfile(arg);
}

/** 当前生效的 profile 路径，用于日志与排障 */
export function activeProfilePath(arg) {
  try { return loadProfile(arg).__path; } catch (e) { return '(none)'; }
}

/** 当前生效规则 profile 的版本标识（内容哈希）：分类结果入库时用来区分规则版本 */
export function profileVersion(arg) {
  try {
    const p = loadProfile(arg);
    return crypto.createHash('sha1').update(fs.readFileSync(p.__path)).digest('hex').slice(0, 10);
  } catch (e) { return 'unknown'; }
}
