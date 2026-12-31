/**
 * api.js — 前端（获客标签页）与 Host 的数据通道。
 *
 * 为什么不用 Typert Remote：Remote 需要编译期生成 descriptor，插件是纯 JS，
 * 而 webServer 的精确路由对纯 JS 插件零构建成本，且已有插件（time-machine /
 * approval-gate）验证过这条路可行。
 *
 * 约定：全部 JSON；会话隔离靠 sessionId；工作区靠 cwd（前端传或 Host 解析）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from './store.js';
import { loginState, startAccountLogin, cancelAccountLogin } from './account-login.js';
import { startImSync, cancelImSync, imState, imSummary, readIm } from './account-im.js';
import { openAccountBrowser, closeAccountBrowser, browserState } from './account-browser.js';
import * as R from './run-store.js';
import { buildFlowStatus } from './flow-status.js';
import { flowRunState, ensureAdvance, startAdvance, manualAdvance, pendingUrls } from './flow-runner.js';
import { validateRulesPayload } from './rules-model.js';
import { cleanTalkData, validateTalkPayload } from './talk-model.js';
import * as VR from './video-review.js';

const PREFIX = '/api/leadgen';
const MAX_BODY = 2 * 1024 * 1024;
// 审核模式（页面开关）与技能侧读取的是同一个事实，但按会话各一份：
// <会话目录>/review.json（首次准备时从内置默认复制），技能子进程通过 LEADGEN_REVIEW_CONFIG 读取。
// 开 = manual（必须人来审），关 = ai（AI 过一遍即可）。绝不再写工作区共享的 profiles/review.json。
const SKILL_REVIEW_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'douyin-comments', 'profiles', 'review.json');
const REVIEW_POINT = { video: 'fn1', classify: 'classify', talk: 'talk' };

function syncReviewMode(cwd, sid, node, enabled) {
  const point = REVIEW_POINT[node];
  if (!point) return null;
  const file = S.reviewConfigFile(cwd, sid);
  let cfg = S.readJson(file, null);
  if (!cfg || typeof cfg !== 'object') cfg = S.readJson(SKILL_REVIEW_FILE, {}) || {};
  cfg[point] = { ...(cfg[point] || {}), mode: enabled ? 'manual' : 'ai' };
  S.writeJson(file, cfg);
  return cfg[point].mode;
}

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(body);
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.host === req.headers.host;
  } catch (e) { return false; }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch (e) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function pkgDir() {
  return path.dirname(fileURLToPath(import.meta.url));
}

/** 内置分类细则 profile：优先插件自带的 skills 副本 */
function loadBuiltinProfile() {
  const cands = [
    path.join(pkgDir(), '..', 'skills', 'douyin-comments', 'profiles', 'default.json'),
    path.join(pkgDir(), '..', '..', 'skills', 'douyin-comments', 'profiles', 'default.json'),
  ];
  for (const f of cands) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* 继续找 */ }
  }
  return {};
}

/**
 * 解析会话的工作目录。顺序：显式传入 → 活会话 → 持久化 header → 进程 cwd。
 * 不能只靠 process.cwd()：GUI 进程的 cwd 不一定是会话工作区。
 */
async function resolveCwd(ctx, sid, explicit) {
  if (explicit && typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  try {
    const sessions = ctx.get && ctx.get('sessions');
    const live = sessions && typeof sessions.get === 'function' ? sessions.get(sid) : null;
    const cwd = live && live.header && live.header.cwd;
    if (cwd) return String(cwd);
  } catch (e) { /* 忽略 */ }
  try {
    const sp = ctx.get && ctx.get('sessionPersistence');
    if (sp && typeof sp.open === 'function') {
      const handle = await sp.open(sid, 'read');
      try {
        const read = await handle.read(0, undefined);
        const events = (read && read.events) || [];
        for (const ev of events) {
          const c = (ev && ev.cwd) || (ev && ev.header && ev.header.cwd) || (ev && ev.data && ev.data.cwd);
          if (c) return String(c);
        }
      } finally {
        try { if (handle && typeof handle.close === 'function') await handle.close(); } catch (e) { /* 忽略 */ }
      }
    }
  } catch (e) { /* 忽略 */ }
  // 进程 cwd 兜底之前，先查会话索引：探针/多实例场景下会话不在当前进程里，
  // 但索引里记着它真正的 cwd，读它比猜 cwd 可靠。
  const cached = projcacheCwd(sid);
  if (cached) return cached;
  return process.cwd();
}

/** 从 DSH_HOME 的会话索引里取该会话的工作目录 */
function projcacheCwd(sid) {
  const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh');
  if (!home) return '';
  const f = path.join(home, 'storages', 'session_projcache', 'sessions', sid + '.json');
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const c = j && j.record && j.record.identity && j.record.identity.cwd;
    if (c) return String(c);
  } catch (e) { /* 没有索引就继续兜底 */ }
  return '';
}

export function createApi(ctx) {
  const routes = [];

  const need = async (req) => {
    const url = new URL(req.url, 'http://localhost');
    const sid = url.searchParams.get('sessionId') || '';
    if (!S.isValidSessionId(sid)) throw new Error('缺少或非法的 sessionId');
    const cwd = await resolveCwd(ctx, sid, url.searchParams.get('cwd'));
    S.ensureSession(cwd, sid);
    return { url, sid, cwd };
  };

  routes.push({
    kind: 'exact', path: PREFIX + '/state',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const dir = S.sessionDir(cwd, sid);
        const meta = S.readMeta(cwd, sid);
        const flow = S.readFlow(cwd, sid);
        const rulesIdx = S.readIndex(S.rulesDir(cwd, sid));
        const talkIdx = S.readIndex(S.talkDir(cwd, sid));
        const leads = S.readLeads(cwd, sid);
        const accounts = S.readAccounts(cwd, sid);
        sendJson(res, 200, {
          ok: true, sessionId: sid, cwd, dir,
          meta, goals: S.readGoals(cwd, sid), flow,
          rules: { current: rulesIdx.current, count: rulesIdx.versions.length },
          talk: { current: talkIdx.current, count: talkIdx.versions.length },
          leads: { count: leads.length },
          accounts: { count: accounts.length },
          nodes: S.NODES,
        });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/rules',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const dir = S.rulesDir(cwd, sid);
        const idx = S.readIndex(dir);
        if (idx.versions.length === 0) S.seedRulesFromProfile(cwd, sid, loadBuiltinProfile());
        const versions = S.listVersions(dir);
        const cur = S.readIndex(dir);
        const currentData = (versions.find((v) => Number(v.no) === Number(cur.current)) || {}).data || {};
        const prevNo = cur.current > 1 ? cur.current - 1 : null;
        const prevData = prevNo ? ((versions.find((v) => Number(v.no) === prevNo) || {}).data || {}) : {};
        sendJson(res, 200, { ok: true, current: cur.current, versions, currentData, diff: prevNo ? S.diffVersions(prevData, currentData) : [] });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/rules/add',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const body = await readBody(req);
        const dir = S.rulesDir(cwd, sid);
        const idx = S.readIndex(dir);
        const versions = S.listVersions(dir);
        const curData = (versions.find((v) => Number(v.no) === Number(idx.current)) || {}).data || {};
        const payload = body.payload || {};
        const errs = validateRulesPayload(payload);
        if (errs.length) return sendJson(res, 400, { ok: false, error: '规则校验失败：' + errs.slice(0, 5).join('；') });
        const diff = S.diffVersions(curData, payload);
        const entry = S.addVersion(dir, payload, {
          source: body.source || 'manual',
          note: body.note || '',
          author: body.author || '',
          summary: body.summary || '',
          changed: diff.length,
        });
        sendJson(res, 200, { ok: true, version: entry, diff });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/rules/switch',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const body = await readBody(req);
        const dir = S.rulesDir(cwd, sid);
        const hit = S.switchVersion(dir, body.version);
        sendJson(res, 200, { ok: true, current: hit.no });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/talk',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const dir = S.talkDir(cwd, sid);
        const idx = S.readIndex(dir);
        if (idx.versions.length === 0) S.seedTalkFromProfile(cwd, sid, loadBuiltinProfile());
        const versions = S.listVersions(dir);
        const cur = S.readIndex(dir);
        const currentData = (versions.find((v) => Number(v.no) === Number(cur.current)) || {}).data || {};
        sendJson(res, 200, { ok: true, current: cur.current, versions, currentData });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/talk/add',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const body = await readBody(req);
        const dir = S.talkDir(cwd, sid);
        const idx = S.readIndex(dir);
        const versions = S.listVersions(dir);
        const curData = (versions.find((v) => Number(v.no) === Number(idx.current)) || {}).data || {};
        const payload = cleanTalkData(body.payload || {});
        const errs = validateTalkPayload(payload);
        if (errs.length) return sendJson(res, 400, { ok: false, error: '话术校验失败：' + errs.slice(0, 5).join('；') });
        const diff = S.diffVersions(curData, payload);
        const entry = S.addVersion(dir, payload, {
          source: body.source || 'manual', note: body.note || '', author: body.author || '',
          summary: body.summary || '', changed: diff.length,
        });
        sendJson(res, 200, { ok: true, version: entry, diff });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/talk/switch',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const body = await readBody(req);
        const hit = S.switchVersion(S.talkDir(cwd, sid), body.version);
        sendJson(res, 200, { ok: true, current: hit.no });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/meta',
    handler: async (req, res) => {
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        if (req.method === 'GET') return sendJson(res, 200, { ok: true, meta: S.readMeta(cwd, sid), goals: S.readGoals(cwd, sid) });
        if (req.method === 'POST') {
          const body = await readBody(req);
          const meta = S.writeMeta(cwd, sid, { note: String(body.note || '') });
          // 兼容旧接口：POST /meta 传 target = 设置第一条目标（没有就新增）
          if (body.target !== undefined) {
            const list = S.readGoals(cwd, sid);
            const t = String(body.target || '').trim();
            if (list.length) S.updateGoal(cwd, sid, list[0].id, t);
            else if (t) S.addGoal(cwd, sid, t);
          }
          return sendJson(res, 200, { ok: true, meta, goals: S.readGoals(cwd, sid) });
        }
        sendJson(res, 405, { ok: false, error: 'GET or POST only' });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  /**
   * 本次目标：可以有多个，每条都能管理（添加 / 修改 / 删除）。
   * 目标只是「想找什么人」的描述；分类、评级、话术始终共用会话里同一套规则。
   */
  routes.push({
    kind: 'exact', path: PREFIX + '/goals',
    handler: async (req, res) => {
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        if (req.method === 'GET') {
          return sendJson(res, 200, { ok: true, goals: S.readGoals(cwd, sid) });
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const action = String(body.action || '');
          let goal = null;
          if (action === 'add') goal = S.addGoal(cwd, sid, body.text);
          else if (action === 'update') goal = S.updateGoal(cwd, sid, body.id, body.text);
          else if (action === 'remove') S.removeGoal(cwd, sid, body.id);
          else throw new Error('未知 action：' + action);
          return sendJson(res, 200, { ok: true, goal, goals: S.readGoals(cwd, sid) });
        }
        sendJson(res, 405, { ok: false, error: 'GET or POST only' });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/flow',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        sendJson(res, 200, { ok: true, flow: S.readFlow(cwd, sid), nodes: S.NODES });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  /**
   * 业务操作流程图（archify 生成物的烘焙版，见 scripts/build-flow.mjs）。
   * 前端拿原文注入 DOM，不套 iframe：节点带 data-node-id，后续要加点击、状态染色
   * 都在这份 DOM 上做。资产缺失时给明确指引，不返回空白页。
   */
  routes.push({
    kind: 'exact', path: PREFIX + '/flow-svg',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const file = path.join(pkgDir(), 'flow-diagram.svg');
        const svg = fs.readFileSync(file, 'utf8');
        res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-cache' });
        res.end(svg);
      } catch (e) {
        sendJson(res, 404, { ok: false, error: '缺少 lib/flow-diagram.svg，请先运行 npm run build:flow' });
      }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/flow-status',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        // 自愈：闸门已通过但推进还没开始（例如通过审核时宿主还没重启到新代码）→ 直接开始
        try { ensureAdvance(cwd, sid); } catch (e) { /* 自愈失败不影响读状态 */ }
        const status = buildFlowStatus(cwd, sid, { login: loginState(sid), im: imState(sid), runner: flowRunState(cwd, sid) });
        // 还有多少个「已通过审核、但还没抓到分类快照」的视频：页面据此提示「点下一步开始」
        let pending = 0;
        try { pending = pendingUrls(cwd, sid).length; } catch (e) { pending = 0; }
        sendJson(res, 200, { ok: true, ...status, pending });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/flow/toggle',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const body = await readBody(req);
        const cur = S.readFlow(cwd, sid);
        const nodes = { ...cur.nodes };
        // 缺 node 或节点不存在都必须报错：以前这里静默跳过并返回 200，
        // 前端会以为切换成功，开关看起来"点了没反应"。
        if (!body.node) return sendJson(res, 400, { ok: false, error: '缺少 node' });
        if (!S.NODES.some((n) => n.id === body.node)) return sendJson(res, 400, { ok: false, error: '未知节点：' + body.node });
        nodes[body.node] = { ...nodes[body.node], enabled: !!body.enabled, updatedAt: new Date().toISOString() };
        const flow = S.writeFlow(cwd, sid, { nodes });
        const reviewMode = syncReviewMode(cwd, sid, body.node, !!body.enabled);
        sendJson(res, 200, { ok: true, flow, reviewMode });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  /**
   * 下一步（页面「下一步」按钮）：用户显式触发，执行当前可执行的下一个节点。
   * 与自动推进共用同一引擎（flow-runner.manualAdvance → startAdvance），互补：
   *   自动推进可能因宿主重启、进程退出、Fn2 失败等原因没跑或中断；
   *   手动触发会从当前真实状态续跑（已抓过的视频跳过），停在需要人审核的节点时给出原因。
   */
  routes.push({
    kind: 'exact', path: PREFIX + '/flow/next',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const out = manualAdvance(cwd, sid);
        if (!out.ok) return sendJson(res, 409, { ok: false, code: out.code || '', node: out.node || '', error: out.error });
        sendJson(res, 200, { ok: true, alreadyRunning: !!out.alreadyRunning, run: out.run });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/reviews',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd, url } = await need(req);
        const node = url.searchParams.get('node') || 'video';
        const queues = S.listReviewQueues(cwd, sid, node);
        sendJson(res, 200, { ok: true, node, queues });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/leads',
    handler: async (req, res) => {
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        if (req.method === 'GET') return sendJson(res, 200, { ok: true, leads: S.readLeads(cwd, sid) });
        if (req.method === 'POST') {
          const body = await readBody(req);
          const list = S.readLeads(cwd, sid);
          const uid = String(body.uid || '').trim();
          if (!uid) throw new Error('缺少 uid');
          const hit = list.find((x) => x.uid === uid);
          const merged = hit ? { ...hit, ...body } : { uid, createdAt: new Date().toISOString(), ...body };
          const next = hit ? list.map((x) => (x.uid === uid ? merged : x)) : list.concat([merged]);
          S.writeLeads(cwd, sid, next);
          return sendJson(res, 200, { ok: true, lead: merged });
        }
        sendJson(res, 405, { ok: false, error: 'GET or POST only' });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/accounts',
    handler: async (req, res) => {
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        if (req.method === 'GET') {
          const accounts = S.readAccounts(cwd, sid).map((a) => ({ ...a, im: imSummary(cwd, sid, a.id) }));
          return sendJson(res, 200, { ok: true, accounts, login: loginState(sid), imSync: imState(sid), browser: browserState(sid) });
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (body.action === 'remove') {
            S.writeAccounts(cwd, sid, S.readAccounts(cwd, sid).filter((a) => a.id !== body.id));
            return sendJson(res, 200, { ok: true });
          }
          if (body.action === 'login') {
            const state = await startAccountLogin(cwd, sid);
            return sendJson(res, 200, { ok: true, state });
          }
          if (body.action === 'cancel') {
            const state = await cancelAccountLogin(sid);
            return sendJson(res, 200, { ok: true, state });
          }
          if (body.action === 'syncIm') {
            // 快捷窗口与同步共用同一份浏览器档案：同步启动前先关掉用户窗口，避免被清理进程误杀
            await closeAccountBrowser(sid);
            const state = await startImSync(cwd, sid, body.id);
            return sendJson(res, 200, { ok: true, state });
          }
          if (body.action === 'cancelIm') {
            const state = await cancelImSync(sid);
            return sendJson(res, 200, { ok: true, state });
          }
          if (body.action === 'openBrowser') {
            const im = imState(sid);
            if (im.status === 'starting' || im.status === 'syncing') {
              throw new Error('私信正在同步，稍后再打开浏览器');
            }
            const state = await openAccountBrowser(cwd, sid, body.id);
            return sendJson(res, 200, { ok: true, state });
          }
          if (body.action === 'closeBrowser') {
            const state = await closeAccountBrowser(sid);
            return sendJson(res, 200, { ok: true, state });
          }
          sendJson(res, 400, { ok: false, error: '未知 action' });
          return;
        }
        sendJson(res, 405, { ok: false, error: 'GET or POST only' });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  // 私信内容单独取：会话数 × 最近消息量不小，不塞进 /accounts
  routes.push({
    kind: 'exact', path: PREFIX + '/accounts/im',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { url, sid, cwd } = await need(req);
        const accountId = url.searchParams.get('accountId') || '';
        sendJson(res, 200, { ok: true, im: readIm(cwd, sid, accountId), state: imState(sid) });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  // 登录是异步的：POST /accounts 只启动流程，前端轮询这里拿进度
  routes.push({
    kind: 'exact', path: PREFIX + '/accounts/login',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid } = await need(req);
        sendJson(res, 200, { ok: true, state: loginState(sid) });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  // ── Fn1 / Fn2 真实产物（产出/_state 下的机器数据）──────────────────────────
  routes.push({
    kind: 'exact', path: PREFIX + '/runs',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const view = R.buildRunView(S.outRoot(cwd, sid));
        const leads = S.readLeads(cwd, sid);
        sendJson(res, 200, { ok: true, ...view, leads: { count: leads.length, top: leads.slice(0, 20) } });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  // 把产物同步进会话：流程节点状态 + 线索池。幂等，可重复点。
  routes.push({
    kind: 'exact', path: PREFIX + '/runs/sync',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const r = R.syncSession(cwd, sid);
        const leads = S.readLeads(cwd, sid);
        sendJson(res, 200, { ok: true, ...r.view, flow: r.flow, leads: { count: leads.length, top: leads.slice(0, 20) } });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/runs/comments',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { url, sid, cwd } = await need(req);
        const folder = url.searchParams.get('folder') || '';
        const grade = url.searchParams.get('grade') || '';
        const code = url.searchParams.get('code') || '';
        let rows = R.readComments(S.outRoot(cwd, sid), folder);
        if (grade) rows = rows.filter((r) => r.grade === grade);
        if (code) rows = rows.filter((r) => r.code === code);
        sendJson(res, 200, { ok: true, total: rows.length, rows: rows.slice(0, 500) });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  routes.push({
    kind: 'exact', path: PREFIX + '/runs/candidates',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { url, sid, cwd } = await need(req);
        const view = R.buildRunView(S.outRoot(cwd, sid));
        if (!view.fn1) return sendJson(res, 200, { ok: true, stamp: '', total: 0, candidates: [] });
        const only = url.searchParams.get('only') || '';
        const goalId = url.searchParams.get('goalId') || '';
        let list = view.fn1.candidates.map((v) => ({ ...v }));
        if (goalId) list = list.filter((x) => x.goalId === goalId);
        if (only === 'kept') list = list.filter((x) => x.verdict && x.verdict.keep);
        if (only === 'dropped') list = list.filter((x) => x.verdict && !x.verdict.keep);
        sendJson(res, 200, { ok: true, stamp: view.fn1.stamp, total: list.length, candidates: list });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  // ── 视频筛选（Fn1 候选视频）人工审核 ─────────────────────────────────────
  // 逐条审核：默认通过；标记不通过必须填理由。只写 human.json，不直接让闸门通过。
  routes.push({
    kind: 'exact', path: PREFIX + '/runs/review',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const body = await readBody(req);
        sendJson(res, 200, { ok: true, ...VR.decide(S.outRoot(cwd, sid), body) });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });

  // 整批「通过审核」：未标记不通过的按默认通过处理，写出 applied.json / urls.txt，闸门随之通过。
  routes.push({
    kind: 'exact', path: PREFIX + '/runs/approve',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-site forbidden' });
      try {
        const { sid, cwd } = await need(req);
        const out = VR.approve(S.outRoot(cwd, sid));
        // 通过审核后直接开始下一个节点的任务（后台推进，直到完成或停在下一个需要人审核的节点）
        const run = startAdvance(cwd, sid);
        sendJson(res, 200, { ok: true, ...out, run });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e.message || e) }); }
    },
  });
  return routes;
}
