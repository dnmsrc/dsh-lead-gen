/**
 * dsh-lead-gen — 抖音获客助手（DSH 插件）
 *
 * 当前版本只注册纯本地工具：规则配置查看与评论分类评级。
 * 抓取、批量、自动回复在后续版本接入。
 */
import { statusTool, classifyTool } from './tools.js';

export const name = 'dsh-lead-gen';
export const inject = ['tools'];

export function apply(ctx) {
  ctx.tools.register(statusTool());
  ctx.tools.register(classifyTool());
}
