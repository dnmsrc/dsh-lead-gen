#!/usr/bin/env node
/**
 * selftest-video-review.mjs — 「视频筛选」人工审核的逻辑自测（不启动 dsh、不碰真实产出）。
 *
 * 覆盖：
 *   1. decide：默认通过；标记不通过必须写理由；只写 human.json，不直接让闸门通过
 *   2. approve：最新一批全部下结论（未标记不通过的按默认通过），写 applied.json / urls.txt，闸门通过
 *   3. 通过审核后再改某一条：applied / urls.txt 同步刷新
 *   4. readGate：只看最新一批（旧批次不卡闸门）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decide, approve, readDecisions, latestStamps } from '../lib/video-review.js';
import { readGate } from '../lib/flow-status.js';

const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-video-review-'));

try {
  const dir = path.join(tmp, '产出', '_state', 'reviews', 'fn1');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = '20261229120000.g1';
  const items = [
    { i: 1, id: 'a', desc: '甲', url: 'https://www.douyin.com/video/a' },
    { i: 2, id: 'b', desc: '乙', url: 'https://www.douyin.com/video/b' },
    { i: 3, id: 'c', desc: '丙', url: 'https://www.douyin.com/video/c' },
  ];
  fs.writeFileSync(path.join(dir, stamp + '.queue.json'), JSON.stringify({ point: 'fn1', stamp, total: 3, items }));
  // 旧批次：不应再卡住闸门
  fs.writeFileSync(path.join(dir, '20261228120000.g1.queue.json'), JSON.stringify({ point: 'fn1', stamp: '20261228120000.g1', total: 1, items: [{ i: 1, url: 'u0' }] }));

  latestStamps(tmp).length === 1 && latestStamps(tmp)[0] === stamp ? ok('latestStamps 只取最新一批') : bad('latestStamps 选错：' + JSON.stringify(latestStamps(tmp)));

  // 1. 逐条审核
  decide(tmp, { stamp, i: 1, keep: true });
  readDecisions(tmp, stamp)['1'].keep === true ? ok('通过：记录 keep=true') : bad('通过结论没写进去');
  !fs.existsSync(path.join(dir, stamp + '.applied.json')) ? ok('只点一条「通过」不会让闸门通过') : bad('逐条审核直接写了 applied.json');
  let threw = '';
  try { decide(tmp, { stamp, i: 2, keep: false, why: '  ' }); } catch (e) { threw = String(e.message || e); }
  /理由/.test(threw) ? ok('不通过必须填写理由：' + threw) : bad('不通过没写理由也放过了');
  decide(tmp, { stamp, i: 2, keep: false, why: '评论区没有目标人群' });
  readDecisions(tmp, stamp)['2'].why === '评论区没有目标人群' ? ok('不通过：记录 keep=false + 理由') : bad('不通过理由没写进去');
  threw = '';
  try { decide(tmp, { stamp, i: 99, keep: true }); } catch (e) { threw = String(e.message || e); }
  /不存在/.test(threw) ? ok('不存在的序号被拒绝') : bad('不存在的序号没被拒绝');

  // 2. 整批通过审核
  const gateBefore = readGate(tmp, 'fn1');
  gateBefore && gateBefore.passed === false && gateBefore.total === 3 ? ok('通过审核前：闸门待审 3 条（旧批次不计入）') : bad('闸门初始状态不对：' + JSON.stringify(gateBefore));
  const r = approve(tmp);
  r.stamps.length === 1 && r.stamps[0].stats.kept === 2 && r.stamps[0].stats.dropped === 1
    ? ok('通过审核：未标记的默认通过（2 通过 / 1 不通过）') : bad('通过审核统计不对：' + JSON.stringify(r.stamps[0] && r.stamps[0].stats));
  const gateAfter = readGate(tmp, 'fn1');
  gateAfter && gateAfter.passed === true && gateAfter.total === 3 && gateAfter.reviewed === 3 ? ok('通过审核后：闸门通过（3/3）') : bad('闸门没通过：' + JSON.stringify(gateAfter));
  const urls = fs.readFileSync(path.join(dir, stamp + '.urls.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  urls.length === 2 && urls.indexOf('https://www.douyin.com/video/b') < 0 ? ok('urls.txt 只留通过的链接（不通过的被剔除）') : bad('urls.txt 不对：' + JSON.stringify(urls));
  const applied = JSON.parse(fs.readFileSync(path.join(dir, stamp + '.applied.json'), 'utf8'));
  applied.reviewedBy === 'user' && applied.dropped.length === 1 && applied.dropped[0].why === '评论区没有目标人群'
    ? ok('applied.json：reviewedBy=user，不通过条目带理由') : bad('applied.json 内容不对');

  // 3. 通过审核后再改一条：applied / urls 同步刷新
  decide(tmp, { stamp, i: 3, keep: false, why: '重复内容' });
  const urls2 = fs.readFileSync(path.join(dir, stamp + '.urls.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  urls2.length === 1 && urls2[0] === 'https://www.douyin.com/video/a' ? ok('通过审核后再改：urls.txt 同步刷新') : bad('再改一条后 urls.txt 没同步：' + JSON.stringify(urls2));
  const applied2 = JSON.parse(fs.readFileSync(path.join(dir, stamp + '.applied.json'), 'utf8'));
  applied2.stats.dropped === 2 ? ok('通过审核后再改：applied.json 同步刷新') : bad('再改一条后 applied.json 没同步');
  // 改成通过 → 回到默认通过
  decide(tmp, { stamp, i: 2, keep: true });
  JSON.parse(fs.readFileSync(path.join(dir, stamp + '.applied.json'), 'utf8')).stats.kept === 2 ? ok('改回通过：applied.json 同步恢复') : bad('改回通过后 applied.json 没恢复');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-video-review] 失败 ' + fails.length + ' 项' : '\n[selftest-video-review] 全部通过');
process.exitCode = fails.length ? 1 : 0;
