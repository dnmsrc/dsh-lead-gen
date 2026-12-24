#!/usr/bin/env node
/**
 * selfcheck.mjs — 发布前最小结构自检
 * 只检查「文件在不在、关键字段有没有」，不启动 dsh。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };

console.log('[selfcheck] 目录: ' + ROOT);

for (const f of ['package.json', 'cordis.patch.yml', 'README.md', 'README.en.md', 'LICENSE', 'CHANGELOG.md', 'lib/index.js', 'lib/tools.js', 'lib/skill-install.js']) {
  fs.existsSync(path.join(ROOT, f)) ? ok(f) : bad('缺少 ' + f);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
pkg.type === 'module' ? ok('type=module') : bad('package.json 缺少 type=module');
pkg.main === './lib/index.js' ? ok('main 指向入口') : bad('main 应为 ./lib/index.js');
pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch === './cordis.patch.yml' ? ok('dsh.bundle.patch') : bad('缺少 dsh.bundle.patch');
pkg.engines && pkg.engines.dsh ? ok('engines.dsh=' + pkg.engines.dsh) : bad('缺少 engines.dsh');
Array.isArray(pkg.files) && pkg.files.includes('cordis.patch.yml') ? ok('files 含挂载层') : bad('files 未包含 cordis.patch.yml');

fs.existsSync(path.join(ROOT, 'skills/douyin-comments/profiles/example.json')) ? ok('skills/douyin-comments/profiles/example.json') : bad('缺少 example profile');

// 插件注册的工具必须齐全：只有 status/classify 说明抓取能力没接上
const toolsSrc = fs.readFileSync(path.join(ROOT, 'lib/tools.js'), 'utf8');
for (const n of ['lead_gen_status', 'lead_gen_classify', 'lead_gen_fetch', 'lead_gen_batch']) {
  toolsSrc.includes("'" + n + "'") ? ok('注册工具 ' + n) : bad('lib/tools.js 缺少工具 ' + n);
}
fs.existsSync(path.join(ROOT, 'scripts/selftest-tools.mjs')) ? ok('scripts/selftest-tools.mjs') : bad('缺少 scripts/selftest-tools.mjs');
fs.existsSync(path.join(ROOT, 'scripts/selftest-skill.mjs')) ? ok('scripts/selftest-skill.mjs') : bad('缺少 scripts/selftest-skill.mjs');
const idxSrc = fs.readFileSync(path.join(ROOT, 'lib/index.js'), 'utf8');
idxSrc.includes('ensureSkillInstalled') ? ok('apply 会同步技能') : bad('lib/index.js 未调用 ensureSkillInstalled');

console.log(fails.length ? '\n[selfcheck] 失败 ' + fails.length + ' 项' : '\n[selfcheck] 全部通过');
process.exitCode = fails.length ? 1 : 0;
