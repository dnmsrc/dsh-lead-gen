# 数据中台（`data/`）

> 状态：**v2**——抓取流程已对接：抓完一个视频即写事实层，资料改为后台异步队列，分类写入中台并重建线索池（档案）。
> 本目录只管数据中台，不涉及评测中台（`eval/`）与安全风控中心（`security/`）。

## 定位

把散落在各视频 JSON 里的评论与资料，变成**统一、可校验、可增量、可追溯**的数据资产：

```
原始 JSON（产出/，本地保留） → 事实层（video / comment / user_profile）
                                   ├─→ 视频评论集合（按视频，规则判定 → 回复）
                                   └─→ 线索池（按用户聚合档案 + 证据 + 后续 AI 分析）
```

两套业务共用同一份事实，各自独立：评论集合以视频为单位；线索池以用户为主键、跨视频聚合。

## 目录结构

```
data/                          代码与文档（入库，随项目线上维护）
├── README.md
├── schema/001_init.sql        建表语句（SQLite）
├── schema/002_async_profiles.sql  异步资料队列 + 线索档案字段
├── lib/paths.mjs              路径约定（代码根 / 工作区 / 会话）
├── lib/db.mjs                 连接、事务（支持嵌套）
├── lib/importer.mjs           导入器（幂等）+ 线索池初始版本重建
├── lib/ingest.mjs             抓取流程写入器（资料入队 / 回写 / 队列状态）
├── lib/verifier.mjs           对账校验与完整性判定
├── scripts/import.mjs         导入入口
├── scripts/verify.mjs         对账入口
└── tests/selftest.mjs         自测（幂等、去重、完整性、会话隔离）
```

运行期数据**不在本目录**，跟着工作区走，且按会话隔离。一个会话的全部本地数据都在自己的会话目录里：

```
<工作区>/.leadgen/sessions/<会话ID>/
├── datahub/datahub.db         数据中台（事实 / 分类 / 线索档案 / 资料队列）
├── 产出/                       全流程产物：找视频 / 审核队列 / 分类快照 / 评论表 / 原始数据
├── review.json                本会话的审核模式（首次准备时从内置默认复制）
├── rules/ talk/ leads/ flow/ reviews/ accounts/ meta.json goals.json
└── migrations.json            显式迁移记录（可追溯）
```

## 路径约定（硬规则）

| 项 | 规则 |
|---|---|
| 代码根 | 本仓库 `data/`，只用于加载 schema 与代码 |
| 运行期根 | `<工作区>/.leadgen/sessions/<会话ID>/datahub/` |
| 工作区解析 | `--workspace` > `DSH_WORKSPACE` > 从当前目录向上找仓库根标记 > 代码所在仓库根 |
| 会话 ID | `--session` > `DSH_SESSION_ID`（校验 `[A-Za-z0-9_-]{1,64}`） |
| 禁止 | 从插件安装目录、`import.meta.url` 推导数据路径；在 `data/` 里写运行期文件 |

同一工作区开多个会话 → 各自一个库文件，互不读写；工作区换盘/换目录，数据随之迁移；插件重装不影响数据。

## 会话隔离（全流程产物 + 数据，2026-12-31 修复）

**规则：会话之间的本地数据互不可见；可以迁移，但必须显式迁移到某一个会话，不能混杂。**

- 产物根：`lib/store.js` 的 `outRoot(cwd, sid) = <工作区>/.leadgen/sessions/<sid>/产出`。宿主（API / 全流程引擎 / 工具）读写全流程产物一律走它，**不再读工作区级共享的 `<工作区>/产出/`**（已从代码中移除）。
- 技能子进程：宿主把 `--out <会话目录>` 传给技能，技能在 `<会话目录>/产出` 下读写；会话环境变量（`lib/session-env.js`，唯一入口）按会话给 `LEADGEN_DATAHUB_DB`、`LEADGEN_REVIEW_CONFIG`、`DOUYIN_RULES_PROFILE`。
- 审核模式：每个会话一份 `<会话目录>/review.json`（首次准备时从内置默认复制）；页面开关只改本会话的配置，不再写共享的 `skills/.../profiles/review.json`。
- 规则：会话当前生效的规则版本物化为 `<会话目录>/rules/active.json`，通过 `DOUYIN_RULES_PROFILE` 传给技能；各会话改规则互不影响。
- 工具默认产出：`lead_gen_find` / `lead_gen_fetch` / `lead_gen_batch` 在有会话上下文时强制落到本会话目录（忽略共享工作区 `out`）。

迁移工具（都是显式操作）：

| 工具 | 用途 |
|---|---|
| `scripts/migrate-legacy-output.mjs --session <sid> [--mode move\|copy] [--dry-run] [--force]` | 把一份旧产出显式迁移给指定会话；目标会话已有数据时默认拒绝（防混杂） |
| `scripts/split-legacy-output.mjs --from <旧产出目录> [--owner <sid>]` | 旧共享 产出 已被多个会话交错写入时，按各会话数据中台 `video` 表里的作品归属拆回各会话（只复制不删除旧目录，之后重建各会话线索池） |

自测：`node scripts/selftest-session-isolation.mjs`（两会话互不可见、审核互不影响、会话环境变量各指各的、迁移拒绝混杂 / dry-run / 显式迁移 / 记录可追溯）。

## 自动准备（插件侧）

- 插件启动时只同步技能（`ensureSkillInstalled`），不创建任何会话目录。
- 会话首次被触达时自动准备：插件页调用 `/api/leadgen/*`，或调用 `lead_gen_goals` / `lead_gen_find` / `lead_gen_review_feedback` 工具 → `lib/store.js` 的 `ensureSession` → `lib/datahub.js` 的 `ensureDatahub` → 在 `<工作区>/.leadgen/sessions/<会话ID>/datahub/` 创建 `datahub.db`（全部表结构、WAL、`schema_version=1`）。失败只打印错误，不阻塞业务。
- 打开库时按 `schema/*.sql` 顺序执行迁移（`meta.migration:<file>` 记录，只执行一次）；当前 `schema_version=2`。
- 数据中台代码随插件包分发：`package.json` 的 `files` 包含 `data`，并用排除规则保证 `.runtime` 登录态、`profiles/default.json`、`tests/human-review-42.json` 不进入安装包。
- 沙箱实测（2026-12-31，独立 `DSH_HOME` + 空工作区 + tarball 安装）：安装包含 `data/`（9 个文件）、不含登录态与私有规则；启动无告警；首次调用会话 API 后自动生成 `datahub.db`（15 个表/视图、22 列的 `comment` 表）；两个会话各自一个库文件。

## 表结构（v2）

| 表 / 视图 | 层 | 说明 |
|---|---|---|
| `video` | 事实 | 视频元信息与本次导入统计 |
| `comment` | 事实 | 评论与回复，`cid` 主键；`is_top`、`root_cid`、`parent_cid`、`level` 区分层级 |
| `user_profile` | 事实 | 用户资料，`user_id` 主键；`fetch_status` 为 `ok` / `error` |
| `comment_classification` | 业务状态 | 规则判定结果，按 `(cid, version)` 保存，可多版本 |
| `lead_profile` | 派生 | 线索池用户档案：最高评级、类别计数、评论数、活跃视频数、后续 AI 字段 |
| `lead_evidence` | 派生 | 用户 × 评论证据，保证结论可追溯 |
| `video_fetch_state` | 状态 | 每个视频的完整性判定与说明，由 `verify` 写入 |
| `analysis_run` | 审计 | 导入 / 规则 / AI 运行记录 |
| `meta` | 元信息 | `schema_version` 等 |
| `profile_task` | 状态 | 资料抓取队列：`sec_uid` 主键，`pending` / `done` / `error`，`attempts`、`last_error` |
| `v_user_video` | 视图 | 用户 × 视频出现关系（从评论事实直接聚合） |

`lead_profile` 在 v2 并入用户资料字段（`sec_uid`、`unique_id`、`nickname`、`gender`、`age`、`city`、`province`、`school`、`signature`、`fans`、`aweme_count`、`ent`、`cv`、`profile_status`、`profile_fetched_at`），重算线索池时只更新事实与统计，不覆盖 AI 字段（`summary` / `tags` / `ai_analysis`）。

## 抓取流程对接（v2）

```
抓评论（fetch.mjs）──► video / comment 事实层（抓完一个视频立即写入）
        └─ 作者入队 ──► profile_task ──► 后台 worker（profiles.mjs）──► user_profile
分类（classify.mjs）──► comment_classification（版本 = rules-<规则profile哈希>）──► rebuildLeadPool（档案并入资料）
```

- 宿主通过环境变量把库路径与代码目录传给技能脚本：`LEADGEN_DATAHUB_DB`（库文件）、`LEADGEN_DATAHUB_LIB`（`<仓库>/data/lib`）。独立 CLI 不传时技能只出文件、不碰库。
- 资料抓取默认异步：`fetch.mjs` 只把作者入队，不再同步抓资料（`--sync-profiles` 可强制同步）；队列由 `skills/douyin-comments/bin/profiles.mjs` 在后台按节奏消费，每批回写并重建线索池。
- 全流程推进（`lib/flow-runner.js`）在评论批处理结束后以 detached 进程启动资料 worker；`lead_gen_fetch` / `lead_gen_batch` 工具在有会话上下文时同样带上库路径。
- 规则版本：`profileVersion()` 取当前生效规则 profile 的内容哈希，分类结果按版本保存，可多版本共存。

约定：事实层按主键幂等 upsert、不物理删除；业务状态与事实分开；派生层可重算，不覆盖事实。

## 完整性判定（`verify`）

- 一级评论：实抓数 ≥ 上报 `topCount`
- 回复：实抓数 ≥ 所有一级评论 `reply_total` 之和
- 两者同时满足为 `complete`，否则为 `partial`
- 另报告：原始重复条目、缺作者 ID、孤儿回复、楼层回复未抓全、资料失败数

## 运行

需要 Node ≥ 22.5（本项目 Node 24 自带 `node:sqlite`，无第三方依赖）。

```bash
node data/tests/selftest.mjs     # 自测
node scripts/selftest-datahub.mjs # 抓取对接自测（迁移 / 事实直写 / 资料队列 / 档案并入 / 技能写入桥）
node data/scripts/import.mjs     # 导入 产出/ 下各视频最新一份原始 JSON + 分类结果
node data/scripts/verify.mjs     # 对账并写入 video_fetch_state
```

资料 worker（一般由流程自动拉起，也可手动跑）：

```bash
node skills/douyin-comments/bin/profiles.mjs --out <工作区> --datahub-db <库路径> [--limit N] [--retry-errors]
```

可选参数：`--workspace <路径>`、`--session <会话ID>`、`--out <产出目录>`（import）、`--no-classify`（import）、`--json`。

## 第 1 步实测结果（2026-12-31，历史记录）

> 说明：v2 对接完成前（14:47）已清空运行期数据（库、旧线索池、旧分类快照与评论表），由新流程重新写入；下面是清空前的对账记录，仅作口径参照。原始 JSON 保留在 `产出/<视频>/原始数据/`。

- 导入 5 个视频：原始条目 23935 条 → 去重后 **20901** 条评论（去重 3034 条），与现有分类结果 20901 行**完全匹配**
- 线索池初始版本：**19091** 个用户档案、20901 条证据（最高评级分布：S 2390 / A 825 / B 43 / C 14897 / X 936）
- 用户资料：ok 1067 / error 40
- 5 个视频按严格口径**全部为 partial**（回复缺失），具体缺口见 `verify` 报告

## 数据与隐私

- **不入库**：`.leadgen/`（库文件、报告、登录态等，已在根 `.gitignore`）、`产出/`（原始 JSON、Excel）
- **入库**：本目录的代码、schema、测试、文档
- 新电脑复刻：`git clone` 仓库 → 得到全部代码与 schema → 首次运行自动创建会话库目录；评论与资料不随仓库迁移，需重新抓取或另行拷贝

## 后续路线（未做）

1. 多视频并行抓取（当前 batch 仍逐条执行；资料已是后台异步）
2. 增量：老视频回扫新评论、回复补齐、资料按 TTL 刷新
3. 服务接口：回复流程、线索分析、AI 分析统一从库取数
4. AI 分析：写入 `lead_profile.summary/tags/ai_analysis`，记录 `analysis_run`，可重跑可对比
5. schema 迁移机制
