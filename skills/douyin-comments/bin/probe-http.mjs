#!/usr/bin/env node
/** probe-http.mjs — 临时探针：能否用 Node 侧 fetch + 浏览器 cookie 直接调评论接口 */
import path from 'node:path';
import { parseArgs, workspaceRoot, outRoot, ensureDir, log } from '../lib/cli.mjs';
import { openSession, gotoNote } from '../lib/flow.mjs';
import { resolveAwemeId, NOTE_URL, UA } from '../lib/douyin.mjs';

const args = parseArgs(process.argv);
const awemeId = await resolveAwemeId(args.url || args._[0]);
const ws = workspaceRoot(args.out);
const outDir = ensureDir(outRoot(ws));
const stateDir = ensureDir(path.join(outDir, '_state'));
const { session } = await openSession(args, stateDir);
try {
  const { cdp } = await session.open('https://www.douyin.com/');
  await new Promise((r) => setTimeout(r, 3000));
  const ck = await cdp.send('Network.getCookies', { urls: ['https://www.douyin.com/'] });
  const cookie = (ck.cookies || []).map((c) => c.name + '=' + c.value).join('; ');
  log('cookie 条数:', (ck.cookies || []).length);
  const url = 'https://www.douyin.com/aweme/v1/web/comment/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&aweme_id=' + awemeId + '&item_type=0&count=20&cursor=0';
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Cookie': cookie, 'Referer': 'https://www.douyin.com/note/' + awemeId, 'Accept': 'application/json' }, signal: AbortSignal.timeout(15000) });
    const txt = await r.text();
    let o = null; try { o = JSON.parse(txt); } catch (e) {}
    log('HTTP', r.status, '| 耗时', Date.now() - t0, 'ms | 前 200 字:', txt.slice(0, 200).replace(/\n/g, ' '));
    if (o) log('status_code:', o.status_code, '| comments:', (o.comments || []).length, '| total:', o.total, '| has_more:', o.has_more);
  } catch (e) {
    log('请求失败:', String(e).slice(0, 200));
  }
} finally { await session.close(); }
