#!/usr/bin/env node
/**
 * selftest-talk.mjs — 开场话术（话术版本）的数据模型、校验与前端契约自测
 * （不启动 dsh、不碰真实会话数据）。
 *
 * 覆盖：
 *   1. 旧版字符串数组归一为 { text, order, note }
 *   2. 只列「需回复」的判断标准
 *   3. 话术增 / 改 / 删；空内容、非数字顺序、非需回复分类、不存在的下标被拒
 *   4. 服务端兜底校验 validateTalkPayload
 *   5. 版本库：保存为新版本、旧版不变、差异忽略 _meta、替换回滚
 *   6. flow-status 的 talk 节点随版本号变化
 *   7. 前端契约：开场话术页左侧只列需回复的判断标准，右侧弹窗维护模板内容 / 顺序 / 生成说明（多行文本框）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../lib/store.js';
import * as T from '../lib/talk-model.js';
import { buildFlowStatus } from '../lib/flow-status.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-talk-test-'));
const sid = 'session-talk-selftest';

try {
  const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'skills/douyin-comments/profiles/example.json'), 'utf8'));
  const cats = profile.categories;

  // ── 1. 旧数据归一 ──────────────────────────────────────────────────
  const legacy = T.cleanTalkData({ templates: { A: ["旧字符串话术", { text: "对象话术", order: "3", note: " 给 AI 的说明 " }] }, _meta: { no: 1 } });
  !("_meta" in legacy) ? ok("cleanTalkData 去掉 _meta") : bad("cleanTalkData 未去掉 _meta");
  legacy.templates.A[0].text === "旧字符串话术" && legacy.templates.A[0].order === 1 && legacy.templates.A[0].note === ""
    ? ok("旧版字符串话术归一为 { text, order, note }") : bad("旧版字符串话术归一结果不对：" + JSON.stringify(legacy.templates.A[0]));
  legacy.templates.A[1].order === 3 && legacy.templates.A[1].note === " 给 AI 的说明 "
    ? ok("对象话术保留 order / note 原值（保存时再 trim）") : bad("对象话术归一结果不对：" + JSON.stringify(legacy.templates.A[1]));
  T.cleanTalkData({}).templates && typeof T.cleanTalkData({}).templates === "object" ? ok("空数据补出 templates 结构") : bad("空数据未补出 templates");

  // ── 2. 只列「需回复」的判断标准 ─────────────────────────────────────
  const reply = T.replyCategories({ categories: cats });
  reply.map((c) => c.code).join(",") === "A,B" ? ok("只列需回复的判断标准（A、B；C/D 无需回复、E 待人工不列）") : bad("需回复判断标准筛选不对：" + reply.map((c) => c.code).join(","));
  T.replyCategories({ categories: Object.assign({}, cats, { F: { name: "F-合作", trait: "合作意向", reply: "需回复", order: 6 } }) }).map((c) => c.code).join(",") === "A,B,F"
    ? ok("新增的需回复分类按顺序出现") : bad("新增需回复分类未出现或顺序不对");

  // ── 3. 话术增删改与校验 ─────────────────────────────────────────────
  const d = T.cleanTalkData({});
  T.validateTemplate(cats, d, "add", "C", -1, { text: "x", order: 1, note: "" }).includes("不需要回复")
    ? ok("无需回复的分类被拒") : bad("无需回复的分类未被拒");
  T.validateTemplate(cats, d, "add", "E", -1, { text: "x", order: 1, note: "" }).includes("不需要回复")
    ? ok("待人工的分类被拒") : bad("待人工的分类未被拒");
  T.validateTemplate(cats, d, "add", "A", -1, { text: "   ", order: 1, note: "" }).includes("模板内容")
    ? ok("空模板内容被拒") : bad("空模板内容未被拒");
  T.validateTemplate(cats, d, "add", "A", -1, { text: "x", order: "abc", note: "" }).includes("顺序")
    ? ok("非数字顺序被拒") : bad("非数字顺序未被拒");
  T.validateTemplate(cats, d, "add", "A", -1, { text: "x", order: null, note: "" }).includes("顺序")
    ? ok("空顺序被拒") : bad("空顺序未被拒");
  T.validateTemplate(cats, d, "edit", "A", 0, { text: "x", order: 1, note: "" }).includes("不存在")
    ? ok("编辑不存在的下标被拒") : bad("编辑不存在的下标未被拒");
  T.validateTemplate(cats, d, "add", "A", -1, { text: " 话术正文 ", order: "2", note: " 说明 " }) === ""
    ? ok("合法话术通过校验") : bad("合法话术未通过校验");

  T.upsertTemplate(d, "add", "A", -1, { text: " 话术正文 ", order: "2", note: " 说明 " });
  d.templates.A.length === 1 && d.templates.A[0].text === "话术正文" && d.templates.A[0].order === 2 && d.templates.A[0].note === "说明"
    ? ok("新增话术：trim 内容与说明、顺序转数字") : bad("新增话术结果不对：" + JSON.stringify(d.templates.A));
  T.upsertTemplate(d, "add", "A", -1, { text: "排在前面的", order: 1, note: "" });
  const sorted = T.sortedTemplates(d, "A");
  sorted[0].text === "排在前面的" && sorted[0].idx === 1 && sorted[1].text === "话术正文" && sorted[1].idx === 0
    ? ok("按顺序排序并带回原数组下标（编辑 / 删除用）") : bad("排序结果不对：" + JSON.stringify(sorted));
  T.upsertTemplate(d, "edit", "A", 0, { text: "改过的话术", order: 5, note: "新说明" });
  d.templates.A[0].text === "改过的话术" && d.templates.A[0].order === 5 && d.templates.A[0].note === "新说明" && d.templates.A.length === 2
    ? ok("编辑话术生效且不新增条目") : bad("编辑话术失败：" + JSON.stringify(d.templates.A));
  T.removeTemplate(d, "A", 1);
  d.templates.A.length === 1 && d.templates.A[0].text === "改过的话术" ? ok("删除话术只删目标行") : bad("删除话术失败：" + JSON.stringify(d.templates.A));

  // ── 4. 服务端兜底校验 ───────────────────────────────────────────────
  T.validateTalkPayload({ templates: { A: ["旧字符串"] } }).length === 0 ? ok("旧版字符串数组仍能通过服务端校验") : bad("旧版字符串数组被服务端误拒");
  T.validateTalkPayload({ templates: { A: [{ text: "合法", order: 1, note: "" }] } }).length === 0 ? ok("合法新结构通过服务端校验") : bad("合法新结构未通过服务端校验");
  T.validateTalkPayload({ templates: { A: [{ text: "", order: 1, note: "" }] } }).some((e) => e.includes("内容为空"))
    ? ok("服务端拒绝空话术") : bad("服务端未拒绝空话术");
  T.validateTalkPayload({ templates: { A: [{ text: "x", order: "abc", note: "" }] } }).some((e) => e.includes("顺序"))
    ? ok("服务端拒绝非数字顺序") : bad("服务端未拒绝非数字顺序");
  T.validateTalkPayload({}).some((e) => e.includes("templates")) ? ok("服务端拒绝缺少 templates") : bad("服务端未拒绝缺少 templates");

  // ── 5. 版本库 ───────────────────────────────────────────────────────
  const seeded = S.seedTalkFromProfile(tmp, sid, profile);
  seeded && seeded.no === 1 ? ok("seedTalkFromProfile 生成 v1") : bad("seedTalkFromProfile 失败");
  const v1 = S.listVersions(S.talkDir(tmp, sid)).find((v) => v.no === 1);
  Array.isArray(v1.data.templates.A) && v1.data.templates.A.length === 0 ? ok("种子快照使用归一后的 templates 结构") : bad("种子快照结构不对");
  const dir = S.talkDir(tmp, sid);
  const payload = T.cleanTalkData({ templates: { A: [{ text: "第一版没有的话术", order: 1, note: "说明一" }] } });
  const diff = S.diffVersions(v1.data, payload);
  !diff.some((x) => x.key.startsWith("_meta")) ? ok("版本差异不包含 _meta（" + diff.length + " 处）") : bad("差异里混进了 _meta");
  const v2 = S.addVersion(dir, payload, { source: "manual", note: "手动维护", summary: "自测新增话术", changed: diff.length });
  v2.no === 2 ? ok("保存为新版本 → v2") : bad("新版本号不对：" + v2.no);
  const vs = S.listVersions(dir);
  vs.find((v) => v.no === 1).data.templates.A.length === 0 ? ok("旧版 v1 不被修改（新话术只在 v2）") : bad("旧版 v1 被改动了");
  vs.find((v) => v.no === 2).data.templates.A[0].note === "说明一" ? ok("v2 内容正确") : bad("v2 内容不对");
  S.readIndex(dir).current === 2 ? ok("当前指针指向 v2") : bad("当前指针不对");
  S.switchVersion(dir, 1);
  S.readIndex(dir).current === 1 && S.listVersions(dir).find((v) => v.no === 1).data.templates.A.length === 0 ? ok("替换回 v1：指针回退且内容为旧版") : bad("回退失败");
  S.switchVersion(dir, 2);

  // ── 6. flow-status ─────────────────────────────────────────────────
  const st = buildFlowStatus(tmp, sid, {});
  st.nodes.talk && st.nodes.talk.status === "done" && st.nodes.talk.note === "v2" ? ok("flow-status talk 节点显示 v2") : bad("flow-status talk 节点不对：" + JSON.stringify(st.nodes.talk));

  // ── 7. 前端契约 ─────────────────────────────────────────────────────
  const clientSrc = fs.readFileSync(path.join(ROOT, "src/client.js"), "utf8");
  const tpStart = clientSrc.indexOf("function TalkPage(props)");
  const tpEnd = clientSrc.indexOf("function LeadsPage(props)", tpStart);
  const talkPageSrc = tpStart >= 0 && tpEnd > tpStart ? clientSrc.slice(tpStart, tpEnd) : "";
  talkPageSrc ? ok("前端存在 TalkPage") : bad("src/client.js 缺少 TalkPage");
  ["replyCategories", "validateTemplate", "upsertTemplate", "removeTemplate", "cleanTalkData", "sortedTemplates"].every((k) => talkPageSrc.includes(k))
    ? ok("开场话术页调用 talk-model 的数据操作与校验") : bad("开场话术页未接入 talk-model");
  ["模板内容", "顺序", "生成说明", "新增话术", "编辑", "删除", "放弃修改", "保存为新版本", "话术版本", "替换为当前版本", "lg-talk-split"].every((k) => talkPageSrc.includes(k))
    ? ok("开场话术页包含左右布局、模板内容 / 顺序 / 生成说明与版本按钮") : bad("开场话术页缺少关键元素：" + ["模板内容", "顺序", "生成说明", "新增话术", "编辑", "删除", "放弃修改", "保存为新版本", "话术版本", "替换为当前版本", "lg-talk-split"].filter((k) => !talkPageSrc.includes(k)).join(","));
  !talkPageSrc.includes("模板只是种子") && !talkPageSrc.includes('"话术模板"') && !talkPageSrc.includes('"新增模板"') && !talkPageSrc.includes("VersionTable")
    ? ok("开场话术页去掉了「话术模板」总览卡片与版本表") : bad("开场话术页仍残留话术模板总览卡片 / 版本表");
  !/reply === "无需回复"|无需回复.*map/.test(talkPageSrc) && talkPageSrc.includes("replyCategories(rulesData.currentData")
    ? ok("左侧列表来自判断标准里「需回复」的分类") : bad("左侧列表未按需回复分类生成");
  talkPageSrc.includes("h(RulesFormModal, {") && !talkPageSrc.includes('className: "lg-talk-form"') && !talkPageSrc.includes("form && form.code === shownCode ? renderForm(form) : null")
    ? ok("开场话术页的新增 / 编辑表单走弹窗（RulesFormModal），不在表格内部内联渲染") : bad("开场话术页的表单未改为弹窗，或仍内联渲染在表格内部");
  /label: "生成说明"[\s\S]{0,260}Input\.TextArea/.test(talkPageSrc) && /label: "生成说明"[\s\S]{0,260}minRows:\s*3/.test(talkPageSrc) && !talkPageSrc.includes("lg-talk-form-row")
    ? ok("生成说明是独立的多行文本框（TextArea，至少 3 行），不与顺序并排") : bad("生成说明未改成多行文本框（仍与顺序并排 / 行数过少 / 不是 TextArea）");
  const apiSrc = fs.readFileSync(path.join(ROOT, "lib/api.js"), "utf8");
  apiSrc.includes("validateTalkPayload(payload)") && apiSrc.includes("cleanTalkData(body.payload") ? ok("API：话术新增带服务端校验与归一") : bad("lib/api.js 未接入话术校验 / 归一");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? "\n[selftest-talk] 失败 " + fails.length + " 项" : "\n[selftest-talk] 全部通过");
process.exitCode = fails.length ? 1 : 0;
