#!/usr/bin/env node
/**
 * selftest-goals.mjs — 本次目标（可多个、可管理）的逻辑自测（不启动 dsh、不碰真实会话数据）。
 *
 * 覆盖：
 *   1. 目标可以多个：增 / 改 / 删；空文本、重复文本拒绝
 *   2. 旧会话迁移：meta.target → 第一条目标，只迁一次
 *   3. flow-status：goal 节点状态与「N 个目标」
 *   4. 规则只有一套：目标不携带规则字段；rules 仍是会话里单一版本指针
 *   5. lead_gen_goals 工具与 API 契约：动作齐全、无会话上下文不抛错
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../lib/store.js';
import { buildFlowStatus } from '../lib/flow-status.js';
import { goalsTool } from '../lib/tools.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-goals-test-'));
const sid = 'session-goals-selftest';

try {
  // ── 1. 增 / 改 / 删 ──────────────────────────────────────────────────
  S.ensureSession(tmp, sid);
  const g1 = S.addGoal(tmp, sid, '  土木转行学编程的年轻人  ');
  ok('添加第一个目标（去掉首尾空白）：' + g1.text);
  const g2 = S.addGoal(tmp, sid, '土木转行做自媒体');
  const g3 = S.addGoal(tmp, sid, '宝妈做副业');
  let list = S.readGoals(tmp, sid);
  list.length === 3 ? ok('目标可以有多个（现在 ' + list.length + ' 个）') : bad('目标数量不对：' + list.length);
  list.every((g) => g.id && g.text && g.createdAt && g.updatedAt) ? ok('每条目标都有 id / text / 时间') : bad('目标字段不全：' + JSON.stringify(list[0]));

  let dupErr = '';
  try { S.addGoal(tmp, sid, '土木转行做自媒体'); } catch (e) { dupErr = String(e.message); }
  /已经存在/.test(dupErr) ? ok('重复目标被拒绝：' + dupErr) : bad('重复目标没被拒绝');
  let emptyErr = '';
  try { S.addGoal(tmp, sid, '   '); } catch (e) { emptyErr = String(e.message); }
  /不能为空/.test(emptyErr) ? ok('空目标被拒绝：' + emptyErr) : bad('空目标没被拒绝');
  let longErr = '';
  try { S.addGoal(tmp, sid, '长'.repeat(400)); } catch (e) { longErr = String(e.message); }
  /太长/.test(longErr) ? ok('超长目标被拒绝：' + longErr) : bad('超长目标没被拒绝');

  S.updateGoal(tmp, sid, g2.id, '土木转行做内容');
  list = S.readGoals(tmp, sid);
  list.find((g) => g.id === g2.id).text === '土木转行做内容' ? ok('目标可修改') : bad('修改目标失败');
  list.find((g) => g.id === g1.id).text === '土木转行学编程的年轻人' ? ok('修改一条不影响其它目标') : bad('修改影响了其它目标');

  S.removeGoal(tmp, sid, g3.id);
  list = S.readGoals(tmp, sid);
  list.length === 2 && !list.some((g) => g.id === g3.id) ? ok('目标可删除') : bad('删除目标失败');
  let missErr = '';
  try { S.removeGoal(tmp, sid, 'g_not_exist'); } catch (e) { missErr = String(e.message); }
  /不存在/.test(missErr) ? ok('删除不存在的目标会报错') : bad('删除不存在的目标没报错');

  // ── 2. 旧会话迁移 ───────────────────────────────────────────────────
  const oldSid = 'session-legacy-target';
  S.ensureSession(tmp, oldSid);
  S.writeMeta(tmp, oldSid, { target: '旧会话里的唯一目标' });
  const migrated = S.readGoals(tmp, oldSid);
  migrated.length === 1 && migrated[0].text === '旧会话里的唯一目标'
    ? ok('旧会话 meta.target 迁移为第一条目标') : bad('旧会话迁移失败：' + JSON.stringify(migrated));
  S.removeGoal(tmp, oldSid, migrated[0].id);
  S.readGoals(tmp, oldSid).length === 0 ? ok('迁移只发生一次：删光后不会再从 meta.target 复活') : bad('删光后目标又复活了');

  // ── 3. flow-status ─────────────────────────────────────────────────
  const st = buildFlowStatus(tmp, sid, {});
  st.nodes.goal && st.nodes.goal.status === 'done' && st.nodes.goal.note === '2 个目标'
    ? ok('flow-status：goal 节点「' + st.nodes.goal.note + '」') : bad('flow-status goal 节点不对：' + JSON.stringify(st.nodes.goal));
  const stOld = buildFlowStatus(tmp, oldSid, {});
  stOld.nodes.goal && stOld.nodes.goal.status === 'idle' ? ok('没有目标时 goal 节点是「还没经过」') : bad('没有目标时 goal 节点状态不对：' + JSON.stringify(stOld.nodes.goal));

  // ── 4. 规则只有一套 ────────────────────────────────────────────────
  list.every((g) => !('rules' in g) && !('profile' in g) && !('criteria' in g))
    ? ok('目标不携带任何规则字段（规则只有会话里一套）') : bad('目标里出现了规则字段');
  const rulesIdx = S.readIndex(S.rulesDir(tmp, sid));
  Array.isArray(rulesIdx.versions) && typeof rulesIdx.current === 'number'
    ? ok('规则仍是会话级单一版本指针（current=' + rulesIdx.current + '）') : bad('规则索引结构不对');

  // ── 5. 工具契约 ────────────────────────────────────────────────────
  const tool = goalsTool();
  ['list', 'add', 'update', 'remove'].every((a) => tool.parameters.properties.action.enum.includes(a))
    ? ok('lead_gen_goals 工具支持 list / add / update / remove') : bad('lead_gen_goals 动作不全');
  const exec = { agent: { session: { id: sid, header: { cwd: tmp } } } };
  const out = JSON.parse(await tool.execute({ action: 'list' }, exec));
  out.ok && out.goals.length === 2 ? ok('工具 list 返回 2 个目标') : bad('工具 list 不对：' + JSON.stringify(out).slice(0, 200));
  const outAdd = JSON.parse(await tool.execute({ action: 'add', text: '工具添加的目标' }, exec));
  outAdd.ok && outAdd.goals.length === 3 ? ok('工具 add 添加成功') : bad('工具 add 失败');
  const outNoCtx = JSON.parse(await tool.execute({}, {}));
  outNoCtx.ok === false ? ok('工具在缺少会话上下文时返回错误 JSON（不抛异常）') : bad('工具缺上下文时行为不对');

  // 源码契约：API 有 /goals 路由、find 能带多个目标
  const apiSrc = fs.readFileSync(path.join(ROOT, 'lib/api.js'), 'utf8');
  apiSrc.includes("PREFIX + '/goals'") ? ok('API：GET/POST /api/leadgen/goals') : bad('api.js 缺 /goals 路由');
  const findSrc = fs.readFileSync(path.join(ROOT, 'skills/douyin-comments/lib/pipeline.mjs'), 'utf8');
  findSrc.includes('goals') && findSrc.includes('idea') ? ok('Fn1 管线记录本次搜索覆盖的目标') : bad('Fn1 管线未记录目标');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-goals] 失败 ' + fails.length + ' 项' : '\n[selftest-goals] 全部通过');
process.exitCode = fails.length ? 1 : 0;
