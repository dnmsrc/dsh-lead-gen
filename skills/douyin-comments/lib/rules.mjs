/**
 * rules.mjs — 评论分类规则引擎（纯函数，无 IO，零依赖）
 *
 * 分类体系来源：用户定稿《土木建筑评论分类梳理修改定版.xlsx》
 *   A-意向评论 / B-共鸣评论 / C-附和评论 / D-同行评论 + E-未命中（兜底人工复核）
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
 * 调整规则只改本文件顶部 RE 表，其他代码无需改动。
 */

export const CATEGORIES = [
  { code: 'A', name: 'A-意向评论', trait: '转行诉求清晰，但不知道选哪家机构或哪种模式', reply: '需回复', order: 1 },
  { code: 'B', name: 'B-共鸣评论', trait: '痛点清晰，有转行的诉求，无明确的转行路径或方向', reply: '需回复', order: 2 },
  { code: 'C', name: 'C-附和评论', trait: '明确无意向、纯抱怨或附和或批判', reply: '无需回复', order: 3 },
  { code: 'D', name: 'D-同行评论', trait: '有明确的引导消费倾向', reply: '无需回复', order: 4 },
  { code: 'E', name: 'E-未命中', trait: '无有效文本或规则无法判定，需人工复核', reply: '待人工', order: 5 },
];

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.code, c]));

const RE = {
  han: /[\u4e00-\u9fa5]/,
  emoji: /\[[^\[\]]{1,12}\]/g,
  url: /https?:\/\/\S+/g,
  at: /@[^\s@]{1,20}/g,

  d: /(进群|加群|私信|私聊|加我|加v|加V|v我|扣1|扣一|dd我|滴滴我|看我主页|主页有|带我|收徒|带徒|微信|vx|wx|咨询我|想转行的?找|找我|报名|领资料|群号|合作)/i,

  aInst: /(机构|报班|培训班|什么班|自学还是|自学|内推|求带|求分享|求推荐|哪里学|学什么|学费|多少钱|怎么联系|联系方式|零基础|几届|哪届|什么学历|靠谱吗|被骗|割韭菜|推荐一下|有什么推荐|能内推)/,
  aReq: /(求带|求分享|求内推|求推荐|求教|求指点|带带我|求捞|求解答)/,
  aPath: /(转行|转业|转型|换行|新赛道|新行业|上岸|出路)/,
  aAsk: /(怎么|如何|哪里|什么|哪个|吗|呢|？|\?|推荐|求|能|可以|适合)/,

  cNeg: /(从未拖欠|从未拖|没拖过|没有拖过|不拖欠|从不拖欠|准时到账|准时发|按时发|按时发放|正常发|良心|还行|暂时还是|没有啥关系|没啥关系|没有关系|快完了|混成这样|被告|不超过|以前还是|还可以|挺好的|没问题|又活了)/,
  cAdv: /(起诉|仲裁|举报|投诉|反映到|证监会|劳动法|维权|去告|告他)/,
  cAsk: /(好奇|为什么|咋|怎么回事|什么情况|是不是|哪个更|不都说|你说我|请问|想问|问一下)/,
  cEcho: /^(真的|正常|是呀|对啊|对|嗯|确实|一样|同款|天啊|可怕|太惨|离谱|才[\d一二三四五六七八九十]+|一年[^,，。]{0,4}都有|这不算|小意思|知足|这不就是)/,

  bStrong: /(坚持不到|不知道能坚持|撑不住|熬不住|发不出|断缴|断了)/,
  bCore: /(拖欠|没发|未发|不发|发不出|发到|只发|就发|发了一半|对半|基本工资|绩效|公积金|社保|断缴|断保|离职|辞职|待业|待岗|失业|裁员|被裁|降薪|找不到工作|跑路|提桶|躺平|在家躺|熬不住|熬了|坚持不下去|坚持不到|不知道能坚持|撑不住|看不到希望|日子难过|贷款上班|失信|不景气|太不|低保|年薪是常态|没有发|拖[\d一二三四五六七八九十]|欠了|欠[\d一二三四五六七八九十]|欠薪|欠款|苦哈哈)/,
  bDur: /^.{0,6}(\d+(\.\d+)?|半|一|两|几|三|四|五|六|七|八|九|十|十一|十二|十几|二十)\s*(个)?\s*(月|年)(半)?(了|多)?.{0,8}$/,
  bTime: /(\d+(\.\d+)?|半|几|一|两|三|四|五|六|七|八|九|十|十一|十二|十几|二十)\s*(个)?\s*(月|年)/,
  bSubj: /(我们|咱们|俺|我|已经|到现在|累计|最少|至少|目前|建工|中建|中铁|中字头|国企|央企|上市)/,
  bAct: /(准备|打算|已经|决定)\s*(跑路|离职|辞职|转行|走人)/,
};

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
