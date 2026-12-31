#!/usr/bin/env node
/**
 * classify.mjs — 第 4 步：评论分类出表（不需要浏览器）
 *
 * 用法:
 *   node bin/classify.mjs --master <总评论.csv> [--snapshot <快照.csv>] [--out <工作区>]
 *   node bin/classify.mjs --csv <总评论.csv> --selftest     # 规则回归自检
 *
 * 产出（与评论表同目录）:
 *   <视频名>-总评论-分类.xlsx        全量分类（多工作表，带下拉复核控件）
 *   <视频名>-<时间戳>-分类.xlsx      本次新增分类
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, workspaceRoot, outRoot, ensureDir, log, printResult, writeJson } from '../lib/cli.mjs';
import { readCsv } from '../lib/table.mjs';
import { CATEGORIES, classify, summarize } from '../lib/rules.mjs';
import { GRADES, rate, summarizeGrades } from '../lib/rating.mjs';
import { GOLDEN } from '../lib/golden.mjs';
import { buildWorkbook } from '../lib/xlsx.mjs';
import { loadReviewConfig, pointEnabled, buildQueue } from '../lib/review.mjs';
import { profileVersion } from '../lib/profile.mjs';
import { openDatahub } from '../lib/datahub.mjs';

const HEAD = [
  '序号', '层级', '分类', '类别名称', '置信度', '判定依据',
  '评论用户昵称', '评论内容', '所属一级评论ID', '父评论ID', '回复对象',
  '点赞数', '该评论回复数', 'IP属地', '抖音号', '用户UID', 'sec_uid',
  '评论时间(北京时间)', '是否热评', '作者是否点赞', '认证信息', '头像URL', '评论ID',
  '人工修正',
  '线索评级', '评级依据', '建议动作', '人工评级',
  '距今天数', '时间分组',
];
const WIDTHS = [6, 6, 8, 12, 8, 24, 18, 46, 20, 20, 16, 7, 10, 8, 15, 15, 38, 19, 8, 10, 20, 30, 20, 14, 8, 34, 14, 12, 10, 12];
const WRAP = [6, 8];
const OPTIONS = CATEGORIES.map((c) => c.name);
const GRADE_OPTIONS = GRADES.map((g) => g.name);
const COL_CLASS = 3;
const COL_FIX = 24;
const COL_GRADE = 25;
const COL_GRADE_FIX = 28;

const args = parseArgs(process.argv);

function headerIndex(head) {
  const m = {};
  head.forEach((h, i) => { m[h] = i; });
  return m;
}

function buildIndex(dataRows, idx) {
  const m = new Map();
  for (const r of dataRows) {
    const cid = r[idx['评论ID']];
    if (!cid) continue;
    m.set(String(cid), {
      text: r[idx['评论内容']] || '',
      level: Number(r[idx['层级']]) || 1,
      pid: String(r[idx['父评论ID']] || ''),
      root: String(r[idx['所属一级评论ID']] || ''),
    });
  }
  return m;
}

const INHERIT_MAX_LEN = 12;

/** 短回复自身无信息时，向上继承父评论的类别（只继承 A/B/D，不继承 C/E） */
function classifyWithContext(text, cid, byId) {
  const self = classify(text);
  const clean = String(text || '').replace(/\[[^\]]{1,12}\]/g, '').trim();
  if (self.confidence !== '低' && self.code !== 'E') return { c: self, inherited: false };
  if (Array.from(clean).length > INHERIT_MAX_LEN) return { c: self, inherited: false };
  let cur = byId.get(String(cid || ''));
  for (let hop = 0; hop < 4 && cur; hop += 1) {
    const up = byId.get(cur.pid) || byId.get(cur.root);
    if (!up) break;
    const pc = classify(up.text);
    if (pc.code === 'A' || pc.code === 'B' || pc.code === 'D') {
      return { c: { code: pc.code, name: pc.name, rule: pc.rule + '（继承父评论）', evidence: String(up.text || '').slice(0, 20), confidence: '中' }, inherited: true };
    }
    cur = up;
  }
  return { c: self, inherited: false };
}

function toRow(r, idx, no, byId) {
  const { c } = classifyWithContext(r[idx['评论内容']] || '', r[idx['评论ID']], byId);
  const g = (k) => (idx[k] === undefined ? '' : r[idx[k]] || '');
/** 距今天数：按评论时间（北京时间）算到当前时刻，保留 1 位小数；解析失败返回空串 */
function daysAgo(t) {
  const m = String(t || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
  const diff = (Date.now() - d.getTime()) / 86400000;
  return Math.max(0, Math.round(diff * 10) / 10);
}

/** 时间分组：给下拉筛选用，避免只能按单个时间点筛 */
function timeGroup(days) {
  if (days === '') return '未知';
  if (days <= 3) return '近3天';
  if (days <= 7) return '近7天';
  if (days <= 30) return '近30天';
  return '更早';
}

  const gr = rate({ text: r[idx['评论内容']] || '', category: c.code, rule: c.rule, age: g('年龄'), commentTime: g('评论时间(北京时间)') });
  const days = daysAgo(g('评论时间(北京时间)'));
  return {
    c,
    gr,
    row: [
      no,
      Number(g('层级')) || 1,
      c.code,
      c.name,
      c.confidence,
      c.rule + (c.evidence ? '(' + c.evidence + ')' : ''),
      g('评论用户昵称'),
      g('评论内容'),
      g('所属一级评论ID'),
      g('父评论ID'),
      g('回复对象'),
      Number(g('点赞数')) || 0,
      Number(g('该评论回复数')) || 0,
      g('IP属地'),
      g('抖音号'),
      g('用户UID'),
      g('sec_uid'),
      g('评论时间(北京时间)'),
      g('是否热评'),
      g('作者是否点赞'),
      g('认证信息'),
      g('头像URL'),
      g('评论ID'),
      '',
      gr.grade,
      gr.name + ' | ' + gr.basis,
      gr.action,
      '',
      days,
      timeGroup(days),
    ],
  };
}

function safeWrite(file, buf) {
  try {
    fs.writeFileSync(file, buf);
    return file;
  } catch (e) {
    if (e.code !== 'EBUSY' && e.code !== 'EPERM') throw e;
    const alt = file.replace(/\.xlsx$/, '-新.xlsx');
    fs.writeFileSync(alt, buf);
    log('目标文件正被占用（多半是在 Excel 里开着），已改写到:', path.basename(alt));
    return alt;
  }
}

function countIf(sheet, col, value) {
  return 'COUNTIF(\'' + sheet + '\'!$' + col + '$2:$' + col + '$9999,"' + value + '")';
}
function countIfs(sheet, col, value, col2) {
  return 'COUNTIFS(\'' + sheet + '\'!$' + col + '$2:$' + col + '$9999,"' + value + '",\'' + sheet + '\'!$' + col2 + '$2:$' + col2 + '$9999,"<>")';
}

function buildSheets(dataRows, head, modeLabel) {
  const idx = headerIndex(head);
  const byId = buildIndex(dataRows, idx);
  const total = dataRows.map((r, i) => toRow(r, idx, i + 1, byId));
  const sum = summarize(total.map((t) => t.c));
  const masterName = modeLabel + '分类总表';
  const last = total.length + 1;
  const baseValidations = (n) => ([
    { sqref: 'Y2:Y' + Math.max(n, 2), list: GRADE_OPTIONS, title: '规则评级', prompt: '程序按欠薪时长/年龄/身份/行业判定的线索评级，不要直接改；要改请在「人工评级」列里选', error: '请从下拉列表中选择' },
    { sqref: 'C2:C' + Math.max(n, 2), list: OPTIONS, title: '规则分类', prompt: '这是程序判定的分类，不要直接改；要改请在最后一列「人工修正」里选', error: '请从下拉列表中选择' },
    { sqref: 'X2:X' + Math.max(n, 2), list: OPTIONS, title: '人工修正', prompt: '审核时如判定不对，在这里下拉选择正确类别；留空表示认同规则判定', error: '请从下拉列表中选择' },
    { sqref: 'AB2:AB' + Math.max(n, 2), list: GRADE_OPTIONS, title: '人工评级', prompt: '审核时如评级不对，在这里下拉选择正确评级；留空表示认同规则评级', error: '请从下拉列表中选择' },
    { sqref: 'AD2:AD' + Math.max(n, 2), list: ['近3天', '近7天', '近30天', '更早', '未知'], title: '时间分组', prompt: '按时间段筛选；也可以直接在「距今天数」列用数字筛选，如 ≤3 就是近三天', error: '请从下拉列表中选择' },
  ]);
  const sheets = [
    {
      name: masterName,
      headers: HEAD,
      rows: total.map((t) => t.row),
      widths: WIDTHS,
      wrapCols: WRAP,
      validations: baseValidations(last),
    },
  ];
  for (const cat of CATEGORIES) {
    const sub = total.filter((t) => t.c.code === cat.code);
    sheets.push({
      name: cat.name,
      headers: HEAD,
      rows: sub.map((t, i) => { const row = t.row.slice(); row[0] = i + 1; return row; }),
      widths: WIDTHS,
      wrapCols: WRAP,
      validations: baseValidations(sub.length + 1),
    });
  }
  const stat = CATEGORIES.map((cat) => {
    const v = cat.name;
    const n = sum.count[cat.code] || 0;
    return [
      v,
      cat.trait,
      n,
      total.length ? Number(((n / total.length) * 100).toFixed(1)) : 0,
      cat.reply,
      { f: '=' + countIf(masterName, 'C', v), v: n },
      { f: '=' + countIf(masterName, 'C', v) + '-' + countIfs(masterName, 'C', v, 'X') + '+' + countIf(masterName, 'X', v), v: n },
    ];
  });
  stat.push(['合计', '', total.length, 100, '', { f: '=SUM(F2:F' + (CATEGORIES.length + 1) + ')', v: total.length }, { f: '=SUM(G2:G' + (CATEGORIES.length + 1) + ')', v: total.length }]);
  stat.push(['低置信度待人工复核', '规则未命中强特征，建议人工确认', sum.low, total.length ? Number(((sum.low / total.length) * 100).toFixed(1)) : 0, '人工', '', '']);
  sheets.push({
    name: '分类统计',
    headers: ['类别', '类别特征', '规则判定条数', '占比(%)', '处理建议', '总表内该类别条数', '人工修正后条数'],
    rows: stat,
    widths: [26, 46, 12, 10, 14, 16, 16],
  });
  const gradeSum = summarizeGrades(total.map((t) => t.gr));
  const gstat = GRADES.map((g) => {
    const v = g.name;
    const n = gradeSum.count[g.code] || 0;
    return [v, g.desc, n, total.length ? Number(((n / total.length) * 100).toFixed(1)) : 0, g.action,
      { f: '=' + countIf(masterName, 'Y', v), v: n },
      { f: '=' + countIf(masterName, 'Y', v) + '-' + countIfs(masterName, 'Y', v, 'AB') + '+' + countIf(masterName, 'AB', v), v: n }];
  });
  gstat.push(['合计', '', total.length, 100, '', { f: '=SUM(F2:F' + (GRADES.length + 1) + ')', v: total.length }, { f: '=SUM(G2:G' + (GRADES.length + 1) + ')', v: total.length }]);
  gstat.push(['需跟进（S+A）', '评级 S 或 A 的条数，建议立即私信/优先回复', gradeSum.actionable, total.length ? Number(((gradeSum.actionable / total.length) * 100).toFixed(1)) : 0, '按 S 优先', '', '']);
  sheets.push({
    name: '线索评级统计',
    headers: ['评级', '评级含义', '规则判定条数', '占比(%)', '建议动作', '总表内该评级条数', '人工修正后条数'],
    rows: gstat,
    widths: [18, 46, 12, 10, 16, 16, 16],
  });
  return { sheets, sum, gradeSum, masterName };
}

if (args.selftest) {
  const csv = args.csv || args.master;
  if (!csv || !fs.existsSync(csv)) {
    console.error('自检需要 --csv <总评论.csv>');
    process.exit(1);
  }
  const all = readCsv(fs.readFileSync(csv, 'utf8'));
  const head = all[0] || [];
  const idx = headerIndex(head);
  const body = all.slice(1);
  const lv = idx['层级'] === undefined ? -1 : idx['层级'];
  const tcol = idx['评论时间(北京时间)'] === undefined ? -1 : idx['评论时间(北京时间)'];
  const tops = body.filter((r) => (lv === -1 ? true : Number(r[lv]) === 1));
  tops.sort((a, b) => (tcol === -1 ? 0 : String(b[tcol]).localeCompare(String(a[tcol]))));
  let ok = 0;
  const bad = [];
  tops.slice(0, GOLDEN.length).forEach((r, k) => {
    const c = classify(r[idx['评论内容']] || '');
    const want = GOLDEN[k];
    if (c.code === want) { ok += 1; return; }
    bad.push({ no: k + 1, want, got: c.code, rule: c.rule, ev: c.evidence, text: String(r[idx['评论内容']] || '').slice(0, 40) });
  });
  const pct = Number(((ok / GOLDEN.length) * 100).toFixed(1));
  log('自检: 一致 ' + ok + '/' + GOLDEN.length + ' (' + pct + '%)');
  for (const b of bad) log('  #' + b.no + ' [' + b.want + '->' + b.got + '] ' + b.rule + ' | ' + b.ev + ' | ' + b.text);
  printResult({ selftest: true, ok, total: GOLDEN.length, pct, mismatch: bad });
  process.exit(0);
}

const masterCsv = args.master;
if (!masterCsv || !fs.existsSync(masterCsv)) {
  console.error('用法: node bin/classify.mjs --master <总评论.csv> [--snapshot <快照.csv>]');
  process.exit(1);
}

const ws = workspaceRoot(args.out);
const folder = path.basename(masterCsv).replace(/-总评论\.csv$/, '');
const videoDir = args['video-dir'] ? path.resolve(args['video-dir']) : ensureDir(path.join(outRoot(ws), folder));

const all = readCsv(fs.readFileSync(masterCsv, 'utf8'));
const head = all[0] || [];
const masterData = all.slice(1);
const m = buildSheets(masterData, head, '全量');
const masterOut = path.join(videoDir, folder + '-总评论-分类.xlsx');
const masterWritten = safeWrite(masterOut, buildWorkbook(m.sheets));

// 机器可读的分类快照：插件 UI 直接读它展示结果，不去解析带公式的 xlsx。
// 与 xlsx 的「全量分类总表」同一份数据，内容一致。
const classifyStateDir = ensureDir(path.join(outRoot(ws), '_state', 'classify'));
const videoMeta = (() => {
  try {
    const stDir = path.join(outRoot(ws), '_state');
    for (const f of fs.readdirSync(stDir)) {
      if (!f.endsWith('.json')) continue;
      const st = JSON.parse(fs.readFileSync(path.join(stDir, f), 'utf8'));
      if (st && st.folder === folder) {
        return { awemeId: String(st.awemeId || ''), title: String(st.title || ''), author: String(st.author || ''), fetchedAt: String(st.fetchedAt || '') };
      }
    }
  } catch (e) { /* 标题读不到不影响出表 */ }
  return { awemeId: '', title: '', author: '', fetchedAt: '' };
})();
const classifyJson = path.join(classifyStateDir, folder + '.json');
const clsRows = m.sheets[0].rows.map((r) => ({
  no: r[0], level: r[1], code: r[2], name: r[3], conf: r[4], basis: r[5],
  nick: r[6], text: r[7], like: r[11], ip: r[13], dy: r[14], uid: r[15], sec: r[16],
  time: r[17], cid: r[22], grade: r[24], gradeName: r[25], action: r[26], days: r[28], group: r[29],
}));
writeJson(classifyJson, {
  folder,
  ...videoMeta,
  generatedAt: new Date().toISOString(),
  total: m.sum.total,
  count: m.sum.count,
  low: m.sum.low,
  gradeCount: m.gradeSum.count,
  actionable: m.gradeSum.actionable,
  masterXlsx: path.basename(masterWritten),
  rows: clsRows,
});

// 接入数据中台时：规则判定写入 comment_classification（按规则 profile 版本），并重建线索池（档案）。
const dh = await openDatahub(ws, args);
if (dh) {
  const version = 'rules-' + profileVersion();
  const nowIso = new Date().toISOString();
  if (videoMeta.awemeId) {
    const res = dh.dbm.tx(dh.db, () => {
      const r = dh.imp.ingestClassificationRows(dh.db, videoMeta.awemeId, clsRows, version, nowIso);
      const lp = dh.imp.rebuildLeadPool(dh.db, version, nowIso);
      dh.db.prepare("INSERT INTO meta (key, value) VALUES ('rules_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(version);
      dh.db.prepare('INSERT OR REPLACE INTO analysis_run (run_id, kind, version, created_at, note) VALUES (?,?,?,?,?)')
        .run('classify-' + videoMeta.awemeId + '-' + nowIso, 'rule', version, nowIso, '规则分类：' + r.rows + ' 条，未匹配 ' + r.unmatched);
      return { ...r, ...lp };
    });
    log('数据中台：分类写入', res.rows, '条（版本 ' + version + '），线索池重建 档案', res.profiles, '证据', res.evidence);
  } else {
    log('数据中台：分类快照里没有 awemeId，跳过入库');
  }
  dh.close();
}

let snapOut = null;
let snapTotal = 0;
if (args.snapshot && fs.existsSync(args.snapshot)) {
  const sAll = readCsv(fs.readFileSync(args.snapshot, 'utf8'));
  const s = buildSheets(sAll.slice(1), sAll[0] || [], '增量');
  const base = path.basename(args.snapshot).replace(/\.csv$/, '');
  snapOut = safeWrite(path.join(videoDir, base + '-分类.xlsx'), buildWorkbook(s.sheets));
  snapTotal = s.sum.total;
}

// 审核闸门（classify 点）：开关开着就导出待审清单，由会话内 agent 或人逐条判断。
// 审核是补课：起步细则样本太少、规则判不准，先把真实判断沉淀下来再反哺规则。
let reviewInfo = null;
const rcfg = loadReviewConfig();
if (pointEnabled(rcfg, 'classify')) {
  const idx2 = headerIndex(head);
  const byId2 = buildIndex(masterData, idx2);
  const items = [];
  masterData.forEach((r, k) => {
    const got = classifyWithContext(r[idx2['评论内容']] || '', r[idx2['评论ID']], byId2);
    items.push({
      i: k + 1,
      text: String(r[idx2['评论内容']] || '').slice(0, 140),
      got: got.c.code,
      gotName: got.c.name,
      conf: got.c.confidence,
      rule: got.c.rule,
      inherited: !!got.inherited,
      level: Number(r[idx2['层级']]) || 1,
      like: Number(r[idx2['点赞数']]) || 0,
    });
  });
  const rStamp = folder + '-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const q = buildQueue(path.join(outRoot(ws), '_state'), 'classify', rStamp, items, rcfg);
  reviewInfo = { mode: rcfg.classify.mode, queueFile: q.file, total: items.length, stamp: rStamp, folder };
  log('分类审核已开启（' + rcfg.classify.mode + '）：待审', items.length, '条 →', q.file);
  log('  结论写回后执行: node bin/review.mjs apply --point classify --stamp', rStamp);
}

log('分类完成:', path.basename(masterWritten));
log('A', m.sum.count.A, '| B', m.sum.count.B, '| C', m.sum.count.C, '| D', m.sum.count.D, '| E', m.sum.count.E, '| 低置信度', m.sum.low);
log('评级 S', m.gradeSum.count.S, '| A', m.gradeSum.count.A, '| B', m.gradeSum.count.B, '| C', m.gradeSum.count.C, '| X', m.gradeSum.count.X, '| 需跟进', m.gradeSum.actionable);
printResult({
  folder, videoDir,
  master: path.basename(masterWritten),
  masterPath: masterWritten,
  masterTotal: m.sum.total,
  count: m.sum.count,
  low: m.sum.low,
  gradeCount: m.gradeSum.count,
  actionable: m.gradeSum.actionable,
  snapshot: snapOut ? path.basename(snapOut) : null,
  snapshotTotal: snapTotal,
  review: reviewInfo,
});
