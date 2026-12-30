# 更新记录

## 0.7.13 — 2026-12-30

全流程「通过审核」之后自动推进下一个节点，直到结束或停在下一个需要你审核的节点。

- **背景**：以前在「全流程」点「通过审核」只把结论写盘、闸门变绿，下一步（Fn2 抓评论并分类）没人接着做，还得再去会话里喊 AI 一次。
- **自动推进**：新增 `lib/flow-runner.js`。`POST /runs/approve` 通过后立刻在后台启动下一个节点的任务：按最新一批审核通过的链接（`urls.txt`）跑 `batch.mjs --urls-file`（Fn2 抓评论并分类 → 分类 Excel → 分类快照），跑完自动 `syncSession`（线索池 / 流程节点按真实产物重算），然后看下一个闸门——评论复核开着且待审就停在那里（`waiting_review`）；关着或已通过就继续，到「回复并同步」（Fn3 尚未接入）为止（`done`）。已抓过的视频（已有分类快照）自动跳过，可重复推进、可续跑。
- **进度可见**：推进状态落盘到会话 `flow/run.json`，`GET /flow-status` 带上 `run`；抓取节点进行中显示橙色 + 副标题「Fn2 抓评论并分类：i/N 个视频」，出错显示红色；跑完才把评论复核显示成「等待你审核 N 条」。全流程页顶部显示推进/停下的说明。
- **自愈**：`flow-status` 轮询时若闸门已通过、还有未抓的通过链接、但推进还没开始过（例如通过审核时宿主还没重启到新代码）→ 自动开始推进。
- **弹窗文案**：说明「通过审核」后会自动开始下一个节点（抓评论并分类 Fn2），直到完成或停在下一个需要你审核的节点。
- **测试**：新增 `scripts/selftest-advance.mjs`（`npm run selftest:advance`）；`selfcheck` 增加自动推进链路断言；隔离探针实例真实点击验证。

## 0.7.12 — 2026-12-30

抓取结果「不通过」弹窗精简：操作列的「审核」改为「不通过」，弹窗去掉「审核状态」栏，只保留「审核不通过的理由」。

- **操作列**：每行按钮文案由「审核」改为「不通过」，点开即是要填写不通过理由（默认通过、只有明确标记不通过的才剔除的规则不变）。
- **弹窗**：去掉「审核状态」（通过 / 不通过切换），只留标题 + 必填的「审核不通过的理由」输入框与格式示例、回流说明；弹窗标题改为「不通过」。
- **撤销入口**：已标记不通过的行再次点开弹窗，底部多一个「改为通过」按钮（沿用原接口 `keep:true`），避免标错后无法改回。
- **测试**：`selfcheck` 断言改为「右侧固定不通过按钮 + 弹窗只含理由、不含审核状态切换」。

## 0.7.11 — 2026-12-30

人工审核理由回流：不通过的理由进入下一轮 Fn1 筛选（此前只用于本批剔除与留档，不会影响下一轮）。

- **沉淀**：新增 `skills/douyin-comments/lib/review-feedback.mjs` —— 从人工审核结论（`result.json` / `human.json`，只认人工，AI 建议不算）按目标聚合出 `产出/_state/reviews/fn1/feedback.json`：不通过示例（标题 + 理由，标题去重、新→旧最多 8 条）、各关键词的通过 / 拒绝统计与拒绝率。`video-review.js` 的逐条「审核」与整批「通过审核」后自动刷新。
- **下一轮自动带上**：`pipeline.mjs` 生成下一轮 Fn1 审核队列时，把该目标的人工不通过示例并入队列 `examples`；`review.mjs prompt`（单队列与多队列）都会输出「人工判断过的示例（含理由）」，AI 预筛 / 审核按人工纠偏过的口径判断。`learn` 的 fn1 建议也带出不通过理由（`excludeExamples`）。
- **可读工具**：新增 `lead_gen_review_feedback`（只读，按本次目标返回不通过示例 + 理由、关键词通过率）；`lead_gen_find` 描述提示下一轮前先读它，用来调整关键词与判据。`SKILL.md` 写明回流闭环。
- **测试**：`selftest-video-review` 增加 feedback 沉淀 / 目标隔离 / 示例合并 / 自动刷新 / learn 带出理由断言；`selftest-tools` 增加第 7 个工具与真实读写断言（27 项）；`selfcheck` 增加回流链路断言。

## 0.7.10 — 2026-12-29

接口响应统一解析：非 JSON 响应给出可读提示，不再只抛 JSON 解析异常。

- **背景**：桌面端宿主进程早于插件更新启动时，新接口（如 `/api/leadgen/runs/approve`）尚未注册，宿主会返回纯文本 404 `not found`；前端原先直接 `r.json()`，于是报 `Unexpected token 'o', "not found" is not valid JSON`，看不出是「接口不存在」。
- **改动**：`src/client.js` 新增 `readApiResponse(r)`，`apiGet` / `apiPost` 统一走它：先按文本读取再尝试解析 JSON；非 JSON 时抛出「接口返回异常（HTTP 404）（接口不存在：插件服务端代码还是旧版，重启一次 DSH 桌面端后再试）：not found」；JSON 但 `ok:false` 时仍抛出业务错误。
- **测试**：`selfcheck` 增加断言（源码含 `readApiResponse` 且 bundle 已重建）；用模拟响应验证 404 纯文本、200 JSON、400 业务错误、200 非 JSON 四种情况。

## 0.7.9 — 2026-12-29

抓取结果逐条审核 + 全流程「视频筛选」审核弹窗。

- **抓取结果 · Fn1 候选表**：每行右侧固定「审核」按钮（操作列 `fixed: "right"`，横向滚动时始终可见）；点击弹出审核弹窗——审核状态默认「通过」，选「不通过」才出现必填的「审核不通过的理由」文本框；未填理由保存会被拦下并提示。审核状态列默认显示「通过」，标记后显示「不通过」（悬停可看理由）；顶部统计改为「审核通过 N 条 · 不通过 M 条」，筛选改为 全部候选 / 通过 / 不通过。
- **数据落盘**：`lib/video-review.js` —— 逐条结论写 `产出/_state/reviews/fn1/<stamp>.human.json`（只记改过的条目，没结论的按通过处理）；整批「通过审核」生成 `result.json` / `applied.json` / `urls.txt`（不通过的剔除），流程闸门 `readGate` 随之通过。已通过审核后再改某一条，会同步刷新 applied / urls。
- **全流程 · 视频筛选节点**：节点可点击（鼠标 pointer、副标题「点击审核 · 保留 / 剔除候选」，待审/已通过时带「· 点击审核」），键盘 Enter / 空格同样可用；点击弹出「视频筛选」弹窗——「通过审核」（整批确认，未标记不通过的按默认通过）或「前往审核」（跳到「抓取结果」页签逐条审核）。
- **闸门只看最新一批**：`readGate('fn1')` 只统计最新批次（与抓取结果页展示的批次一致），旧批次不再把闸门一直卡在「待审核」。
- **接口**：`POST /api/leadgen/runs/review`（逐条）、`POST /api/leadgen/runs/approve`（整批通过审核）。
- **测试**：新增 `scripts/selftest-video-review.mjs`（`npm run selftest:video-review`）；`selfcheck` 增加审核按钮 / 弹窗 / 流程节点弹窗 / bundle 断言。

## 0.7.8 — 2026-12-29

全流程图：「账号登录态」节点可点击跳转到「账号与设置」。

- **点击跳转**：全流程图里的「账号登录态」节点接入节点跳转映射（`login → settings`），点一下打开「账号与设置」页；键盘 Enter / 空格同样可用，拖动过画布不算点击。
- **可点击提示**：节点默认副标题改为「账号与设置 · 点击打开」，鼠标悬停高亮；已登录时副标题显示「N 个账号 · 点击打开」。
- **测试**：`selfcheck` 增加断言：账号登录态节点必须带点击提示，前端跳转映射必须包含 `login: "settings"`。

## 0.7.7 — 2026-12-29

开场话术弹窗：「生成说明」改为真正的多行文本框。

- **生成说明改多行文本**：弹窗里「生成说明」不再与「顺序」并排挤成单行，改为独立一行的多行文本框（`TextArea`，默认 3 行、最多 8 行自适应），可以换行填写给 AI 看的说明。
- **表格保留换行**：话术表「生成说明」列按多行原样显示（`white-space: pre-wrap`）。
- **清理**：移除不再使用的 `.lg-talk-form-row` / `.lg-talk-form-note` 样式。
- **测试**：`selftest:talk` 与 `selfcheck` 新增断言：生成说明必须是 `Input.TextArea` 且 `minRows ≥ 3`，防止退回单行输入框。

## 0.7.6 — 2026-12-29

开场话术页整体改版：按「需回复」的判断标准维护话术。

- **去掉顶部「话术模板」总览卡片与说明文案**：不再展示全部模板列表与「新增模板」卡片；话术版本由表格改为顶部下拉（与判断标准页一致）。
- **左右布局**：左侧列出判断标准里回复处理为「需回复」的分类（无需回复 / 待人工不出现），右侧是该分类下的话术。
- **弹窗新增 / 编辑**：点「新增话术」或行内「编辑」打开弹窗（所属分类、模板内容、顺序、生成说明，支持删除）；校验错误显示在弹窗内；「确定」写回草稿并关闭，「取消 / Esc」放弃本次编辑，表格不再被表单挤占。
- **草稿 → 保存为新版本**：改动先落草稿，顶部显示「有未保存的修改」；点「保存为新版本」生成 vN+1，旧版本不变；可「放弃修改」；话术版本下拉可只读查看历史版本，「替换为当前版本」回滚。
- **数据结构**：快照从字符串数组改为 `{ text, order, note }` 对象数组；旧版字符串数组读取时自动归一，保存走服务端校验 `validateTalkPayload`。
- **测试**：新增 `lib/talk-model.js` 与 `scripts/selftest-talk.mjs`（`npm run selftest:talk`）；`selfcheck` 增加开场话术页结构断言，`selftest:talk` 断言表单走 `RulesFormModal` 弹窗而非内联。

## 0.7.5 — 2026-12-29

判断标准页瘦身 + 获客页签状态保持。

- **去掉版本信息条**：不再显示「v1 当前使用 内置导入 · 时间 · 首个版本，无上一版」这一行；历史版本只读查看，需要回滚时顶部右侧按钮变为「替换为当前版本」。版本下拉与「保存为新版本」保留。
- **顶部文案简化**：去掉大段解释性说明，只留「改完保存为新版本。」；「评论分类标准」卡片下的长说明也去掉。
- **获客页签记住状态**：选中的页签按会话写入 `sessionStorage`（并保留内存态兜底），切到其他视图再回来、或刷新页面后，仍停留在原来的页签（如「判断标准」），不再回到「全流程」。
- **测试**：`selfcheck` 增加页签状态保持与「版本信息条 / 差异弹窗已移除」的断言。

## 0.7.4 — 2026-12-28

判断标准页按反馈收窄：只让用户维护评论分类标准。

- **规则版本改为下拉**：顶部栏「规则版本」下拉列出各版本（`v1 · 当前 · 内置导入`…），不再占一整张版本表；下方一行信息条显示所选版本的来源 / 时间 / 说明，「查看与上一版的变更」改为弹窗差异表，选中旧版本时出现「替换为当前版本」。
- **历史版本只读预览**：在下拉里选中旧版本时，下方表格只读展示那一版的分类（无「新增分类 / 编辑 / 删除」）；切回当前版本继续编辑草稿。
- **只保留评论分类标准一张表**：移除「线索评级标准」「分类判定词表」「评级判定词表」三张表及对应的评级 / 规则表单与按钮。
- **数据不丢**：评级标准与词表仍保留在版本快照里随保存原样带回；它们由 AI 在后台维护，不在界面展示。
- **测试**：`selfcheck` 与 `selftest-rules.mjs` 的前端契约断言同步更新（只维护分类、版本用下拉、界面不出现评级标准 / 判定词表）。

## 0.7.3 — 2026-12-28

判断标准页：从 JSON 文本框改成结构化表格 + 表单增删改。

- **四张表格**：评论分类标准（顺序 / 编码 / 名称 / 判定标准 / 回复处理）、线索评级标准（等级 / 名称 / 判定标准 / 建议动作）、分类判定词表、评级判定词表（规则键 / 说明 / 匹配模式 / 标志）；原「当前版本内容」的大 JSON 文本框移除。
- **表单增删改**：每张表都有「新增…」按钮，每行有「编辑 / 删除」；编辑在弹窗表单里完成，删除前有确认气泡。表单校验：编码 / 等级 / 规则键唯一且格式合法、判定标准必填、顺序为数字、正则可编译（非法正则实时提示，不关闭弹窗）。
- **草稿 → 保存为新版本**：表格里的改动先落在草稿（顶部栏显示「有未保存的修改」），点「保存为新版本」才生成 vN+1，原版本不变；可「放弃修改」；有未保存修改时「替换」版本会被拦下并提示。保存后版本表与差异表同步更新。
- **资料年龄上限**：在「线索评级标准」标题栏直接改数字（原来是 JSON 里的 `rating.ageMax`）。
- **规则键说明**：内置词表键在表格里带中文说明（来自 `lib/rules-model.js` 的 `RULE_KEY_INFO`）并标「内置」；新增自定义键需引擎引用才会生效。
- **新增纯函数模块 `lib/rules-model.js`**：增删改 + 校验（分类 / 评级 / 规则 / 服务端兜底 `validateRulesPayload`），前端表单与自测共用同一套规则。
- **版本差异不再混入 `_meta`**：`store.js` 的 `diffVersions` / `addVersion` 与前端 `diffOf` 都跳过版本元信息，差异表只显示业务字段；`/rules/add` 在写入前调用 `validateRulesPayload` 做服务端兜底校验。
- **测试**：新增 `scripts/selftest-rules.mjs`（`npm run selftest:rules`，49 项）覆盖分类 / 评级 / 规则增删改、校验、版本库回滚、`flow-status`；`selfcheck` 增加判断标准页结构断言。
- **实测（隔离探针实例真实浏览器）**：表格渲染（5 分类 / 5 评级 / 19 分类词表 / 10 评级词表）→ 表单新增分类 F → 保存 v2 → 编辑 F → 删除 F → 非法正则被拒 → 保存 v3；接口核对 v3 的 `hasF=false`、`catCount=5`，控制台 0 报错。测试后真实会话规则库已还原为仅 v1。

## 0.7.2 — 2026-12-28

全流程图：把「标准与话术」拆成两个独立节点，并支持点击进入对应页面：

- 输入泳道原「标准与话术」拆为「判断标准」（评级细则）与「开场话术」（回复模板），两个节点副标题均提示「点击打开」；
  账号登录态顺移到下一列；两条虚线分别指向 AI 助手，标签为「判定标准」「回复话术」。
- 全流程图可点击节点统一由 `FLOW_NODE_NAV` 映射：目标录入 → 本次目标、判断标准 → 判断标准页、开场话术 → 开场话术页；
  鼠标点击与键盘 Enter / 空格均可跳转，拖动画布不误触发。
- `flow-status` 新增 `talk` 节点状态（按话术版本索引判定）；自检增加拆分节点与跳转映射断言。

## 0.7.1 — 2026-12-28

抓取结果页按反馈再优化（只动前端 `src/client.js`、自检断言与前端构建产物，不动抓取 / 存储逻辑）：

- **去掉顶部「抓取结果」hero 卡片与 5 个指标卡**；「同步到会话」按钮移到左侧目录底部，同步结果就地显示。
- **左侧目录以目标为第一层**：每个目标下挂「Fn1 · 找视频」「Fn2 · 抓评论」；点击目标节点只展开 / 收起。
- **去掉右侧目标 Tabs 与两个总览卡片页**，右侧只显示当前选中的节点。
- **自适应**：整页固定为可用高度、外层不滚动（`overflow:hidden`）；表格用 `useFillY` 按容器实测高度只让表体内部纵向滚动，
  分页固定在表格下方；窗口变窄时目录自动折到上方并限制高度，目录自身内容多时内部滚动。
- 调整 Fn1 列宽并加 `nowrap`，数字 / 日期 / 审核标签不再折行；空表不显示横向滚动条。
- **修复**：antd 按钮点击波纹走 `react-dom/client.createRoot`，而 DSH 共享的 `react-dom/client` 没有 `createRoot`，
  点 antd 按钮会抛 TypeError；在 `ConfigProvider` 关闭 `wave`。
- 自检 `selfcheck` 增加结果页结构断言（目标树为第一层、无 Tab / 指标卡 / 顶部卡片）。

## 0.7.0 — 2026-12-28

本次目标：把 Fn1 的「全量」变成可验证的事实，把限流降下来，并把抓取结果页重做成「左侧树 + 右侧目标 Tab + 表格」。

### Fn1 全量性与限流

- **发现旧结果不是全量**：旧日志里 `scrollTop` 已到「4919/6168」但 `has_more` 仍为 1，被误判为到底。
  实测旧批次：土木转行 62（应 142）、土木跑路 失败（应 142）、工地不想干了 16（应 138）、
  电气转行 61（应 142）、电气自动化转行 17（应 142）、电气工程转行 失败（应 142）。
- **根因**：① 多目标并行开后台窗口，浏览器暂停后台窗口的懒加载；② 直接把 scrollTop 设到底，
  不是真实滚动；③ 失败后 8 秒立刻重试、关键词间隔仅 4~7 秒，短时间并发搜索触发平台限流（空结果）。
- **修复**：`search.mjs` 改为真实滚轮事件分步滚动（带阅读停顿、偶尔回滚），返回 `complete / stopReason`；
  只有 `has_more=0` 才算到底，连续无新增标为 `idle`（未到底）。空结果单独标 `rateLimited`。
  `pipeline.mjs` 改为串行（一次一个目标、一个关键词），逐字输入；关键词间隔 25~60 秒（`search-pacing.json` 跨运行生效）；
  失败冷却 90 秒再重试一次，仍失败就停止剩余关键词。`find/<批次>.json` 增加 `complete`，
  `keywordLog[]` 增加 `complete / stopReason / attempts / rounds / rateLimited`。
- **实测（批次 20261228151248，全部 has_more=0）**：土木转行 142、土木跑路 142、工地不想干了 138
  （g1 去重 359）；电气转行 142、电气自动化转行 142、电气工程转行 142（g2 去重 259）。
  6 个关键词全部一次成功（attempts=1、无一次限流）；两个目标严格串行（g2 在 g1 结束后 8ms 开始），总耗时约 9 分钟。
  两目标候选 id 交集 13 条：都是平台对「电气工程转行/电气自动化转行」也返回的土木转行视频（每条在自己的目标里只带自己的关键词），不是代码串池。

### 抓取结果页（Ant Design 6）

- **引入 Ant Design 6.7.5**：`src/client.js` 为源码（ESM），`scripts/build-client.mjs` 用 esbuild 打成
  `lib/client.js`（792 KB）；react / react-dom / react/jsx-runtime 走 DSH 宿主共享模块垫片，不打第二份 React。
- **左侧树形菜单**：`Fn1 · 找视频` / `Fn2 · 抓评论` 两个一级菜单，下面按目标分节点（带候选数 / 视频数）；
  右侧只显示当前选中模块，**Fn1 与 Fn2 不再同屏**，线索池移出结果页。
- **右侧目标 Tab + 表格**：Fn1 候选表（序号 / 标题链接 / 作者 / 评论 / 点赞 / 发布时间 / 命中关键词 / 审核 / 操作），
  支持 全部/保留/排除/未审 筛选、标题/作者/关键词搜索、列排序、分页（每页 10/20/50/100、跳页、总数）；
  Fn2 视频表 + 评论抽屉（分页）。
- **关键词标签**：每个关键词显示条数与是否到底（✓ 到底 / ! 未到底 / ✕ 限流或拦截）；非全量时显示黄色提示。
- **常用控件换 antd**：按钮、输入框、下拉、文本域、版本表、差异表、线索池表统一用 antd Button / Input / Select / TextArea / Table。
- **数据层**：`run-store.js` 透出 `complete` 与 `keywordLog` 的完整度字段。

### 视频目录

- `scripts/build-video-catalog.mjs`：从最新批次生成 `产出/视频目录.xlsx`（全部视频 / 关键词核对 / 每个目标一张）
  与 `产出/视频目录.md`；字段对齐产出模板口径，关键词核对表带浏览器搜索链接与是否到底。

### 自测

- `scripts/selftest-multigoal.mjs` 改为验证串行、隔离、全量标记、节奏文件（全部通过）。
- `npm run selftest:goals` / `selftest:flow` / `selftest:tools` / `selfcheck` 全部通过。

## 0.6.0 — 2026-12-28

本次目标：专门页面管理、可以多个、可增删改；全流程新增「目标录入」节点，点击跳转。

### 新增

- **「本次目标」页面**（`获客 → 本次目标`）：目标清单 + 录入 + 编辑 + 删除；底部「共用规则」说明。
- **目标可以多个**：存储从单字符串 `meta.target` 迁到 `goals.json`（`{ goals: [{ id, text, createdAt, updatedAt }] }`），
  旧会话首次读取自动迁移成第一条目标（只迁一次）。
- **全流程「目标录入」节点**：原「目标 / 链接」节点改为「目标录入 · 多个目标 · 点击打开」，
  点击（或键盘 Enter / 空格）跳到本次目标页；节点副标题显示「N 个目标 · 点击打开」。
- **API**：`GET /api/leadgen/goals`、`POST /api/leadgen/goals`（action = add / update / remove）；
  `GET /api/leadgen/meta` 同时返回 goals；`POST /meta` 传 `target` 兼容为设置第一条目标。
- **插件工具**：`lead_gen_goals`（list / add / update / remove，按会话读写）、
  `lead_gen_find`（按 `goalIds` 调用 Fn1，覆盖多个目标；目标相似合并、不同分开由调用方理解后决定）。
  注册工具数 4 → 6。
- **Fn1 记录目标**：`find.mjs --goals-json` / `lead_gen_find` 把覆盖的目标写进 `find/<批次>.json` 的 `goals`，
  抓取结果页 Fn1 面板显示「目标（N）：…」。
- **规则只有一套**：目标不携带任何规则字段；判断标准 / 评级 / 话术仍是会话级单一版本指针。
- `scripts/selftest-goals.mjs`（`npm run selftest:goals`）：增删改、拒绝空 / 重复 / 超长、
  旧会话迁移只做一次、flow-status 的「N 个目标」、工具契约、API 与 Fn1 记录目标。

### 验证

- `node --check` 全部改动文件通过
- `npm run selftest:goals` 22 项全过；`selftest:tools` 26 项、`selftest:flow` 16 项、`selfcheck` 全过
- archify `finalize workflow` 四道闸门全过（0 诊断，证据在 `.archify/review-goals/`）；
  `npm run build:flow` 15 节点 / 36 连线；SVG 节点已为「目标录入」

## 0.5.3 — 2026-12-27

全流程页的五处纠正：箭头方向、审核闸门停下来等人、右上角审核开关、文案跟着状态走、页面不再滚动。

### 修复

- **运营人与视频筛选的箭头反了**：`e-review-you`（视频筛选 → 你）改为 `e-you-review`
  （你 → 视频筛选，标注「保留 / 剔除候选」），`user-flow.json` 走 `fromSide/toSide=left`、
  `route=return-left`，重渲染后从左侧轨道进入视频筛选。
- **审核开着却没停下来等人**：`lib/flow-status.js` 重写闸门语义——
  审核开 → 节点 `pending`「等待你审核 N 条」，下游节点一律 `idle`，流程停在该节点；
  只有人给出的完整结论（`applied.reviewedBy` 不是 `agent/ai/…`）才算通过，AI 代审不算。
  闸门关闭 → 节点 `off`（隐藏），下游按产物推进。
- **候选视频清单已通过仍写「待你审核」**：源图里候选清单的副标题从「待你审核」改成中性的
  「Fn1 筛出的视频」；页面按状态写「N 条 · 待审核 / N 条 · 已通过 / N 条」，
  进入审批节点的连线文案也跟着变（待你审核 / 已通过…）。
- **最外层容器出现滚动条**：`.lgd-flow` 改为占满标签页剩余高度（`flex:1;min-height:0`），
  画布区用容器查询按可用宽高双向适配舞台，`.lg-body.is-flow` 关闭滚动；
  流程图 viewBox 从 776 裁到实际内容高度 668，三个闸门全关时再收成 580。
  实测 1440×900 / 1280×720 / 1024×768 三档：文档与外壳的 `scrollHeight == clientHeight`。
- **获客页仍显示聊天输入框**：获客视图挂载时隐藏 DSH 的 `[data-composer-seat]`
  （`:root:has(.lg-shell[data-plugin="dsh-lead-gen"])`），视图卸载即恢复。

### 新增

- **右上角审核开关**（视频筛选 / 评论复核 / 话术审核）：复用 `POST /api/leadgen/flow/toggle`，
  状态来自 `GET /api/leadgen/flow-status` 新增的 `gates`。关闭某个审核节点时，该节点与它的连线隐藏，
  `candidates→fetch`、`xlsx→leads`、`leads→reply` 三条绕行线（`build-flow.mjs` 按节点卡片实时计算）
  重新接上；三个全关时审批泳道整条收起。
- 开关同时写技能侧 `skills/douyin-comments/profiles/review.json`：开 = `manual`，关 = `ai`；
  `bin/review.mjs apply` 在 `manual/both` 下拒绝 `reviewedBy=agent` 的结论（需用户确认后记 `user`）。
  默认配置改为 `manual`，与页面默认「审核开」一致。
- `scripts/selftest-flow.mjs` + `npm run selftest:flow`：闸门规则、人工结论判定、`apply` 拒绝 agent、
  SVG 绕行线/文案/箭头方向/viewBox。`selfcheck` 增加绕行线、文案、箭头、隐藏输入框的结构检查。

### 验证

- `node --check lib/client.js lib/api.js lib/flow-status.js`、`skills/douyin-comments/bin/review.mjs` 通过
- `npm run selfcheck`、`selftest:tools`（24 项）、`selftest:skill`、`selftest:rating` 全过
- `npm run selftest:flow` 16 项全过
- archify `finalize workflow` 四道闸门全过（0 诊断）；`npm run build:flow` 15 节点 / 15 连线 + 3 条绕行线
- 无头浏览器：用真实 `LG_CSS` + 真实 SVG + 从 `client.js` 原样抽出的 `flow-dom` 块，
  三档视口 × 闸门全开/全关/混合 × 深浅主题：无滚动条、输入框隐藏、节点与绕行线切换正确；
  截图见 `docs/screenshots/flow-diagram.png`、`flow-diagram-dark.png`

## 0.5.2 — 2026-12-27

全流程页重做为**用户视角**流程图：五条模块泳道 + 真实状态染色 + 可缩放拖拽画布。

### 变更

- **换图**：源图从技术视角的 `业务操作流程图.html`（16 节点 / 7 类别 / 5 阶段）换成用户视角的
  `docs/diagrams/用户流程节点图.html`（由 `docs/diagrams/user-flow.json` 经 archify workflow 生成，
  15 节点）。五条泳道即五个模块：实体 / 输入 / 动作 / 输出 / 审批；预检、游标、产物自检、设置页入口等
  技术细节不再上图。
- **动作单独成道**：找视频、抓评论并分类、回复并同步原先挂在「实体」泳道，现在归到新增的
  「动作」泳道；「实体」只留你（运营人）和 AI 助手两个角色，蓝色也只属于它们。
  `selfcheck` 增加泳道归属检查，防止这几步再被挪回实体。
- **画布比例自适应**：舞台宽高比跟随图的 `viewBox`（`--lgd-ar`），高度上限 84vh / 840px，
  换图后不再出现两侧大片留白。
- **状态色**：新增 `lib/flow-status.js` + `GET /api/leadgen/flow-status`，从 meta / rules /
  accounts / `产出/_state` / 审核队列 / 登录与私信同步任务推导节点状态。六种状态
  `entity / idle / done / pending / running / error` 对应蓝 / 灰 / 绿 / 黄 / 橙 / 红。
- **动效**：连线改虚线并沿方向流动（`@keyframes lgdDash`），进行中 / 待审批 / 出错的卡片闪烁
  （`@keyframes lgdBlink`）；`prefers-reduced-motion` 下全部关闭。
- **画布交互**：滚轮以鼠标为中心缩放（40%–400%）、拖动平移、双击复位，右下角 `− / 百分比 / + / 适应`。
- **图例重做**：画布下方固定一行图例（六种状态色 + 流转方向），不再用 archify 的类别图例。
- `build-flow.mjs`：节点卡片的技术类别类名统一改成 `c-node`（避免 archify 深色类别配色盖掉状态色）；
  背景矩形按实际 viewBox 取尺寸；`<svg>` 的宽高交给页面控制。
- `selfcheck` 增加状态层检查：`c-node` 节点数、六种状态色变量、两段动画 keyframes。

### 删除

- 旧技术视角源图 `docs/diagrams/业务操作流程图.html` 不再参与构建（文件保留备查）。

### 验证

- `npm run build:flow`：64.6KB，节点 15 / 连线路径 30 段，浅色与深色状态变量各 6 条。
- archify `finalize workflow` 四道闸门（validate / deliver / check / browser-check）全过。
- 浅色、深色截图各一张（`docs/screenshots/flow-diagram.png`、`flow-diagram-dark.png`），五条泳道
  01 实体 / 02 输入 / 03 动作 / 04 输出 / 05 审批齐全。
- `npm run selfcheck` 全过；`node --check lib/client.js` / `lib/flow-status.js` / `lib/api.js` 通过。
- `buildFlowStatus` 在真实产物上跑出的状态：目标/标准/登录/找视频/抓取/候选/Excel/线索池/视频筛选
  全部 `done`，评论复核 `pending`（0/37），回复与话术审核 `idle`。
- 无头浏览器渲染：浅色、深色、150% 缩放三种状态截图正常；图例与缩放条固定在画布下方。
- 交互算法测试 7 项全 PASS（初始 viewBox、滚轮放大、鼠标锚点固定、滚轮缩小、拖拽平移、400% 上限、40% 下限）。

## 0.5.1 — 2026-12-27

全流程页改成 archify 业务操作流程图内联渲染（替换原手绘四张卡 + 箭头）。

### 变更

- **全流程页只放一张图**：`docs/diagrams/业务操作流程图.html` 的 SVG 直接注入 DOM，不再有 `FlowRail` / `StepCard` / `NodePanel` / `RoleCards` / 目标输入框 / 审核队列入口。
- 新增 `scripts/build-flow.mjs`（`npm run build:flow`）：调 `@tt-a1i/archify-dsh` 的 `svg-bake.mjs` 抽出规范 `<svg>`、套 archify 样式并加 `.lgd-flow` 作用域前缀，产出 `lib/flow-diagram.svg`。
- 新增 API `GET /api/leadgen/flow-svg`（`image/svg+xml`）；前端按 `useTone()` 给根节点写 `data-theme` 切深浅。
- SVG 内含 16 个 `[data-node-id]` 与 33 条 `[data-edge-*]`，以及 `is-done` / `is-running` / `is-waiting` / `is-off` 状态类样式，留给下一轮接真实状态与点击。
- `selfcheck` 增加 `lib/flow-diagram.svg` 存在性、节点数与双主题变量检查。

### 删除

- `lib/client.js` 里手绘流程的 `STEP_COPY` / `STEP_ORDER` / `ROLE_COPY` / `STATUS` / `ICON` / `NARROW_W`、`Legend` / `Arrow` / `StepCard` / `FlowRail` / `RoleCards` / `NodePanel` / `Switch` / `StatusPill`，以及对应 CSS。
- `docs/screenshots/flow-overview.png`、`flow-narrow.png`、`flow-node-panel.png`、`flow-480.png`、`flow-done.png`（旧手绘版截图）。

### 验证

- `npm run build:flow`：69.7KB，节点 16 / 连线 33，浅色与深色主题变量各 35 条。
- `npm run selfcheck` 全过；`node --check lib/client.js` 通过。
- 探针实例真实打开会话：全流程页渲染 1105×975 的图，`data-theme=light`；把 body 底色改深后 `data-theme=dark`，图整体换深色。
- 其余五个页签（抓取结果 / 判断标准 / 开场话术 / 线索池 / 账号与设置）无报错、表格正常。
- 窄窗口：容器 579px 时 SVG 保持 680px 最小宽度并横向滚动，不缩成看不清。

## 0.5.0 — 2026-12-27

Fn1 / Fn2 真实产物接入 UI：新增「抓取结果」页签，流程节点状态与线索池按真实产物同步。

### 新增

- `lib/run-store.js`：读 `产出/_state` 下的 Fn1 候选与审核结论、Fn2 分类快照，汇总总览、评论明细、线索池；
  `syncSession` 幂等写回流程节点状态与线索池
- `classify.mjs` 额外写一份机器可读快照 `产出/_state/classify/<视频>.json`（与 xlsx「全量分类总表」同一份数据）
- API：`GET /api/leadgen/runs`、`POST /api/leadgen/runs/sync`、`GET /api/leadgen/runs/comments`、`GET /api/leadgen/runs/candidates`
- 前端新增「抓取结果」页签：Fn1 候选与审核结论、Fn2 每个视频的评论量 / 分类与评级分布 / 评论明细、线索池、「同步到会话」
- 全流程页节点状态与线索池改为真实数据驱动

### 修复

- `resolveCwd` 增加会话索引（session_projcache）兜底：探针 / 多实例下也能解析到会话真实工作区
- 展开评论时卡片占满整行，评论表在窄卡片里不再竖排

### 验证

- Fn1：关键词「土木转行」滚到 `has_more=0`，134 条候选；审核保留 4 条
- Fn2：4 个视频共 468 条评论（一级 178 / 回复 290），需跟进 S+A 133 条，线索池 90 人
- 探针实例页面真实点击：抓取结果 → 看全部 134 条 → 看评论 → 同步到会话 → 全流程 / 线索池

## 0.4.4 — 2026-12-26

设置页重做：账号卡片只显示「私信 / 回复」条数，加「打开浏览器」快捷入口，按平台分组。

### 新增

- `lib/account-browser.js`：`openAccountBrowser` / `closeAccountBrowser` / `browserState`，
  打开已登录的抖音浏览器窗口并停在消息面板，窗口保持打开交给用户自己看
- `POST /api/leadgen/accounts {action:"openBrowser"|"closeBrowser"}`；`GET /accounts` 返回 `browser` 状态
- `imSummary` 增加 `fromThem` / `fromMe` / `total`：对方发来的私信条数、我发出的回复条数
- 账号卡片「打开浏览器」按钮，打开中显示「打开中…」，已打开显示「窗口已打开」

### 变更

- 去掉会话列表与对话气泡，卡片只留「私信 N 条 / 回复 N 条」
- 设置页去掉大渐变横幅与粉色面板，账号卡片改横向行式；按平台分组（`PLATFORMS`），
  平台或账号变多时自动换行/分列，正常窗口宽度下不出现滚动条
- 私信同步与快捷窗口共用浏览器档案：同步前先关掉快捷窗口；同步进行中不允许再开窗口

## 0.4.3 — 2026-12-26

「抖音账号」卡片里增加私信与回复查看，并精简设置页文案。

### 新增

- `lib/account-im.js`：打开抖音消息面板，读会话列表（昵称 / 最后一条 / 时间 / 未读）和每个会话最近 30 条消息，
  区分「我发的」与「对方发的」，落盘到 `<会话>/accounts/im/<accountId>.json`
- `POST /api/leadgen/accounts {action:"syncIm"|"cancelIm"}` 启动 / 停止同步，
  `GET /api/leadgen/accounts/im?accountId=` 读完整私信（含消息）
- `GET /api/leadgen/accounts` 每个账号附带 `im` 摘要（会话数 / 未读数 / 最近同步时间 / 最近一条）
- 账号卡片下新增私信区：会话列表可点开看对话气泡，自己发的靠右绿色、对方靠左灰色，视频分享标 `[视频]`
- `parseImTime`：把「昨天 17:29 / 周三 / 12/18」解析成时间，用于排序与展示

### 精简

- 删掉「登录态存在本机的浏览器档案里，不进远程仓库。」
- 标题下说明从两行长句缩成一句；空列表、登录弹窗文案同步缩短

### 已知限制

- 私信走浏览器 DOM 读取（接口是 protobuf），每个会话约 4 秒，单次最多 30 个会话
- 只取当前可见的最近 30 条，更早历史需要在抖音里往上滚动再同步
- 未读数取会话项上的红点数字；点开会话后抖音会清零，所以同步后通常显示 0

### 验证

- `node --check lib/{account-im,api,client}.js` 通过
- 真实账号同步 2 个会话（陈欧、亿万少女的梦）：15 / 12 条消息，方向（我 2 条、对方 13 条）与截图核对一致
- 探针实例页面实测：账号卡片显示「私信 2 个会话 · 同步于 2026-12-26 13:38」，点开会话显示气泡

## 0.4.2 — 2026-12-26

「账号与设置」纠正为真实登录，并删掉用户无需配置的三组对接参数。

### 变更

- 点「添加账号」不再手工登记昵称，而是弹窗 + 打开真实浏览器窗口：用户在窗口里扫码，或切到「密码登录」输入账号密码；Host 检测到登录态后自动读昵称并登记，然后关闭浏览器
- 登录窗口打开 `https://www.douyin.com/`；未登录时抖音自己弹出扫码 / 验证码 / 密码登录浮层
- 登录态存进与抓取共享的 profile（`skills/douyin-comments/.runtime/profile`），抓取时不再要求扫码
- 账号按 `uid` 去重，字段 `{ id, uid, nickname, avatarUrl, douyinId, lastLoginAt }`，状态按 `lastLoginAt` 推导
- 登录窗口加 `--no-proxy-server`：系统代理 127.0.0.1:7890 没开时，页面会 ERR_PROXY_CONNECTION_FAILED

### 删除

- `SETTINGS_SCHEMA` / `DEFAULT_SETTINGS` / `mergeSettings` / `settingsView`（`lib/store.js`）
- `GET|POST /api/leadgen/settings`（`lib/api.js`）
- 前端三组配置卡片、保存条、`drafts` 与掩码回填逻辑（`lib/client.js`），以及 `.lg-grid` / `.lg-f` / `.lg-set-bar` / `.lg-dirty` 样式
- 旧的 `action=add`（手工登记）、`action=sync`（假同步）、`action=connect`（占位）

### 新增

- `lib/account-login.js`：启动登录窗口、轮询登录态、读账号信息、登记账号
- `POST /api/leadgen/accounts {action:"login"|"cancel"}` 与 `GET /api/leadgen/accounts/login`（状态轮询）
- `BrowserSession` 支持 `extraArgs`，登录窗口可以单独追加浏览器参数

### 验证

- `node --check lib/{store,api,client,account-login}.js` 与 `scripts/selfcheck.mjs` 通过
- API：`GET /accounts` 返回空列表 + `login.idle`；`POST action=add` → 400 未知 action；`GET /settings` → 404；`POST action=cancel` → cancelled
- 真实登录（临时实例 3658）：未登录 profile 打开抖音登录浮层（扫码/密码登录都在）；已登录 profile 8 秒登记「皮皮鲲」并关闭浏览器
- CDP 实测页面：点「添加账号」→ 弹窗「正在打开浏览器…」→ 10 秒后顶部「已添加账号：皮皮鲲」、列表「皮皮鲲 · 已登录」；页面上已无「大模型服务 / 消息推送 / 抓取通道」

## 0.4.1 — 2026-12-26

去掉卡片 hover 的位移；「账号与设置」从占位改成真正可用的第三方对接配置面。

### 新增

- `lib/store.js` 的 `SETTINGS_SCHEMA`：大模型服务 / 消息推送 / 抓取通道三组共 9 个字段，
  是前后端唯一的事实源 —— 前端按它渲染表单，后端按它做白名单与类型校验，加字段只改这一处
- `GET|POST /api/leadgen/settings`：读回 schema 与配置；写入按字段合并，
  未知字段 400、数字非法 400、缺 `settings` 400
- 密钥掩码：读只露首尾各 4 位（`sk-t••••••abcd`）；写时收到掩码视为「没改过」，跳过不写盘，
  所以前端不需要回填明文，也不会把掩码存成密码
- 账号手工登记：`accounts` 新增 `action=add`，与 `sync` / `remove` 形成闭环；
  状态由 `lastSync` 推导（待登录 / 已过期 / 有效）

### 改进

- 「账号与设置」页重做：顶部说明、账号卡片、三组配置卡片、底部保存条
  （显示「N 项修改未保存」与上次保存时间），`secret` 字段用 placeholder 提示已保存值
- `Switch` 组件支持 `onText` / `offText`，默认仍是「审核开 / 审核关」，审核开关行为不变
- `.lg-body` 底部留白加大到 108px：原来内容会被聊天输入框压住

### 修复

- **卡片 hover 位移**：去掉 `.lg-card:hover` 的 `transform:translateY(-2px)`，只保留边框与阴影变化。
  鼠标沿一排卡片横移时会反复「跳起—落下」，点击瞬间元素位置还在变，落点容易漂

### 验证

- `node --check lib/{client,api,store}.js` 通过；全库已无 `translateY`
- API 端到端 11 项：缺 `settings` → 400；schema 3 组 9 字段；保存 3 项（`"15"` 落盘为 `number 15`）；
  读回掩码；回传掩码 → `skipped` 且磁盘真值不变；未知字段 → 400；非法数字 → 400；账号增删闭环
- CDP 实测：悬停卡片 `transform=none` 且 `:hover` 为真、阴影由 `1px 2px` 变 `4px 14px`；
  改「模型名」→「1 项修改未保存」→ 保存 →「已保存 1 项」，请求体只含改动字段；
  账号弹窗添加后列表出现「唐老师-账号A · 待登录」

## 0.4.0 — 2026-12-25

按想法找视频（Fn 1）跑通，并且把「扫码一次就被踢下线」的根因修掉了。

### 新增

- `lib/search.mjs`：关键词搜视频。**入口必须是首页真实交互**（点搜索框 → 输入 → 回车），
  直接访问 `/search/<kw>` 会被重定向到「验证码中间页」（字节验证中心 3.5.2，`subtype=slide`）。
  交互触发后会走 `/jingxuan/search/`，实测 4/4 无验证码。搜索请求 URL 含 `a_bogus`（约 1865 字符），
  手搓必失败，只能捕获后复用；只改 `offset` 可翻页
- `lib/audit.mjs`：AI 二次审核。规则误判率经人工复核仍在 50% 以上，这里把人工判断沉淀成
  `criteria` + `examples` 交给模型做第二道闸；未配 API key 时优雅降级，不阻塞主流程
- `lib/pipeline.mjs` + `bin/find.mjs`：想法/关键词 → 搜索（翻到底）→ 规则初筛 → 可选 AI 审核 → `urls.txt`
- `profiles/audit.json`：审核配置模板，含 `keywordGroups` 四组关键词与 `criteria`。后续迭代只改这里，不改代码
- `bin/selftest-login.mjs`：登录态自检（profile 路径、sessionid、搜索接口是否放行）

### 修复

- **登录态被技能同步吞掉**：`ensureSkillInstalled()` 原先直接 `rename` 整个技能目录，而复制时 `SKIP` 含 `.runtime`，
  等于每次同步都把扫码登录态搬进 `.bak-xxx` 丢掉。2026-12-24 22:30 用户扫码，22:31:53 就被搬走，表现为「一天没过就过期」。
  现在改为「摘出 `.runtime` → 备份 → 复制 → 放回」，并新增 `adoptRuntime()` 从历史备份收养回来，用户不必重新扫码
- **`profileDir()` 只认 `USERPROFILE`**：插件子进程/沙箱里该变量可能为空，一为空就退回仓库内 profile（游客态），
  表现成「明明扫码了却说没登录」。补 `os.homedir()` 兜底
- `CDP` 增加 `onEvent()`：不订阅网络事件就拿不到页面自己发出的搜索请求

### 验证

- 静默模式（`--headless=new` + UA 覆盖）实测：3 页 25 条视频，0 验证码
- 8 页实测 70 条唯一视频，`has_more` 仍为 1（可继续翻）
- 搜索页直接访问 5 次全部撞滑块，首页交互 4 次全部通过

## 0.3.1 — 2026-12-24

技能自动就位，文档口径与实现对齐。

### 新增

- `lib/skill-install.js`：`ensureSkillInstalled()` 在插件加载时把技能同步到 `~/.agents/skills/douyin-comments`。内容一致跳过，不一致先备份再覆盖，失败不阻塞插件
- `scripts/selftest-skill.mjs`：8 项自检（缺失安装 / 一致跳过 / 变更覆盖并备份）
- `lead_gen_status` 增加 `skill` 字段，可直接看技能是否就位、是否最新

### 变更

- 文档订正：`human-review-42.json` 统一口径为「本地私有、`.gitignore` 屏蔽、不入库」。此前 CHANGELOG 说「已从仓库移除」、项目总览说「公开回归样本」，两处互相矛盾
- 需求文档附录 A：「真实 DSH 进程加载插件」由 ⚠️ 仅契约层验证改为 ✅（sb-leadgen 沙箱已实装，4 个工具实调通过）

### 验证

- `node scripts/selftest-skill.mjs` 8 项全过
- `node scripts/selftest-tools.mjs` 24 项全过
- `node scripts/selfcheck.mjs` 全过

## 0.3.0 — 2026-12-24

抓取能力接进插件，不再只有两个纯本地工具。

### 新增

- `lead_gen_fetch`：一条链接跑完整流程（预检 → 登录 → 抓取 → 出表 → 分类 → 自检），等价 `run.mjs`
- `lead_gen_batch`：一批链接逐条跑，单条失败不中断，等价 `batch.mjs`
- `scripts/selftest-tools.mjs`：工具契约自检，覆盖注册清单、纯本地工具真实执行、参数映射、缺参拒绝

### 变更

- **登录态共享**：`profileDir()` 增加「已安装技能位」查找。插件从仓库加载时直接复用 `~/.agents/skills/douyin-comments/.runtime`，不再要求重复扫码；`DOUYIN_PROFILE` 仍可覆盖
- **子进程用真 node**：`nodeBin()` 取代 `process.execPath`。插件跑在 Electron 主进程里，`execPath` 指向 Harness 的 exe，直接拿来跑 `.mjs` 会启动一个 Electron 实例而不是执行脚本；`run.mjs` / `batch.mjs` / `verify.mjs` 全部改走 `nodeBin()`
- **批量参数透传**：`buildBatchArgs` 补齐 `--no-replies` / `--no-profile` / `--reply-days` 等开关。此前漏传会让批量模式去抓 700 多个用户资料，一次跑 5 分钟以上
- `selfcheck` 增加 4 个工具名与 `selftest-tools.mjs` 的存在性检查
- 抓取类工具是 CLI 的薄包装，不复制判定逻辑，避免两套实现漂移

### 验证

- `node scripts/selftest-tools.mjs` 全绿
- `node scripts/selfcheck.mjs` 全过

## 0.2.2 — 2026-12-24

产物自检不再把「换了视频」误报成回归失败。

### 修复

- **`verify.mjs` 自动识别金标视频**：不传 `--aweme-id` 时，先比对 CSV 的一级评论条数与金标长度（126），一致才跑分类回归；不一致直接跳过并写明原因。此前换视频且不传参会被强制比对，输出 `27/126 (21.4%)` 这类假失败
- 显式传 `--aweme-id` 且等于 `profile.golden.awemeId` 时仍强制比对，行为不变

### 文档

- `SKILL.md` 补 `verify.mjs` 用法与 `--aweme-id` 的判定规则

### 验证

- 金标视频、不传参：分类回归 `126/126 (100%)`，`passed: true`
- 非金标视频、不传参：`一级评论 501 条 ≠ 金标 126 条，判定为其他视频，跳过比对`，`passed: true`
- 沙箱副本（GitHub clone）与本地工作区各跑一遍，结论一致

## 0.2.1 — 2026-12-24

图表按业务顺序重排，并纠正 Fn 4 的增量口径。

### 变更

- **用例图重排**：Fn1 视频筛选 → Fn2 评论抓取与分类 → Fn3 挑人与回复 → Fn4 回复同步 → UI2 查看；UI1 标注为贯穿 Fn1–Fn4 的配置支撑
- **Fn2 补入抓取节奏**：首次全量建基线、之后按游标增量、只对增量分类出快照表
- **Fn4 增量起点纠正**：由「我回复过的评论ID」改为「上一次拉取到的位置（游标）」，并新增「拉过没回的也覆盖」——上次拉到但没回复的同样在范围内
- **业务操作流程图重做**：找视频 → 预检与登录 → 全量/增量抓取 → 只增量分类 → 自检出表 → 人工复核挑人 → 话术回复 → Fn4 同步 → UI2 查看，覆盖六项功能全链路
- **文档口径同步**：需求文档 4.2.3 / 4.5 / 4.7、项目总览 Fn 4、使用文档「增量与去重」

### 验证

- 两图 `finalize` 四道闸门全过：validate / deliver / check / browser-check
## 0.2.0 — 2026-12-24

抽成 DSH 插件骨架，并把业务规则从代码里彻底剥离。

### 新增

- 插件层：`lib/index.js` + `lib/tools.js`，注册 `lead_gen_status` / `lead_gen_classify`
- 挂载层：`cordis.patch.yml` + `package.json` 的 `dsh.bundle.patch`
- 配置层：`skills/douyin-comments/profiles/example.json`（通用示例，公开）
- `lib/profile.mjs` 配置加载器，三级查找（env → default → example）
- `scripts/selfcheck.mjs` 结构自检
- `README.en.md` 英文文档
- `docs/项目总览.md` 项目结构 / 工作流 / 功能结构

### 变更

- **规则外置**：分类词表、评级阈值、回归金标不再硬编码在 `rules.mjs` / `rating.mjs` / `golden.mjs`，改从 profile 读取
- `lib/rules.mjs` / `lib/rating.mjs` 只保留判定引擎（顺序、继承、时长解析、置信度）
- `lib/golden.mjs` 改为从 `profile.golden` 加载
- `bin/selftest-rating.mjs` 改读 profile，未配置金标时输出 `skipped` 而非报错

### 移除

- `skills/douyin-comments/tests/human-review-42.json` 不再入库（含真实评论文本与期望评级，属业务资产）；文件保留本地用于自检，被 `.gitignore` 屏蔽，内容已并入私有 profile

### 验证

- 分类金标 126/126 = 100%（配置驱动后）
- 评级金标 42/42 = 100%（配置驱动后）
- `scripts/selfcheck.mjs` 14 项全过
- 插件冒烟：`apply(ctx)` 注册 2 个工具，`lead_gen_status` / `lead_gen_classify` 均返回预期结果
- 公开示例 profile 独立加载：分类 B / 评级 S（通用词表）

### 文档与图

- `docs/需求文档.md`：完整需求基线（背景 / 角色 / 六项功能 / 数据 / 配置 / 非功能 / 验收 / 风险 / 版本）
- `docs/diagrams/`：业务操作流程图、完整工作流用例图、项目架构图（Archify 生成，validate / deliver / check / browser-check 四道闸门全过）

## 0.1.0 — 2026-12-24

首个公开版本。包含抖音评论获客线索筛选的**完整可用链路**（对应产品路线图功能侧第 2 步）。

### 新增

- 评论树抓取：一级评论全量 + 任意深度回复，按 `reply_to_reply_id` 还原父子链
- 用户公开资料补全：性别 / 年龄 / 地区 / 学校 / 简介 / 粉丝数 / 作品数
- Excel 导出：26 列评论树表，含下拉复核控件与 COUNTIF 自动统计
- 评论分类 A/B/C/D/E：规则引擎 + 126 条人工金标回归
- 线索评级 S/A/B/C/X：与分类正交，42 条人工复核备注回归
- 时间段筛选：`距今天数` / `时间分组` 两列，支持近 3 天等区间筛选
- 批量接口 `batch.mjs`：一批链接一次喂完，失败不中断
- 零第三方依赖：xlsx 生成、WebSocket、CDP 客户端均自行实现

### 说明

- 开源自检数据 `tests/human-review-42.json` 已脱敏：评论 ID 换为序号、用户签名清空
- 未实现部分见 [docs/路线图.md](docs/路线图.md)
