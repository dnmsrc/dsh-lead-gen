#!/usr/bin/env node
/**
 * selftest-login.mjs — 登录态自检
 *
 * 为什么单独一个脚本：登录态丢失是这套系统最容易踩的坑（见 CHANGELOG 2026-12-25）。
 * 它必须能在新进程里独立跑，否则会被 ESM 模块缓存掩盖真实的 profile 路径。
 * 输出 profile 路径、是否有 sessionid、搜索接口是否放行。
 */
import { parseArgs, profileDir, ensureDir, printResult } from '../lib/cli.mjs';
import { openSession } from '../lib/flow.mjs';
import { isLoggedIn, pageGet } from '../lib/douyin.mjs';

const args = parseArgs(process.argv);
const stateDir = ensureDir(args.state || '产出/_state');
const sess = (await openSession({ headless: args.headful !== true }, stateDir)).session;
const out = { profileDir: profileDir() };
try {
  const { cdp } = await sess.open('about:blank');
  await cdp.send('Network.enable');
  await cdp.send('Page.navigate', { url: 'https://www.douyin.com/' }, 30000);
  await new Promise((r) => setTimeout(r, 6000));
  out.homeTitle = await cdp.eval('document.title', 15000);
  out.loggedIn = await isLoggedIn(cdp);
  const kw = encodeURIComponent(args.kw || '土木转行');
  const u = 'https://www.douyin.com/aweme/v1/web/general/search/single/?device_platform=webapp&aid=6383&channel=channel_pc_web&search_channel=aweme_general&enable_history=1&keyword=' + kw + '&search_source=normal_search&query_correct_type=1&is_filter_search=0&from_group_id=&offset=0&count=10&need_filter_settings=1&list_type=single';
  try {
    const j = await pageGet(cdp, u, { retries: 0, timeoutMs: 15000 });
    out.search = { status_code: j.status_code, dataLen: (j.data || []).length };
    const f = (j.data || [])[0];
    if (f && f.aweme_info) {
      const a = f.aweme_info;
      out.firstVideo = { desc: String(a.desc || '').slice(0, 50), cmt: a.statistics && a.statistics.comment_count, digg: a.statistics && a.statistics.digg_count, id: a.aweme_id };
    }
  } catch (e) { out.search = { err: String(e.message).slice(0, 120) }; }
} finally { await sess.close(); }
printResult(out);