# 更新记录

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

- `skills/douyin-comments/tests/human-review-42.json` 从仓库移除（含真实评论文本与期望评级，属业务资产）；其内容已并入私有 profile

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
