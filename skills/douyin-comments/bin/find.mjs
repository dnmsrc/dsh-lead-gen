#!/usr/bin/env node
/**
 * find.mjs — Fn 1：按想法找出目标视频，产出 batch.mjs 的输入
 *
 * 链路：想法 → 多组关键词 → 首页交互触发搜索（绕开滑块）→ 翻到底取全量 → 规则初筛 → 可选 AI 二次审核 → urls.txt
 * 逻辑在 lib/pipeline.mjs，这里只做参数解析与打印。
 */
import { parseArgs, printResult } from '../lib/cli.mjs';
import { runFind } from '../lib/pipeline.mjs';

const args = parseArgs(process.argv);
const keywords = args.keywords ? String(args.keywords).split(/[,，]/).map((s) => s.trim()).filter(Boolean) : [];
const r = await runFind({
  idea: args.idea || args._[0] || '',
  keywords,
  pages: args.pages,
  minCmt: args['min-cmt'],
  audit: !!args.audit,
  headful: !!args.headful,
  out: args.out,
  profile: args.profile,
});
printResult(r);