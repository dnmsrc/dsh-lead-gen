/**
 * rules-model.js — 判断标准（规则版本快照）的纯数据操作与校验（零依赖、可单测）。
 *
 * 快照结构（与 skills/douyin-comments/profiles/default.json 同构）：
 *   {
 *     categories: { A: { name, trait, reply, order }, ... },     评论分类标准
 *     rules:      { d: ["正则", "i"], ... },                     分类判定词表
 *     rating: {
 *       ageMax: 39,
 *       grades: { S: { name, desc, action }, ... },             线索评级标准
 *       rules:  { ageOut: ["正则", ""], ... }                   评级判定词表
 *     }
 *   }
 *
 * 判断标准页的表格 / 表单只调用这里：增删改都先落到草稿，点「保存为新版本」才生成新版本。
 * 校验统一返回错误文案（空串 = 通过），前端表单与自测共用同一套规则。
 */

const CODE_RE = /^[A-Za-z][A-Za-z0-9_-]{0,7}$/;
const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;

/** 词表规则键的中文说明：键名由判定引擎固定引用，说明只用于表格展示 */
export const RULE_KEY_INFO = {
  classify: {
    han: "有效文本：必须含汉字（否则判 E）",
    emoji: "清洗：表情占位",
    url: "清洗：链接",
    at: "清洗：@提及",
    d: "同行引流词 → D",
    aInst: "机构 / 报班咨询词 → A",
    aReq: "求助 / 求带词 → A",
    aPath: "转行 / 出路词（配 aAsk 判 A）",
    aAsk: "疑问 / 求助语气词（配 aPath 判 A）",
    cNeg: "否定 / 正面陈述词 → C",
    cAdv: "建议 / 维权词 → C",
    cAsk: "疑问 / 好奇词 → C",
    cEcho: "短附和词（8 字内）→ C",
    bStrong: "强痛点词（命中时否定句不判 C）",
    bCore: "痛点关键词 → B",
    bDur: "纯时长陈述（14 字内）→ B",
    bTime: "时长词（配 bSubj 判 B）",
    bSubj: "时长语境主体词（配 bTime 判 B）",
    bAct: "行动句（准备跑路等，疑问句不判 C）",
  },
  rating: {
    d: "同行引流词 → X",
    ageOut: "文本超龄 / 长工龄 → X",
    nonStaff: "非受薪（包工 / 老板）→ X",
    others: "他人（朋友 / 同事 / 亲戚）→ X",
    self: "本人语境词（豁免 others）",
    nonTrade: "非同行职业 → X",
    trade: "同行职业词（豁免 nonTrade）",
    plain: "客观陈述无痛点 → X",
    latent: "潜在共鸣语境 → B",
    cNegRule: "非意向规则名 → C",
  },
};

/** 判定引擎（skills/douyin-comments/lib/rules.mjs、rating.mjs）固定引用的等级编码：删掉会让引擎报错 */
export const ENGINE_GRADE_CODES = ["S", "A", "B", "C", "X"];

/** 判定引擎固定引用的词表键：删掉任意一个，规则引擎会直接抛错 */
export const ENGINE_RULE_KEYS = {
  classify: [
    "han", "emoji", "url", "at", "d", "aInst", "aReq", "aPath", "aAsk",
    "cNeg", "bStrong", "cAdv", "bCore", "cAsk", "bAct", "cEcho", "bDur", "bTime", "bSubj",
  ],
  rating: ["d", "ageOut", "nonStaff", "others", "self", "nonTrade", "trade", "plain", "latent", "cNegRule"],
};

export function isEngineGrade(code) {
  return ENGINE_GRADE_CODES.indexOf(code) >= 0;
}

export function isEngineRule(scope, key) {
  return (ENGINE_RULE_KEYS[scope] || []).indexOf(key) >= 0;
}

export function cloneRulesData(d) {
  return JSON.parse(JSON.stringify(d || {}));
}

/** 去掉版本元信息 `_meta`，补齐三段结构；返回新对象 */
export function cleanRulesData(d) {
  const o = cloneRulesData(d);
  delete o._meta;
  if (!o.categories || typeof o.categories !== "object" || Array.isArray(o.categories)) o.categories = {};
  if (!o.rules || typeof o.rules !== "object" || Array.isArray(o.rules)) o.rules = {};
  if (!o.rating || typeof o.rating !== "object" || Array.isArray(o.rating)) o.rating = {};
  if (!o.rating.grades || typeof o.rating.grades !== "object" || Array.isArray(o.rating.grades)) o.rating.grades = {};
  if (!o.rating.rules || typeof o.rating.rules !== "object" || Array.isArray(o.rating.rules)) o.rating.rules = {};
  return o;
}

/* ── 评论分类标准 ───────────────────────────────────────────────────── */

export function validateCategory(data, mode, key, v) {
  const code = String((v && v.code) || "").trim();
  if (!code) return "编码不能为空";
  if (!CODE_RE.test(code)) return "编码只能由字母、数字、下划线、短横线组成（1~8 位，字母开头）";
  if (mode === "add" && data.categories[code]) return "编码 " + code + " 已存在";
  if (!String((v && v.name) || "").trim()) return "名称不能为空";
  if (!String((v && v.trait) || "").trim()) return "判定标准不能为空";
  if (v.order === null || v.order === undefined || v.order === "" || !Number.isFinite(Number(v.order))) return "顺序必须是数字";
  return "";
}

export function upsertCategory(data, mode, key, v) {
  const target = mode === "edit" ? key : String(v.code).trim();
  data.categories[target] = {
    name: String(v.name).trim(),
    trait: String(v.trait).trim(),
    reply: String(v.reply || "").trim(),
    order: Number(v.order),
  };
  return data;
}

export function removeCategory(data, code) {
  delete data.categories[code];
  return data;
}

/* ── 线索评级标准 ───────────────────────────────────────────────────── */

export function validateGrade(data, mode, key, v) {
  const code = String((v && v.code) || "").trim();
  if (!code) return "等级不能为空";
  if (!CODE_RE.test(code)) return "等级只能由字母、数字、下划线、短横线组成（1~8 位，字母开头）";
  if (mode === "add" && data.rating.grades[code]) return "等级 " + code + " 已存在";
  if (!String((v && v.name) || "").trim()) return "名称不能为空";
  if (!String((v && v.desc) || "").trim()) return "判定标准不能为空";
  if (!String((v && v.action) || "").trim()) return "建议动作不能为空";
  return "";
}

export function upsertGrade(data, mode, key, v) {
  const target = mode === "edit" ? key : String(v.code).trim();
  data.rating.grades[target] = {
    name: String(v.name).trim(),
    desc: String(v.desc).trim(),
    action: String(v.action).trim(),
  };
  return data;
}

export function removeGrade(data, code) {
  delete data.rating.grades[code];
  return data;
}

export function setAgeMax(data, n) {
  if (n !== null && n !== undefined && Number.isFinite(Number(n))) data.rating.ageMax = Number(n);
  return data;
}

/* ── 判定词表（分类 / 评级） ───────────────────────────────────────── */

function bagOf(data, scope) {
  return scope === "rating" ? data.rating.rules : data.rules;
}

/** 只校验正则本身（表单实时提示与保存前都可用） */
export function validateRulePattern(pattern, flags) {
  const p = String(pattern == null ? "" : pattern);
  if (!p.trim()) return "匹配模式不能为空";
  const f = String(flags || "").trim();
  try {
    // eslint-disable-next-line no-new
    new RegExp(p, f);
  } catch (e) {
    return "正则不合法：" + String(e.message || e);
  }
  return "";
}

export function validateRule(data, scope, mode, key, v) {
  const bag = bagOf(data, scope);
  const k = String((v && v.key) || "").trim();
  if (!k) return "规则键不能为空";
  if (!KEY_RE.test(k)) return "规则键只能由字母、数字、下划线组成（1~24 位，字母开头）";
  if (mode === "add" && bag[k]) return "规则键 " + k + " 已存在";
  return validateRulePattern(v && v.pattern, v && v.flags);
}

export function upsertRule(data, scope, mode, key, v) {
  const bag = bagOf(data, scope);
  const target = mode === "edit" ? key : String(v.key).trim();
  bag[target] = [String(v.pattern), String(v.flags || "").trim()];
  return data;
}

export function removeRule(data, scope, key) {
  delete bagOf(data, scope)[key];
  return data;
}

/** 把一条规则值统一成 { pattern, flags }（兼容数组或纯字符串两种历史写法） */
export function readRuleValue(v) {
  if (Array.isArray(v)) return { pattern: String(v[0] == null ? "" : v[0]), flags: String(v[1] == null ? "" : v[1]) };
  return { pattern: v == null ? "" : String(v), flags: "" };
}

/**
 * 服务端兜底校验：任何来源（手动表单、AI 迭代、脚本）写入的新版本都必须满足这些约束，
 * 否则会把坏规则写进版本库，导致分类与评级读不出来。返回错误数组，空数组 = 通过。
 */
export function validateRulesPayload(payload) {
  const errs = [];
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return ["规则内容必须是对象"];
  for (const sec of ["categories", "rules", "rating"]) {
    if (!payload[sec] || typeof payload[sec] !== "object" || Array.isArray(payload[sec])) errs.push("缺少 " + sec + "（应为对象）");
  }
  if (errs.length) return errs;
  const d = cleanRulesData(payload);
  if (!Object.keys(d.categories).length) errs.push("评论分类不能为空");
  Object.keys(d.categories).forEach((code) => {
    const c = d.categories[code] || {};
    if (!String(c.name || "").trim()) errs.push("分类 " + code + " 缺少名称");
    if (!String(c.trait || "").trim()) errs.push("分类 " + code + " 缺少判定标准");
  });
  if (!d.rating.grades || !Object.keys(d.rating.grades).length) errs.push("线索评级不能为空");
  Object.keys(d.rating.grades || {}).forEach((code) => {
    const g = d.rating.grades[code] || {};
    if (!String(g.name || "").trim()) errs.push("评级 " + code + " 缺少名称");
    if (!String(g.desc || "").trim()) errs.push("评级 " + code + " 缺少判定标准");
    if (!String(g.action || "").trim()) errs.push("评级 " + code + " 缺少建议动作");
  });
  const checkBag = (bag, label) => {
    Object.keys(bag || {}).forEach((k) => {
      const r = readRuleValue(bag[k]);
      const e = validateRulePattern(r.pattern, r.flags);
      if (e) errs.push(label + "." + k + "：" + e);
    });
  };
  checkBag(d.rules, "rules");
  checkBag(d.rating.rules, "rating.rules");
  return errs;
}
