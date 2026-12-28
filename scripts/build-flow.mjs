#!/usr/bin/env node
/**
 * build-flow.mjs — 把 docs/diagrams/用户流程节点图.html 抽成可内联的 SVG 资产。
 *
 * 为什么不手写流程图：那张图是 archify 生成的，样式、配色、泳道、连线路由
 * 全在它自己的 CSS 里。手抄一份等于同一份内容维护两处，主题和布局必然漂移。
 * 这里直接调 archify 的 svg-bake 导出函数，抽出规范 <svg> + 作用域化的 CSS +
 * 深浅两套主题变量，产出一个能塞进 React 的独立 SVG 文件。
 *
 * 产出：lib/flow-diagram.svg（生成物，勿手改）
 * 源：docs/diagrams/用户流程节点图.html
 *
 * 用法：node scripts/build-flow.mjs [--archify <archify skill 目录>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'docs', 'diagrams', '用户流程节点图.html');
const OUT = path.join(ROOT, 'lib', 'flow-diagram.svg');
const SCOPE = 'lgd-flow'; // 外层包裹 class：所有选择器都收进这个作用域，避免污染页面其他 SVG

function archifySkillDir() {
  const i = process.argv.indexOf('--archify');
  if (i > 0 && process.argv[i + 1]) return process.argv[i + 1];
  const env = process.env.ARCHIFY_SKILL;
  if (env) return env;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const cands = [
    path.join(home, '.dsh', 'profiles', 'desktop', 'node_modules', '@tt-a1i', 'archify-dsh', 'skills', 'archify'),
    path.join(home, '.dsh', 'profiles', 'desktop', 'node_modules', '@tt-a1i', 'archify', 'skills', 'archify'),
  ];
  for (const c of cands) {
    if (fs.existsSync(path.join(c, 'renderers', 'shared', 'svg-bake.mjs'))) return c;
  }
  throw new Error('找不到 archify 技能目录，请用 --archify <dir> 或设置 ARCHIFY_SKILL');
}

/** 把一条选择器收进作用域：svg → .scope svg，其余一律前置 .scope */
function scopeSelector(sel) {
  const s = sel.trim();
  if (!s) return s;
  if (s === 'svg' || s.startsWith('svg[') || s.startsWith('svg ') || s.startsWith('svg.') || s.startsWith('svg:')) {
    return '.' + SCOPE + ' ' + s;
  }
  if (s === 'svg *') return '.' + SCOPE + ' svg *';
  return '.' + SCOPE + ' ' + s;
}

/** 逐条重写选择器（逗号分组逐个加作用域），不动声明体 */
function scopeCss(css) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open === -1) break;
    const close = css.indexOf('}', open);
    if (close === -1) break;
    const sel = css.slice(i, open).trim();
    const body = css.slice(open + 1, close);
    if (!sel) { i = close + 1; continue; }
    const scoped = sel.split(',').map(scopeSelector).filter(Boolean).join(', ');
    out.push(scoped + ' { ' + body.trim() + ' }');
    i = close + 1;
  }
  return out.join('\n');
}

function splitRootTag(svg) {
  const end = svg.indexOf('>');
  const openTag = svg.slice(0, end + 1);
  const attrs = new Map();
  for (const m of openTag.slice(4, -1).matchAll(/([^\s=]+)="([^"]*)"/g)) attrs.set(m[1], m[2]);
  return { openTag, attrs, body: svg.slice(end + 1, svg.length - '</svg>'.length) };
}

const varsBlock = (vars, scopeSel) =>
  scopeSel + '{' + [...vars].map(([k, v]) => k + ':' + v + ';').join(' ') + '}';

async function main() {
  if (!fs.existsSync(SRC)) throw new Error('缺少源文件：' + SRC);
  const skill = archifySkillDir();
  const bake = await import(pathToFileURL(path.join(skill, 'renderers', 'shared', 'svg-bake.mjs')).href);
  const html = fs.readFileSync(SRC, 'utf8');
  const canonical = bake.extractCanonicalSvg(html);
  const styles = bake.loadViewerStyles();
  const preset = bake.authoredPreset(canonical) || 'classic';
  const { openTag, attrs, body } = splitRootTag(canonical);

  const light = bake.resolveThemeVariables(styles.rules, { theme: 'light', preset });
  const dark = bake.resolveThemeVariables(styles.rules, { theme: 'dark', preset });
  // 深色缺项用浅色补，避免某个 var() 在深色下变空值
  for (const [k, v] of light) if (!dark.has(k)) dark.set(k, v);

  // switchable=true：声明体保持 var(...) 原样，主题靠根节点 data-theme 切
  const rules = bake.collectSvgRules(styles.rules, { theme: 'light', preset, variables: light, switchable: true });
  const css = scopeCss(rules.join('\n'));

  const viewBox = attrs.get('viewBox') || '0 0 1174 652';
  const vb = viewBox.trim().split(/\s+/).map(Number);
  const bgW = Number.isFinite(vb[2]) ? vb[2] : 1174;
  const bgH = Number.isFinite(vb[3]) ? vb[3] : 652;

  const root = [
    'viewBox="' + viewBox + '"',
    'xmlns="http://www.w3.org/2000/svg"',
    'role="img"',
    'lang="zh-CN"',
    'aria-labelledby="' + (attrs.get('aria-labelledby') || 'archify-diagram-title') + '"',
    'data-preset="' + preset + '"',
    'data-node-ui=""',
    'data-flow-source="docs/diagrams/用户流程节点图.html"',
    'data-theme="light"',
    'preserveAspectRatio="xMidYMid meet"',
  ].join(' ');

  // 颜色语义：实体/角色蓝，程序步骤与产物按状态染色。色值与规则只在这里定义一次，
  // 页面只负责给节点挂 data-state、给连线挂 data-flow。
  const S = '.' + SCOPE + ' svg ';
  const SVG_ROOT = '.' + SCOPE + ' svg';
  const statusCss = [
    '/* 状态层：浅色 */',
    S + '{',
    '  --st-entity-fill:#dbeafe; --st-entity-stroke:#2563eb;',
    '  --st-idle-fill:#f1f5f9; --st-idle-stroke:#94a3b8;',
    '  --st-done-fill:#dcfce7; --st-done-stroke:#16a34a;',
    '  --st-pending-fill:#fef3c7; --st-pending-stroke:#d97706;',
    '  --st-running-fill:#ffedd5; --st-running-stroke:#ea580c;',
    '  --st-error-fill:#fee2e2; --st-error-stroke:#dc2626;',
    '}',
    '/* 状态层：深色 */',
    SVG_ROOT + '[data-theme="dark"] {',
    '  --st-entity-fill:rgba(37,99,235,.26); --st-entity-stroke:#60a5fa;',
    '  --st-idle-fill:rgba(148,163,184,.12); --st-idle-stroke:#64748b;',
    '  --st-done-fill:rgba(22,163,74,.24); --st-done-stroke:#4ade80;',
    '  --st-pending-fill:rgba(217,119,6,.26); --st-pending-stroke:#fbbf24;',
    '  --st-running-fill:rgba(234,88,12,.30); --st-running-stroke:#fb923c;',
    '  --st-error-fill:rgba(220,38,38,.28); --st-error-stroke:#f87171;',
    '}',
    '/* 状态 → 颜色 */',
    S + '[data-node-id] { --node-fill:var(--st-idle-fill); --node-stroke:var(--st-idle-stroke); }',
    S + '[data-node-id][data-state="entity"] { --node-fill:var(--st-entity-fill); --node-stroke:var(--st-entity-stroke); }',
    S + '[data-node-id][data-state="done"] { --node-fill:var(--st-done-fill); --node-stroke:var(--st-done-stroke); }',
    S + '[data-node-id][data-state="pending"] { --node-fill:var(--st-pending-fill); --node-stroke:var(--st-pending-stroke); }',
    S + '[data-node-id][data-state="running"] { --node-fill:var(--st-running-fill); --node-stroke:var(--st-running-stroke); }',
    S + '[data-node-id][data-state="error"] { --node-fill:var(--st-error-fill); --node-stroke:var(--st-error-stroke); }',
    S + '[data-node-id] > rect:not(.c-mask) { fill:var(--node-fill); stroke:var(--node-stroke); }',
    S + '[data-node-id] .semantic-sigil { color:var(--node-stroke); }',
    '/* 卡片闪烁：进行中最急，待审批慢一档 */',
    S + '[data-node-id][data-state="running"] > rect:not(.c-mask) { animation:lgdBlink 1.3s ease-in-out infinite; }',
    S + '[data-node-id][data-state="pending"] > rect:not(.c-mask) { animation:lgdBlink 2.1s ease-in-out infinite; }',
    S + '[data-node-id][data-state="error"] > rect:not(.c-mask) { animation:lgdBlink 1.8s ease-in-out infinite; }',
    '@keyframes lgdBlink { 0%,100% { opacity:1 } 50% { opacity:.42 } }',
    '/* 箭头流动：虚线沿方向跑，按状态换色 */',
    S + 'path[data-edge-from] { stroke-dasharray:7 6; animation:lgdDash 2.2s linear infinite; }',
    S + 'path[data-edge-from][data-flow="done"] { stroke:var(--st-done-stroke); animation-duration:1.4s; }',
    S + 'path[data-edge-from][data-flow="running"] { stroke:var(--st-running-stroke); animation-duration:.9s; }',
    S + 'path[data-edge-from][data-flow="pending"] { stroke:var(--st-pending-stroke); animation-duration:1.8s; }',
    S + 'path[data-edge-from][data-flow="error"] { stroke:var(--st-error-stroke); }',
    '@keyframes lgdDash { to { stroke-dashoffset:-26 } }',
    '@media (prefers-reduced-motion:reduce) {',
    '  ' + S + 'path[data-edge-from], ' + S + '[data-node-id] > rect:not(.c-mask) { animation:none }',
    '}',
  ].join('\n');

  // 角色与实体（你、AI 助手）恒为蓝色；动作 / 输入 / 输出 / 审批节点初始为"还没经过"的灰。
  const ENTITY_IDS = new Set(['you', 'agent']);
  // 节点卡片原本按技术类别上色（c-frontend / c-database …），archify 还有一套深色专属的
  // 类别配色规则，特异度比状态层高。这里把节点 rect 的类别类名统一改成 c-node，
  // 让颜色只由状态层决定，避免深浅主题下出现两套语义打架。
  const withState = (markup) => markup
    .replace(/class="c-(frontend|backend|database|cloud|security|messagebus|external)"/g, 'class="c-node"')
    .replace(
      /(<g id="node-([A-Za-z0-9_-]+)" data-node-id="[A-Za-z0-9_-]+"[^>]*?)(>)/g,
      (all, head, id, gt) => head + ' data-state="' + (ENTITY_IDS.has(id) ? 'entity' : 'idle') + '"' + gt,
    );

  /* ── 审核闸门：绕行线 ────────────────────────────────────────────────
     三个审批节点各有一根"跳过它"的线（candidates→fetch / xlsx→leads / leads→reply）。
     它们默认隐藏，页面按右上角开关显示；关掉哪个审批，就把对应绕行线接上。
     几何从节点卡片实时算，不写死坐标：布局变了这里跟着变。 */
  function boxOf(body, id) {
    const re = new RegExp(
      '<g id="node-' + id + '"[^>]*>[\\s\\S]{0,600}?<rect x="([\\d.]+)" y="([\\d.]+)" width="([\\d.]+)" height="([\\d.]+)"[^>]*class="c-mask"',
    );
    const m = body.match(re);
    if (!m) throw new Error('找不到节点卡片：' + id);
    const x = Number(m[1]); const y = Number(m[2]); const w = Number(m[3]); const h = Number(m[4]);
    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2, right: x + w, bottom: y + h };
  }

  /** 直角折线 + 8px 圆角，和 archify 自己的走线风格一致 */
  function orthoPath(pts, r) {
    const f = (n) => Math.round(n * 10) / 10;
    let d = 'M ' + f(pts[0][0]) + ' ' + f(pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) {
      const [px, py] = pts[i - 1];
      const [cx, cy] = pts[i];
      const next = pts[i + 1];
      if (!next) { d += ' L ' + f(cx) + ' ' + f(cy); break; }
      const ix = cx - px; const iy = cy - py;
      const ox = next[0] - cx; const oy = next[1] - cy;
      const rr = Math.min(r, Math.abs(ix || iy), Math.abs(ox || oy));
      const ax = cx - Math.sign(ix) * rr; const ay = cy - Math.sign(iy) * rr;
      const bx = cx + Math.sign(ox) * rr; const by = cy + Math.sign(oy) * rr;
      d += ' L ' + f(ax) + ' ' + f(ay) + ' Q ' + f(cx) + ' ' + f(cy) + ' ' + f(bx) + ' ' + f(by);
    }
    return d;
  }

  /** 中文按 8px、其余按 4.7px 估宽，和 archify 标签底板的宽度一致 */
  const textW = (s) => Array.from(s).reduce((w, ch) => w + (/[\u4e00-\u9fa5]/.test(ch) ? 8 : 4.7), 0);

  const BYPASS = [
    { gate: 'reviewVideo', from: 'candidates', to: 'fetch', label: '筛选后抓取', via: (a) => a.cx, entry: (b) => b.cy, into: 'left' },
    { gate: 'reviewComment', from: 'xlsx', to: 'leads', label: 'S/A 进线索池', via: (a) => a.cx, entry: (b) => b.cy, into: 'left' },
    { gate: 'reviewTalk', from: 'leads', to: 'reply', label: '生成并发送', via: (a) => a.cx + 30, entry: (b) => b.cy, into: 'left' },
  ];

  function injectBypasses(body) {
    // 审批泳道的上沿往下 8px 是绕行线的走廊；这里正是原来放连线标签的位置
    const lane = [...body.matchAll(/data-composition-frame-kind="lane"[^>]*?y="([\d.]+)"[^>]*?height="([\d.]+)"/g)]
      .map((m) => ({ y: Number(m[1]), h: Number(m[2]) }))
      .sort((a, b) => b.y - a.y)[0];
    if (!lane) throw new Error('找不到泳道，无法计算绕行线');
    const yCorr = lane.y + 8;
    const paths = [];
    const labels = [];
    for (const spec of BYPASS) {
      const a = boxOf(body, spec.from);
      const b = boxOf(body, spec.to);
      const startX = spec.via(a);
      const entryX = spec.into === 'left' ? b.x - 16 : b.cx;
      const pts = [[startX, a.bottom], [startX, yCorr], [entryX, yCorr], [entryX, spec.entry(b)], [b.x, spec.entry(b)]];
      const id = 'b-' + spec.from + '-' + spec.to;
      const lx = Math.round((startX + entryX) / 2 * 10) / 10;
      const lw = Math.round((textW(spec.label) + 16.4) * 10) / 10;
      paths.push(
        '<path class="a-default" data-bypass-for="' + spec.gate + '" data-edge-id="' + id + '"'
        + ' data-edge-from="' + spec.from + '" data-edge-to="' + spec.to + '" data-edge-label="' + spec.label + '"'
        + ' d="' + orthoPath(pts, 8) + '" stroke-width="1.4" marker-end="url(#arrowhead)" style="display:none"/>',
      );
      labels.push(
        '<g data-bypass-label-for="' + spec.gate + '" data-edge-id="' + id + '" data-edge-from="' + spec.from + '" data-edge-to="' + spec.to + '" style="display:none">'
        + '<rect x="' + (Math.round((lx - lw / 2) * 10) / 10) + '" y="' + (yCorr - 20) + '" width="' + lw + '" height="14" rx="3" class="c-mask"/>'
        + '<text x="' + lx + '" y="' + (yCorr - 10) + '" class="t-muted" font-size="8" text-anchor="middle">' + spec.label + '</text>'
        + '</g>',
      );
    }
    const nodeAt = body.indexOf('<!-- Nodes -->');
    if (nodeAt < 0) throw new Error('找不到 Nodes 注释，无法插入绕行线');
    const withPaths = body.slice(0, nodeAt) + paths.join('\n        ') + '\n        ' + body.slice(nodeAt);
    return { body: withPaths + '\n        ' + labels.join('\n        '), yCorr };
  }

  const injected = injectBypasses(withState(body));
  const stateBody = injected.body;
  // 画布按实际内容裁掉底部空白：archify 的 viewBox 留到 776，最后一条泳道 652 就结束了，
  // 那段空白会让整张图缩一圈、在容器里空出一块。
  const contentBottom = Math.max(
    ...[...stateBody.matchAll(/data-composition-frame-kind="lane"[^>]*?y="([\d.]+)"[^>]*?height="([\d.]+)"/g)].map((m) => Number(m[1]) + Number(m[2])),
    ...[...stateBody.matchAll(/<g id="node-[A-Za-z0-9_-]+"[^>]*>[\s\S]{0,600}?<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"[^>]*class="c-mask"/g)]
      .map((m) => Number(m[1]) + Number(m[2])),
  );
  const viewH = contentBottom + 16;
  const finalViewBox = '0 0 ' + bgW + ' ' + viewH;
  // 三个闸门全关时审批泳道整条收起，画布只留到绕行线下方
  const noGatesH = Math.round(injected.yCorr + 24);

  const svg = [
    '<!-- 生成物：由 scripts/build-flow.mjs 从 docs/diagrams/用户流程节点图.html 抽出，勿手改 -->',
    '<svg ' + root.replace('viewBox="' + viewBox + '"', 'viewBox="' + finalViewBox + '"')
      + ' data-vb-full="' + finalViewBox + '" data-vb-no-gates="0 0 ' + bgW + ' ' + noGatesH + '">',
    // 不用 CDATA：这份资产是 innerHTML 注入进 HTML 的（不是当 .svg 文件打开），
    // HTML 解析下 <![CDATA[ 会被当成 CSS 文本，导致首条规则失效。
    '<style>',
    '/* 作用域：.' + SCOPE + ' 内的规则只影响本图 */',
    '/* 主题变量（浅色 / 深色），根节点 data-theme 切换 */',
    varsBlock(light, '.' + SCOPE + ' svg[data-theme="light"]'),
    varsBlock(dark, '.' + SCOPE + ' svg[data-theme="dark"]'),
    // 尺寸交给页面：画布模式下 svg 填满 .lgd-stage，宽高由外层控制
    '.' + SCOPE + ' svg { display: block; }',
    statusCss,
    css,
    '</style>',
    '<rect class="archify-bake-background" x="0" y="0" width="' + bgW + '" height="' + viewH + '" fill="var(--bg)"/>',
    stateBody,
    '</svg>',
    '',
  ].join('\n');

  fs.writeFileSync(OUT, svg, 'utf8');
  const kb = (n) => (n / 1024).toFixed(1) + 'KB';
  console.log('[build-flow] 源 ' + path.relative(ROOT, SRC) + ' → ' + path.relative(ROOT, OUT));
  console.log('[build-flow] archify: ' + skill);
  console.log('[build-flow] preset=' + preset + ' 主题变量 light=' + light.size + ' dark=' + dark.size);
  console.log('[build-flow] 产出 ' + kb(svg.length) + '，节点 ' + (svg.match(/data-node-id="/g) || []).length + ' 个，连线 ' + (svg.match(/data-edge-from="/g) || []).length + ' 条');
}

main().catch((e) => {
  console.error('[build-flow] 失败：' + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
