#!/usr/bin/env node
import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const SKILL = path.join(process.env.USERPROFILE, '.agents', 'skills', 'douyin-comments');
const { findBrowser } = await import(pathToFileURL(path.join(SKILL, 'lib', 'env.mjs')).href);
const { BrowserSession } = await import(pathToFileURL(path.join(SKILL, 'lib', 'session.mjs')).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await findBrowser();
const guestDir = path.join(os.tmpdir(), 'dsh-unbox-guest');
const sess = new BrowserSession({ exe: browser.path, profileDir: guestDir, stateDir: guestDir + '-state', headful: false });
await sess.start();
const { cdp } = await sess.open('https://www.douyin.com/user/MS4wLjABAAAA2CHZ5uASWBxJvWt7U_iygPahjkn77uTmqkhEUkzNLqU9QqYxqIqC92ilwQwcFepa');
await sleep(5000);
const out = await cdp.eval(`(async () => {
  const r = await fetch('/aweme/v1/web/aweme/post/?device_platform=webapp&aid=6383&sec_user_id=MS4wLjABAAAA2CHZ5uASWBxJvWt7U_iygPahjkn77uTmqkhEUkzNLqU9QqYxqIqC92ilwQwcFepa&count=20&anchor_brief=0&elapsed_slot=0&cp=AA0tBqAHgEMUlw%3D%3D&search_id=&search_keyword=&pkatherine=0', { credentials: 'include' });
  const j = await r.json();
  const list = (j.aweme_list || []).map((a) => ({ id: a.aweme_id, desc: String(a.desc || '').slice(0, 40), dur: (a.video || {}).duration, play: (((a.video || {}).play_addr || {}).url_list || [])[0] || null, uri: ((a.video || {}).play_addr || {}).uri }));
  return JSON.stringify(list.slice(0, 6));
})()`, 25000).catch((e) => 'ERR ' + String(e.message).slice(0, 120));
console.log(String(out).slice(0, 2200));