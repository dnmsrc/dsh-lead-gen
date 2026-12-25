/**
 * dsh-lead-gen — 抖音获客助手（DSH 插件）
 *
 * 注册四个工具：两个纯本地（status / classify），两个驱动浏览器（fetch / batch）。
 * 抓取类工具是 bin/run.mjs 与 bin/batch.mjs 的薄包装，与命令行走同一条链路。
 */
import { statusTool, classifyTool, fetchTool, batchTool } from './tools.js';
import { ensureSkillInstalled, adoptRuntime } from './skill-install.js';

export const name = 'dsh-lead-gen';
export const inject = ['tools'];

export function apply(ctx) {
  ctx.tools.register(statusTool());
  ctx.tools.register(classifyTool());
  ctx.tools.register(fetchTool());
  ctx.tools.register(batchTool());

  // 插件装了不等于技能装了：把技能同步到 ~/.agents/skills，失败不影响工具加载
  // 先把历史上被搬进 .bak-xxx 的登录态收养回来，再同步技能
  try { adoptRuntime(); ensureSkillInstalled(); } catch (e) { /* 技能只影响触发提示，不阻塞插件 */ }
}