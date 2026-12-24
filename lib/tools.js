/**
 * tools.js — 插件对外注册的工具
 *
 * 当前只注册两个纯本地工具（无网络、无浏览器）：
 *   lead_gen_status    查看当前规则配置与金标状态
 *   lead_gen_classify  对一批评论文本做分类 + 评级
 *
 * 抓取、自动回复等能力在后续版本接入。
 */
import { loadProfile, activeProfilePath } from '../skills/douyin-comments/lib/profile.mjs';
import { classify, CATEGORIES } from '../skills/douyin-comments/lib/rules.mjs';
import { rate, GRADES, DEFAULT_AGE_MAX } from '../skills/douyin-comments/lib/rating.mjs';
import { GOLDEN, RATING_CASES } from '../skills/douyin-comments/lib/golden.mjs';

function text(v) {
  return [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }];
}

export const statusTool = () => ({
  name: 'lead_gen_status',
  description: '查看抖音获客助手的规则配置状态：当前 profile、分类体系、评级体系、回归金标条数。',
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute() {
    const p = loadProfile();
    const payload = {
      profile: p.__name,
      profilePath: activeProfilePath(),
      description: p.description || '',
      categories: CATEGORIES.map((c) => c.code + ' ' + c.name + ' (' + c.reply + ')'),
      grades: GRADES.map((g) => g.code + ' ' + g.name + ' -> ' + g.action),
      ageMax: DEFAULT_AGE_MAX,
      golden: { classify: GOLDEN.length, rating: RATING_CASES.length },
      templates: Object.fromEntries(Object.entries(p.templates || {}).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])),
    };
    return JSON.stringify(payload, null, 2);
  },
});

export const classifyTool = () => ({
  name: 'lead_gen_classify',
  description: '对一批抖音评论文本做分类（A/B/C/D/E）与线索评级（S/A/B/C/X）。纯本地规则，不联网。',
  parameters: {
    type: 'object',
    properties: {
      texts: { type: 'array', items: { type: 'string' }, description: '评论文本列表' },
      ageMax: { type: 'number', description: '评级年龄上限，默认取 profile 配置' },
    },
    required: ['texts'],
  },
  output: { schema: { type: 'string' }, render: (_a, v) => text(v) },
  async execute(args) {
    const texts = Array.isArray(args && args.texts) ? args.texts : [];
    const ageMax = args && args.ageMax;
    const rows = texts.map((t, i) => {
      const c = classify(t);
      const r = rate({ text: t, category: c.code, rule: c.rule, ageMax });
      return { i, text: String(t).slice(0, 60), category: c.code, grade: r.grade, basis: r.basis, action: r.action };
    });
    const summary = {};
    for (const r of rows) summary[r.grade] = (summary[r.grade] || 0) + 1;
    return JSON.stringify({ total: rows.length, gradeCount: summary, rows }, null, 2);
  },
});
