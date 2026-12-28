#!/usr/bin/env node
/**
 * find.mjs — Fn 1：按想法找出目标视频，产出 batch.mjs 的输入
 *
 * 链路：想法 → 每个目标一组关键词 → 首页交互触发搜索（绕开滑块）→ 翻到底取全量 → 规则初筛 → 可选审核 → urls.txt
 * 逻辑在 lib/pipeline.mjs，这里只做参数解析与打印。
 *
 * 多目标：--plans-json '[{"goalId":"g1","goalText":"…","keywords":["…"],"criteria":"…"}, …]'
 * 每个目标一条独立 Fn1（独立页签、独立候选池、独立审核队列），并行执行、互不干扰。
 */
import { parseArgs, printResult } from '../lib/cli.mjs';
import { runFind } from '../lib/pipeline.mjs';

const args = parseArgs(process.argv);
const keywords = args.keywords ? String(args.keywords).split(/[,，]/).map((s) => s.trim()).filter(Boolean) : [];
// 本次搜索覆盖的目标（可以多个）：--goals-json '[{"id":"g1","text":"..."}]'
let goals = [];
if (args['goals-json']) {
  try {
    const raw = JSON.parse(String(args['goals-json']));
    goals = (Array.isArray(raw) ? raw : []).map((g) => ({ id: String((g && g.id) || ''), text: String((g && g.text) || '').trim() })).filter((g) => g.text);
  } catch (e) {
    goals = [];
  }
}
// 多目标并行：每个目标一组关键词
let plans = [];
if (args['plans-json']) {
  try {
    const raw = JSON.parse(String(args['plans-json']));
    plans = (Array.isArray(raw) ? raw : []).map((p) => ({
      goalId: String((p && (p.goalId || p.id)) || ''),
      goalText: String((p && (p.goalText || p.text)) || '').trim(),
      keywords: Array.isArray(p && p.keywords) ? p.keywords : String((p && p.keywords) || '').split(/[,，]/),
      criteria: String((p && p.criteria) || ''),
    })).filter((p) => p.keywords.length);
  } catch (e) {
    plans = [];
  }
}
const r = await runFind({
  idea: args.idea || goals.map((g) => g.text).join('；') || args._[0] || '',
  goals,
  plans,
  keywords,
  criteria: args.criteria || '',
  pages: args.pages,
  minCmt: args['min-cmt'],
  audit: !!args.audit,
  headful: !!args.headful,
  out: args.out,
  profile: args.profile,
  stamp: args.stamp || '',
});
printResult(r);
