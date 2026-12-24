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
import { apply } from '../lib/index.js';
import { buildFetchArgs, buildBatchArgs, parseJsonTail } from '../lib/tools.js';

const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const check = (cond, m) => (cond ? ok(m) : bad(m));

console.log('[selftest-tools] 插件工具契约自检');

// 1. 注册清单
const registered = [];
apply({ tools: { register: (t) => registered.push(t) } });
const names = registered.map((t) => t.name);
const want = ['lead_gen_status', 'lead_gen_classify', 'lead_gen_fetch', 'lead_gen_batch'];
check(registered.length === 4, '注册 4 个工具（实际 ' + registered.length + '）');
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

console.log(fails.length ? '\n[selftest-tools] 失败 ' + fails.length + ' 项' : '\n[selftest-tools] 全部通过（' + (registered.length + 20) + ' 项）');
process.exitCode = fails.length ? 1 : 0;