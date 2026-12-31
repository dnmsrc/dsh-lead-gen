#!/usr/bin/env node
/**
 * selfcheck.mjs — 发布前最小结构自检
 * 只检查「文件在不在、关键字段有没有」，不启动 dsh。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };

console.log('[selfcheck] 目录: ' + ROOT);

for (const f of ['package.json', 'cordis.patch.yml', 'README.md', 'README.en.md', 'LICENSE', 'CHANGELOG.md', 'lib/index.js', 'lib/tools.js', 'lib/skill-install.js']) {
  fs.existsSync(path.join(ROOT, f)) ? ok(f) : bad('缺少 ' + f);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
pkg.type === 'module' ? ok('type=module') : bad('package.json 缺少 type=module');
pkg.main === './lib/index.js' ? ok('main 指向入口') : bad('main 应为 ./lib/index.js');
pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch === './cordis.patch.yml' ? ok('dsh.bundle.patch') : bad('缺少 dsh.bundle.patch');
pkg.engines && pkg.engines.dsh ? ok('engines.dsh=' + pkg.engines.dsh) : bad('缺少 engines.dsh');
Array.isArray(pkg.files) && pkg.files.includes('cordis.patch.yml') ? ok('files 含挂载层') : bad('files 未包含 cordis.patch.yml');

fs.existsSync(path.join(ROOT, 'skills/douyin-comments/profiles/example.json')) ? ok('skills/douyin-comments/profiles/example.json') : bad('缺少 example profile');

// 插件注册的工具必须齐全：只有 status/classify 说明抓取能力没接上
const toolsSrc = fs.readFileSync(path.join(ROOT, 'lib/tools.js'), 'utf8');
for (const n of ['lead_gen_status', 'lead_gen_classify', 'lead_gen_fetch', 'lead_gen_batch', 'lead_gen_goals', 'lead_gen_find', 'lead_gen_review_feedback']) {
  toolsSrc.includes("'" + n + "'") ? ok('注册工具 ' + n) : bad('lib/tools.js 缺少工具 ' + n);
}
fs.existsSync(path.join(ROOT, 'scripts/selftest-tools.mjs')) ? ok('scripts/selftest-tools.mjs') : bad('缺少 scripts/selftest-tools.mjs');
fs.existsSync(path.join(ROOT, 'scripts/selftest-skill.mjs')) ? ok('scripts/selftest-skill.mjs') : bad('缺少 scripts/selftest-skill.mjs');
fs.existsSync(path.join(ROOT, 'scripts/selftest-flow.mjs')) ? ok('scripts/selftest-flow.mjs') : bad('缺少 scripts/selftest-flow.mjs');
fs.existsSync(path.join(ROOT, 'scripts/selftest-goals.mjs')) ? ok('scripts/selftest-goals.mjs') : bad('缺少 scripts/selftest-goals.mjs');
const idxSrc = fs.readFileSync(path.join(ROOT, 'lib/index.js'), 'utf8');
idxSrc.includes('ensureSkillInstalled') ? ok('apply 会同步技能') : bad('lib/index.js 未调用 ensureSkillInstalled');
idxSrc.includes('reviewFeedbackTool()') ? ok('lib/index.js 注册了 lead_gen_review_feedback') : bad('lib/index.js 未注册 lead_gen_review_feedback');

// 全流程页用的流程图资产：由 scripts/build-flow.mjs 从 docs/diagrams/用户流程节点图.html 生成。
// 少了它全流程页会直接报错，所以必须进自检。
fs.existsSync(path.join(ROOT, 'scripts/build-flow.mjs')) ? ok('scripts/build-flow.mjs') : bad('缺少 scripts/build-flow.mjs');
const flowSvg = path.join(ROOT, 'lib/flow-diagram.svg');
if (!fs.existsSync(flowSvg)) {
  bad('缺少 lib/flow-diagram.svg（先跑 npm run build:flow）');
} else {
  const svg = fs.readFileSync(flowSvg, 'utf8');
  const nodes = (svg.match(/data-node-id="/g) || []).length;
  svg.includes('data-flow-source=') && nodes >= 10 ? ok('lib/flow-diagram.svg 节点 ' + nodes + ' 个') : bad('lib/flow-diagram.svg 不像从用户流程节点图抽出（节点 ' + nodes + '）');
  svg.includes('data-theme="light"') && svg.includes('data-theme="dark"') ? ok('流程图含深浅两套主题变量') : bad('流程图缺 data-theme 主题变量');
  // 状态层：节点必须已统一成 c-node，且六种状态色 + 两段动画都在，否则颜色会被 archify 类别配色盖掉
  const cNodes = (svg.match(/class="c-node"/g) || []).length;
  const kindLeft = (svg.match(/class="c-(frontend|backend|database|cloud|security|messagebus|external)"/g) || []).length;
  cNodes >= nodes && kindLeft === 0 ? ok('节点已统一 c-node（' + cNodes + ' 个）') : bad('节点类别类名未统一：c-node ' + cNodes + ' / 残留 ' + kindLeft);
  const states = ['entity', 'idle', 'done', 'pending', 'running', 'error'];
  const missing = states.filter((s) => !svg.includes('--st-' + s + '-fill'));
  missing.length ? bad('状态层缺颜色变量：' + missing.join(',')) : ok('状态层六种颜色变量齐全');
  svg.includes('@keyframes lgdBlink') && svg.includes('@keyframes lgdDash') ? ok('状态层含闪烁与流动动画') : bad('状态层缺动画 keyframes');

  // 模块归属：角色只能在「实体」，找视频/抓评论/回复并同步属于「动作」。
  // 这几个节点曾误放在实体泳道，用数据约束固定下来，防止再犯。
  const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/diagrams/user-flow.json'), 'utf8'));
  const lanes = (spec.lanes || []).map((l) => l.id);
  const want = ['entity', 'input', 'action', 'output', 'approval'];
  want.every((l) => lanes.includes(l)) ? ok('五条泳道齐全：' + lanes.join(' / ')) : bad('泳道不齐：' + lanes.join(',') + '（应为 ' + want.join('/') + '）');
  const laneOf = {};
  (spec.nodes || []).forEach((n) => { laneOf[n.id] = n.lane; });
  const misplaced = [];
  ['you', 'agent'].forEach((id) => { if (laneOf[id] !== 'entity') misplaced.push(id + ' 应在实体'); });
  ['find', 'fetch', 'reply'].forEach((id) => { if (laneOf[id] !== 'action') misplaced.push(id + ' 应在动作'); });
  misplaced.length ? bad('节点泳道归属错：' + misplaced.join('，')) : ok('角色在实体、找视频/抓评论/回复在动作');

  // 审核闸门：三个审批节点各要有「绕行线」（关掉开关时重新接上下游），默认隐藏；
  // 候选清单的静态文案不能再写死「待你审核」（已通过时仍显示待审核是用户的原始反馈）。
  const gateNodes = ['reviewVideo', 'reviewComment', 'reviewTalk'];
  const noBypass = gateNodes.filter((g) => !svg.includes('data-bypass-for="' + g + '"'));
  noBypass.length ? bad('流程图缺绕行线：' + noBypass.join(',')) : ok('三个审批节点各有一条绕行线（默认隐藏，开关关闭时显示）');
  const bypassHidden = (svg.match(/data-bypass-for="[^"]+"[^>]*style="display:none"/g) || []).length;
  bypassHidden === 3 ? ok('绕行线默认隐藏') : bad('绕行线应默认隐藏 3 条，实际 ' + bypassHidden);
  const candSvg = svg.match(/<g id="node-candidates"[\s\S]*?<\/g>/);
  const candSub = candSvg && (candSvg[0].match(/data-node-sublabel="([^"]*)"/) || [])[1];
  candSub && !/待你审核/.test(candSub) ? ok('候选清单静态文案不再写死待审核') : bad('候选清单仍写死「待你审核」：' + candSub);
  svg.includes('data-edge-from="you" data-edge-to="reviewVideo"') && !svg.includes('data-edge-from="reviewVideo" data-edge-to="you"')
    ? ok('箭头方向：运营人 → 视频筛选') : bad('运营人与视频筛选的箭头方向不对');
  // 前端已引入 Ant Design 并用 esbuild 打包：lib/client.js 是压缩后的构建产物，源码在 src/client.js。
  // 结构检查看源码；同时确认构建产物存在且是 DSH 插件 bundle（window.__ModuleLoader__.load）。
  const clientBundle = fs.readFileSync(path.join(ROOT, 'lib/client.js'), 'utf8');
  clientBundle.includes('window.__ModuleLoader__.load') && clientBundle.includes('dsh-lead-gen')
    ? ok('lib/client.js 是已构建的客户端 bundle') : bad('lib/client.js 不是有效的客户端 bundle（先跑 npm run build:client）');
  const clientSrc = fs.readFileSync(path.join(ROOT, 'src/client.js'), 'utf8');
  clientSrc.includes('/* @flow-dom:start */') && clientSrc.includes('data-bypass-for=')
    ? ok('前端含闸门显隐/重连逻辑（flow-dom 块）') : bad('src/client.js 缺闸门显隐逻辑');
  clientSrc.includes('[data-composer-seat]') && clientSrc.includes('.lg-body.is-flow,.lg-body.is-results{overflow:hidden}')
    ? ok('获客页隐藏输入框、全流程/抓取结果页不滚动') : bad('获客页缺隐藏输入框 / 不滚动样式');
  // 抓取结果页结构约束：左侧目标树是第一层目录；不再有顶部 hero / 指标卡 / 目标 Tabs
  !clientSrc.includes('h(Tabs') && !clientSrc.includes('function Kpi(')
    && clientSrc.includes('className: "lg-res-tree"') && clientSrc.includes('"目标 " + (i + 1) + " · "')
    ? ok('抓取结果页：目标树为第一层、无 Tab / 指标卡 / 顶部卡片') : bad('抓取结果页结构约束未满足（目标树 / 无 Tab / 无指标卡）');

  // 本次目标：独立页面 + 全流程「目标录入」节点可点击跳转
  const goalSvg = svg.match(/<g id="node-goal"[\s\S]*?<\/g>/);
  const goalLabel = goalSvg && (goalSvg[0].match(/data-node-label="([^"]*)"/) || [])[1];
  goalLabel === '目标录入' ? ok('全流程图节点：目标录入（可点击）') : bad('全流程图缺「目标录入」节点：' + goalLabel);
  const goalSub = goalSvg && (goalSvg[0].match(/data-node-sublabel="([^"]*)"/) || [])[1];
  goalSub && /点击/.test(goalSub) ? ok('目标录入节点副标题提示可点击：' + goalSub) : bad('目标录入节点副标题没提示可点击：' + goalSub);
  clientSrc.includes('function GoalsPage') && clientSrc.includes('id: "goals"') && clientSrc.includes('/api/leadgen/goals')
    ? ok('前端有「本次目标」页，调用 /api/leadgen/goals') : bad('src/client.js 缺本次目标页或接口');
  // 判断标准与开场话术已拆成两个独立节点，各自可点击跳转到对应页面
  const rulesSvg = svg.match(/<g id="node-rules"[\s\S]*?<\/g>/);
  const talkSvg = svg.match(/<g id="node-talk"[\s\S]*?<\/g>/);
  const rulesLabel = rulesSvg && (rulesSvg[0].match(/data-node-label="([^"]*)"/) || [])[1];
  const talkLabel = talkSvg && (talkSvg[0].match(/data-node-label="([^"]*)"/) || [])[1];
  rulesLabel === '判断标准' && talkLabel === '开场话术'
    ? ok('全流程图节点：判断标准与开场话术已拆开') : bad('全流程图缺拆分后的判断标准 / 开场话术节点：' + rulesLabel + ' / ' + talkLabel);
  [rulesSvg, talkSvg].every((m) => m && /点击/.test((m[0].match(/data-node-sublabel="([^"]*)"/) || [])[1] || ''))
    ? ok('判断标准 / 开场话术节点副标题提示可点击') : bad('判断标准 / 开场话术节点副标题没提示可点击');
  // 账号登录态节点可点击跳转到「账号与设置」页
  const loginSvg = svg.match(/<g id="node-login"[\s\S]*?<\/g>/);
  const loginLabel = loginSvg && (loginSvg[0].match(/data-node-label="([^"]*)"/) || [])[1];
  const loginSub = loginSvg && (loginSvg[0].match(/data-node-sublabel="([^"]*)"/) || [])[1];
  loginLabel === '账号登录态' && loginSub && /点击/.test(loginSub)
    ? ok('全流程图节点：账号登录态（可点击，副标题：' + loginSub + '）') : bad('全流程图缺可点击的「账号登录态」节点：' + loginLabel + ' / ' + loginSub);
  clientSrc.includes('FLOW_NODE_NAV') && /goal: "goals"/.test(clientSrc) && /rules: "rules"/.test(clientSrc)
    && /talk: "talk"/.test(clientSrc) && /login: "settings"/.test(clientSrc) && clientSrc.includes('FLOW_NODE_NAV[d.nodeId]')
    && clientSrc.includes('FLOW_NODE_NAV[id]')
    ? ok('点击目标录入 / 判断标准 / 开场话术 / 账号登录态节点跳转到对应页面') : bad('全流程页缺节点点击跳转映射');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'lib/api.js'), 'utf8');
  apiSrc.includes("PREFIX + '/goals'") ? ok('API：/api/leadgen/goals') : bad('lib/api.js 缺 /goals 路由');
  const storeSrc = fs.readFileSync(path.join(ROOT, 'lib/store.js'), 'utf8');
  storeSrc.includes('export function readGoals') && storeSrc.includes('export function addGoal') && storeSrc.includes('export function updateGoal') && storeSrc.includes('export function removeGoal')
    ? ok('store：目标增 / 改 / 删 / 查（goals.json，可多个）') : bad('lib/store.js 目标存储不完整');

  // 判断标准页：结构化表格 + 表单增删改（不再用 JSON 文本框），增删改走 lib/rules-model.js
  fs.existsSync(path.join(ROOT, 'lib/rules-model.js')) ? ok('lib/rules-model.js（规则增删改纯函数）') : bad('缺少 lib/rules-model.js');
  fs.existsSync(path.join(ROOT, 'scripts/selftest-rules.mjs')) ? ok('scripts/selftest-rules.mjs') : bad('缺少 scripts/selftest-rules.mjs');
  ['评论分类标准', '新增分类', '放弃修改', '保存为新版本', '规则版本', '替换为当前版本'].every((k) => clientSrc.includes(k))
    && clientSrc.includes('validateCategory') && clientSrc.includes('upsertCategory') && clientSrc.includes('removeCategory')
    && !['线索评级标准', '分类判定词表', '评级判定词表', '新增评级', '新增规则'].some((k) => clientSrc.includes(k))
    && !clientSrc.includes('JSON 解析失败') && !clientSrc.includes('style: S.ta, value: draft')
    && !clientSrc.includes('lg-rules-ver') && !clientSrc.includes('查看与上一版的变更') && !clientSrc.includes('首个版本，无上一版')
    ? ok('判断标准页：只维护评论分类标准；版本用下拉；评级标准与判定词表不在界面展示') : bad('判断标准页结构约束未满足（只维护分类 / 版本下拉 / 不展示评级与词表）');
  clientSrc.includes('sessionStorage') && clientSrc.includes('readActiveTab') && clientSrc.includes('rememberActiveTab')
    && clientSrc.includes('goTab')
    ? ok('获客页签按会话记住（sessionStorage），切换视图后保持原页签') : bad('获客页签缺少状态保持');
  apiSrc.includes('validateRulesPayload') ? ok('API：规则新增带服务端校验') : bad('lib/api.js 未接入规则校验');

  // 开场话术页：左侧只列需回复的判断标准，右侧内联维护话术（模板内容 / 顺序 / 生成说明）
  fs.existsSync(path.join(ROOT, 'lib/talk-model.js')) ? ok('lib/talk-model.js（话术增删改纯函数）') : bad('缺少 lib/talk-model.js');
  fs.existsSync(path.join(ROOT, 'scripts/selftest-talk.mjs')) ? ok('scripts/selftest-talk.mjs') : bad('缺少 scripts/selftest-talk.mjs');
  const tpA = clientSrc.indexOf('function TalkPage(props)');
  const tpB = clientSrc.indexOf('function LeadsPage(props)', tpA);
  const talkSrc = tpA >= 0 && tpB > tpA ? clientSrc.slice(tpA, tpB) : '';
  ['replyCategories', 'validateTemplate', 'upsertTemplate', 'removeTemplate', '生成说明', '新增话术', '话术版本', 'lg-talk-split'].every((k) => talkSrc.includes(k))
    && !talkSrc.includes('模板只是种子') && !talkSrc.includes('"话术模板"') && !talkSrc.includes('VersionTable')
    ? ok('开场话术页：左右布局；只列需回复的判断标准；弹窗维护模板内容 / 顺序 / 生成说明') : bad('开场话术页结构约束未满足');
  /label: "生成说明"[\s\S]{0,260}Input\.TextArea/.test(talkSrc) && /label: "生成说明"[\s\S]{0,260}minRows:\s*3/.test(talkSrc) && !talkSrc.includes('lg-talk-form-row')
    ? ok('开场话术弹窗：生成说明为独立的多行文本框（TextArea，至少 3 行）') : bad('开场话术弹窗：生成说明未使用多行文本框');
  apiSrc.includes('validateTalkPayload') && apiSrc.includes('cleanTalkData(body.payload') ? ok('API：话术新增带服务端校验与归一') : bad('lib/api.js 未接入话术校验');

  // 抓取结果：Fn1 候选表右侧固定「不通过」按钮 + 弹窗（只填审核不通过的理由，弹窗里不再有通过/不通过切换）
  const fn1A = clientSrc.indexOf('function Fn1Table(props)');
  const fn1B = clientSrc.indexOf('function Fn1Pane(props)', fn1A);
  const fn1Src = fn1A >= 0 && fn1B > fn1A ? clientSrc.slice(fn1A, fn1B) : '';
  const fn1Modal = fn1Src.slice(fn1Src.indexOf('h(Modal, {'));
  fn1Src.includes('fixed: "right"') && fn1Src.includes('openReview(r); } }, "不通过"')
    && fn1Src.includes('审核不通过时必须填写理由') && fn1Src.includes('审核不通过的理由')
    && fn1Src.includes('/api/leadgen/runs/review') && fn1Src.includes('改为通过')
    && fn1Modal.indexOf('审核不通过的理由') > 0 && !fn1Modal.includes('Segmented') && !fn1Modal.includes('审核状态')
    ? ok('抓取结果 Fn1：右侧固定「不通过」按钮，弹窗只保留必填的审核不通过理由（无通过/不通过切换）')
    : bad('抓取结果 Fn1 不通过按钮 / 弹窗结构约束未满足（应去掉审核状态栏、只保留理由）');
  clientSrc.includes('/api/leadgen/runs/approve') && clientSrc.includes('前往审核') && clientSrc.includes('通过审核')
    && clientSrc.includes('setGateDlg({ busy: false, err: "" })') && /d\.nodeId === "reviewVideo"/.test(clientSrc) && /id === "reviewVideo"/.test(clientSrc)
    ? ok('全流程：点击视频筛选节点弹出「通过审核 / 前往审核」') : bad('全流程视频筛选节点弹窗约束未满足');
  apiSrc.includes("PREFIX + '/runs/review'") && apiSrc.includes("PREFIX + '/runs/approve'") ? ok('API：/api/leadgen/runs/review、/runs/approve') : bad('lib/api.js 缺视频审核接口');
  fs.existsSync(path.join(ROOT, 'lib/video-review.js')) ? ok('lib/video-review.js（视频筛选人工审核落盘）') : bad('缺少 lib/video-review.js');
  fs.existsSync(path.join(ROOT, 'scripts/selftest-video-review.mjs')) ? ok('scripts/selftest-video-review.mjs') : bad('缺少 scripts/selftest-video-review.mjs');
  const rvSvg = svg.match(/<g id="node-reviewVideo"[\s\S]*?<\/g>/);
  const rvSub = rvSvg && (rvSvg[0].match(/data-node-sublabel="([^"]*)"/) || [])[1];
  rvSvg && /点击审核/.test(rvSub || '') ? ok('全流程图节点：视频筛选（副标题：' + rvSub + '）') : bad('全流程图「视频筛选」节点副标题缺「点击审核」提示：' + rvSub);
  fs.readFileSync(path.join(ROOT, 'scripts/selftest-video-review.mjs'), 'utf8').includes('approve(tmp)') ? ok('selftest-video-review 覆盖 decide / approve') : bad('selftest-video-review 缺 decide / approve 断言');
  const bundleText = fs.readFileSync(path.join(ROOT, 'lib/client.js'), 'utf8');
  // esbuild 压缩时把中文转成 \uXXXX 转义，先还原再匹配
  const bundleTextDecoded = bundleText.replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  bundleTextDecoded.includes('审核不通过的理由') && bundleTextDecoded.includes('/runs/review') && bundleTextDecoded.includes('/runs/approve') && bundleTextDecoded.includes('前往审核')
    ? ok('客户端 bundle 已包含审核弹窗与流程弹窗') : bad('lib/client.js 未重新构建（缺审核弹窗）');
  // 不通过理由输入框：给用户格式示例（类别 + 具体哪里不符 + 我要什么），并说明理由会回流下一轮 AI
  const whyPlaceholder = '格式：【原因类别】具体哪里不符｜我要的是什么';
  const whyHint = '这条理由会作为反面示例带给下一轮 AI 筛选（仅本目标）';
  clientSrc.includes(whyPlaceholder) && clientSrc.includes('示例：【内容不符】') && clientSrc.includes(whyHint)
    && bundleTextDecoded.includes(whyPlaceholder) && bundleTextDecoded.includes(whyHint)
    ? ok('审核弹窗：理由框有格式示例 placeholder + 回流说明，bundle 已同步')
    : bad('审核弹窗理由框缺格式示例 placeholder / 回流说明，或 bundle 未重建');
  // 接口返回非 JSON（例如旧宿主 404 纯文本 "not found"）时给出可读提示，而不是 JSON 解析异常
  clientSrc.includes('function readApiResponse(r)') && clientSrc.includes('重启一次 DSH 桌面端后再试')
    && bundleTextDecoded.includes('接口返回异常（HTTP ') && bundleTextDecoded.includes('重启一次 DSH 桌面端后再试')
    ? ok('接口响应统一解析：非 JSON 响应给出可读提示（含旧宿主 404 的引导）') : bad('readApiResponse 未接入或 bundle 未重建');

  // 人工审核回流：不通过理由 → feedback.json → 下一轮 Fn1 审核队列 examples + 只读工具
  fs.existsSync(path.join(ROOT, 'skills/douyin-comments/lib/review-feedback.mjs'))
    ? ok('skills/douyin-comments/lib/review-feedback.mjs（人工审核沉淀）') : bad('缺少 review-feedback.mjs');
  const vrSrc = fs.readFileSync(path.join(ROOT, 'lib/video-review.js'), 'utf8');
  vrSrc.includes('writeFeedback') && (vrSrc.match(/refreshFeedback\(outDir\)/g) || []).length >= 2
    ? ok('video-review：逐条审核 / 通过审核后自动刷新 feedback.json') : bad('video-review 未在审核后刷新 feedback');
  // 会话隔离的结构约束：宿主代码里不得再把「工作区级共享产出」当会话产物根
  const hostFiles = ['lib/api.js', 'lib/run-store.js', 'lib/flow-status.js', 'lib/flow-runner.js', 'lib/tools.js', 'lib/video-review.js'];
  const sharedOut = hostFiles.filter((f) => /path\.join\([^)]*'产出'/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  sharedOut.length === 0
    ? ok('会话隔离：宿主代码不再把工作区级 产出/ 当产物根（全部走 store.outRoot）')
    : bad('宿主代码仍引用工作区级 产出/：' + sharedOut.join('、'));
  const apiIso = fs.readFileSync(path.join(ROOT, 'lib/api.js'), 'utf8');
  apiIso.includes('S.outRoot(cwd, sid)') && apiIso.includes('S.reviewConfigFile(cwd, sid)')
    ? ok('API：/runs、审核、闸门全部按 sessionId 的会话产物根读写；审核模式按会话一份')
    : bad('API 未接入会话产物根 / 会话审核配置');
  fs.existsSync(path.join(ROOT, 'scripts/migrate-legacy-output.mjs')) && fs.existsSync(path.join(ROOT, 'scripts/selftest-session-isolation.mjs'))
    ? ok('会话隔离：显式迁移工具 + 隔离自测就位') : bad('缺少会话隔离迁移工具或自测');
  const pipeSrc = fs.readFileSync(path.join(ROOT, 'skills/douyin-comments/lib/pipeline.mjs'), 'utf8');
  pipeSrc.includes('feedbackExamples(fb') && pipeSrc.includes('examples') && /feedbackExamples:\s*usedFeedback/.test(pipeSrc)
    ? ok('pipeline：下一轮 Fn1 审核队列自动并入人工不通过示例') : bad('pipeline 未把人工审核沉淀并入下一轮队列');
  const promptSrc = fs.readFileSync(path.join(ROOT, 'skills/douyin-comments/bin/review.mjs'), 'utf8');
  (promptSrc.match(/【人工判断过的示例】/g) || []).length >= 2
    ? ok('review prompt：单队列与多队列都输出人工示例（含理由）') : bad('review prompt 多队列分支缺人工示例输出');
  const toolsSrc2 = fs.readFileSync(path.join(ROOT, 'lib/tools.js'), 'utf8');
  toolsSrc2.includes('lead_gen_review_feedback') && toolsSrc2.includes('不通过的理由')
    ? ok('lead_gen_review_feedback：下一轮找视频前读取人工审核沉淀') : bad('tools.js 缺审核沉淀工具');
  fs.readFileSync(path.join(ROOT, 'skills/douyin-comments/SKILL.md'), 'utf8').includes('lead_gen_review_feedback')
    ? ok('SKILL.md 说明了审核回流闭环') : bad('SKILL.md 未说明审核回流');

  // 审核通过后自动推进下一个节点（flow-runner）：通过审核 → Fn2 抓评论并分类 → 停在下一个待审闸门
  fs.existsSync(path.join(ROOT, 'lib/flow-runner.js')) ? ok('lib/flow-runner.js（审核通过后自动推进）') : bad('缺少 lib/flow-runner.js');
  fs.existsSync(path.join(ROOT, 'scripts/selftest-advance.mjs')) ? ok('scripts/selftest-advance.mjs') : bad('缺少 scripts/selftest-advance.mjs');
  apiSrc.includes('startAdvance') && apiSrc.includes('ensureAdvance') && apiSrc.includes('flowRunState')
    ? ok('API：通过审核后自动推进下一个节点（/runs/approve 调 startAdvance；flow-status 带 run 并自愈）') : bad('lib/api.js 未接入自动推进');
  const runnerSrc = fs.readFileSync(path.join(ROOT, 'lib/flow-runner.js'), 'utf8');
  runnerSrc.includes("path.join(PKG_DIR, 'bin', 'batch.mjs')") && runnerSrc.includes('waiting_review') && runnerSrc.includes('pendingUrls')
    ? ok('flow-runner：Fn2 走 batch.mjs，已抓过的跳过，停在下一个待审闸门') : bad('flow-runner 结构不对');
  const fsSrc2 = fs.readFileSync(path.join(ROOT, 'lib/flow-status.js'), 'utf8');
  fsSrc2.includes('runtime.runner') && fsSrc2.includes("run.node === 'fetch'")
    ? ok('flow-status：自动推进中的抓取节点显示 running，跑完再显示待审') : bad('flow-status 未接入自动推进状态');
  clientSrc.includes('runText') && clientSrc.includes('run: d.run || null') && clientSrc.includes('自动开始下一个节点')
    ? ok('全流程页：顶部显示自动推进进度，弹窗说明通过审核后自动继续') : bad('前端缺自动推进展示');
  bundleTextDecoded.includes('自动开始下一个节点') && bundleTextDecoded.includes('抓评论并分类 Fn2')
    ? ok('客户端 bundle 已包含自动推进说明') : bad('lib/client.js 未重新构建（缺自动推进说明）');

  // 下一步（与自动推进互补的解卡按钮）
  apiSrc.includes("PREFIX + '/flow/next'") && apiSrc.includes('manualAdvance')
    ? ok('API：下一步端点（/flow/next → manualAdvance）') : bad('lib/api.js 未接入下一步端点');
  runnerSrc.includes('export function manualAdvance') && runnerSrc.includes('alreadyRunning')
    ? ok('flow-runner：下一步与自动推进共用 startAdvance，不绕过人工闸门') : bad('flow-runner 缺下一步入口');
  clientSrc.includes('lgd-next') && clientSrc.includes('/api/leadgen/flow/next')
    ? ok('全流程页：有「下一步」按钮') : bad('前端缺「下一步」按钮');
  bundleTextDecoded.includes('"下一步"') && bundleTextDecoded.includes('/api/leadgen/flow/next')
    ? ok('客户端 bundle 已包含「下一步」按钮') : bad('lib/client.js 未重新构建（缺「下一步」按钮）');

  // 实时进度 + 中断标红 + 后台浏览器
  runnerSrc.includes('export function detailOf') && runnerSrc.includes("type: 'heartbeat'") && runnerSrc.includes('pidAlive') && runnerSrc.includes('--headless') && runnerSrc.includes('--background')
    ? ok('flow-runner：进度事件（条目/阶段/细动作/日志/心跳）+ PID 存活检测 + 后台浏览器（--headless，登录不可用回退 --background）')
    : bad('flow-runner 缺实时进度/中断检测/后台浏览器');
  clientSrc.includes('任务进度') && clientSrc.includes('lgd-runbar') && clientSrc.includes('查看进度') && clientSrc.includes('中断原因：')
    && clientSrc.includes('(progOpen || runStatus === "running") ? 1500 : 5000')
    ? ok('全流程页：任务状态条（推进中 / 标红中断原因）+ 任务进度弹窗（进度条/当前视频/阶段/日志），推进中每 1.5 秒刷新')
    : bad('前端缺任务进度弹窗、中断标红提示或实时轮询');
  bundleTextDecoded.includes('任务进度') && bundleTextDecoded.includes('中断原因：') && bundleTextDecoded.includes('查看进度')
    ? ok('客户端 bundle 已包含任务进度弹窗与中断提示') : bad('lib/client.js 未重新构建（缺任务进度弹窗）');
}

console.log(fails.length ? '\n[selfcheck] 失败 ' + fails.length + ' 项' : '\n[selfcheck] 全部通过');
process.exitCode = fails.length ? 1 : 0;
