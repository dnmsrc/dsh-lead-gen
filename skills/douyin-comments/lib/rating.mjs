/**
 * rating.mjs — 线索评级引擎（纯函数，零依赖）
 *
 * 与 rules.mjs 正交：分类 A/B/C/D/E = 行为类型；评级 S/A/B/C/X = 线索价值。
 * 评级标准来自人工复核备注，固化为 profile.golden.ratingCases。
 *
 * 判定顺序（首命中即停）：
 *   1  X  D 类同行引流
 *   2  X  超龄：资料年龄 > 上限，或文本 70后 / 从业N年 / 工龄N年
 *   3  X  非受薪：分包 / 包工 / 做工程拿不到钱（老板视角，不是上班族）
 *   4  X  非本人：我朋友 / 我同事，且无第一人称自述
 *   5  X  非同行：幼儿园 / 教师 / 护士… 且无行业词
 *   6  C  客观陈述
 *   7  B  C 类语境潜在
 *   8  S  A 类意向评论
 *   9  S  本人欠薪或失业 ≥ 6 个月
 *  10  A  本人欠薪 3–6 个月
 *  11  A  B 类共鸣（有痛点但无时长）
 *  12  C  其余
 *
 * ⚠️ 阈值与词表来自 profile.rating，不在本文件。
 */
import { cleanText } from './rules.mjs';
import { loadProfile, toReMap } from './profile.mjs';

const PROFILE = loadProfile();

export const GRADES = Object.keys((PROFILE.rating && PROFILE.rating.grades) || {})
  .map((code) => ({ code, ...PROFILE.rating.grades[code] }));
export const GRADE_MAP = Object.fromEntries(GRADES.map((g) => [g.code, g]));
export const DEFAULT_AGE_MAX = Number((PROFILE.rating && PROFILE.rating.ageMax) || 39);

const NUM_TOKEN = "(\\d+(?:\\.\\d+)?|[一二两三四五六七八九十]{1,3}|半)";
const CN = { 半: 0.5, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16, 十七: 17, 十八: 18, 十九: 19, 二十: 20, 二十一: 21, 二十二: 22, 二十四: 24 };
function numOf(tok) {
  if (/^\d/.test(tok)) return parseFloat(tok);
  return Object.prototype.hasOwnProperty.call(CN, tok) ? CN[tok] : undefined;
}
function ymOf(t) {
  const m = String(t || "").match(/(\d{4})-(\d{1,2})/);
  return m ? { y: Number(m[1]), m: Number(m[2]) } : null;
}

/** 从评论正文解析「欠薪/待岗」时长（月），取文中最大值；支持 5月到现在 这类相对表述 */
export function parseMonths(text, commentTime) {
  const s = cleanText(text);
  let best = 0;
  let m;
  const reY = new RegExp(NUM_TOKEN + "\\s*年\\s*(半)?", "g");
  while ((m = reY.exec(s))) {
    const v = numOf(m[1]);
    if (v === undefined) continue;
    best = Math.max(best, v * 12 + (m[2] ? 6 : 0));
  }
  const reM = new RegExp(NUM_TOKEN + "\\s*个?\\s*月", "g");
  while ((m = reM.exec(s))) {
    const v = numOf(m[1]);
    if (v === undefined) continue;
    best = Math.max(best, v);
  }
  const rel = s.match(/(\d{1,2})\s*月\s*(?:份)?\s*(?:到|开始|起|至今)/);
  const ym = ymOf(commentTime);
  if (rel && ym) {
    const mon = Number(rel[1]);
    if (mon >= 1 && mon <= 12) {
      let diff = ym.y * 12 + ym.m - (ym.y * 12 + mon);
      if (diff < 0) diff += 12;
      if (diff >= 0 && diff <= 36) best = Math.max(best, diff);
    }
  }
  return best;
}


const RE = toReMap((PROFILE.rating && PROFILE.rating.rules) || {});

function mk(code, basis, confidence) {
  const g = GRADE_MAP[code];
  return { grade: code, name: g.name, desc: g.desc, action: g.action, basis: String(basis || "").slice(0, 60), confidence: confidence || "中" };
}

/**
 * 对单条评论评级
 * @param {{text:string, category:string, rule?:string, age?:string|number, commentTime?:string, ageMax?:number}} input
 */
export function rate(input) {
  const text = input && input.text;
  const cat = String((input && input.category) || "").toUpperCase();
  const rule = String((input && input.rule) || "");
  const ageMax = Number(input && input.ageMax) || DEFAULT_AGE_MAX;
  const age = Number(input && input.age);
  const s = cleanText(text);
  const hit = (re) => { const m = s.match(re); return m ? m[0] : ""; };

  if (cat === "D" || RE.d.test(s)) return mk("X", "同行引流", "高");

  const a = hit(RE.ageOut);
  if (a) return mk("X", "超龄/长工龄(" + a + ")", "高");

  const ns = hit(RE.nonStaff);
  if (ns) return mk("X", "非受薪(" + ns + ")", "高");

  const ot = hit(RE.others);
  if (ot && !RE.self.test(s)) return mk("X", "非本人(" + ot + ")", "中");

  const nt = hit(RE.nonTrade);
  if (nt && !RE.trade.test(s)) return mk("X", "非同行(" + nt + ")", "中");

  if (RE.plain.test(s)) return mk("X", "客观陈述无痛点", "中");

  if (cat === "C" && RE.latent.test(s)) return mk("B", "语境显示本人也在受影响(" + hit(RE.latent) + ")", "中");

  if (cat === "C" && RE.cNegRule.test(rule)) return mk("C", "非意向：" + rule.replace(/^C-/, ""), "中");

  if (Number.isFinite(age) && age > 0 && age > ageMax) return mk("X", "年龄" + age + ">上限" + ageMax, "高");

  if (cat === "A") return mk("S", "明确转行诉求", "高");

  const months = parseMonths(text, input && input.commentTime);
  if (months >= 6) return mk("S", "本人欠薪/失业≥6个月(" + months + "个月)", "高");
  if (months >= 3) return mk("A", "本人欠薪3–6个月(" + months + "个月)", "高");

  if (cat === "B") return mk("A", "共鸣痛点无时长(" + (months ? months + "个月" : "未说明") + ")", months ? "高" : "中");

  if (cat === "E") return mk("C", "无有效文本", "低");

  return mk("C", "无意向特征", "低");
}

export function rateAll(rows) {
  return (rows || []).map((r) => rate(r));
}

export function summarizeGrades(results) {
  const count = { S: 0, A: 0, B: 0, C: 0, X: 0 };
  let actionable = 0;
  for (const r of results) {
    count[r.grade] = (count[r.grade] || 0) + 1;
    if (r.grade === "S" || r.grade === "A") actionable += 1;
  }
  return { count, total: results.length, actionable };
}
