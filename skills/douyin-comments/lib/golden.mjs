/**
 * golden.mjs — 回归金标（来自 profile.golden，不写死在代码里）
 *
 * profile.golden = {
 *   awemeId: '作品ID',
 *   labels: ['C','B',...],        // 分类金标，按评论时间倒序与 CSV 逐条对齐
 *   ratingCases: [{ text, age, level, expected, note }]  // 评级金标
 * }
 *
 * 约束：改 profile 里的词表后必须重跑两套自检，一致率不得低于 100%。
 */
import { loadProfile } from './profile.mjs';

const P = loadProfile();
const G = (P && P.golden) || {};

export const AWEME_ID = G.awemeId || '';
export const GOLDEN = Array.isArray(G.labels) ? G.labels : [];
export const RATING_CASES = Array.isArray(G.ratingCases) ? G.ratingCases : [];
