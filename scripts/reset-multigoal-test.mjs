/**
 * reset-multigoal-test.mjs — 多目标并行测试前的「清空往期测试数据 + 写入本次两个目标」。
 *
 * 清空范围（只清运行产物，不动规则 / 话术 / 账号登录态）：
 *   - <工作区>/产出 整个目录
 *   - 当前会话的 leads/leads.json、flow/state.json（重置为默认）
 * 写入：
 *   - 本次目标 g1 = 找到土木行业有转行想法的人
 *   - 本次目标 g2 = 找到电气行业想要转行的人
 *
 * 用法：node scripts/reset-multigoal-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../lib/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SID = process.env.DSH_SESSION_ID || 'session-ed095f83-9983-4182-b519-34b558b54255';

const GOALS = [
  { id: 'g1', text: '找到土木行业有转行想法的人' },
  { id: 'g2', text: '找到电气行业想要转行的人' },
];

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

// 只清当前会话自己的产出（不再动工作区级共享目录）
const outDir = S.outRoot(ROOT, SID);
const existed = fs.existsSync(outDir);
rmrf(outDir);
fs.mkdirSync(outDir, { recursive: true });
console.log('[reset] 清空产出:', outDir, existed ? '(已删除并重建)' : '(原本不存在，已新建)');

// 会话：重置 leads / flow，目标换成这两个
const sdir = S.sessionDir(ROOT, SID);
rmrf(path.join(sdir, 'leads'));
fs.mkdirSync(path.join(sdir, 'leads'), { recursive: true });
rmrf(path.join(sdir, 'flow'));
fs.mkdirSync(path.join(sdir, 'flow'), { recursive: true });
console.log('[reset] 清空会话 leads / flow:', sdir);

S.writeGoals(ROOT, SID, GOALS.map((g) => ({ ...g, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })));
console.log('[reset] 写入目标:', JSON.stringify(S.readGoals(ROOT, SID).map((g) => ({ id: g.id, text: g.text }))));
