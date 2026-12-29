/**
 * talk-model.js — 开场话术（话术版本快照）的纯数据操作与校验（零依赖、可单测）。
 *
 * 快照结构（与 skills/douyin-comments/profiles/*.json 的 templates 同源）：
 *   {
 *     templates: {
 *       A: [ { text: "话术正文", order: 1, note: "给 AI 看的生成说明（可空）" }, ... ],
 *       ...
 *     }
 *   }
 *
 * 旧快照里的话术是纯字符串数组（["..."]），读取时统一归一为 { text, order, note }，
 * 新版本只存这一种结构，AI 侧不用兼容两种写法。
 * 页面上的增删改先落到草稿，点「保存为新版本」才 POST /talk/add。
 */

export const REPLY_NEEDED = "需回复";

function clone(d) {
  return JSON.parse(JSON.stringify(d || {}));
}

function normalizeTemplate(item, i) {
  if (typeof item === "string") return { text: item, order: i + 1, note: "" };
  const t = item && typeof item === "object" ? item : {};
  return {
    text: String(t.text == null ? "" : t.text),
    order: Number(t.order),
    note: String(t.note == null ? "" : t.note),
  };
}

/** 去掉版本元信息 `_meta`，补齐 templates 结构并把每条话术归一为 { text, order, note }；返回新对象 */
export function cleanTalkData(d) {
  const o = clone(d);
  delete o._meta;
  const src = o.templates && typeof o.templates === "object" && !Array.isArray(o.templates) ? o.templates : {};
  const templates = {};
  Object.keys(src).forEach((code) => {
    const list = Array.isArray(src[code]) ? src[code] : [];
    templates[code] = list.map((item, i) => normalizeTemplate(item, i));
  });
  return { templates };
}

/** 这条判断标准是否需要回复（只有「需回复」的分类才维护开场话术） */
export function needsReply(cat) {
  return String((cat && cat.reply) || "").trim() === REPLY_NEEDED;
}

/** 判断标准里所有「需回复」的分类，按顺序排好；左侧列表直接用 */
export function replyCategories(rulesData) {
  const cats = (rulesData && rulesData.categories) || {};
  return Object.keys(cats)
    .map((code) => Object.assign({ code: code }, cats[code] || {}))
    .filter(needsReply)
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.code).localeCompare(String(b.code)));
}

/** 某个分类下的话术，按顺序排好，并带上它在原数组里的下标（编辑 / 删除用） */
export function sortedTemplates(data, code) {
  const list = (data && data.templates && data.templates[code]) || [];
  return list
    .map((t, i) => Object.assign({ idx: i }, t))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || a.idx - b.idx);
}

/**
 * 校验一条话术（前端表单与自测共用）。mode: "add" | "edit"，index: 编辑时的原数组下标。
 * 返回错误文案，空串 = 通过。
 */
export function validateTemplate(categories, data, mode, code, index, v) {
  const c = code ? (categories || {})[code] : null;
  if (!c) return "先选择一条需要回复的判断标准";
  if (!needsReply(c)) return "「" + (c.name || code) + "」不需要回复，不能添加话术";
  if (!String((v && v.text) || "").trim()) return "模板内容不能为空";
  const order = v && v.order;
  if (order === null || order === undefined || order === "" || !Number.isFinite(Number(order))) return "顺序必须是数字";
  if (mode === "edit") {
    const list = (data && data.templates && data.templates[code]) || [];
    if (!(Number(index) >= 0 && Number(index) < list.length)) return "要编辑的话术不存在";
  }
  return "";
}

export function upsertTemplate(data, mode, code, index, v) {
  if (!data.templates) data.templates = {};
  if (!Array.isArray(data.templates[code])) data.templates[code] = [];
  const item = {
    text: String(v.text).trim(),
    order: Number(v.order),
    note: String(v.note == null ? "" : v.note).trim(),
  };
  if (mode === "edit") data.templates[code][Number(index)] = item;
  else data.templates[code].push(item);
  return data;
}

export function removeTemplate(data, code, index) {
  const list = (data && data.templates && data.templates[code]) || [];
  const i = Number(index);
  if (i >= 0 && i < list.length) list.splice(i, 1);
  return data;
}

/**
 * 服务端兜底校验：任何来源（手动表单、AI 迭代、脚本）写入的新版本都必须满足这些约束。
 * 返回错误数组，空数组 = 通过。旧版字符串数组在 cleanTalkData 里已归一，同样能通过。
 */
export function validateTalkPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return ["话术内容必须是对象"];
  if (!payload.templates || typeof payload.templates !== "object" || Array.isArray(payload.templates)) return ["缺少 templates（应为对象）"];
  const d = cleanTalkData(payload);
  const errs = [];
  Object.keys(d.templates).forEach((code) => {
    d.templates[code].forEach((t, i) => {
      if (!String(t.text || "").trim()) errs.push("话术 " + code + " 第 " + (i + 1) + " 条内容为空");
      if (!Number.isFinite(t.order)) errs.push("话术 " + code + " 第 " + (i + 1) + " 条顺序不是数字");
    });
  });
  return errs;
}
