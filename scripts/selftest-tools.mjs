#!/usr/bin/env node
/**
 * selftest-tools.mjs — 插件工具契约自检（不联网、不起浏览器）
 *
 * 验收覆盖：
 *   1. apply(ctx) 注册了几个工具，名字/描述/参数 schema/output 是否齐全
 *   2. 纯本地工具真实执行（status / classify），结果结构可用
 *   3. 抓取类工具的入参 → 命令行参数映射（buildFetchArgs / buildBatchArgs）
 *   4. 抓取类工具缺参时必须直接拒绝，不能悄悄启动浏览器
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';
import { buildFetchArgs, buildBatchArgs, buildFindArgs, parseJsonTail } from '../lib/tools.js';
import { outRoot } from '../lib/store.js';

const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const check = (cond, m) => (cond ? ok(m) : bad(m));

console.log('[selftest-tools] 插件工具契约自检');

// 1. 注册清单
const registered = [];
apply({ tools: { register: (t) => registered.push(t) } });
const names = registered.map((t) => t.name);
const want = ['lead_gen_status', 'lead_gen_classify', 'lead_gen_fetch', 'lead_gen_batch', 'lead_gen_goals', 'lead_gen_find', 'lead_gen_review_feedback'];
check(registered.length === 7, '注册 7 个工具（实际 ' + registered.length + '）');
for (const n of want) check(names.includes(n), '含工具 ' + n);
for (const t of registered) {
  const good = t.name && t.description && t.parameters && t.output && t.output.schema && typeof t.execute === 'function';
  check(!!good, t.name + ' 定义完整（name/description/parameters/output/execute）');
}

// 2. 纯本地工具真实执行
const status = registered.find((t) => t.name === 'lead_gen_status');
const st = JSON.parse(await status.execute({}));
check(typeof st.profile === 'string' && st.profile.length > 0, 'lead_gen_status 返回 profile=' + st.profile);
check(Array.isArray(st.categories) && st.categories.length === 5, 'lead_gen_status 分类 5 类');
check(Array.isArray(st.grades) && st.grades.length === 5, 'lead_gen_status 评级 5 档');

const cls = registered.find((t) => t.name === 'lead_gen_classify');
const cr = JSON.parse(await cls.execute({ texts: ['土木太累了我想转行学编程', '哈哈哈'] }));
check(cr.total === 2 && cr.rows.length === 2, 'lead_gen_classify 返回 2 行');
check(cr.rows.every((r) => r.category && r.grade), 'lead_gen_classify 每行都有 category 与 grade');
const crEmpty = JSON.parse(await cls.execute({}));
check(crEmpty.total === 0, 'lead_gen_classify 空输入返回 total=0 而不是抛错');

// 3. 参数映射
const fa = buildFetchArgs({ url: '  https://v.douyin.com/abc/  ', replyDays: 0, noReplies: true, out: 'D:/tmp' });
check(fa[0] === '--url' && fa[1] === 'https://v.douyin.com/abc/', 'buildFetchArgs 去掉链接首尾空白');
check(fa.includes('--reply-days') && fa[fa.indexOf('--reply-days') + 1] === '0', 'buildFetchArgs 传 --reply-days 0（不限时间窗）');
check(fa.includes('--no-replies'), 'buildFetchArgs 传 --no-replies');
check(fa.includes('--out'), 'buildFetchArgs 传 --out');
const faMin = buildFetchArgs({ url: '123' });
check(faMin.length === 2, 'buildFetchArgs 默认只带 --url，不塞多余开关');

const ba = buildBatchArgs({ urls: ['a', ' b ', ''], interval: 10, failFast: true });
check(ba.join(' ') === '--url a --url b --interval 10 --fail-fast', 'buildBatchArgs 过滤空值并逐条展开 --url');

// 回归：batch 的抓取开关必须透传，否则 --no-profile 被丢掉会去抓 700 多个用户资料（曾超时 300 秒）
const baFull = buildBatchArgs({ urls: ['a'], noReplies: true, noProfile: true, noLogin: true, skipDoctor: true, headless: true, replyDays: 0, browser: 'x', loginTimeout: 10 });
for (const flag of ['--no-replies', '--no-profile', '--no-login', '--skip-doctor', '--headless']) {
  check(baFull.includes(flag), 'buildBatchArgs 透传 ' + flag);
}
check(baFull[baFull.indexOf('--reply-days') + 1] === '0', 'buildBatchArgs 透传 --reply-days 0');
check(baFull[baFull.indexOf('--login-timeout') + 1] === '10', 'buildBatchArgs 透传 --login-timeout');
check(baFull[baFull.indexOf('--browser') + 1] === 'x', 'buildBatchArgs 透传 --browser');

// 4. 缺参必须拒绝，不能启动浏览器
const fet = registered.find((t) => t.name === 'lead_gen_fetch');
const fe = JSON.parse(await fet.execute({}));
check(fe.ok === false && fe.stage === 'input', 'lead_gen_fetch 缺 url 直接拒绝（不启动浏览器）');
const bat = registered.find((t) => t.name === 'lead_gen_batch');
const be = JSON.parse(await bat.execute({ urls: [] }));
check(be.ok === false && be.stage === 'input', 'lead_gen_batch 空输入直接拒绝（不启动浏览器）');

// 5. 多行 JSON 解析（run.mjs / batch.mjs 都是 pretty-print 输出）
const tail = parseJsonTail('[douyin] log line\n{\n  "ok": true,\n  "n": 1\n}');
check(tail && tail.ok === true && tail.n === 1, 'parseJsonTail 能从日志混合输出里取出结果 JSON');
check(parseJsonTail('no json here') === null, 'parseJsonTail 无 JSON 时返回 null');

// 6. 目标工具：真实读写（临时工作区），以及 find 的参数映射
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-goals-'));
try {
  const goals = registered.find((t) => t.name === 'lead_gen_goals');
  const exec = { agent: { session: { id: 'session-selftest', header: { cwd: tmp } } } };
  const g1 = JSON.parse(await goals.execute({ action: 'add', text: '土木转行学编程的年轻人' }, exec));
  check(g1.ok && g1.goals.length === 1, 'lead_gen_goals add 添加第一个目标');
  const g2 = JSON.parse(await goals.execute({ action: 'add', text: '土木转行做自媒体' }, exec));
  check(g2.goals.length === 2, '目标可以多个（现在 ' + g2.goals.length + ' 个）');
  const g3 = JSON.parse(await goals.execute({ action: 'update', id: g2.goals[1].id, text: '土木转行做内容' }, exec));
  check(g3.goals[1].text === '土木转行做内容', '目标可修改');
  const g4 = JSON.parse(await goals.execute({ action: 'remove', id: g3.goals[0].id }, exec));
  check(g4.goals.length === 1, '目标可删除');
  const g5 = JSON.parse(await goals.execute({}, {}));
  check(g5.ok === false, '缺少会话上下文时返回错误而不是抛异常');
  const fa = buildFindArgs({ keywords: ['土木转行'], pages: 80, minCmt: 5 }, g4.goals);
  check(fa[0] === '--goals-json' && JSON.parse(fa[1])[0].text === '土木转行做内容', 'buildFindArgs 把目标传给 Fn1');
  check(fa.includes('--keywords') && fa[fa.indexOf('--keywords') + 1] === '土木转行', 'buildFindArgs 传关键词');
  check(fa.includes('--pages') && fa.includes('--min-cmt'), 'buildFindArgs 透传 pages / minCmt');
  check(fa[fa.indexOf('--idea') + 1] === '土木转行做内容', 'buildFindArgs 用目标文本作 idea');
  const ft = registered.find((t) => t.name === 'lead_gen_find');
  const empty = fs.mkdtempSync(path.join(tmp, 'empty-'));
  const fe = JSON.parse(await ft.execute({}, { agent: { session: { id: 'session-selftest', header: { cwd: empty } } } }));
  check(fe.ok === false && fe.stage === 'input', 'lead_gen_find 没有目标时直接拒绝（不启动浏览器）');

  // 7. 人工审核沉淀工具：按目标返回不通过示例与理由、关键词通过率（只读本地文件）
  const rft = registered.find((t) => t.name === 'lead_gen_review_feedback');
  // 审核沉淀按会话读：产物根 = <工作区>/.leadgen/sessions/<sid>/产出
  const fbDir = path.join(outRoot(tmp, 'session-selftest'), '_state', 'reviews', 'fn1');
  fs.mkdirSync(fbDir, { recursive: true });
  fs.writeFileSync(path.join(fbDir, '20261230100000.g1.queue.json'), JSON.stringify({
    point: 'fn1', stamp: '20261230100000.g1', goalId: g4.goals[0].id, goalText: g4.goals[0].text, total: 2,
    items: [{ i: 1, desc: '土木人转行记录', kw: '土木转行', url: 'u1' }, { i: 2, desc: '培训机构招生', kw: '土木转行', url: 'u2' }],
  }));
  fs.writeFileSync(path.join(fbDir, '20261230100000.g1.result.json'), JSON.stringify({
    point: 'fn1', stamp: '20261230100000.g1', reviewedBy: 'user', items: [{ i: 1, keep: true, why: '' }, { i: 2, keep: false, why: '招生广告，没有真实诉求' }],
  }));
  const rf = JSON.parse(await rft.execute({}, exec));
  const rg = rf.ok && rf.goals && rf.goals.find((x) => x.goalId === g4.goals[0].id);
  check(!!rg && rg.examples.length === 1 && rg.examples[0].why === '招生广告，没有真实诉求', 'lead_gen_review_feedback 返回不通过示例 + 理由');
  check(!!rg && rg.keywords.length === 1 && rg.keywords[0].kw === '土木转行' && rg.keywords[0].drop === 1 && rg.keywords[0].keep === 1, 'lead_gen_review_feedback 返回关键词通过 / 拒绝统计');
  const rf2 = JSON.parse(await rft.execute({}, {}));
  check(rf2.ok === false, 'lead_gen_review_feedback 缺少会话上下文时返回错误而不是抛异常');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-tools] 失败 ' + fails.length + ' 项' : '\n[selftest-tools] 全部通过（' + (registered.length + 20) + ' 项）');
process.exitCode = fails.length ? 1 : 0;
