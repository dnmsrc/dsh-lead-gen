/**
 * rules.mjs — 评论分类规则引擎（纯函数，零依赖）
 *
 * 判定顺序（命中即停，从高到低）：
 *   1. E  无有效文本（空 / 纯表情 / 无汉字）
 *   2. D  引流（主页 / 私聊 / 加我 / 进群 …）
 *   3. A  机构或转行方法咨询（报班 / 内推 / 零基础 / 怎么转 …）
 *   4. C  否定或正面陈述（从未拖欠 / 没拖过 / 按时发 …）
 *   5. C  疑问或好奇（好奇 / 为什么 / 是不是 …，但「准备跑路」类行动句除外）
 *   6. C  短附和（才七个月 / 一年的都有 / 正常 / 真的 …，仅限 8 字内）
 *   7. B  痛点关键词（拖欠 / 没发 / 失业 / 跑路 / 待岗 …）
 *   8. B  纯时长陈述（15个月 / 一年了 / 半年了 …）
 *   9. B  时长 + 语境（我们 / 已经 / 累计 / 中建 / 国企 …）
 *  10. C  兜底（有文本但无上述特征，标记为低置信度待人工复核）
 *
 * ⚠️ 词表与类别定义不在本文件，来自 profile 配置：
 *   profiles/default.json（用户私有，不入公开仓库）
 *   profiles/example.json（仓库自带通用示例）
 * 改规则请改 profile，不要改本文件。
 */
import { loadProfile, toReMap } from './profile.mjs';

const PROFILE = loadProfile();

export const CATEGORIES = Object.keys(PROFILE.categories || {})
  .map((code) => ({ code, ...PROFILE.categories[code] }))
  .sort((a, b) => (a.order || 99) - (b.order || 99));

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.code, c]));

const RE = toReMap(PROFILE.rules || {});

export function cleanText(text) {
  let s = String(text == null ? '' : text);
  s = s.replace(RE.emoji, ' ');
  s = s.replace(RE.url, ' ');
  s = s.replace(RE.at, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function mk(code, rule, evidence, confidence) {
  const c = CATEGORY_MAP[code];
  return {
    code,
    name: c ? c.name : code,
    rule,
    evidence: String(evidence || "").slice(0, 40),
    confidence,
  };
}

/**
 * 对单条评论分类
 * @param {string} text 评论内容
 * @returns {{code:string, name:string, rule:string, evidence:string, confidence:string}}
 */
export function classify(text) {
  const s = cleanText(text);
  const ev = (re) => {
    const m = s.match(re);
    return m ? m[0] : '';
  };

  if (!RE.han.test(s)) return mk("E", "E-无有效文本", "空或纯表情", "高");

  let m = ev(RE.d);
  if (m) return mk("D", "D-引流", m, "高");

  m = ev(RE.aInst);
  if (m) return mk("A", "A-机构或报班咨询", m, "高");
  m = ev(RE.aReq);
  if (m) return mk("A", "A-求助带路", m, "高");
  if (RE.aPath.test(s) && RE.aAsk.test(s)) {
    return mk("A", "A-转行路径咨询", ev(RE.aPath) + "/" + ev(RE.aAsk), "中");
  }

  m = ev(RE.cNeg);
  if (m && !RE.bStrong.test(s)) return mk("C", "C-否定或正面陈述", m, "中");

  m = ev(RE.cAdv);
  if (m && !RE.bCore.test(s)) return mk("C", "C-建议或维权", m, "中");

  m = ev(RE.cAsk);
  if (m && !RE.bAct.test(s)) return mk("C", "C-疑问或好奇", m, "中");

  if (s.length <= 8 && RE.cEcho.test(s)) return mk("C", "C-短附和", ev(RE.cEcho), "中");

  m = ev(RE.bCore);
  if (m) return mk("B", "B-痛点关键词", m, "高");

  if (s.length <= 14 && RE.bDur.test(s)) return mk("B", "B-时长陈述", s, "中");

  if (RE.bTime.test(s) && RE.bSubj.test(s)) {
    return mk("B", "B-时长加语境", ev(RE.bTime) + "/" + ev(RE.bSubj), "中");
  }

  return mk("C", "C-兜底无特征", "无特征", "低");
}

/** 批量分类 */
export function classifyAll(texts) {
  return (texts || []).map((t) => classify(t));
}

/** 统计各类数量 */
export function summarize(results) {
  const count = { A: 0, B: 0, C: 0, D: 0, E: 0 };
  let low = 0;
  for (const r of results) {
    count[r.code] = (count[r.code] || 0) + 1;
    if (r.confidence === "低") low += 1;
  }
  return { count, total: results.length, low };
}
