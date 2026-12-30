/**
 * dsh-lead-gen — 抖音获客助手（DSH 插件）
 *
 * 注册六个工具：纯本地（status / classify / goals）与驱动浏览器（fetch / batch / find）。
 * 抓取类工具是 bin/run.mjs 与 bin/batch.mjs 的薄包装，与命令行走同一条链路。
 */
import { statusTool, classifyTool, fetchTool, batchTool, goalsTool, findTool, reviewFeedbackTool } from './tools.js';
import { ensureSkillInstalled, adoptRuntime } from './skill-install.js';
import { createApi } from './api.js';

export const name = 'dsh-lead-gen';
export const inject = ['tools', 'webServer'];

export function apply(ctx) {
  ctx.tools.register(statusTool());
  ctx.tools.register(classifyTool());
  ctx.tools.register(fetchTool());
  ctx.tools.register(batchTool());
  ctx.tools.register(goalsTool());
  ctx.tools.register(findTool());
  ctx.tools.register(reviewFeedbackTool());

  // 获客标签页的数据通道：/api/leadgen/*。webServer 没加载时跳过，不阻塞工具注册
  try {
    const disposals = createApi(ctx).map((route) => ctx.webServer.register(route));
    ctx.effect(() => () => {
      for (const dispose of disposals) {
        try { if (typeof dispose === 'function') dispose(); } catch (e) { /* 卸载失败不影响主流程 */ }
      }
    });
  } catch (e) {
    console.error('[dsh-lead-gen] 数据 API 注册失败：' + (e && e.message ? e.message : e));
  }

  // 插件装了不等于技能装了：把技能同步到 ~/.agents/skills，失败不影响工具加载
  // 先把历史上被搬进 .bak-xxx 的登录态收养回来，再同步技能
  try { adoptRuntime(); ensureSkillInstalled(); } catch (e) { /* 技能只影响触发提示，不阻塞插件 */ }
}
