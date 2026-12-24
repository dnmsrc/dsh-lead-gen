/**
 * rating.mjs — 线索评级引擎（纯函数，无 IO，零依赖）
 *
 * 与 rules.mjs 正交：分类 A/B/C/D/E = 行为类型；评级 S/A/B/C/X = 线索价值。
 * 评级标准来自用户 2026-12-23 对 126 条产物的人工复核备注，
 * 已固化为 tests/human-review-42.json，改本文件后必须跑：node bin/selftest-rating.mjs
 *
 * 判定顺序（首命中即停）：
 *   1  X  D 类同行引流
 *   2  X  超龄：资料年龄 > 上限（默认 39），或文本 70后 / 从业N年 / 工龄N年
 *   3  X  非受薪：分包 / 包工 / 做工程拿不到钱（老板视角，不是上班族）
 *   4  X  非本人：我朋友 / 我同事 / 国企同事，且无第一人称自述
 *   5  X  非同行：幼儿园 / 教师 / 护士… 且无土木词
 *   6  C  客观陈述：年薪是常态 / 很正常
 *   7  B  C 类语境潜在：真的 / 才七个月 / 咱俩是同事 / 我们的日子…
 *   8  S  A 类意向评论
 *   9  S  本人欠薪或失业 ≥ 6 个月
 *  10  A  本人欠薪 3–6 个月
 *  11  A  B 类共鸣（有痛点但无时长）
 *  12  C  其余
 */
import { cleanText } from "./rules.mjs";

export const GRADES = [
  { code: "S", name: "S-强动机", desc: "明确转行诉求，或本人欠薪/失业≥6个月", action: "立即私信" },
  { code: "A", name: "A-有动机", desc: "本人欠薪3–6个月、降薪、裁员、待岗", action: "优先回复" },
  { code: "B", name: "B-潜在", desc: "语境显示本人也在受影响，信息不足", action: "主动回复试探" },
  { code: "C", name: "C-观察", desc: "无意向：附和/疑问/建议/客观陈述", action: "不主动" },
  { code: "X", name: "X-排除", desc: "超龄/非本人/非受薪/非同行/同行引流", action: "忽略" },
];
export const GRADE_MAP = Object.fromEntries(GRADES.map((g) => [g.code, g]));
export const DEFAULT_AGE_MAX = 39;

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

const RE = {
  d: /(进群|加群|私信|私聊|加我|加v|加V|v我|看我主页|主页有|带我|收徒|带徒|微信|vx|wx|咨询我|报名|领资料|群号|合作)/i,
  ageOut: /(70后|60后|50后|退休|从业\s*\d+\s*年|工龄\s*\d+\s*年|摸爬滚打\s*\d+\s*年|工作\s*\d{2}\s*年|从业\s*[一二三四五六七八九十]+\s*年)/,
  nonStaff: /(做了.{0,6}拿不到钱|包工|分包|我是老板|干工程.{0,4}拿不到|我接的活|工程款.{0,4}要不到)/,
  others: /(我朋友|我同学|我同事|我们同事|同事说|朋友说|我亲戚|我邻居|我爸|我妈|我媳妇|我老公|我老婆|同事)/,
  self: /(我们|我都|我也|我已经|我现在|我这边|我的|咱)/,
  nonTrade: /(幼儿园|小学|中学|高中老师|护士|医院|医生|教师|程序员|外卖|快递|工厂|保安|销售员|会计|银行)/,
  trade: /(土木|建筑|建工|施工|工地|房建|市政|水利|路桥|中铁|中建|工程|钢结构|造价|监理|设计院)/,
  plain: /(年薪是常态|都是常态|很正常|正常现象|都一样)/,
  latent: /(^真的$|^才|^是不是|咱俩|我们的日子|这不就是|哪个更严重|我严重怀疑|发工资的公司|^有，|我也一样|同款)/,
  cNegRule: /(C-否定或正面陈述|C-建议或维权|C-疑问或好奇)/,
};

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
