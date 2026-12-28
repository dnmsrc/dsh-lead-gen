# 抖音获客助手 · DSH Lead Gen

> 把一个抖音作品链接，变成一张能直接跟进的人工审核线索表。

抓取整棵评论树（一级评论 + 任意深度回复），补全评论用户的公开资料，
按 `A/B/C/D/E` 分类、`S/A/B/C/X` 评级，导出带下拉复核控件的 Excel。

**代码开源，规则私有**：判定词表、评级阈值、回归金标、回复话术都是业务资产，
只存在你自己的 `profiles/default.json` 里，不随仓库发布。

**零第三方依赖**：不装任何 npm 包，Excel 生成、WebSocket、CDP 客户端全部自行实现。

---

## 这是什么

做内容获客最难的不是发视频，是**从几百条评论里认出哪十几个人真的想聊**。

```
作品链接
   │  抓取（驱动浏览器 + CDP，复用登录态）
   ▼
整棵评论树 + 用户公开资料
   │  规则引擎（金标回归）
   ▼
分类 A/B/C/D/E  +  评级 S/A/B/C/X
   │
   ▼
Excel 表（人工审核 / 直接筛 S+A 跟进）
```

判定是**确定性规则**，不是让大模型逐条读评论。换谁来跑、跑几次，结果都一样。

---

## 作为 DSH 插件

本仓库同时是一个 DSH 插件包，向客户端注册六个工具——三个纯本地、三个驱动浏览器：

| 工具 | 作用 | 联网 |
|---|---|---|
| `lead_gen_status` | 查看当前 profile、分类/评级体系、金标条数 | 否 |
| `lead_gen_classify` | 对一批评论文本做分类与评级 | 否 |
| `lead_gen_fetch` | 一条链接跑完整流程：抓评论树 → 出总表 → 分类评级 → 产物自检 | 是 |
| `lead_gen_batch` | 一批链接逐条跑，单条失败不中断 | 是 |
| `lead_gen_goals` | 查看 / 管理本次会话的目标（可多个）：list / add / update / remove | 否 |
| `lead_gen_find` | 按目标找视频（Fn1）：读目标 → 理解相似 / 不同 → 产出候选与审核清单 | 是 |

```bash
git clone https://github.com/dnmsrc/dsh-lead-gen.git
cd dsh-lead-gen
node scripts/selfcheck.mjs                                   # 结构自检
npm run build:client                                          # 改了 src/client.js 后重新打包前端（Ant Design 6）
dsh plugin --profile sb-lead-gen add file:$PWD              # 装进沙箱 profile
```

装好后在 DSH 里说「抓一下这个视频的评论 <链接>」「当前获客规则是什么」即可触发。

抓取与找视频工具是 `bin/run.mjs` / `bin/batch.mjs` / `bin/find.mjs` 的薄包装，与命令行走同一条链路、同一套金标回归。登录态与技能安装位共享，插件和命令行不会各自要求扫码。

---

## 当前状态

| # | 功能 | 状态 |
|---|---|---|
| UI 1 | 设置菜单：多平台账号、分类细则、话术管理 | 未开始 |
| UI 2 | 私信 / 评论回复查看 | 🟡 账号卡片显示「私信 / 回复」条数 + 快捷打开浏览器；评论回复查看未做 |
| **Fn 1** | **按想法筛选目标视频**（串行低频、拟人滚动；每个关键词记录是否 has_more=0 到底） | **✅ 已实现** |
| **Fn 2** | **视频 → 按分类细则筛选评论 → 整理成表** | **✅ 已实现** |
| Fn 3 | 按规则挑评论 + 话术自动回复 | 未开始 |
| Fn 4 | 定时汇报 / 实时同步 | 未开始 |

插件骨架已就位（工具可注册、可执行），能力层完整可用。
设计意图见 [docs/项目总览.md](docs/项目总览.md)，逐项规划见 [docs/路线图.md](docs/路线图.md)。

---

## 快速开始

### 环境要求

| 依赖 | 要求 |
|---|---|
| Node.js | **24.9 或更高**（DSH 插件要求；只用技能模式时 18+ 即可） |
| 浏览器 | Chromium 内核任一：Chrome / Edge / Brave / Chromium / Vivaldi |
| 网络 | 能访问 `douyin.com` |

Windows 10/11 自带 Edge 即可，无需额外安装。

### 安装

```bash
git clone https://github.com/dnmsrc/dsh-lead-gen.git
cd dsh-lead-gen
node scripts/install-skill.mjs     # 把能力层装到 ~/.agents/skills/douyin-comments
```

已存在旧版本会先备份为 `douyin-comments.bak-<时间戳>`。

不想装成技能、只想直接跑也可以：

```bash
node skills/douyin-comments/bin/run.mjs --url "<作品链接>"
```

### 三步跑通

```bash
# 1. 环境自检（不启动浏览器，5 秒内出结果）
node skills/douyin-comments/bin/doctor.mjs

# 2. 登录（唯一需要人工操作的一步：弹出的窗口里扫码，约 20 天一次）
node skills/douyin-comments/bin/login.mjs

# 3. 抓取 + 出表 + 分类评级 + 自检，一条命令跑完
node skills/douyin-comments/bin/run.mjs --url "<作品链接>"
```

链接可以直接粘贴抖音「复制链接」的整段分享文案，脚本会自己提取。

### 怎么看结果

stdout 只输出一段 JSON，日志走 stderr。只看两处：

| 字段 | 含义 |
|---|---|
| `ok` | `true` = 全部自检通过，可直接交付 |
| `classify` | `gradeCount`（S/A/B/C/X 分布）+ `actionable`（需跟进条数） |

产出落在**执行命令时所在目录**的 `产出/` 下：

```
产出/<完整视频名>/
  <10字短名>-总评论.xlsx          去重累积总表（26 列，树级）
  <10字短名>-总评论-分类.xlsx     全量分类（多工作表，带下拉复核）
  <10字短名>-<时间戳>.xlsx        本次快照（首次=全量，之后=仅新增）
  <10字短名>-<时间戳>-分类.xlsx   本次新增分类
  原始数据/<时间戳>.json          接口原始返回留档
```

---

## 配置你的规则

仓库只带一个**通用示例** profile，判定精度有限。要真正好用，复制一份改自己的：

```bash
cp skills/douyin-comments/profiles/example.json skills/douyin-comments/profiles/default.json
```

加载优先级：`DOUYIN_RULES_PROFILE` 环境变量 → `profiles/default.json` → `profiles/example.json`。

profile 里包含：分类词表（`rules`）、评级阈值与词表（`rating`）、回归金标（`golden`）、回复话术（`templates`）。

改完词表**必须跑两套回归**，一致率必须 100%：

```bash
node skills/douyin-comments/bin/classify.mjs --csv "<总评论.csv>" --selftest   # 分类金标
node skills/douyin-comments/bin/selftest-rating.mjs                              # 评级金标
```

> 你的 `default.json` 和私有金标已在 `.gitignore` 中，**不会被提交**。
> 提交前请再确认一次：`git status` 里不应出现 `profiles/default.json`。

---

## 分类与评级

两套判定**正交**：分类回答「这条评论是什么行为」，评级回答「这个人值不值得跟进」。

| 分类 | 判定 | 处理 |
|---|---|---|
| A-意向 | 转行诉求清晰，问机构/报班/内推/零基础/怎么联系 | 需回复 |
| B-共鸣 | 痛点清晰但无明确路径（欠薪、失业、待业、降薪） | 需回复 |
| C-附和 | 明确无意向、纯抱怨、附和、批判、疑问、建议 | 无需回复 |
| D-同行 | 明确引导消费（主页/私聊/加我/进群） | 无需回复 |
| E-未命中 | 空评论、纯表情、规则无法判定 | 待人工 |

| 评级 | 判定 | 动作 |
|---|---|---|
| S-强动机 | A 类意向，或本人欠薪/失业 ≥6 个月 | 立即私信 |
| A-有动机 | 本人欠薪 3–6 个月，或 B 类共鸣未说时长 | 优先回复 |
| B-潜在 | C 类短句在欠薪语境下 | 主动试探 |
| C-观察 | 纯附和 / 疑问 / 建议 / 客观陈述 | 不主动 |
| X-排除 | 超龄、非本人、非受薪、非同行、同行引流 | 忽略 |

判定顺序与改词表方法见 [docs/分类与评级规则.md](docs/分类与评级规则.md)。

---

## 目录结构

```
dsh-lead-gen/
  package.json                 插件元数据（dsh.bundle.patch / engines.dsh）
  cordis.patch.yml             挂载层
  lib/                         【插件层】lead_gen_status / lead_gen_classify
  skills/douyin-comments/      【能力层】抓取 + 分类 + 出表
    bin/                       CLI 入口
    lib/                       引擎与基础设施
    profiles/                  【配置层】example.json 公开 / default.json 私有
    tests/                     脱敏后的公开回归样本
  scripts/                     install-skill / selfcheck
  docs/                        项目总览 / 使用文档 / 分类规则 / 合规 / 路线图
```

---

## 合规与隐私

**只采集平台公开可见的评论与用户公开资料**，不含手机号、真实姓名、身份证等私密字段——抖音接口本身也不返回。

- 抓取频率受控：回复间隔 200–300ms、主页间隔 280–500ms，连续失败 5/8 次自动停止
- 用途限定：自有账号的内容分析、评论意向筛选
- 本仓库**不含任何抓取数据**：产出目录、浏览器登录态、私有 profile 均在 `.gitignore` 中

详见 [docs/合规与隐私.md](docs/合规与隐私.md)。

---

## 许可

[MIT](LICENSE)

## AI 生成声明

本项目的代码骨架、文档与重构由 AI 编程助手在人工审核下生成。
规则词表与话术体系由项目所有者维护，不随仓库发布。
