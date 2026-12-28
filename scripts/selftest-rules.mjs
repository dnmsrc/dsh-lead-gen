#!/usr/bin/env node
/**
 * selftest-rules.mjs — 判断标准（规则版本）的表格 / 表单增删改与版本逻辑自测（不启动 dsh、不碰真实会话数据）。
 *
 * 覆盖：
 *   1. 分类标准：增 / 改 / 删；空值、重复编码、非数字顺序被拒
 *   2. 评级标准：增 / 改 / 删；引擎固定等级标记
 *   3. 词表规则：正则合法性、重复键、自定义键可删、引擎固定键标记
 *   4. 服务端兜底校验 validateRulesPayload
 *   5. 版本库：保存为新版本、旧版不变、差异忽略 _meta、替换回滚
 *   6. flow-status 的 rules 节点随版本号变化
 *   7. 前端契约：判断标准页只维护评论分类标准（表格 + 表单），版本用下拉，评级与词表不在界面展示
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../lib/store.js';
import * as M from '../lib/rules-model.js';
import { buildFlowStatus } from '../lib/flow-status.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-rules-test-'));
const sid = 'session-rules-selftest';

try {
  const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'skills/douyin-comments/profiles/example.json'), 'utf8'));

  // ── 0. 内置数据本身能过校验 ────────────────────────────────────────
  const profileErrs = M.validateRulesPayload({ categories: profile.categories, rules: profile.rules, rating: profile.rating });
  profileErrs.length === 0 ? ok('内置 profile 的分类 / 词表 / 评级通过校验') : bad('内置 profile 未通过校验：' + profileErrs.join('；'));
  Object.keys(profile.rules).every((k) => M.RULE_KEY_INFO.classify[k]) ? ok('分类词表键都有中文说明') : bad('分类词表键缺说明：' + Object.keys(profile.rules).filter((k) => !M.RULE_KEY_INFO.classify[k]).join(','));
  Object.keys(profile.rating.rules).every((k) => M.RULE_KEY_INFO.rating[k]) ? ok('评级词表键都有中文说明') : bad('评级词表键缺说明：' + Object.keys(profile.rating.rules).filter((k) => !M.RULE_KEY_INFO.rating[k]).join(','));
  M.ENGINE_GRADE_CODES.every((c) => M.isEngineGrade(c)) && !M.isEngineGrade("Z") ? ok('引擎固定等级 S/A/B/C/X 被标记') : bad('引擎等级标记不对');
  M.isEngineRule("classify", "han") && M.isEngineRule("rating", "ageOut") && !M.isEngineRule("classify", "customRule")
    ? ok('引擎固定词表键被标记，自定义键不被标记') : bad('引擎词表键标记不对');

  // ── 1. 分类标准增删改 ─────────────────────────────────────────────
  const d0 = M.cleanRulesData({ categories: profile.categories, rules: profile.rules, rating: profile.rating, _meta: { no: 1 } });
  !("_meta" in d0) && d0.categories.A ? ok('cleanRulesData 去掉 _meta 并保留三段结构') : bad('cleanRulesData 结果不对');
  M.validateCategory(d0, "add", "", { code: "", name: "x", trait: "y", reply: "需回复", order: 6 }).includes("编码") ? ok('空编码被拒') : bad('空编码没被拒');
  M.validateCategory(d0, "add", "", { code: "A", name: "重复", trait: "y", reply: "需回复", order: 6 }).includes("已存在") ? ok('重复编码被拒') : bad('重复编码没被拒');
  M.validateCategory(d0, "add", "", { code: "F", name: "合作", trait: "", reply: "需回复", order: 6 }).includes("判定标准") ? ok('缺判定标准被拒') : bad('缺判定标准没被拒');
  M.validateCategory(d0, "add", "", { code: "F", name: "合作", trait: "有合作意向", reply: "需回复", order: "abc" }).includes("顺序") ? ok('非数字顺序被拒') : bad('非数字顺序没被拒');
  M.validateCategory(d0, "add", "", { code: "F", name: "F-合作咨询", trait: "有合作意向", reply: "需回复", order: 6 }) === "" ? ok('合法新分类通过校验') : bad('合法新分类未通过');
  M.upsertCategory(d0, "add", "", { code: "F", name: " F-合作咨询 ", trait: "有合作意向", reply: "需回复", order: "6" });
  d0.categories.F && d0.categories.F.name === "F-合作咨询" && d0.categories.F.order === 6 ? ok('新增分类并去掉首尾空白 / 转数字') : bad('新增分类结果不对：' + JSON.stringify(d0.categories.F));
  M.upsertCategory(d0, "edit", "F", { code: "F", name: "F-合作咨询（改）", trait: "有明确合作意向", reply: "待人工", order: 7 });
  d0.categories.F.name === "F-合作咨询（改）" && d0.categories.F.reply === "待人工" && d0.categories.F.order === 7 ? ok('编辑分类生效') : bad('编辑分类失败');
  M.validateCategory(d0, "edit", "F", { code: "F", name: "F-合作咨询（改）", trait: "t", reply: "待人工", order: 7 }) === "" ? ok('编辑已有编码（不重复）通过校验') : bad('编辑已有编码被误判重复');
  M.removeCategory(d0, "F");
  !d0.categories.F && d0.categories.A ? ok('删除分类只删目标行') : bad('删除分类失败');

  // ── 2. 评级标准增删改 ─────────────────────────────────────────────
  M.validateGrade(d0, "add", "", { code: "S", name: "重复", desc: "d", action: "a" }).includes("已存在") ? ok('重复等级被拒') : bad('重复等级没被拒');
  M.validateGrade(d0, "add", "", { code: "Z", name: "Z-待观察", desc: "", action: "暂不联系" }).includes("判定标准") ? ok('评级缺判定标准被拒') : bad('评级缺判定标准没被拒');
  M.validateGrade(d0, "add", "", { code: "Z", name: "Z-待观察", desc: "信息不足", action: "暂不联系" }) === "" ? ok('合法新评级通过校验') : bad('合法新评级未通过');
  M.upsertGrade(d0, "add", "", { code: "Z", name: "Z-待观察", desc: "信息不足", action: "暂不联系" });
  M.upsertGrade(d0, "edit", "Z", { code: "Z", name: "Z-待观察（改）", desc: "信息不足", action: "先观察" });
  d0.rating.grades.Z.name === "Z-待观察（改）" && d0.rating.grades.Z.action === "先观察" ? ok('评级可增可改') : bad('评级增改失败');
  M.removeGrade(d0, "Z");
  !d0.rating.grades.Z && d0.rating.grades.S ? ok('评级可删且不影响其它等级') : bad('评级删除失败');
  M.setAgeMax(d0, 42);
  d0.rating.ageMax === 42 ? ok('资料年龄上限可修改') : bad('年龄上限修改失败');

  // ── 3. 词表规则增删改 ─────────────────────────────────────────────
  M.validateRulePattern("(拖欠|欠薪", "") ? ok('非法正则被拒：' + M.validateRulePattern("(拖欠|欠薪", "")) : bad('非法正则没被拒');
  M.validateRulePattern("(拖欠|欠薪)", "i") === "" ? ok('合法正则 + 标志通过') : bad('合法正则被误拒');
  M.validateRulePattern("", "") ? ok('空匹配模式被拒') : bad('空匹配模式没被拒');
  M.validateRule(d0, "classify", "add", "", { key: "d", pattern: "x", flags: "" }).includes("已存在") ? ok('重复规则键被拒') : bad('重复规则键没被拒');
  M.validateRule(d0, "classify", "add", "", { key: "9bad", pattern: "x", flags: "" }).includes("规则键") ? ok('非法规则键被拒') : bad('非法规则键没被拒');
  M.validateRule(d0, "classify", "add", "", { key: "myRule", pattern: "(外包|派遣)", flags: "i" }) === "" ? ok('自定义规则键通过校验') : bad('自定义规则键未通过');
  M.upsertRule(d0, "classify", "add", "", { key: "myRule", pattern: "(外包|派遣)", flags: "i" });
  const rv = M.readRuleValue(d0.rules.myRule);
  rv.pattern === "(外包|派遣)" && rv.flags === "i" ? ok('新增分类规则存为 [pattern, flags]') : bad('新增规则存储格式不对：' + JSON.stringify(d0.rules.myRule));
  M.upsertRule(d0, "classify", "edit", "myRule", { key: "myRule", pattern: "(外包|劳务派遣)", flags: "" });
  d0.rules.myRule[0] === "(外包|劳务派遣)" && d0.rules.myRule[1] === "" ? ok('编辑规则生效') : bad('编辑规则失败');
  M.removeRule(d0, "classify", "myRule");
  !d0.rules.myRule && d0.rules.d ? ok('删除自定义规则只删目标行') : bad('删除规则失败');
  M.upsertRule(d0, "rating", "add", "", { key: "myRatingRule", pattern: "(退休|返聘)", flags: "" });
  d0.rating.rules.myRatingRule && d0.rating.rules.myRatingRule[0] === "(退休|返聘)" ? ok('新增评级规则生效') : bad('新增评级规则失败');
  M.removeRule(d0, "rating", "myRatingRule");
  !d0.rating.rules.myRatingRule && d0.rating.rules.d ? ok('删除评级规则只删目标行') : bad('删除评级规则失败');
  const legacy = M.readRuleValue("(纯字符串)");
  legacy.pattern === "(纯字符串)" && legacy.flags === "" ? ok('readRuleValue 兼容纯字符串旧写法') : bad('readRuleValue 兼容失败');

  // ── 4. 服务端兜底校验 ─────────────────────────────────────────────
  M.validateRulesPayload({}).length ? ok('空 payload 被拒') : bad('空 payload 没被拒');
  const badRe = JSON.parse(JSON.stringify({ categories: profile.categories, rules: profile.rules, rating: profile.rating }));
  badRe.rules.d = ["(坏正则", ""];
  M.validateRulesPayload(badRe).some((e) => e.includes("rules.d")) ? ok('payload 里的非法正则被拒') : bad('payload 非法正则没被拒');
  const badCat = JSON.parse(JSON.stringify({ categories: profile.categories, rules: profile.rules, rating: profile.rating }));
  badCat.categories.A.name = " ";
  M.validateRulesPayload(badCat).some((e) => e.includes("分类 A")) ? ok('payload 里缺名称的分类被拒') : bad('payload 缺名称分类没被拒');

  // ── 5. 版本库 ─────────────────────────────────────────────────────
  S.ensureSession(tmp, sid);
  const seed = S.seedRulesFromProfile(tmp, sid, profile);
  seed && seed.no === 1 ? ok('首次从内置 profile 导入为 v1') : bad('v1 导入失败');
  const dir = S.rulesDir(tmp, sid);
  const v1 = S.listVersions(dir).find((v) => v.no === 1).data;
  const base = M.cleanRulesData(v1);
  const payload = M.cloneRulesData(base);
  M.upsertCategory(payload, "add", "", { code: "F", name: "F-合作咨询", trait: "有合作意向", reply: "需回复", order: 6 });
  M.setAgeMax(payload, 40);
  const diff = S.diffVersions(v1, payload);
  !diff.some((x) => x.key.startsWith("_meta")) ? ok('版本差异不包含 _meta（' + diff.length + ' 处）') : bad('差异里混进了 _meta：' + diff.filter((x) => x.key.startsWith("_meta")).map((x) => x.key).join(","));
  diff.some((x) => x.key === "categories.F.name") && diff.some((x) => x.key === "rating.ageMax") ? ok('差异定位到新增分类与年龄上限') : bad('差异内容不对：' + JSON.stringify(diff).slice(0, 200));
  const v2 = S.addVersion(dir, payload, { source: "manual", note: "手动维护", summary: "自测新增版本", changed: diff.length });
  v2.no === 2 ? ok('保存为新版本 → v2') : bad('新版本号不对：' + v2.no);
  const vs = S.listVersions(dir);
  vs.find((v) => v.no === 1).data.categories.F === undefined ? ok('旧版 v1 不被修改（F 只在 v2）') : bad('旧版 v1 被改动了');
  vs.find((v) => v.no === 2).data.categories.F.name === "F-合作咨询" && vs.find((v) => v.no === 2).data.rating.ageMax === 40 ? ok('v2 内容正确') : bad('v2 内容不对');
  S.readIndex(dir).current === 2 ? ok('当前指针指向 v2') : bad('当前指针不对');
  S.switchVersion(dir, 1);
  S.readIndex(dir).current === 1 && S.listVersions(dir).find((v) => v.no === 1).data.categories.F === undefined ? ok('替换回 v1：指针回退且内容为旧版') : bad('回退失败');
  S.switchVersion(dir, 2);
  const st = buildFlowStatus(tmp, sid, {});
  st.nodes.rules && st.nodes.rules.status === "done" && st.nodes.rules.note === "v2" ? ok('flow-status rules 节点显示 v2') : bad('flow-status rules 节点不对：' + JSON.stringify(st.nodes.rules));

  // ── 6. 前端契约 ───────────────────────────────────────────────────
  const clientSrc = fs.readFileSync(path.join(ROOT, "src/client.js"), "utf8");
  clientSrc.includes("function RulesPage") && clientSrc.includes("validateCategory") && clientSrc.includes("upsertCategory") && clientSrc.includes("removeCategory")
    ? ok("判断标准页调用 rules-model 的分类增删改") : bad("src/client.js 未接入 rules-model 分类操作");
  ["评论分类标准", "新增分类", "放弃修改", "保存为新版本"].every((k) => clientSrc.includes(k))
    ? ok("判断标准页包含评论分类标准表格与增删改 / 保存按钮") : bad("src/client.js 缺少判断标准页的表格 / 按钮：" + ["评论分类标准", "新增分类", "放弃修改", "保存为新版本"].filter((k) => !clientSrc.includes(k)).join(","));
  const rpStart = clientSrc.indexOf("function RulesPage(props)");
  const rpEnd = clientSrc.indexOf("function TalkPage(props)", rpStart);
  const rulesPageSrc = rpStart >= 0 && rpEnd > rpStart ? clientSrc.slice(rpStart, rpEnd) : "";
  rulesPageSrc && !/线索评级标准|分类判定词表|评级判定词表|新增评级|新增规则|openGrade|openRule|gradeCols|ruleCols|VersionTable/.test(rulesPageSrc)
    ? ok("判断标准页不再展示评级标准 / 判定词表，版本区不再是表格") : bad("判断标准页仍残留评级 / 词表 / 版本表格");
  /规则版本/.test(rulesPageSrc) && /h\(Select/.test(rulesPageSrc) && /pickVersion/.test(rulesPageSrc)
    ? ok("规则版本改为下拉选择（pickVersion）") : bad("判断标准页未接入规则版本下拉");
  !clientSrc.includes("JSON 解析失败") && !clientSrc.includes("style: S.ta, value: draft")
    ? ok("判断标准页已移除 JSON 文本框") : bad("src/client.js 仍残留 JSON 文本框");
  const apiSrc = fs.readFileSync(path.join(ROOT, "lib/api.js"), "utf8");
  apiSrc.includes("validateRulesPayload(payload)") ? ok("规则新增接口接入服务端校验") : bad("lib/api.js 未调用 validateRulesPayload");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? "\n[selftest-rules] 失败 " + fails.length + " 项" : "\n[selftest-rules] 全部通过");
process.exitCode = fails.length ? 1 : 0;
