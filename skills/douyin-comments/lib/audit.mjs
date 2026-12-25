/**
 * audit.mjs — AI 二次审核
 *
 * 为什么需要：2026-12-25 人工复核发现，纯规则分类的误判率仍在 50% 以上。
 * 规则擅长「词表命中」，不擅长「这个人到底想不想转行」。
 * 这里把人工判断沉淀成 criteria + examples，交给模型做第二道闸。
 *
 * 迭代方式：复核结果回写 profiles/audit.json 的 examples，下一次调用自动带上，
 * 不改进代码、只改配置。这条链路为后续 UI1 设置页留好口子。
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_CFG = {
  provider: 'openai-compatible',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKeyEnv: 'DEEPSEEK_API_KEY',
  batchSize: 10,
  criteria: '',
  examples: [],
};

export function loadAuditConfig(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...DEFAULT_CFG, ...j };
  } catch (e) {
    return { ...DEFAULT_CFG };
  }
}

function apiKey(cfg) {
  return process.env[cfg.apiKeyEnv || ''] || process.env.OPENAI_API_KEY || '';
}

async function chat(cfg, messages, timeoutMs) {
  const key = apiKey(cfg);
  if (!key) throw new Error('缺少 API key：设置环境变量 ' + (cfg.apiKeyEnv || 'OPENAI_API_KEY'));
  const url = String(cfg.baseUrl).replace(/\/+$/, '') + '/chat/completions';
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: cfg.model, temperature: 0, messages }),
    signal: AbortSignal.timeout(timeoutMs || 90000),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error('LLM HTTP ' + r.status + ' ' + t.slice(0, 120));
  }
  const j = await r.json();
  return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
}

function buildPrompt(cfg, idea, batch) {
  const lines = batch.map((v, i) => (i + 1) + '. ' + v.desc + ' ｜话题: ' + (v.tags || []).join('/') + ' ｜评论数: ' + v.cmt + ' ｜作者: ' + v.author);
  const ex = (cfg.examples || []).slice(0, 12).map((e) => '- 示例' + (e.keep ? '【保留】' : '【排除】') + '：' + e.desc + '\n  理由：' + e.why).join('\n');
  return [
    '你是抖音获客系统的选品审核员。判断下面每个视频的评论区里，是否会坐着我们想找的人。',
    '',
    '【我们的想法】' + idea,
    '',
    '【判定标准】',
    cfg.criteria || '评论区的发言者是否属于我们描述的人群，并且在表达真实的困境或诉求。',
    '',
    ex ? '【人工判断过的示例】\n' + ex : '',
    '',
    '【待审核视频】',
    lines.join('\n'),
    '',
    '只输出 JSON 数组，不要解释。格式：[{"i": 序号, "keep": true/false, "score": 0-100, "why": "20 字以内理由"}]',
  ].filter(Boolean).join('\n');
}

function parseJson(text) {
  const m = String(text).match(/\[[\s\S]*\]/);
  if (!m) throw new Error('模型没有返回 JSON 数组');
  return JSON.parse(m[0]);
}

/**
 * 对视频候选做二次审核。
 * 返回 { ok, audited: 带 keep/score/why 的列表, skipped, err }
 * 未配置 key 时不抛错，返回 skipped=true，调用方按规则结果继续。
 */
export async function auditVideos(videos, idea, opts) {
  const o = opts || {};
  const cfg = o.config || DEFAULT_CFG;
  const onLog = o.onLog || (() => {});
  if (!apiKey(cfg)) return { ok: false, skipped: true, err: 'no-api-key', audited: videos.map((v) => ({ ...v, aiKeep: null })) };
  const size = cfg.batchSize || 10;
  const out = [];
  for (let i = 0; i < videos.length; i += size) {
    const batch = videos.slice(i, i + size);
    try {
      const text = await chat(cfg, [{ role: 'user', content: buildPrompt(cfg, idea, batch) }]);
      const arr = parseJson(text);
      for (const it of arr) {
        const idx = Number(it.i) - 1;
        if (idx < 0 || idx >= batch.length) continue;
        batch[idx].aiKeep = !!it.keep;
        batch[idx].aiScore = Number(it.score) || 0;
        batch[idx].aiWhy = String(it.why || '').slice(0, 60);
      }
      onLog('AI 审核', Math.min(i + size, videos.length), '/', videos.length);
    } catch (e) {
      onLog('AI 审核失败（该批按规则结果继续）:', String(e.message).slice(0, 80));
      for (const v of batch) if (v.aiKeep === undefined) v.aiKeep = null;
    }
    out.push(...batch);
  }
  const audited = out.filter((v) => v.aiKeep !== null && v.aiKeep !== undefined).length;
  return { ok: true, audited: out, count: audited };
}