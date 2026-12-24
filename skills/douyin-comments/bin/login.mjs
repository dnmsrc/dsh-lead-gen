#!/usr/bin/env node
/**
 * login.mjs — 第 1 步：单独完成登录（扫码），保存登录态供后续所有视频复用
 * 用法: node bin/login.mjs [--out <工作区>] [--browser <exe>] [--login-timeout 300]
 */
import path from 'node:path';
import { parseArgs, workspaceRoot, outRoot, log, printResult, ensureDir } from '../lib/cli.mjs';
import { openSession, ensureLogin } from '../lib/flow.mjs';

const args = parseArgs(process.argv);
const ws = workspaceRoot(args.out);
const outDir = ensureDir(outRoot(ws));
const stateDir = ensureDir(path.join(outDir, '_state'));

let session = null;
try {
  const s = await openSession(args, stateDir);
  session = s.session;
  const { loggedIn } = await ensureLogin(session, args);
  printResult({
    loggedIn,
    stateDir,
    profile: path.join(stateDir, 'profile'),
    note: loggedIn ? '登录态已保存，后续视频抓取不会再弹窗' : '未登录',
  });
  if (!loggedIn) process.exitCode = 2;
} catch (e) {
  console.error('登录失败：' + String(e.message).slice(0, 300));
  process.exit(1);
} finally {
  if (session) await session.close();
}
