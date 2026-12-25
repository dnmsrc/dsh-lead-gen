#!/usr/bin/env node
import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const SKILL = path.join(process.env.USERPROFILE, '.agents', 'skills', 'douyin-comments');
const { findBrowser } = await import(pathToFileURL(path.join(SKILL, 'lib', 'env.mjs')).href);
const { BrowserSession } = await import(pathToFileURL(path.join(SKILL, 'lib', 'session.mjs')).href);
const browser = await findBrowser();
console.log('CHROME=' + browser.path);
const guestDir = path.join(os.tmpdir(), 'dsh-unbox-view');
const sess = new BrowserSession({ exe: browser.path, profileDir: guestDir, stateDir: guestDir + '-state', headful: true });
await sess.start();
const target = process.argv[2] || 'card1.png';
const { cdp } = await sess.open('file:///D:/\u5de5\u4f5c/\u56db\u5ddd\u7701\u4eba\u624d\u7814\u7a76\u534f\u4f1a\u5510\u8001\u5e08\u9879\u76ee/ai\u83b7\u5ba2\u529f\u80fd\u7814\u53d1/\u4ea7\u51fa/images/teacher-cards/' + target);
await new Promise((r) => setTimeout(r, 4000));
console.log('READY ' + target);
setInterval(() => {}, 10000);