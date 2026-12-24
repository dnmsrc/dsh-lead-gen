#!/usr/bin/env node
/**
 * selftest-rating.mjs — 评级引擎回归测试
 *
 * 金标来自 profile.golden.ratingCases（用户私有配置，不在公开仓库）。
 * 要求：全部一致。不一致说明规则与人工判断冲突，必须修规则而不是改金标。
 * 用法: node bin/selftest-rating.mjs [--verbose]
 */
import { RATING_CASES } from "../lib/golden.mjs";
import { classify } from "../lib/rules.mjs";
import { rate, summarizeGrades } from "../lib/rating.mjs";
import { activeProfilePath } from "../lib/profile.mjs";

const items = RATING_CASES;
if (!items.length) {
  console.log(JSON.stringify({
    skipped: true,
    reason: "当前 profile 未配置评级金标（golden.ratingCases 为空）",
    profile: activeProfilePath(),
  }, null, 2));
  process.exit(0);
}

const fails = [];
const rows = [];
for (const it of items) {
  const c = classify(it.text);
  const r = rate({ text: it.text, category: c.code, rule: c.rule, age: it.age, commentTime: it.time });
  if (r.grade !== it.expected) {
    fails.push({ cid: it.cid, text: it.text, expected: it.expected, got: r.grade, basis: r.basis, note: it.note });
  }
  rows.push({ cid: it.cid, text: it.text, cat: c.code, grade: r.grade, expected: it.expected, basis: r.basis });
}
const dist = summarizeGrades(rows.map((r) => ({ grade: r.grade })));
const out = {
  profile: activeProfilePath(),
  total: items.length,
  pass: items.length - fails.length,
  accuracy: ((items.length - fails.length) / items.length * 100).toFixed(1) + "%",
  dist,
  fails,
};
if (process.argv.includes("--verbose")) out.rows = rows;
console.log(JSON.stringify(out, null, 2));
process.exitCode = fails.length ? 1 : 0;
