# 更新记录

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
