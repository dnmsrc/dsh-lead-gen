/**
 * dsh-lead-gen — 抖音获客助手（DSH 插件）
 *
 * 注册四个工具：两个纯本地（status / classify），两个驱动浏览器（fetch / batch）。
 * 抓取类工具是 bin/run.mjs 与 bin/batch.mjs 的薄包装，与命令行走同一条链路。
 */
import { statusTool, classifyTool, fetchTool, batchTool } from './tools.js';

export const name = 'dsh-lead-gen';
export const inject = ['tools'];

export function apply(ctx) {
  ctx.tools.register(statusTool());
  ctx.tools.register(classifyTool());
  ctx.tools.register(fetchTool());
  ctx.tools.register(batchTool());
}