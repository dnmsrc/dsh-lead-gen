#!/usr/bin/env node
/**
 * selftest-rating.mjs — 评级引擎回归测试
 * 金标：tests/human-review-42.json（用户 2026-12-23 人工复核备注）
 * 要求：42/42 一致。不一致说明规则与人工判断冲突，必须修规则而不是改金标。
 * 用法: node bin/selftest-rating.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classify } from "../lib/rules.mjs";
import { rate, summarizeGrades } from "../lib/rating.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const goldPath = path.join(here, "..", "tests", "human-review-42.json");
const doc = JSON.parse(fs.readFileSync(goldPath, "utf8"));

const fails = [];
const rows = [];
for (const it of doc.items) {
  const c = classify(it.text);
  const r = rate({ text: it.text, category: c.code, rule: c.rule, age: it.age, commentTime: it.time });
  const ok = r.grade === it.expected;
  if (!ok) fails.push({ cid: it.cid, text: it.text, expected: it.expected, got: r.grade, basis: r.basis, note: it.note });
  rows.push({ cid: it.cid, text: it.text, cat: c.code, grade: r.grade, expected: it.expected, basis: r.basis });
}
const dist = summarizeGrades(rows.map((r) => ({ grade: r.grade })));
const out = {
  total: doc.items.length,
  pass: doc.items.length - fails.length,
  accuracy: ((doc.items.length - fails.length) / doc.items.length * 100).toFixed(1) + "%",
  dist,
  fails,
};
if (process.argv.includes("--verbose")) out.rows = rows;
console.log(JSON.stringify(out, null, 2));
process.exitCode = fails.length ? 1 : 0;
