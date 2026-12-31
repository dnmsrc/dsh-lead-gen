/**
 * store.js — 会话级数据存储。
 *
 * 数据落点：<工作区>/.leadgen/sessions/<sessionId>/
 *   meta.json            会话目标与创建信息
 *   goals.json           本次目标（可以多个；旧会话的 meta.target 首次读取时自动迁入）
 *   rules/index.json    规则版本索引（current + versions[]）
 *   rules/vN.json       第 N 版规则快照
 *   talk/index.json     话术版本索引
 *   talk/vN.json        第 N 版话术快照
 *   flow/state.json     流程状态与四个审核节点开关
 *   reviews/<node>/     审核队列与结论
 *   leads/leads.json    线索池
 *   accounts/accounts.json 抖音账号（登录成功时登记，本地保存，不提交远程）
 *   datahub/            数据中台（datahub.db）
 *   产出/               本会话的全流程产物（找视频 / 审核队列 / 分类快照 / 评论表）
 *   review.json         本会话的审核模式配置
 *
 * 所有写入走 tmp + rename，避免写一半留下坏文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanTalkData } from './talk-model.js';
import { ensureDatahub } from './datahub.js';

export const ROOT_DIR = '.leadgen';
const SID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** 打包内置的默认审核模式配置（种子；每个会话首次准备时复制一份自己的） */
const PACKAGED_REVIEW_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'douyin-comments', 'profiles', 'review.json');

export const NODES = [
  { id: 'video', name: '视频筛选', desc: '按目标筛出值得抓评论的视频', review: 'fn1' },
  { id: 'classify', name: '评论分类', desc: '按细则给每条评论定类别', review: 'classify' },
  { id: 'filter', name: '后处理筛选', desc: '按年龄等条件筛出待回复评论', review: 'filter' },
  { id: 'talk', name: '话术生成', desc: '为待回复评论生成回复话术', review: 'talk' },
];

export function isValidSessionId(sid) {
  return typeof sid === 'string' && SID_RE.test(sid);
}

export function sessionDir(cwd, sid) {
  if (!cwd) throw new Error('缺少工作区路径');
  if (!isValidSessionId(sid)) throw new Error('非法会话 ID：' + String(sid).slice(0, 80));
  return path.join(cwd, ROOT_DIR, 'sessions', sid);
}

/**
 * 会话自己的「产出」根目录（找视频 / 审核队列 / 分类快照 / 评论表都在这里）。
 * 不是工作区级共享的 <工作区>/产出：会话之间的全流程产物互不可见。
 * 迁移 = 显式地把旧 产出 搬进某个会话（见 scripts/migrate-legacy-output.mjs），
 * 搬进来之后只有该会话能读到，不再有"多个会话看到同一份数据"的情况。
 */
export function outRoot(cwd, sid) {
  return path.join(sessionDir(cwd, sid), '产出');
}

/** 会话自己的审核模式配置（不再写工作区共享的 skills/.../profiles/review.json） */
export function reviewConfigFile(cwd, sid) {
  return path.join(sessionDir(cwd, sid), 'review.json');
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

export function writeJson(file, data) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(16).slice(2, 8);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return file;
}

export function readIndex(dir) {
  const idx = readJson(path.join(dir, 'index.json'), null);
  if (!idx || !Array.isArray(idx.versions)) return { current: 0, versions: [] };
  return idx;
}

export function writeIndex(dir, idx) {
  writeJson(path.join(dir, 'index.json'), idx);
}

export function listVersions(dir) {
  const idx = readIndex(dir);
  return idx.versions.map((v) => ({ ...v, data: readJson(path.join(dir, v.file), null) }));
}

export function addVersion(dir, payload, meta) {
  const m = meta || {};
  const idx = readIndex(dir);
  const no = (idx.versions.length ? Math.max.apply(null, idx.versions.map((v) => Number(v.no) || 0)) : 0) + 1;
  const file = 'v' + no + '.json';
  const entry = {
    no,
    file,
    createdAt: new Date().toISOString(),
    source: m.source || 'manual',
    note: m.note || '',
    author: m.author || '',
    summary: m.summary || '',
    changed: Number(m.changed) || 0,
  };
  const body = { ...payload };
  delete body._meta;
  writeJson(path.join(dir, file), { ...body, _meta: entry });
  idx.versions.push(entry);
  idx.current = no;
  writeIndex(dir, idx);
  return entry;
}

export function switchVersion(dir, no) {
  const idx = readIndex(dir);
  const hit = idx.versions.find((v) => Number(v.no) === Number(no));
  if (!hit) throw new Error('版本不存在：v' + no);
  idx.current = Number(no);
  writeIndex(dir, idx);
  return hit;
}

function flat(o, prefix, out) {
  const acc = out || {};
  const pre = prefix || '';
  if (o === null || typeof o !== 'object') { if (pre) acc[pre] = o; return acc; }
  if (Array.isArray(o)) { acc[pre] = JSON.stringify(o); return acc; }
  for (const k of Object.keys(o)) { if (k === '_meta') continue; flat(o[k], pre ? pre + '.' + k : k, acc); }
  return acc;
}

/** 字段级差异，供「查看」显示改了什么 */
export function diffVersions(prev, next) {
  const a = flat(prev || {});
  const b = flat(next || {});
  const keys = new Set(Object.keys(a).concat(Object.keys(b)));
  const out = [];
  for (const k of keys) {
    const va = a[k];
    const vb = b[k];
    if (JSON.stringify(va) === JSON.stringify(vb)) continue;
    out.push({ key: k, before: va === undefined ? '' : String(va).slice(0, 200), after: vb === undefined ? '' : String(vb).slice(0, 200) });
  }
  return out;
}

export function ensureSession(cwd, sid) {
  const dir = sessionDir(cwd, sid);
  ensureDir(dir);
  // 数据中台会话库：会话首次被触达时自动准备（失败不阻塞插件主流程）
  try { ensureDatahub(cwd, sid); } catch (e) {
    console.error('[dsh-lead-gen] 数据中台初始化失败：' + (e && e.message ? e.message : e));
  }
  // 审核模式配置按会话一份：首次准备时从内置默认复制，之后各会话各改各的
  const rcFile = path.join(dir, 'review.json');
  if (!fs.existsSync(rcFile)) {
    try { if (fs.existsSync(PACKAGED_REVIEW_FILE)) fs.copyFileSync(PACKAGED_REVIEW_FILE, rcFile); } catch (e) { /* 失败不阻塞 */ }
  }
  const metaFile = path.join(dir, 'meta.json');
  let meta = readJson(metaFile, null);
  if (!meta) {
    meta = { sessionId: sid, cwd, createdAt: new Date().toISOString(), target: '', note: '' };
    writeJson(metaFile, meta);
  }
  return { dir, meta };
}

export function readMeta(cwd, sid) {
  return readJson(path.join(sessionDir(cwd, sid), 'meta.json'), null) || { sessionId: sid, target: '' };
}

export function writeMeta(cwd, sid, patch) {
  const { dir } = ensureSession(cwd, sid);
  const meta = { ...readMeta(cwd, sid), ...(patch || {}) };
  writeJson(path.join(dir, 'meta.json'), meta);
  return meta;
}

/* ── 本次目标（可以有多个；所有目标共用同一套规则）────────────────────── */

const GOAL_MAX_LEN = 300;

function normalizeGoal(g) {
  const o = g && typeof g === 'object' ? g : {};
  const now = new Date().toISOString();
  return {
    id: String(o.id || ('g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6))),
    text: String(o.text || '').trim(),
    createdAt: o.createdAt || now,
    updatedAt: o.updatedAt || o.createdAt || now,
  };
}

export function goalsFile(cwd, sid) {
  return path.join(sessionDir(cwd, sid), 'goals.json');
}

export function readGoals(cwd, sid) {
  const d = readJson(goalsFile(cwd, sid), null);
  if (d && Array.isArray(d.goals)) return d.goals.map(normalizeGoal).filter((g) => g.text);
  // 迁移：旧会话只有一个 meta.target，第一次读取时转成第一个目标并落盘
  const meta = readMeta(cwd, sid) || {};
  const legacy = String(meta.target || '').trim();
  if (!legacy) return [];
  const now = new Date().toISOString();
  const goal = { id: 'g1', text: legacy.slice(0, GOAL_MAX_LEN), createdAt: meta.createdAt || now, updatedAt: now };
  writeGoals(cwd, sid, [goal]);
  return [goal];
}

export function writeGoals(cwd, sid, goals) {
  const list = (goals || []).map(normalizeGoal).filter((g) => g.text);
  writeJson(goalsFile(cwd, sid), { goals: list, updatedAt: new Date().toISOString() });
  return list;
}

function checkGoalText(text) {
  const t = String(text == null ? '' : text).trim();
  if (!t) throw new Error('目标不能为空');
  if (t.length > GOAL_MAX_LEN) throw new Error('目标太长（最多 ' + GOAL_MAX_LEN + ' 字）');
  return t;
}

export function addGoal(cwd, sid, text) {
  const t = checkGoalText(text);
  const list = readGoals(cwd, sid);
  if (list.some((g) => g.text === t)) throw new Error('这个目标已经存在');
  const now = new Date().toISOString();
  const goal = { id: 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: t, createdAt: now, updatedAt: now };
  writeGoals(cwd, sid, list.concat([goal]));
  return goal;
}

export function updateGoal(cwd, sid, id, text) {
  const t = checkGoalText(text);
  const list = readGoals(cwd, sid);
  const hit = list.find((g) => g.id === id);
  if (!hit) throw new Error('目标不存在：' + String(id).slice(0, 40));
  if (list.some((g) => g.id !== id && g.text === t)) throw new Error('这个目标已经存在');
  const next = { ...hit, text: t, updatedAt: new Date().toISOString() };
  writeGoals(cwd, sid, list.map((g) => (g.id === id ? next : g)));
  return next;
}

export function removeGoal(cwd, sid, id) {
  const list = readGoals(cwd, sid);
  if (!list.some((g) => g.id === id)) throw new Error('目标不存在：' + String(id).slice(0, 40));
  return writeGoals(cwd, sid, list.filter((g) => g.id !== id));
}

export function rulesDir(cwd, sid) { return ensureDir(path.join(sessionDir(cwd, sid), 'rules')); }
export function talkDir(cwd, sid) { return ensureDir(path.join(sessionDir(cwd, sid), 'talk')); }

export const DEFAULT_FLOW = () => {
  const nodes = {};
  for (const n of NODES) nodes[n.id] = { enabled: true, status: 'idle', updatedAt: '', note: '' };
  return { nodes, current: 0, updatedAt: '' };
};

export function readFlow(cwd, sid) {
  const f = path.join(sessionDir(cwd, sid), 'flow', 'state.json');
  const st = readJson(f, null);
  if (!st) return DEFAULT_FLOW();
  const base = DEFAULT_FLOW();
  return { ...base, ...st, nodes: { ...base.nodes, ...(st.nodes || {}) } };
};

export function writeFlow(cwd, sid, patch) {
  const cur = readFlow(cwd, sid);
  const next = { ...cur, ...(patch || {}), updatedAt: new Date().toISOString() };
  if (patch && patch.nodes) next.nodes = { ...cur.nodes, ...patch.nodes };
  writeJson(path.join(sessionDir(cwd, sid), 'flow', 'state.json'), next);
  return next;
}

export function readLeads(cwd, sid) {
  const f = path.join(sessionDir(cwd, sid), 'leads', 'leads.json');
  const d = readJson(f, null);
  return Array.isArray(d) ? d : [];
}

export function writeLeads(cwd, sid, list) {
  writeJson(path.join(sessionDir(cwd, sid), 'leads', 'leads.json'), list);
}

export function readAccounts(cwd, sid) {
  const f = path.join(sessionDir(cwd, sid), 'accounts', 'accounts.json');
  const d = readJson(f, null);
  return Array.isArray(d) ? d : [];
}

export function writeAccounts(cwd, sid, list) {
  writeJson(path.join(sessionDir(cwd, sid), 'accounts', 'accounts.json'), list);
}

/**
 * 登记一次登录成功的账号。按 uid 去重：同一个抖音账号重复登录只更新，不重复添加。
 * 昵称与头像来自抖音个人主页；抖音号可能读不到，读不到就留空。
 */
export function upsertAccount(cwd, sid, info) {
  const list = readAccounts(cwd, sid);
  const uid = String((info && info.uid) || '').trim();
  const nickname = String((info && info.nickname) || '').trim() || '抖音账号';
  const now = new Date().toISOString();
  const hit = uid ? list.find((a) => a.uid === uid) : null;
  const base = hit || {
    id: uid || 'acc_' + Date.now().toString(36),
    uid,
    nickname,
    createdAt: now,
  };
  const next = {
    ...base,
    nickname,
    avatarUrl: (info && info.avatarUrl) || base.avatarUrl || '',
    douyinId: (info && info.douyinId) || base.douyinId || '',
    lastLoginAt: now,
  };
  const out = hit ? list.map((a) => (a.uid === uid ? next : a)) : list.concat([next]);
  writeAccounts(cwd, sid, out);
  return next;
}

/** 从技能自带 profile 导入为 v1，只在没有版本时执行 */
export function seedRulesFromProfile(cwd, sid, profile) {
  const dir = rulesDir(cwd, sid);
  const idx = readIndex(dir);
  if (idx.versions.length > 0) return null;
  const payload = {
    categories: profile.categories || {},
    rules: profile.rules || {},
    rating: profile.rating || {},
  };
  return addVersion(dir, payload, { source: 'import', note: '从内置分类细则导入', summary: '初始版本', changed: 0 });
}

export function seedTalkFromProfile(cwd, sid, profile) {
  const dir = talkDir(cwd, sid);
  const idx = readIndex(dir);
  if (idx.versions.length > 0) return null;
  const templates = (profile && profile.templates) || {};
  const payload = cleanTalkData({ templates });
  return addVersion(dir, payload, { source: 'import', note: '从内置话术模板导入', summary: '初始版本', changed: 0 });
}

export function reviewsDir(cwd, sid, node) {
  if (!NODES.some((n) => n.id === node)) throw new Error('未知审核节点：' + node);
  return ensureDir(path.join(sessionDir(cwd, sid), 'reviews', node));
}

export function listReviewQueues(cwd, sid, node) {
  const dir = reviewsDir(cwd, sid, node);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.queue.json')); } catch (e) { files = []; }
  return files.sort().map((f) => ({ file: f, stamp: f.replace(/\.queue\.json$/, ''), data: readJson(path.join(dir, f), null) }));
}

export default {
  ROOT_DIR, NODES, sessionDir, ensureSession, readMeta, writeMeta,
  goalsFile, readGoals, writeGoals, addGoal, updateGoal, removeGoal,
  rulesDir, talkDir, readFlow, writeFlow, readLeads, writeLeads, readAccounts, writeAccounts,
  listVersions, addVersion, switchVersion, diffVersions, readIndex, writeIndex,
  seedRulesFromProfile, seedTalkFromProfile, reviewsDir, listReviewQueues, ensureDir, readJson, writeJson,
};
