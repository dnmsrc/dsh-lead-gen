#!/usr/bin/env node
/**
 * review.mjs — 审核闸门的命令行入口
 *
 * 用法：
 *   node bin/review.mjs status                     看两个审核点开没开
 *   node bin/review.mjs list                       列出历次审核产物
 *   node bin/review.mjs prompt --stamp <s>         打印待审清单的审核提示词（会话内审核用）
 *   node bin/review.mjs apply  --stamp <s> [--point fn1]   合并审核结论，产出最终 urls.txt
 *   node bin/review.mjs learn  --stamp <s> [--point fn1]   从审核结论提规则建议
 *
 * 审核结论文件由审核者写：
 *   {"point":"fn1","stamp":"...","reviewedBy":"agent","items":[{"i":1,"keep":true,"score":80,"why":"..."}]}}
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs, printResult, outRoot, log, writeJson, PKG_DIR } from '../lib/cli.mjs';
import { loadReviewConfig, pointEnabled, reviewsDir, applyResult, writeApplied, learnFrom, loadJsonFile } from '../lib/review.mjs';

const args = parseArgs(process.argv);
const cmd = String(args._[0] || 'status');
const point = String(args.point || 'fn1');
const cwd = args.out || process.cwd();
const stateDir = path.join(outRoot(cwd), '_state');
const cfg = loadReviewConfig(args.config);

function filesFor(p, stamp) {
  const d = reviewsDir(stateDir, p);
  if (stamp) {
    return {
      dir: d,
      queue: path.join(d, stamp + '.queue.json'),
      result: path.join(d, stamp + '.result.json'),
    };
  }
  const q = fs.readdirSync(d).filter((f) => f.endsWith('.queue.json')).sort();
  if (!q.length) throw new Error('还没有任何待审清单：先跑 find.mjs --review');
  const s = q[q.length - 1].replace('.queue.json', '');
  return { dir: d, queue: path.join(d, s + '.queue.json'), result: path.join(d, s + '.result.json') };
}

if (cmd === 'status') {
  const rows = ['fn1', 'classify'].map((p) => ({
    point: p,
    mode: (cfg[p] && cfg[p].mode) || 'off',
    enabled: pointEnabled(cfg, p),
    examples: ((cfg[p] && cfg[p].examples) || []).length,
  }));
  printResult({ ok: true, cmd, config: args.config || 'profiles/review.json', modes: rows, learn: cfg.learn });
} else if (cmd === 'list') {
  const out = {};
  for (const p of ['fn1', 'classify']) {
    const d = reviewsDir(stateDir, p);
    out[p] = fs.readdirSync(d).sort().map((f) => ({ file: f, kb: Math.round(fs.statSync(path.join(d, f)).size / 1024) }));
  }
  printResult({ ok: true, reviews: out });
} else if (cmd === 'prompt') {
  const f = filesFor(point, args.stamp ? String(args.stamp) : '');
  const q = loadJsonFile(f.queue);
  const lines = [];
  lines.push('你在做「' + point + '」这一步的审核，共 ' + q.total + ' 条。');
  lines.push('');
  lines.push('【判定标准】');
  lines.push(q.criteria || '(未配置 criteria)');
  if ((q.examples || []).length) {
    lines.push('');
    lines.push('【人工判断过的示例】');
    for (const e of q.examples.slice(0, 20)) lines.push('- ' + (e.keep ? '【保留】' : '【排除】') + '：' + e.desc + '　理由：' + e.why);
  }
  lines.push('');
  lines.push('【待审清单】');
  for (const it of q.items) {
    const bits = [];
    if (it.cmt !== undefined) bits.push('评论 ' + it.cmt);
    if (it.author) bits.push('作者 ' + it.author);
    if ((it.tags || []).length) bits.push('话题 ' + it.tags.join('/'));
    lines.push(it.i + '. ' + String(it.desc || '').replace(/\s+/g, ' ').slice(0, 90) + (bits.length ? '　|　' + bits.join('　') : ''));
  }
  lines.push('');
  lines.push('把结论写成 JSON 保存到：' + f.result);
  lines.push('格式：{"point":"' + point + '","stamp":"' + q.stamp + '","reviewedBy":"agent","items":[{"i":1,"keep":true,"score":80,"why":"20字内"}]}');
  process.stdout.write(lines.join('\n') + '\n');
} else if (cmd === 'apply') {
  const f = filesFor(point, args.stamp ? String(args.stamp) : '');
  const q = loadJsonFile(f.queue);
  if (!fs.existsSync(f.result)) throw new Error('还没有审核结论：' + f.result);
  const r = loadJsonFile(f.result);
  const applied = applyResult(q, r);
  applied.point = point;
  applied.stamp = q.stamp;
  applied.reviewedBy = r.reviewedBy || 'unknown';
  const af = writeApplied(stateDir, point, q.stamp, applied);
  let urlFile = null;
  if (point === 'fn1') {
    urlFile = path.join(f.dir, q.stamp + '.urls.txt');
    fs.writeFileSync(urlFile, applied.kept.map((x) => x.url).join('\n'), 'utf8');
  }
  // 衔接 Fn2：审核通过的视频直接进批处理，逐条抓评论出表
  let batchInfo = null;
  if (point === 'fn1' && args.batch && urlFile) {
    log('衔接 Fn2，逐条抓评论：', applied.kept.length, '个视频');
    try {
      const so = execFileSync(process.execPath, [path.join(PKG_DIR, 'bin', 'batch.mjs'), '--urls-file', urlFile], { cwd: process.cwd(), encoding: 'utf8', timeout: 3600000, maxBuffer: 64 * 1024 * 1024 });
      const j = JSON.parse(so.slice(so.indexOf('{')));
      batchInfo = { ok: j.ok, total: j.total, failed: (j.failed || []).length, detail: j };
    } catch (e) {
      batchInfo = { err: String(e.message).slice(0, 140) };
      log('batch 失败：', String(e.message).slice(0, 140));
    }
  }
  printResult({ ok: true, cmd, point, stamp: q.stamp, stats: applied.stats, appliedFile: af, urlFile, batch: batchInfo, dropped: applied.dropped.slice(0, 10).map((x) => ({ i: x.i, why: x.why })) });
} else if (cmd === 'learn') {
  const f = filesFor(point, args.stamp ? String(args.stamp) : '');
  const q = loadJsonFile(f.queue);
  if (!fs.existsSync(f.result)) throw new Error('还没有审核结论：' + f.result);
  const r = loadJsonFile(f.result);
  const s = learnFrom(q, r, { cfg });
  const out = path.join(f.dir, q.stamp + '.suggest.json');
  writeJson(out, s);
  if (point === 'classify') {
    printResult({ ok: true, cmd, point, samples: s.samples, changed: s.changed, corrections: s.corrections, suggestFile: out, note: s.note, method: s.method, suggestWords: (s.suggestWords || []).slice(0, 40) });
  } else {
    printResult({ ok: true, cmd, point, samples: s.samples, suggestFile: out, note: s.note, excludeAuthors: (s.excludeAuthors || []).slice(0, 10), excludeTags: (s.excludeTags || []).slice(0, 10), excludeWords: (s.excludeWords || []).slice(0, 10), includeTags: (s.includeTags || []).slice(0, 10) });
  }
} else if (cmd === 'write') {
  // 把 learn 的建议写进规则配置。默认只预览，--apply 才落盘，落盘后跑一次金标自检。
  const f = filesFor(point, args.stamp ? String(args.stamp) : '');
  const q = loadJsonFile(f.queue);
  const sgFile = path.join(f.dir, q.stamp + '.suggest.json');
  if (!fs.existsSync(sgFile)) throw new Error('还没有规则建议：先跑 learn。文件：' + sgFile);
  const sg = loadJsonFile(sgFile);
  if (point !== 'classify') {
    printResult({ ok: false, err: 'fn1 的建议涉及关键词组与排除名单，暂不支持自动写入', suggestFile: sgFile });
    process.exit(2);
  }
  const words = (sg.suggestWords || []).map((x) => String(x.word)).filter((w) => /^[\u4e00-\u9fa5a-zA-Z0-9]+$/.test(w));
  const key = String(args.key || 'aInst');
  const profFile = path.join(PKG_DIR, 'profiles', 'default.json');
  if (!fs.existsSync(profFile)) throw new Error('找不到规则配置：' + profFile);
  const prof = JSON.parse(fs.readFileSync(profFile, 'utf8'));
  if (!prof.rules || !Array.isArray(prof.rules[key])) throw new Error('规则配置里没有 rules.' + key);
  const cur = String(prof.rules[key][0]);
  const added = words.filter((w) => cur.indexOf(w) < 0);
  if (!added.length) {
    printResult({ ok: true, cmd, point, changed: false, note: '建议词已经全在 rules.' + key + ' 里了' });
    process.exit(0);
  }
  const next = cur.replace(/\)\s*$/, '|' + added.join('|') + ')');
  if (!args.apply) {
    printResult({ ok: true, cmd, dryRun: true, point, key, added, note: '加 --apply 才会写入' });
    process.exit(0);
  }
  const runSelf = () => {
    if (!args.csv) return null;
    try {
      const so = execFileSync(process.execPath, [path.join(PKG_DIR, 'bin', 'classify.mjs'), '--csv', String(args.csv), '--selftest'], { cwd: process.cwd(), encoding: 'utf8', timeout: 120000 });
      return JSON.parse(so.slice(so.indexOf('{')));
    } catch (e) {
      return { err: String(e.message).slice(0, 120) };
    }
  };
  // 判据必须是「比改前更差」，不能是「是否 100%」。
  // 金标只对应某一条视频，换个视频跑基线本来就不是 100%，拿 100 去卡会永远回滚。
  const base = runSelf();
  const bak = profFile + '.bak-' + q.stamp;
  fs.copyFileSync(profFile, bak);
  prof.rules[key][0] = next;
  fs.writeFileSync(profFile, JSON.stringify(prof, null, 2) + '\n', 'utf8');
  const after = runSelf();
  const worse = !!(base && after && base.pct !== undefined && after.pct !== undefined && after.pct < base.pct);
  if (worse) {
    fs.copyFileSync(bak, profFile);
    printResult({ ok: false, err: '改完比改前差（' + base.pct + '% → ' + after.pct + '%），已自动回滚', point, key, added, selftest: { base: base.pct, after: after.pct, mismatch: (after.mismatch || []).slice(0, 10) } });
    process.exit(1);
  }
  printResult({ ok: true, cmd, point, key, added, backup: path.basename(bak), selftest: after ? { base: base && base.pct, after: after.pct } : null, note: after ? '' : '没给 --csv，跳过回归对比——改规则后一定要自己跑一次' });
} else {
  printResult({ ok: false, err: '未知子命令：' + cmd, usage: 'status | list | prompt | apply | learn | write' });
  process.exit(2);
}
