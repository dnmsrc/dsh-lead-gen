#!/usr/bin/env node
/**
 * selftest-skill.mjs — 技能自动同步自检（只用临时目录，不碰真实技能目录）
 *
 * 验收覆盖：
 *   1. 目标不存在 → 自动复制整套技能
 *   2. 内容一致 → 跳过，不做多余 IO
 *   3. 内容被改过 → 先备份再覆盖，覆盖后状态为最新
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureSkillInstalled, skillStatus, SRC_DIR } from '../lib/skill-install.js';

const fails = [];
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { fails.push(m); console.log('  FAIL ' + m); };
const check = (cond, m) => (cond ? ok(m) : bad(m));

console.log('[selftest-skill] 技能自动同步自检');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leadgen-skill-'));
try {
  const r1 = ensureSkillInstalled({ destRoot: tmp, srcDir: SRC_DIR });
  check(r1.changed === true, '目标不存在时执行安装');
  check(fs.existsSync(path.join(tmp, 'douyin-comments', 'SKILL.md')), '安装后 SKILL.md 就位');
  check(fs.existsSync(path.join(tmp, 'douyin-comments', 'bin', 'run.mjs')), '安装后 bin/run.mjs 就位');
  check(!fs.existsSync(path.join(tmp, 'douyin-comments', '.runtime')), '不复制登录态目录 .runtime');

  const r2 = ensureSkillInstalled({ destRoot: tmp, srcDir: SRC_DIR });
  check(r2.changed === false && r2.copied === 0, '内容一致时跳过，不重复复制');

  const target = path.join(tmp, 'douyin-comments', 'SKILL.md');
  fs.writeFileSync(target, '# 被改过的旧版本', 'utf8');
  const r3 = ensureSkillInstalled({ destRoot: tmp, srcDir: SRC_DIR });
  check(r3.changed === true, '内容不一致时重新同步');
  check(!!r3.backup && fs.existsSync(r3.backup), '同步前备份旧目录');
  check(skillStatus({ destRoot: tmp, srcDir: SRC_DIR }).upToDate === true, '同步后状态为最新');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails.length ? '\n[selftest-skill] 失败 ' + fails.length + ' 项' : '\n[selftest-skill] 全部通过');
process.exitCode = fails.length ? 1 : 0;