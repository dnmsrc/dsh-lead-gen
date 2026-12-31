/**
 * dsh-lead-gen 的浏览器端（DSH Web Client 插件）。
 * 会话顶部「获客」标签页：全流程 / 本次目标 / 抓取结果 / 判断标准 / 开场话术 / 线索池 / 设置。
 * 数据全部走 Host 的 /api/leadgen/*，按会话隔离，落 <工作区>/.leadgen/sessions/<sessionId>/。
 */
import React from "react";
import {
  ConfigProvider, theme as antdTheme,
  Button, Table, Tree, Input, InputNumber, Select, Segmented, Space, Drawer, Alert, Tooltip, Empty, Typography, Modal, Tag, Popconfirm
} from "antd";
import { CheckCircleOutlined, CloseCircleOutlined, ExclamationCircleOutlined, FileSearchOutlined, VideoCameraOutlined, CommentOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { cleanRulesData, validateCategory, upsertCategory, removeCategory } from "../lib/rules-model.js";
import { cleanTalkData, replyCategories, sortedTemplates, validateTemplate, upsertTemplate, removeTemplate } from "../lib/talk-model.js";

export function createPlugin(require) {
  var module = { exports: {} };
  var exports = module.exports;
  var h = React.createElement;

    var VIEW_ID = "leadgen";
    var TABS = [
      { id: "flow", label: "全流程", icon: "流" },
      { id: "goals", label: "本次目标", icon: "标" },
      { id: "results", label: "抓取结果", icon: "果" },
      { id: "rules", label: "判断标准", icon: "标" },
      { id: "talk", label: "开场话术", icon: "话" },
      { id: "leads", label: "线索池", icon: "池" },
      { id: "settings", label: "账号与设置", icon: "设" }
    ];

    var S = {
      root: { display: "flex", flexDirection: "column", height: "100%", minHeight: "320px" },
      bar: { display: "flex", gap: "4px", padding: "8px 12px", borderBottom: "1px solid var(--dsh-color-border, #e5e5e5)", flexWrap: "wrap" },
      body: { flex: "1", padding: "14px 16px", overflow: "auto", display: "flex", flexDirection: "column", gap: "12px" },
      card: { border: "1px solid var(--dsh-color-border, #e5e5e5)", borderRadius: "8px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" },
      cardTitle: { fontWeight: 600, fontSize: "14px", margin: 0 },
      row: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" },
      table: { width: "100%", borderCollapse: "collapse", fontSize: "13px" },
      th: { textAlign: "left", padding: "6px 8px", borderBottom: "1px solid var(--dsh-color-border, #e5e5e5)", fontWeight: 600, whiteSpace: "nowrap" },
      td: { padding: "6px 8px", borderBottom: "1px solid var(--dsh-color-border-weak, #f0f0f0)", verticalAlign: "top" },
      muted: { color: "var(--dsh-color-text-secondary, #888)", fontSize: "12px" },
      btn: { padding: "5px 10px", borderRadius: "6px", border: "1px solid var(--dsh-color-border, #d9d9d9)", background: "transparent", color: "inherit", cursor: "pointer", font: "inherit", fontSize: "13px" },
      btnPrimary: { padding: "5px 10px", borderRadius: "6px", border: "1px solid var(--dsh-color-accent, #4f7cff)", background: "var(--dsh-color-accent, #4f7cff)", color: "#fff", cursor: "pointer", font: "inherit", fontSize: "13px" },
      input: { padding: "5px 8px", borderRadius: "6px", border: "1px solid var(--dsh-color-border, #d9d9d9)", background: "transparent", color: "inherit", font: "inherit", fontSize: "13px", minWidth: "200px" },
      ta: { width: "100%", minHeight: "180px", borderRadius: "6px", border: "1px solid var(--dsh-color-border, #d9d9d9)", background: "transparent", color: "inherit", fontFamily: "ui-monospace, monospace", fontSize: "12px", padding: "8px" },
      err: { padding: "8px 10px", borderRadius: "6px", background: "rgba(220,38,38,0.08)", color: "#b91c1c", fontSize: "13px" },
      ok: { padding: "8px 10px", borderRadius: "6px", background: "rgba(22,163,74,0.08)", color: "#15803d", fontSize: "13px" },
      graphWrap: { overflowX: "auto", paddingBottom: "4px" },
      lane: { position: "absolute", left: "0px", width: "100%", borderRadius: "8px", border: "1px dashed rgba(127,127,127,0.16)", boxSizing: "border-box" },
      laneLabel: { position: "absolute", left: "42px", top: "9px", fontSize: "10.5px", fontWeight: 600, color: "var(--dsh-color-text-secondary, #888)", letterSpacing: "0.04em" },
      panel: { border: "1px solid var(--dsh-color-accent, #4f7cff)", borderRadius: "8px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px", background: "var(--dsh-color-bg-elevated, #fff)" },
      badge: { display: "inline-block", padding: "1px 7px", borderRadius: "10px", fontSize: "11px", border: "1px solid var(--dsh-color-border, #d9d9d9)" },
      sw: { display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "13px" },
      mask: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 },
      modal: { width: "420px", maxWidth: "92vw", background: "var(--dsh-color-bg-elevated, #fff)", color: "inherit", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", boxShadow: "0 10px 40px rgba(0,0,0,0.25)" }
    };

    function sessionOf(props) {
      var sp = props && props.slotsProps;
      return (props && props.sessionId) || (sp && sp.sessionId) || "";
    }

    function withQuery(path, sid) {
      var sep = path.indexOf("?") >= 0 ? "&" : "?";
      return path + sep + "sessionId=" + encodeURIComponent(sid || "");
    }

    // 统一解析接口响应。宿主路由不存在时会回纯文本（如 404 "not found"），
    // 直接 r.json() 只会抛出 "Unexpected token ... is not valid JSON" 这种看不懂的报错。
    function readApiResponse(r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        if (!j || typeof j !== "object") {
          var hint = r.status === 404 ? "（接口不存在：插件服务端代码还是旧版，重启一次 DSH 桌面端后再试）" : "";
          throw new Error("接口返回异常（HTTP " + r.status + "）" + hint + "：" + String(t || "").replace(/\s+/g, " ").slice(0, 80));
        }
        if (!r.ok || j.ok === false) throw new Error(j.error || ("HTTP " + r.status));
        return j;
      });
    }

    function apiGet(path, sid) {
      return fetch(withQuery(path, sid), { headers: { "cache-control": "no-cache" } }).then(readApiResponse);
    }

    function apiPost(path, sid, body) {
      return fetch(withQuery(path, sid), {
        method: "POST",
        headers: { "content-type": "application/json", "cache-control": "no-cache" },
        body: JSON.stringify(body || {})
      }).then(readApiResponse);
    }

    function Card(props) {
      return h("div", { className: "lg-panel", style: { "--t": "var(--lg-slate)" } },
        h("div", { className: "lg-panel-bd" }, props.children));
    }
    function Muted(props) { return h("span", { className: "lg-muted" }, props.children); }
    function Err(props) { return props.children ? h("div", { className: "lg-note is-err" }, props.children) : null; }
    function Ok(props) { return props.children ? h("div", { className: "lg-note is-ok" }, props.children) : null; }
    // 常用控件统一换成 Ant Design（见文末 LeadgenView 的 ConfigProvider 主题）
    function Btn(props) {
      return h(Button, {
        type: props.primary ? "primary" : "default",
        disabled: !!props.disabled, onClick: props.onClick, icon: props.icon || undefined
      }, props.children);
    }

    function useGet(path, sid) {
      var st = React.useState({ loading: true, data: null, error: "" });
      var state = st[0]; var set = st[1];
      var reload = React.useCallback(function (silent) {
        if (!sid) { set({ loading: false, data: null, error: "未识别到会话 ID" }); return; }
        if (!silent) set({ loading: true, data: null, error: "" });
        apiGet(path, sid).then(function (d) { set({ loading: false, data: d, error: "" }); })
          .catch(function (e) { set({ loading: false, data: null, error: String(e.message || e) }); });
      }, [path, sid]);
      React.useEffect(function () { reload(); }, [reload]);
      return { state: state, reload: reload };
    }

    function fmtTime(iso) {
      if (!iso) return "";
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      var p = function (n) { return n < 10 ? "0" + n : "" + n; };
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
    }

    var SOURCE_LABEL = { import: "内置导入", manual: "手动维护", ai: "AI 迭代", review: "审核回流" };

    function flat(o, pre, acc) {
      var out = acc || {};
      if (o === null || typeof o !== "object") { if (pre) out[pre] = o; return out; }
      if (Array.isArray(o)) { out[pre] = JSON.stringify(o); return out; }
      for (var k in o) { if (Object.prototype.hasOwnProperty.call(o, k) && k !== "_meta") flat(o[k], pre ? pre + "." + k : k, out); }
      return out;
    }

    function diffOf(a, b) {
      var fa = flat(a || {}), fb = flat(b || {});
      var keys = {};
      Object.keys(fa).forEach(function (k) { keys[k] = 1; });
      Object.keys(fb).forEach(function (k) { keys[k] = 1; });
      var out = [];
      Object.keys(keys).forEach(function (k) {
        if (JSON.stringify(fa[k]) === JSON.stringify(fb[k])) return;
        out.push({ key: k, before: fa[k] === undefined ? "" : String(fa[k]).slice(0, 120), after: fb[k] === undefined ? "" : String(fb[k]).slice(0, 120) });
      });
      return out;
    }

    // ── 视觉系统：语义色 + 半透明面板 + 等宽标注（对齐 archify 的设计语言）──
    var TONE = {
      target: "slate", video: "cyan", classify: "emerald", filter: "amber", talk: "violet",
      review: "orange", reply: "rose", leads: "violet"
    };

    var LG_CSS = [
      // 高度取 DSH 会话滚动区的实测高度（ConversationContent 写在滚动容器上的变量）：
      // 视图区本身是 auto 高度，height:100% 撑不开，只能用这个变量，否则外层会出现滚动条
      ".lg-shell{--lg-text:#111827;--lg-muted:#5b6474;--lg-dim:#94a3b8;--lg-line:#e5e7eb;--lg-line-strong:#cbd5e1;--lg-hover:rgba(15,23,42,.05);--lg-active:#fff;--lg-rail:#f8fafc;--lg-cyan:#0891b2;--lg-emerald:#059669;--lg-violet:#7c3aed;--lg-amber:#d97706;--lg-rose:#e11d48;--lg-slate:#64748b;--lg-orange:#ea580c;--lg-card-bg:#fff;--lg-card-sh:0 1px 2px rgba(15,23,42,.05);--lg-arrow:#b8c4d4;display:flex;flex-direction:column;height:var(--dsh-conversation-viewport-height,100dvh);min-height:0;color:var(--lg-text)}",
      ".lg-shell[data-lg-theme=dark]{--lg-text:#e8eef7;--lg-muted:#94a3b8;--lg-dim:#64748b;--lg-line:#1e293b;--lg-line-strong:#334155;--lg-hover:rgba(148,163,184,.12);--lg-active:rgba(30,41,59,.9);--lg-rail:rgba(15,23,42,.45);--lg-cyan:#22d3ee;--lg-emerald:#34d399;--lg-violet:#a78bfa;--lg-amber:#fbbf24;--lg-rose:#fb7185;--lg-slate:#94a3b8;--lg-orange:#fb923c;--lg-card-bg:rgba(30,41,59,.42);--lg-card-sh:0 1px 2px rgba(0,0,0,.25);--lg-arrow:#4a5b72}",
      ".lg-mono{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}",

      // 顶部分段导航
      ".lg-tabs{display:flex;align-items:center;gap:4px;padding:9px 14px;flex-wrap:wrap;border-bottom:1px solid var(--lg-line);background:var(--lg-rail);position:sticky;top:0;z-index:3}",
      ".lg-tab{position:relative;display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid transparent;background:transparent;color:var(--lg-muted);font:inherit;font-size:12.5px;line-height:18px;cursor:pointer;transition:color .16s,background .16s,border-color .16s}",
      ".lg-tab:hover{color:var(--lg-text);background:var(--lg-hover)}",
      ".lg-tab[aria-selected=true]{color:var(--lg-text);background:var(--lg-active);border-color:var(--lg-line-strong);box-shadow:0 1px 2px rgba(15,23,42,.08)}",
      ".lg-tab[aria-selected=true]::after{content:'';position:absolute;left:12px;right:12px;bottom:-10px;height:2px;border-radius:2px;background:var(--lg-cyan)}",
      ".lg-tab-dot{width:5px;height:5px;border-radius:50%;background:var(--lg-cyan);flex:none}",
      ".lg-tab-n{min-width:16px;height:15px;padding:0 4px;border-radius:7px;background:var(--lg-hover);color:var(--lg-muted);font-size:10px;line-height:15px;text-align:center}",

      // 获客页不显示聊天输入框（输入框在 DSH 的会话壳里，只在获客视图挂载时隐藏）
      ":root:has(.lg-shell[data-plugin=\"dsh-lead-gen\"]) [data-composer-seat]{display:none!important}",
      ".lg-body{flex:1;min-height:0;overflow:auto;padding:14px 16px 18px;display:flex;flex-direction:column;gap:14px}",
      // 全流程 / 抓取结果自己按可用高度排版，整页不滚动
      ".lg-body.is-flow,.lg-body.is-results{overflow:hidden}",

      // 页面头部
      ".lg-hero{position:relative;display:flex;align-items:flex-start;gap:10px;padding:15px 17px;border-radius:14px;border:1px solid color-mix(in srgb,var(--lg-cyan) 22%,var(--lg-line));background:linear-gradient(115deg,color-mix(in srgb,var(--lg-cyan) 12%,var(--lg-card-bg)),var(--lg-card-bg) 62%);box-shadow:var(--lg-card-sh)}",
      ".lg-hero-dot{flex:none;width:9px;height:9px;margin-top:7px;border-radius:50%;background:var(--lg-cyan);box-shadow:0 0 0 4px color-mix(in srgb,var(--lg-cyan) 16%,transparent);animation:lgPulse 2s ease-in-out infinite}",
      ".lg-hero h1{margin:0;font-size:1.45rem;font-weight:680;letter-spacing:-.015em;line-height:1.25}",
      ".lg-hero p{margin:4px 0 0;font-size:.8125rem;line-height:1.6;color:var(--lg-muted);max-width:64ch}",

      // 状态胶囊 / 开关
      ".lg-pill{display:inline-flex;align-items:center;gap:4px;flex:none;min-width:max-content;padding:1px 7px 1px 5px;border-radius:999px;font-size:10px;line-height:15px;font-weight:600;white-space:nowrap;color:var(--t);background:color-mix(in srgb,var(--t) 13%,transparent);border:1px solid color-mix(in srgb,var(--t) 22%,transparent)}",
      ".lg-pill i{width:5px;height:5px;border-radius:50%;background:var(--t);flex:none}",
      ".lg-pill.lg-live i{animation:lgPulse 1.5s ease-in-out infinite}",


      // 设置面板
      ".lg-panel{border-radius:14px;border:1px solid color-mix(in srgb,var(--t) 45%,var(--lg-line));overflow:hidden;background:var(--lg-card-bg);box-shadow:0 12px 30px color-mix(in srgb,var(--t) 12%,transparent)}",
      ".lg-panel-hd{display:flex;align-items:center;gap:9px;padding:11px 13px;background:linear-gradient(90deg,color-mix(in srgb,var(--t) 16%,transparent),transparent);border-bottom:1px solid var(--lg-line)}",
      ".lg-panel-hd h3{margin:0;font-size:13.5px;font-weight:650}",
      ".lg-panel-hd small{font-size:10.5px;color:var(--lg-dim)}",
      ".lg-panel-bd{display:flex;flex-direction:column;gap:10px;padding:12px 13px}",
      ".lg-panel-row{display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:10px;border:1px solid var(--lg-line);background:color-mix(in srgb,var(--t) 4%,transparent)}",

      // 通用控件
      ".lg-btn{display:inline-flex;align-items:center;gap:5px;padding:5px 11px;border-radius:8px;border:1px solid var(--lg-line-strong);background:transparent;color:var(--lg-text);font:inherit;font-size:12px;cursor:pointer;transition:background .16s,border-color .16s}",
      ".lg-btn:hover{background:var(--lg-hover)}",
      ".lg-btn.is-primary{border-color:var(--lg-cyan);background:var(--lg-cyan);color:#fff}",
      ".lg-btn.is-primary:hover{filter:brightness(1.08);background:var(--lg-cyan)}",
      ".lg-in{flex:1 1 200px;min-width:0;padding:6px 10px;border-radius:8px;border:1px solid var(--lg-line-strong);background:transparent;color:inherit;font:inherit;font-size:12.5px}",
      ".lg-in:focus{outline:none;border-color:var(--lg-cyan);box-shadow:0 0 0 3px color-mix(in srgb,var(--lg-cyan) 15%,transparent)}",
      ".lg-btn[disabled]{opacity:.45;cursor:not-allowed}",
      ".lg-btn[disabled]:hover{background:transparent}",

      // 账号与设置
      ".lg-set{display:flex;flex-direction:column;gap:16px;min-height:0}",
      ".lg-set-hd{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap}",
      ".lg-set-hd h1{margin:0;font-size:1.15rem;font-weight:660;letter-spacing:-.01em;line-height:1.3}",
      ".lg-set-hd p{margin:3px 0 0;font-size:12px;line-height:1.5;color:var(--lg-muted)}",
      ".lg-set-act{margin-left:auto;display:flex;gap:8px}",
      ".lg-plat{display:flex;flex-direction:column;gap:10px}",
      ".lg-plat-hd{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:650;line-height:20px}",
      ".lg-plat-ic{flex:none;width:22px;height:22px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;background:color-mix(in srgb,var(--t) 16%,transparent);color:var(--t)}",
      ".lg-plat-n{font-weight:500;font-size:11px;color:var(--lg-dim)}",
      ".lg-plat-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(560px,100%),1fr));gap:10px}",
      ".lg-plat-empty{padding:14px;border:1px dashed var(--lg-line-strong);border-radius:12px;color:var(--lg-muted);font-size:12px}",
      ".lg-acc{display:flex;align-items:center;gap:14px;flex-wrap:wrap;min-width:0;padding:11px 14px;border:1px solid var(--lg-line);border-radius:12px;background:var(--lg-card-bg);box-shadow:var(--lg-card-sh)}",
      ".lg-acc-hd{display:flex;align-items:center;gap:10px;flex:1 1 180px;min-width:0}",
      ".lg-acc-av{flex:none;width:34px;height:34px;border-radius:50%;object-fit:cover;background:color-mix(in srgb,var(--t) 14%,transparent)}",
      ".lg-acc-av-ph{flex:none;width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;background:color-mix(in srgb,var(--t) 16%,transparent);color:var(--t)}",
      ".lg-acc-id{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}",
      ".lg-acc-n{display:flex;align-items:center;gap:7px;min-width:0;font-size:13px;font-weight:650;line-height:20px}",
      ".lg-acc-n strong{font-weight:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".lg-acc-sub{font-size:11px;line-height:15px;color:var(--lg-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".lg-mr{display:flex;gap:8px;flex:none}",
      ".lg-mr-i{display:flex;align-items:baseline;gap:6px;min-width:82px;padding:6px 10px;border-radius:9px;border:1px solid var(--lg-line);background:color-mix(in srgb,var(--lg-slate) 7%,transparent)}",
      ".lg-mr-i b{font-size:16px;font-weight:650;line-height:21px;font-variant-numeric:tabular-nums}",
      ".lg-mr-i span{font-size:11px;color:var(--lg-muted)}",
      ".lg-acc-ft{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}",
      ".lg-acc-open{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:8px;border:1px solid color-mix(in srgb,var(--lg-cyan) 55%,transparent);background:color-mix(in srgb,var(--lg-cyan) 8%,transparent);color:var(--lg-cyan);font:inherit;font-size:12px;cursor:pointer;transition:background .16s}",
      ".lg-acc-open:hover{background:color-mix(in srgb,var(--lg-cyan) 16%,transparent)}",
      ".lg-acc-open[disabled]{opacity:.5;cursor:not-allowed}",
      ".lg-acc-x{margin-left:auto}",
      ".lg-note{padding:8px 11px;border-radius:9px;font-size:12px;line-height:1.5}",
      ".lg-note.is-err{background:color-mix(in srgb,var(--lg-rose) 10%,transparent);color:var(--lg-rose)}",
      ".lg-note.is-ok{background:color-mix(in srgb,var(--lg-emerald) 10%,transparent);color:var(--lg-emerald)}",
      ".lg-muted{font-size:11.5px;line-height:1.55;color:var(--lg-muted)}",
      ".lg-tbl{width:100%;border-collapse:collapse;font-size:12px}",
      ".lg-tbl th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--lg-line);font-weight:600;color:var(--lg-muted);white-space:nowrap;font-size:11px}",
      ".lg-tbl td{padding:6px 8px;border-bottom:1px solid var(--lg-line);vertical-align:top}",
      ".lg-sect{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
      ".lg-sect h2{margin:0;font-size:13px;font-weight:650}",
      ".lg-sect em{font-style:normal;font-size:10.5px;color:var(--lg-dim)}",

      // 全流程：archify 生成的流程图（lib/flow-diagram.svg 注入进来）。
      // 图内所有颜色是 CSS 变量，根节点 data-theme 切深浅；画布交互（缩放/平移）
      // 由 FlowPage 改 SVG 的 viewBox 实现，不缩放位图，放大后仍清晰。
      // 整块占满标签页剩余高度（flex:1），图按可用宽高双向适配，外层不出现滚动条
      ".lgd-flow{flex:1;min-height:0;width:100%;max-width:1240px;margin:0 auto;border-radius:12px;border:1px solid var(--lg-line);background:var(--lg-card-bg);box-shadow:var(--lg-card-sh);overflow:hidden;display:flex;flex-direction:column}",
      // 右上角审核闸门开关
      ".lgd-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:space-between;padding:7px 12px;border-bottom:1px solid var(--lg-line)}",
      ".lgd-head-t{display:flex;align-items:baseline;gap:8px;min-width:0;flex-wrap:wrap}",
      ".lgd-head-t b{font-size:12.5px;font-weight:650;white-space:nowrap}",
      ".lgd-head-t span{font-size:11px;color:var(--lg-muted)}",
      ".lgd-gates{display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
      ".lgd-gates>em{font-style:normal;font-size:10.5px;color:var(--lg-dim);margin-right:2px;white-space:nowrap}",
      ".lgd-sw{display:inline-flex;align-items:center;gap:6px;padding:3px 8px 3px 6px;border-radius:999px;border:1px solid var(--lg-line);background:transparent;color:var(--lg-muted);font:inherit;font-size:11.5px;line-height:16px;cursor:pointer;transition:color .16s,border-color .16s,background .16s}",
      ".lgd-sw:hover{background:var(--lg-hover);color:var(--lg-text)}",
      ".lgd-sw i{flex:none;width:22px;height:12px;border-radius:999px;background:var(--lg-line-strong);position:relative;transition:background .16s}",
      ".lgd-sw i::after{content:'';position:absolute;top:1px;left:1px;width:10px;height:10px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(15,23,42,.2);transition:transform .16s}",
      ".lgd-sw[aria-pressed=true]{color:var(--lg-amber);border-color:color-mix(in srgb,var(--lg-amber) 38%,var(--lg-line));background:color-mix(in srgb,var(--lg-amber) 9%,transparent)}",
      ".lgd-sw[aria-pressed=true] i{background:var(--lg-amber)}",
      ".lgd-sw[aria-pressed=true] i::after{transform:translateX(10px)}",
      ".lgd-sw[disabled]{opacity:.5;cursor:progress}",
      // 下一步：用户显式触发推进下一个节点（与自动推进互补）
      ".lgd-next{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:8px;border:1px solid color-mix(in srgb,var(--lg-cyan) 55%,var(--lg-line));background:color-mix(in srgb,var(--lg-cyan) 12%,transparent);color:var(--lg-cyan);font:inherit;font-size:11.5px;line-height:16px;font-weight:600;cursor:pointer;transition:background .16s,opacity .16s}",
      ".lgd-next:hover{background:color-mix(in srgb,var(--lg-cyan) 20%,transparent)}",
      ".lgd-next[disabled]{opacity:.55;cursor:progress}",
      // 任务状态条：推进中（青）/ 已中断或没有任务在运行（红）/ 等待审核（橙）/ 已完成（绿）
      ".lgd-runbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 12px;border-bottom:1px solid var(--lg-line);font-size:11.5px;line-height:17px;color:var(--lg-muted)}",
      ".lgd-runbar.is-run{background:color-mix(in srgb,var(--lg-cyan) 9%,transparent);color:var(--lg-cyan)}",
      ".lgd-runbar.is-err{background:color-mix(in srgb,var(--lg-rose) 13%,transparent);color:var(--lg-rose);border-bottom-color:color-mix(in srgb,var(--lg-rose) 38%,var(--lg-line))}",
      ".lgd-runbar.is-warn{background:color-mix(in srgb,var(--lg-amber) 11%,transparent);color:var(--lg-amber)}",
      ".lgd-runbar.is-ok{background:color-mix(in srgb,var(--lg-emerald) 9%,transparent);color:var(--lg-emerald)}",
      ".lgd-runbar b{flex:none;font-weight:650;white-space:nowrap}",
      ".lgd-rb-msg{flex:1 1 200px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".lgd-runbar.is-err .lgd-rb-msg{white-space:normal;word-break:break-word}",
      ".lgd-pbar{flex:none;width:110px;height:6px;border-radius:999px;background:color-mix(in srgb,currentColor 22%,transparent);overflow:hidden}",
      ".lgd-pbar>i{display:block;height:100%;border-radius:inherit;background:currentColor;transition:width .3s}",
      ".lgd-spin{flex:none;width:10px;height:10px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:lgdSpin .9s linear infinite}",
      "@keyframes lgdSpin{to{transform:rotate(360deg)}}",
      ".lgd-pbtn{flex:none;padding:3px 9px;border-radius:7px;border:1px solid currentColor;background:transparent;color:inherit;font:inherit;font-size:11.5px;line-height:16px;font-weight:600;cursor:pointer;white-space:nowrap}",
      ".lgd-pbtn:hover{background:color-mix(in srgb,currentColor 13%,transparent)}",
      ".lgd-pbtn[disabled]{opacity:.55;cursor:progress}",
      ".lgd-gates .lgd-pbtn{color:var(--lg-cyan);border-color:color-mix(in srgb,var(--lg-cyan) 45%,var(--lg-line))}",
      // 进度弹窗
      ".lgd-pd{display:flex;flex-direction:column;gap:10px;font-size:12.5px;line-height:1.55}",
      ".lgd-pd-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
      ".lgd-pd-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;font-size:11.5px;font-weight:650;color:#fff;background:var(--lg-cyan)}",
      ".lgd-pd-badge.is-err{background:var(--lg-rose)}",
      ".lgd-pd-badge.is-warn{background:var(--lg-amber)}",
      ".lgd-pd-badge.is-ok{background:var(--lg-emerald)}",
      ".lgd-pd-badge.is-idle{background:var(--lg-slate)}",
      ".lgd-pd-meta{font-size:11.5px;color:var(--lg-muted);margin-left:auto}",
      ".lgd-pd-pbar{height:10px;border-radius:999px;background:var(--lg-hover);overflow:hidden}",
      ".lgd-pd-pbar>i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--lg-cyan),var(--lg-emerald));transition:width .4s}",
      ".lgd-pd-pbar.is-err>i{background:var(--lg-rose)}",
      ".lgd-pd-nums{display:flex;gap:14px;flex-wrap:wrap;align-items:baseline;font-size:12px;color:var(--lg-muted)}",
      ".lgd-pd-nums b{font-size:15px;color:var(--lg-text);font-variant-numeric:tabular-nums}",
      ".lgd-pd-grid{display:grid;grid-template-columns:68px 1fr;gap:4px 10px;margin:0;font-size:12px}",
      ".lgd-pd-grid dt{color:var(--lg-dim)}",
      ".lgd-pd-grid dd{margin:0;min-width:0;word-break:break-all;color:var(--lg-text)}",
      ".lgd-pd-err{padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--lg-rose) 12%,transparent);color:var(--lg-rose);font-size:12px;line-height:1.55;word-break:break-word}",
      ".lgd-pd-ok{padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--lg-amber) 11%,transparent);color:var(--lg-amber);font-size:12px;line-height:1.55}",
      ".lgd-pd-ok.is-done{background:color-mix(in srgb,var(--lg-emerald) 10%,transparent);color:var(--lg-emerald)}",
      ".lgd-pd-log{height:200px;overflow:auto;border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-rail);padding:8px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.6;color:var(--lg-muted)}",
      ".lgd-pd-log div{white-space:pre-wrap;word-break:break-all}",
      ".lgd-pd-log .t{color:var(--lg-dim);margin-right:6px}",
      ".lgd-pd-log .empty{color:var(--lg-dim);font-family:inherit;white-space:normal}",
      // 画布区：容器查询拿到可用宽高，舞台按图的宽高比双向取小，不裁切也不留滚动条
      ".lgd-canvas{flex:1;min-height:0;min-width:0;container-type:size;display:flex;align-items:center;justify-content:center;padding:6px}",
      ".lgd-stage{position:relative;width:min(100cqw,calc(100cqh * var(--lgd-ar,1.69)));height:min(100cqh,calc(100cqw / var(--lgd-ar,1.69)));cursor:grab;touch-action:none;user-select:none}",
      ".lgd-stage.is-dragging{cursor:grabbing}",
      // 提高特异度：SVG 自带样式里也有 .lgd-flow svg 规则，且它在文档里更靠后
      ".lgd-flow .lgd-stage svg{display:block;width:100%;height:100%;min-width:0}",
      ".lgd-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:space-between;padding:8px 12px;border-top:1px solid var(--lg-line)}",
      ".lgd-legend{display:flex;align-items:center;gap:12px;flex-wrap:wrap}",
      ".lgd-legend-i{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--lg-muted);white-space:nowrap}",
      ".lgd-legend-i > i{width:11px;height:11px;border-radius:3px;display:inline-block;flex:none}",
      ".lgd-legend-i .lgd-legend-arrow{width:24px;height:0;border-radius:0;border-top:2px dashed var(--lg-arrow)}",
      ".lgd-zoom{display:flex;align-items:center;gap:4px}",
      ".lgd-zbtn{min-width:28px;height:28px;padding:0 8px;border-radius:7px;border:1px solid var(--lg-line);background:transparent;color:var(--lg-muted);font:inherit;font-size:13px;cursor:pointer}",
      ".lgd-zbtn:hover{background:var(--lg-hover);color:var(--lg-text)}",
      ".lgd-zval{min-width:44px;text-align:center;font-size:11.5px;color:var(--lg-muted);font-variant-numeric:tabular-nums}",
      ".lgd-zfit{font-size:11.5px}",
      // 可点击的节点：目标录入 → 本次目标；判断标准 → 判断标准；开场话术 → 开场话术；账号登录态 → 账号与设置；视频筛选 → 审核弹窗
      ".lgd-stage [data-node-id=\"goal\"],.lgd-stage [data-node-id=\"rules\"],.lgd-stage [data-node-id=\"talk\"],.lgd-stage [data-node-id=\"login\"],.lgd-stage [data-node-id=\"reviewVideo\"]{cursor:pointer}",
      ".lgd-stage [data-node-id=\"goal\"]:hover > rect:not(.c-mask),.lgd-stage [data-node-id=\"rules\"]:hover > rect:not(.c-mask),.lgd-stage [data-node-id=\"talk\"]:hover > rect:not(.c-mask),.lgd-stage [data-node-id=\"login\"]:hover > rect:not(.c-mask),.lgd-stage [data-node-id=\"reviewVideo\"]:hover > rect:not(.c-mask){stroke-width:2.6px}",

      // 本次目标页
      ".lg-goals{display:flex;flex-direction:column;gap:14px;max-width:980px;width:100%;margin:0 auto}",
      ".lg-goal-ta{width:100%;min-height:62px;resize:vertical;padding:8px 10px;border-radius:8px;border:1px solid var(--lg-line-strong);background:transparent;color:inherit;font:inherit;font-size:13px;line-height:1.55;box-sizing:border-box}",
      ".lg-goal-ta:focus{outline:none;border-color:var(--lg-cyan);box-shadow:0 0 0 3px color-mix(in srgb,var(--lg-cyan) 15%,transparent)}",
      ".lg-goal{display:flex;align-items:flex-start;gap:12px;padding:11px 12px;border-radius:12px;border:1px solid var(--lg-line);background:var(--lg-card-bg);box-shadow:var(--lg-card-sh)}",
      ".lg-goal-i{flex:none;width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:650;color:var(--lg-cyan);background:color-mix(in srgb,var(--lg-cyan) 13%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--lg-cyan) 22%,transparent)}",
      ".lg-goal-t{font-size:13.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;color:var(--lg-text)}",
      ".lg-goal-m{margin-top:3px;font-size:11px;color:var(--lg-dim)}",
      ".lg-goal-act{display:flex;gap:6px;flex:none;align-items:center}",

      // 判断标准页：草稿工具栏 + 表格分区
      ".lg-rules{display:flex;flex-direction:column;gap:12px;max-width:1180px;width:100%;margin:0 auto}",
      ".lg-rules-bar{position:sticky;top:0;z-index:4;display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between;padding:10px 13px;border-radius:12px;border:1px solid var(--lg-line);background:var(--lg-card-bg);box-shadow:var(--lg-card-sh);backdrop-filter:blur(10px)}",
      ".lg-rules-hd{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;justify-content:space-between}",
      ".lg-rules-hd p{margin:0}",
      ".lg-rules .ant-table-wrapper .ant-table{background:transparent}",

      // 开场话术页：左侧是「需回复」的判断标准，右侧是该分类下的话术
      ".lg-talk-split{display:flex;gap:12px;align-items:flex-start;min-width:0}",
      ".lg-talk-nav{flex:0 0 268px;width:268px;min-width:0;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;border:1px solid var(--lg-line);background:var(--lg-card-bg);box-shadow:var(--lg-card-sh)}",
      ".lg-talk-nav-t{margin:0;font-size:12px;font-weight:600;color:var(--lg-muted)}",
      ".lg-talk-cats{display:flex;flex-direction:column;gap:6px}",
      ".lg-talk-cat{display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box;text-align:left;padding:9px 10px;border-radius:9px;border:1px solid var(--lg-line);background:transparent;color:inherit;font:inherit;cursor:pointer;transition:background .16s,border-color .16s}",
      ".lg-talk-cat:hover{background:var(--lg-hover)}",
      ".lg-talk-cat.is-on{border-color:var(--lg-cyan);background:color-mix(in srgb,var(--lg-cyan) 8%,transparent)}",
      ".lg-talk-cat-hd{display:flex;align-items:center;gap:7px;min-width:0}",
      ".lg-talk-cat-hd strong{flex:1;min-width:0;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".lg-talk-cat-n{flex:none;font-size:11px;color:var(--lg-muted);font-variant-numeric:tabular-nums}",
      ".lg-talk-cat-tr{font-size:11.5px;line-height:1.5;color:var(--lg-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}",
      ".lg-talk-main{flex:1;min-width:0}",
      ".lg-talk-hd{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}",
      ".lg-talk-hd p{margin:0}",
      ".lg-talk-text{white-space:pre-wrap;word-break:break-word}",
      "@media (max-width:760px){.lg-talk-split{flex-direction:column}.lg-talk-nav{width:100%;flex:none}}",

      // 抓取结果：左侧目标树（目标 → Fn1 / Fn2）+ 右侧内容区。
      // 整块固定为可用高度，外层不出现滚动条；滚动只发生在左侧树与表格内部
      ".lg-body.is-results{padding:12px 16px}",
      ".lg-res{display:flex;gap:14px;align-items:stretch;flex:1;min-height:0;min-width:0;overflow:hidden}",
      ".lg-res-nav{width:268px;flex:none;min-height:0;box-sizing:border-box;display:flex;flex-direction:column;border:1px solid var(--lg-line);border-radius:12px;background:var(--lg-card-bg);box-shadow:var(--lg-card-sh);overflow:hidden}",
      ".lg-res-tree{flex:1;min-height:0;overflow:auto;padding:8px 6px}",
      ".lg-res-tree .ant-tree{background:transparent;font-size:12.5px}",
      ".lg-res-tree .ant-tree .ant-tree-treenode{width:100%}",
      ".lg-res-tree .ant-tree .ant-tree-node-content-wrapper{display:flex;flex:1;min-width:0;overflow:hidden}",
      ".lg-res-tree .ant-tree .ant-tree-title{flex:1;min-width:0}",
      ".lg-tree-t{display:inline-flex;align-items:center;gap:6px;width:100%;min-width:0}",
      ".lg-tree-n{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".lg-res-foot{flex:none;padding:8px;border-top:1px solid var(--lg-line);display:flex;flex-direction:column;gap:6px}",
      ".lg-res-foot .lg-note{padding:6px 9px;font-size:11.5px}",
      ".lg-res-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px;overflow:hidden}",
      ".lg-res-hd{flex:none;min-width:0}",
      ".lg-res-hd h2{margin:0;font-size:15px;font-weight:650;line-height:1.45;word-break:break-word}",
      ".lg-res-sub{margin-top:2px;font-size:12px;line-height:1.5;color:var(--lg-muted);word-break:break-all}",
      ".lg-res-kw{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px}",
      ".lg-res-table{flex:1;min-height:0;min-width:0;overflow:hidden;display:flex;flex-direction:column;gap:10px}",
      ".lg-res-filter{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:10px}",
      ".lg-res .ant-table-wrapper .ant-table{background:transparent}",
      ".lg-res .ant-table-tbody td{white-space:nowrap}",
      ".lg-res .ant-tag{white-space:nowrap}",
      ".lg-res .ant-table-pagination{margin:8px 0 0!important}",
      ".lg-res .lg-tbl-empty .ant-table-body{overflow-x:hidden!important}",
      ".lg-res.is-narrow{flex-direction:column}",
      ".lg-res.is-narrow .lg-res-nav{width:100%;flex:none;max-height:32vh}",

      "@keyframes lgPulse{0%,100%{opacity:1}50%{opacity:.45}}",
      "@media (prefers-reduced-motion:reduce){.lg-tab,.lg-btn,.lg-hero-dot,.lg-pill i{transition:none;animation:none}}"
    ].join("\n");

    function LgStyle() {
      return h("style", { dangerouslySetInnerHTML: { __html: LG_CSS } });
    }

    function toneVar(k) { return "var(--lg-" + (TONE[k] || "slate") + ")"; }

    // 主题：跟着 DSH 的底色走，自动切深/浅两套 token
    function detectTone() {
      try {
        var bg = getComputedStyle(document.body).backgroundColor || "";
        var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg);
        if (!m) return "light";
        var lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
        return lum < 0.45 ? "dark" : "light";
      } catch (e) { return "light"; }
    }

    function useTone() {
      var st = React.useState("light");
      var tone = st[0]; var set = st[1];
      React.useEffect(function () {
        function upd() {
          var t = detectTone();
          set(function (old) { return old === t ? old : t; });
        }
        upd();
        var mo = null;
        if (typeof MutationObserver === "function") {
          mo = new MutationObserver(upd);
          mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
          if (document.body) mo.observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });
        }
        window.addEventListener("resize", upd);
        return function () {
          if (mo) mo.disconnect();
          window.removeEventListener("resize", upd);
        };
      }, []);
      return tone;
    }

    // 容器宽度：ResizeObserver 实测，决定横版/竖版
    function useWidth(dep) {
      var rs = React.useState(0); var w = rs[0]; var setW = rs[1];
      var ref = React.useRef(null);
      React.useEffect(function () {
        var el = ref.current;
        if (!el) return undefined;
        function upd() {
          var nw = Math.round(el.clientWidth);
          setW(function (old) { return old === nw ? old : nw; });
        }
        upd();
        if (typeof ResizeObserver === "function") {
          var ro = new ResizeObserver(upd);
          ro.observe(el);
          return function () { ro.disconnect(); };
        }
        window.addEventListener("resize", upd);
        return function () { window.removeEventListener("resize", upd); };
      }, [dep]);
      return [ref, w];
    }

    // 表格可用高度：量出容器高度，扣掉筛选行、表头、分页，剩下的给表格体内部滚动（外层不出现滚动条）
    function useFillY(dep) {
      var ys = React.useState(0); var y = ys[0]; var setY = ys[1];
      var ref = React.useRef(null);
      React.useEffect(function () {
        var el = ref.current;
        if (!el) return undefined;
        function upd() {
          var q = function (s) { return el.querySelector(s); };
          var filt = q(".lg-res-filter");
          var hd = q(".ant-table-header");
          var pag = q(".ant-table-pagination");
          var used = (filt ? filt.offsetHeight : 0) + (hd ? hd.offsetHeight : 39) + (pag ? pag.offsetHeight + 8 : 0) + 12;
          var ny = Math.max(48, Math.floor(el.clientHeight - used));
          setY(function (old) { return old === ny ? old : ny; });
        }
        upd();
        if (typeof ResizeObserver === "function") {
          var ro = new ResizeObserver(upd);
          ro.observe(el);
          return function () { ro.disconnect(); };
        }
        window.addEventListener("resize", upd);
        return function () { window.removeEventListener("resize", upd); };
      }, [dep]);
      return [ref, y];
    }
    /* ── 全流程：archify 生成的用户视角流程图 + 画布交互 + 真实状态染色 ─────
       图来自 lib/flow-diagram.svg（build-flow.mjs 从 docs/diagrams/用户流程节点图.html 抽出）。
       这里负责：注入 DOM、切主题、滚轮缩放、拖拽平移、按真实状态给节点/连线上色。 */
    var FLOW_STATUS = [
      { id: "entity", label: "实体 / 角色", hint: "你 · AI 助手", color: "#2563eb", colorDark: "#60a5fa" },
      { id: "idle", label: "还没经过", hint: "未开始", color: "#94a3b8", colorDark: "#64748b" },
      { id: "done", label: "已通过", hint: "步骤完成", color: "#16a34a", colorDark: "#4ade80" },
      { id: "pending", label: "待审批", hint: "等你确认", color: "#d97706", colorDark: "#fbbf24" },
      { id: "running", label: "进行中", hint: "正在执行", color: "#ea580c", colorDark: "#fb923c" },
      { id: "error", label: "出错", hint: "需要处理", color: "#dc2626", colorDark: "#f87171" }
    ];

    // 三个审核闸门：右上角开关、图上节点、对应连线。
    // 打开 = 流程停下等用户审核；关闭 = 节点隐藏，上下游用绕行线直接连上。
    var FLOW_GATES = [
      { key: "video", node: "reviewVideo", edge: "e-candidates-review", label: "视频筛选", pending: "待你审核", done: "已通过" },
      { key: "classify", node: "reviewComment", edge: "e-xlsx-review", label: "评论复核", pending: "待你复核", done: "已复核" },
      { key: "talk", node: "reviewTalk", edge: "e-leads-review", label: "话术审核", pending: "待你审核", done: "已审核" }
    ];

    // 全流程图里可点击进入对应页面的节点：节点 id → 右侧页面 id
    var FLOW_NODE_NAV = { goal: "goals", rules: "rules", talk: "talk", login: "settings" };

    function FlowLegend(props) {
      var dark = props.tone === "dark";
      return h("div", { className: "lgd-legend" },
        FLOW_STATUS.map(function (s) {
          return h("span", { key: s.id, className: "lgd-legend-i", title: s.hint },
            h("i", { style: { background: dark ? s.colorDark : s.color } }),
            s.label);
        }),
        h("span", { className: "lgd-legend-i lgd-legend-line", title: "箭头虚线沿方向流动，表示动作或数据在往下传" },
          h("i", { className: "lgd-legend-arrow" }),
          "流转方向")
      );
    }

    function flowApplyView(svg, v, vb) {
      if (!svg) return;
      var w = vb.w / v.k;
      var hh = vb.h / v.k;
      svg.setAttribute("viewBox", v.x + " " + v.y + " " + w + " " + hh);
    }

    /* @flow-dom:start */
    // 纯 DOM 的流程图状态同步（不依赖 React；验证脚本会把这一段原样抽出来跑）
    function flowSetNodeSub(svg, id, text) {
      var g = svg.querySelector('[data-node-id="' + id + '"]');
      if (!g) return;
      var t = g.querySelector('text[data-detail="context"]');
      if (!t) return;
      t.textContent = text || g.getAttribute("data-node-sublabel") || "";
    }

    function flowSetEdgeLabel(svg, edgeId, text) {
      if (!text) return;
      var g = svg.querySelector('g[data-edge-id="' + edgeId + '"]');
      if (!g) return;
      var t = g.querySelector("text");
      if (!t) return;
      t.textContent = text;
      var r = g.querySelector("rect.c-mask");
      if (!r) return;
      var w = 0;
      for (var i = 0; i < text.length; i++) w += /[\u4e00-\u9fa5]/.test(text.charAt(i)) ? 8 : 4.7;
      w = Math.round((w + 16.4) * 10) / 10;
      var cx = Number(t.getAttribute("x")) || 0;
      r.setAttribute("width", w);
      r.setAttribute("x", Math.round((cx - w / 2) * 10) / 10);
    }

    function flowSetApprovalLane(svg, hide) {
      var lane = svg.querySelector('[data-composition-frame-id="lane-4"]');
      if (!lane) return;
      lane.style.display = hide ? "none" : "";
      var ly = Number(lane.getAttribute("y")) + 22;
      var labels = svg.querySelectorAll("text");
      for (var i = 0; i < labels.length; i++) {
        if (Number(labels[i].getAttribute("y")) === ly) labels[i].style.display = hide ? "none" : "";
      }
    }

    /** 按闸门开关显隐审批节点与连线，并同步节点 / 连线上的文案。返回是否三个闸门全关。 */
    function flowApplyGates(svg, status) {
      var gates = (status && status.gates) || {};
      var nodes = (status && status.nodes) || {};
      var allOff = true;
      for (var gi = 0; gi < FLOW_GATES.length; gi++) {
        var g = FLOW_GATES[gi];
        var gate = gates[g.key] || { enabled: true };
        var on = gate.enabled !== false;
        if (on) allOff = false;
        var nodeEl = svg.querySelector('[data-node-id="' + g.node + '"]');
        if (nodeEl) nodeEl.style.display = on ? "" : "none";
        // 与审批节点相连的线（含标签）随节点一起隐藏
        var attached = svg.querySelectorAll('[data-edge-from="' + g.node + '"], [data-edge-to="' + g.node + '"]');
        for (var i = 0; i < attached.length; i++) {
          var el = attached[i];
          if (el.hasAttribute("data-bypass-for") || el.hasAttribute("data-bypass-label-for")) continue;
          el.style.display = on ? "" : "none";
        }
        // 绕行线反过来：闸门关掉才显示
        var by = svg.querySelectorAll('[data-bypass-for="' + g.node + '"], [data-bypass-label-for="' + g.node + '"]');
        for (var j = 0; j < by.length; j++) by[j].style.display = on ? "none" : "";
        var info = nodes[g.node] || {};
        if (!on) { flowSetNodeSub(svg, g.node, ""); continue; }
        var sub = (info.status === "pending" || info.status === "done") ? info.note : "";
        // 视频筛选节点可点击打开审核弹窗，副标题带「点击审核」提示
        if (g.key === "video" && sub) sub += " · 点击审核";
        flowSetNodeSub(svg, g.node, sub);
        flowSetEdgeLabel(svg, g.edge, info.status === "done" ? g.done : g.pending);
      }
      // 候选清单的文案跟着视频闸门走：已通过就说已通过，不再写"待你审核"
      var cand = nodes.candidates || {};
      var candText = cand.note || "";
      var vInfo = nodes.reviewVideo || {};
      if (candText && (gates.video || { enabled: true }).enabled !== false) {
        if (vInfo.status === "done") candText += " · 已通过";
        else if (vInfo.status === "pending") candText += " · 待审核";
      }
      flowSetNodeSub(svg, "candidates", candText);
      // 「目标录入」节点：显示目标数量，提示可点击打开目标页
      var goalInfo = nodes.goal || {};
      var goalText = goalInfo.status === "done" && goalInfo.note ? goalInfo.note + " · 点击打开" : "";
      flowSetNodeSub(svg, "goal", goalText);
      // 「账号登录态」节点：已登录时显示账号数，提示可点击打开账号与设置
      var loginInfo = nodes.login || {};
      var loginText = loginInfo.status === "done" && loginInfo.note ? loginInfo.note + " · 点击打开" : "";
      flowSetNodeSub(svg, "login", loginText);
      // 「抓评论并分类」节点：自动推进进行中 / 出错时把进度写到副标题上
      var fetchInfo = nodes.fetch || {};
      if ((fetchInfo.status === "running" || fetchInfo.status === "error") && fetchInfo.note) {
        var fetchNote = String(fetchInfo.note);
        if (fetchNote.length > 22) fetchNote = fetchNote.slice(0, 21) + "…";
        flowSetNodeSub(svg, "fetch", fetchNote);
      } else flowSetNodeSub(svg, "fetch", "");
      flowSetApprovalLane(svg, allOff);
      return allOff;
    }
    /* @flow-dom:end */

    function FlowPage(props) {
      var sid = props.sid;
      var st = React.useState({ text: "", error: "", loading: true });
      var box = st[0]; var setBox = st[1];
      var ss = React.useState({ nodes: {}, gates: {}, run: null, pending: 0, note: "" });
      var status = ss[0]; var setStatus = ss[1];
      var zs = React.useState(100);
      var zoomPct = zs[0]; var setZoomPct = zs[1];
      var ts = React.useState("");
      var toggling = ts[0]; var setToggling = ts[1];
      var nb = React.useState(false);
      var nextBusy = nb[0]; var setNextBusy = nb[1];
      var gd = React.useState(null); var gateDlg = gd[0]; var setGateDlg = gd[1];
      var pd = React.useState(false); var progOpen = pd[0]; var setProgOpen = pd[1];
      var logRef = React.useRef(null);
      var boxRef = React.useRef(null);
      var stageRef = React.useRef(null);
      var svgRef = React.useRef(null);
      var viewRef = React.useRef({ x: 0, y: 0, k: 1 });
      var vbRef = React.useRef({ w: 1132, h: 668 });
      var dragRef = React.useRef(null);
      var movedRef = React.useRef(false);
      function svgEl() {
        var s = svgRef.current || (stageRef.current && stageRef.current.querySelector("svg"));
        if (s) svgRef.current = s;
        return s;
      }
      function applyFlowStatus(d) {
        setStatus({ nodes: d.nodes || {}, gates: d.gates || {}, run: d.run || null, pending: Number(d.pending) || 0, note: "" });
      }

      React.useEffect(function () {
        var alive = true;
        fetch(withQuery("/api/leadgen/flow-svg", sid), { headers: { "cache-control": "no-cache" } })
          .then(function (r) {
            if (!r.ok) {
              return r.json().then(function (j) { throw new Error(j.error || ("HTTP " + r.status)); },
                function () { throw new Error("HTTP " + r.status); });
            }
            return r.text();
          })
          .then(function (t) { if (alive) setBox({ text: t, error: "", loading: false }); })
          .catch(function (e) { if (alive) setBox({ text: "", error: String(e.message || e), loading: false }); });
        return function () { alive = false; };
      }, [sid]);

      var runStatus = status.run && status.run.status ? String(status.run.status) : "";
      // 真实状态：推进中 / 进度弹窗打开时每 1.5 秒拉一次（实时进度），平时 5 秒；页面不可见时跳过
      React.useEffect(function () {
        if (!sid) return undefined;
        var alive = true;
        var timer = null;
        function schedule() {
          timer = setTimeout(load, (progOpen || runStatus === "running") ? 1500 : 5000);
        }
        function load() {
          if (document.hidden) { schedule(); return; }
          apiGet("/api/leadgen/flow-status", sid)
            .then(function (d) { if (alive) applyFlowStatus(d); })
            .catch(function (e) {
              if (alive) setStatus(function (old) {
                return { nodes: old.nodes || {}, gates: old.gates || {}, run: old.run || null, pending: old.pending || 0, note: "状态读取失败：" + String(e.message || e) };
              });
            })
            .then(function () { if (alive) schedule(); });
        }
        load();
        return function () { alive = false; clearTimeout(timer); };
      }, [sid, progOpen, runStatus]);

      // 进度弹窗打开时，日志自动滚到底部（看到最新一条）
      var logCount = status.run && Array.isArray(status.run.logs) ? status.run.logs.length : 0;
      React.useEffect(function () {
        if (progOpen && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
      }, [progOpen, logCount]);

      // 主题 + 状态 → 节点 data-state、连线 data-flow、闸门显隐与文案
      React.useEffect(function () {
        var svg = svgEl();
        if (!svg) return;
        svg.setAttribute("data-theme", props.tone === "dark" ? "dark" : "light");
        var nodes = status.nodes || {};
        var list = svg.querySelectorAll("[data-node-id]");
        for (var i = 0; i < list.length; i++) {
          var el = list[i];
          var info = nodes[el.getAttribute("data-node-id")];
          if (info && info.status) el.setAttribute("data-state", info.status);
        }
        var edges = svg.querySelectorAll("path[data-edge-from]");
        for (var j = 0; j < edges.length; j++) {
          var e = edges[j];
          var from = nodes[e.getAttribute("data-edge-from")];
          if (from && from.status && from.status !== "entity") e.setAttribute("data-flow", from.status);
          else e.removeAttribute("data-flow");
        }
        var allOff = flowApplyGates(svg, status);
        // 三个闸门全关 → 收掉审批泳道，画布高度跟着内容走
        var full = svg.getAttribute("data-vb-full") || "";
        var off = svg.getAttribute("data-vb-no-gates") || "";
        var want = (allOff && off) ? off : full;
        if (want && want !== (svg.getAttribute("data-vb-active") || "")) {
          var p = want.trim().split(/[\s,]+/).map(Number);
          if (p.length === 4 && p[2] > 0 && p[3] > 0) {
            svg.setAttribute("data-vb-active", want);
            svg.setAttribute("viewBox", "0 0 " + p[2] + " " + p[3]);
            vbRef.current = { w: p[2], h: p[3] };
            viewRef.current = { x: 0, y: 0, k: 1 };
            if (stageRef.current) stageRef.current.style.setProperty("--lgd-ar", String(p[2] / p[3]));
            setZoomPct(100);
          }
        }
      }, [box.text, props.tone, status]);

      // 初始化 viewBox（取 data-vb-full，而不是当前可能被缩放改过的 viewBox）
      React.useEffect(function () {
        var svg = svgEl();
        if (!svg) return;
        var vb = (svg.getAttribute("data-vb-full") || svg.getAttribute("viewBox") || "0 0 1132 668").trim().split(/[\s,]+/).map(Number);
        if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
          vbRef.current = { w: vb[2], h: vb[3] };
          if (stageRef.current) stageRef.current.style.setProperty("--lgd-ar", String(vb[2] / vb[3]));
        }
        viewRef.current = { x: 0, y: 0, k: 1 };
        setZoomPct(100);
      }, [box.text]);

      // 滚轮缩放（以鼠标位置为中心）
      React.useEffect(function () {
        var el = stageRef.current;
        if (!el) return undefined;
        function onWheel(e) {
          e.preventDefault();
          var svg = svgEl();
          if (!svg) return;
          var r = svg.getBoundingClientRect();
          if (!r.width || !r.height) return;
          var v = viewRef.current;
          var vb = vbRef.current;
          var fx = (e.clientX - r.left) / r.width;
          var fy = (e.clientY - r.top) / r.height;
          var factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
          var k2 = Math.max(0.4, Math.min(4, v.k * factor));
          var cx = v.x + fx * vb.w / v.k;
          var cy = v.y + fy * vb.h / v.k;
          v.k = k2;
          v.x = cx - fx * vb.w / k2;
          v.y = cy - fy * vb.h / k2;
          flowApplyView(svg, v, vb);
          setZoomPct(Math.round(k2 * 100));
        }
        el.addEventListener("wheel", onWheel, { passive: false });
        return function () { el.removeEventListener("wheel", onWheel); };
      }, [box.text]);

      function zoomBy(factor) {
        var svg = svgEl();
        if (!svg) return;
        var v = viewRef.current;
        var vb = vbRef.current;
        var k2 = Math.max(0.4, Math.min(4, v.k * factor));
        var cx = v.x + (vb.w / v.k) / 2;
        var cy = v.y + (vb.h / v.k) / 2;
        v.k = k2;
        v.x = cx - vb.w / k2 / 2;
        v.y = cy - vb.h / k2 / 2;
        flowApplyView(svg, v, vb);
        setZoomPct(Math.round(k2 * 100));
      }

      function resetView() {
        var svg = svgEl();
        if (!svg) return;
        viewRef.current = { x: 0, y: 0, k: 1 };
        flowApplyView(svg, viewRef.current, vbRef.current);
        setZoomPct(100);
      }

      function onPointerDown(e) {
        if (e.button !== 0) return;
        movedRef.current = false;
        var hit = e.target && e.target.closest ? e.target.closest("[data-node-id]") : null;
        // 记录按下的节点：指针捕获后 click 的 target 会变成舞台本身，靠它判断是否点在「目标录入」上
        dragRef.current = { x: e.clientX, y: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y, nodeId: hit ? hit.getAttribute("data-node-id") : "" };
        if (stageRef.current) stageRef.current.classList.add("is-dragging");
        try { stageRef.current && stageRef.current.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      }
      function onPointerMove(e) {
        var d = dragRef.current;
        var svg = svgEl();
        if (!d || !svg) return;
        if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) movedRef.current = true;
        var r = svg.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var v = viewRef.current;
        var vb = vbRef.current;
        var dx = (e.clientX - d.x) * (vb.w / v.k) / r.width;
        var dy = (e.clientY - d.y) * (vb.h / v.k) / r.height;
        v.x = d.vx - dx;
        v.y = d.vy - dy;
        flowApplyView(svg, v, vb);
      }
      function endDrag(e) {
        var d = dragRef.current;
        if (!d) return;
        dragRef.current = null;
        if (stageRef.current) stageRef.current.classList.remove("is-dragging");
        try { stageRef.current && stageRef.current.releasePointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        if (e.type !== "pointerup" || movedRef.current || !d.nodeId) return;
        // 视频筛选：点一下弹出「通过审核 / 前往审核」；其余可点击节点跳到对应页面
        if (d.nodeId === "reviewVideo") { setGateDlg({ busy: false, err: "" }); return; }
        var nav = FLOW_NODE_NAV[d.nodeId];
        if (nav && props.onNav) props.onNav(nav);
      }
      function onStageKeyDown(e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        var t = e.target;
        var node = t && t.closest ? t.closest("[data-node-id]") : null;
        if (!node) return;
        var id = node.getAttribute("data-node-id");
        if (id === "reviewVideo") { e.preventDefault(); setGateDlg({ busy: false, err: "" }); return; }
        var nav = FLOW_NODE_NAV[id];
        if (nav && props.onNav) { e.preventDefault(); props.onNav(nav); }
      }

      // 「视频筛选」弹窗：前往审核（跳到抓取结果页逐条审）或通过审核（整批确认，默认通过的生效）
      function closeGateDlg() { if (gateDlg && gateDlg.busy) return; setGateDlg(null); }
      function approveGate() {
        if (gateDlg && gateDlg.busy) return;
        setGateDlg({ busy: true, err: "" });
        apiPost("/api/leadgen/runs/approve", sid, {})
          .then(function () {
            setGateDlg(null);
            return apiGet("/api/leadgen/flow-status", sid).then(function (d) { applyFlowStatus(d); });
          })
          .catch(function (e) { setGateDlg(function (o) { return o ? Object.assign({}, o, { busy: false, err: "通过审核失败：" + String(e.message || e) }) : o; }); });
      }
      function goReview() {
        if (gateDlg && gateDlg.busy) return;
        setGateDlg(null);
        if (props.onNav) props.onNav("results");
      }

      function toggleGate(key) {
        var gate = (status.gates || {})[key];
        var next = !(gate && gate.enabled !== false);
        if (toggling) return;
        setToggling(key);
        apiPost("/api/leadgen/flow/toggle", sid, { node: key, enabled: next })
          .then(function () {
            // 先本地改状态（开关立刻响应），再拉一次权威状态
            setStatus(function (old) {
              var gates = {};
              for (var k in (old.gates || {})) gates[k] = old.gates[k];
              gates[key] = { enabled: next };
              return { nodes: old.nodes || {}, gates: gates, run: old.run || null, pending: old.pending || 0, note: old.note || "" };
            });
            return apiGet("/api/leadgen/flow-status", sid)
              .then(function (d) { applyFlowStatus(d); })
              .catch(function () { /* 保留本地状态，下一轮轮询会纠正 */ });
          })
          .catch(function (e) {
            setStatus(function (old) { return { nodes: old.nodes || {}, gates: old.gates || {}, run: old.run || null, pending: old.pending || 0, note: "切换失败：" + String(e.message || e) }; });
          })
          .then(function () { setToggling(""); });
      }

      // 下一步：立即执行下一个可执行的节点（与自动推进互补，用于解卡）
      function manualNext() {
        if (nextBusy || (status.run && status.run.status === "running")) return;
        setNextBusy(true);
        apiPost("/api/leadgen/flow/next", sid, {})
          .then(function () {
            return apiGet("/api/leadgen/flow-status", sid).then(function (st) { applyFlowStatus(st); });
          })
          .catch(function (e) {
            setStatus(function (old) {
              return { nodes: old.nodes || {}, gates: old.gates || {}, run: old.run || null, pending: old.pending || 0, note: "下一步失败：" + String(e.message || e) };
            });
          })
          .then(function () { setNextBusy(false); });
      }

      if (box.loading) return h("div", { className: "lg-muted" }, "读取流程图…");
      if (box.error) return h("div", { className: "lg-note is-err" }, "流程图读取失败：" + box.error);
      var run = status.run || null;
      var runSt = run && run.status ? String(run.status) : "";
      var runText = run && run.message ? String(run.message) : "";
      var runErr = run && run.error ? String(run.error) : "";
      var pendingN = Number(status.pending) || 0;
      var totalN = run ? (Number(run.total) || 0) : 0;
      var doneN = run ? (Number(run.done) || 0) : 0;
      if (doneN > totalN) doneN = totalN;
      var pctN = totalN > 0 ? Math.max(0, Math.min(100, Math.round(doneN / totalN * 1000) / 10)) : 0;
      var curN = run ? (Number(run.current) || 0) : 0;
      var logs = run && Array.isArray(run.logs) ? run.logs : [];
      var agoText = "";
      if (run && run.updatedAt) {
        var agoMs = Date.now() - new Date(run.updatedAt).getTime();
        if (isFinite(agoMs) && agoMs >= 0) agoText = agoMs < 60000 ? Math.max(0, Math.round(agoMs / 1000)) + " 秒前" : Math.round(agoMs / 60000) + " 分钟前";
      }
      var elapsedText = "";
      if (run && run.startedAt) {
        var elS = Math.max(0, Math.round((Date.now() - new Date(run.startedAt).getTime()) / 1000));
        var eh = Math.floor(elS / 3600), em = Math.floor((elS % 3600) / 60), es = elS % 60;
        elapsedText = (eh ? eh + " 小时 " : "") + (em ? em + " 分 " : "") + es + " 秒";
      }
      var stateLabel = runSt === "running" ? "推进中" : runSt === "error" ? "已中断" : runSt === "waiting_review" ? "等待审核" : runSt === "done" ? "已完成" : "未在运行";
      var stateClass = runSt === "running" ? "" : runSt === "error" ? "is-err" : runSt === "waiting_review" ? "is-warn" : runSt === "done" ? "is-ok" : "is-idle";
      var idlePending = (runSt === "" || runSt === "idle") && pendingN > 0;
      var idleWhy = "当前没有任务在运行：还有 " + pendingN + " 个已通过审核的视频待抓（任务尚未启动，或上一次推进已停止）";
      var stageText = run && run.stageLabel ? String(run.stageLabel) + (run.detail ? " · " + String(run.detail) : "") : (run && run.detail ? String(run.detail) : "");
      var barClass = status.note || runSt === "error" || idlePending ? "is-err" : runSt === "running" ? "is-run" : runSt === "waiting_review" ? "is-warn" : runSt === "done" ? "is-ok" : "";
      var barLabel = status.note ? "状态读取失败" : runSt === "error" ? "任务中断" : idlePending ? "没有任务在运行" : stateLabel;
      var barMsg = status.note ? status.note : runSt === "error" ? (runErr || runText || "任务已中断") : idlePending ? idleWhy : (runSt === "running" && stageText ? (runText ? runText + " · " : "") + stageText : runText);
      var nextHint = (pendingN > 0 && runSt !== "running")
        ? "下一步「抓评论并分类」还有 " + pendingN + " 个已通过审核的视频待抓：点「下一步」立即开始（或等自动推进）"
        : "";
      var headText = status.note ? status.note : (runText || nextHint || "审核开：停在节点等你确认 · 审核关：AI 过一遍，直接连到下一步");
      var progDlg = h(Modal, {
        open: !!progOpen, title: "任务进度", width: 640, maskClosable: true, getContainer: false,
        onCancel: function () { setProgOpen(false); },
        footer: [
          h(Button, { key: "close", onClick: function () { setProgOpen(false); } }, "关闭"),
          (runSt === "error" || idlePending) ? h(Button, { key: "next", type: "primary", loading: nextBusy, disabled: nextBusy, onClick: manualNext }, "下一步") : null
        ].filter(Boolean)
      }, h("div", { className: "lgd-pd" },
        h("div", { className: "lgd-pd-top" },
          h("span", { className: "lgd-pd-badge " + stateClass }, stateLabel),
          h("span", { className: "lgd-pd-meta" }, (elapsedText ? "已运行 " + elapsedText : "") + (agoText ? (elapsedText ? " · " : "") + "最后更新 " + agoText : ""))
        ),
        (runSt === "error" && (runErr || runText)) ? h("div", { className: "lgd-pd-err", role: "alert" }, "中断原因：" + (runErr || runText)) : null,
        idlePending ? h("div", { className: "lgd-pd-err", role: "alert" }, idleWhy) : null,
        status.note ? h("div", { className: "lgd-pd-err", role: "alert" }, "状态读取失败：" + status.note) : null,
        runSt === "waiting_review" ? h("div", { className: "lgd-pd-ok" }, runText || "等待你审核") : null,
        runSt === "done" ? h("div", { className: "lgd-pd-ok is-done" }, runText || "已推进到当前可执行的最后一步") : null,
        h("div", { className: "lgd-pd-pbar " + (runSt === "error" ? "is-err" : ""), role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pctN }, h("i", { style: { width: pctN + "%" } })),
        h("div", { className: "lgd-pd-nums" },
          h("span", null, h("b", null, doneN), " / ", h("b", null, totalN), " 个视频（", pctN, "%）"),
          h("span", null, "成功 ", h("b", null, Number(run && run.ok) || 0)),
          h("span", null, "失败 ", h("b", null, Number(run && run.failed) || 0)),
          h("span", null, "剩余 ", h("b", null, Math.max(0, totalN - doneN)))
        ),
        h("dl", { className: "lgd-pd-grid" },
          h("dt", null, "当前视频"), h("dd", null, curN ? ("第 " + curN + " / " + totalN + " 个" + (run && run.currentId ? " · " + String(run.currentId) : "")) : "—"),
          (run && run.currentUrl) ? h("dt", null, "链接") : null, (run && run.currentUrl) ? h("dd", null, String(run.currentUrl)) : null,
          h("dt", null, "当前阶段"), h("dd", null, stageText || "—"),
          h("dt", null, "最后日志"), h("dd", null, (run && run.lastLine) || "—"),
          (run && run.startedAt) ? h("dt", null, "开始时间") : null, (run && run.startedAt) ? h("dd", null, fmtTime(run.startedAt)) : null
        ),
        h("div", { className: "lgd-pd-log", ref: logRef },
          logs.length ? logs.map(function (l, i) { return h("div", { key: i }, h("span", { className: "t" }, l && l.t ? l.t : ""), l && l.m ? String(l.m) : ""); })
            : h("div", { className: "empty" }, "还没有日志：点「下一步」开始后，这里会实时显示每一步的进度。")
        )
      ));
      return h("div", { className: "lgd-flow", ref: boxRef },
        h("div", { className: "lgd-head" },
          h("div", { className: "lgd-head-t" },
            h("b", null, "全流程"),
            h("span", null, headText)
          ),
          h("div", { className: "lgd-gates", role: "group", "aria-label": "流程操作与审核节点开关" },
            h("button", { type: "button", className: "lgd-pbtn", title: "查看实时进度、当前阶段与日志", onClick: function () { setProgOpen(true); } }, "进度"),
            h("button", {
              type: "button", className: "lgd-next",
              disabled: nextBusy || runSt === "running",
              title: "立即执行下一个可执行的节点：已抓过的视频自动跳过；停在需要你审核的节点时不会绕过审核",
              onClick: manualNext
            }, nextBusy ? "提交中…" : (runSt === "running" ? "推进中…" : "下一步")),
            h("em", null, "审核"),
            FLOW_GATES.map(function (g) {
              var gate = (status.gates || {})[g.key] || { enabled: true };
              var on = gate.enabled !== false;
              return h("button", {
                key: g.key, type: "button", className: "lgd-sw",
                "aria-pressed": on, "aria-label": g.label + "审核" + (on ? "开" : "关"),
                title: on ? g.label + "：开启人工审核，流程会停下等你" : g.label + "：已关闭人工审核，AI 过一遍即可",
                disabled: !!toggling,
                onClick: function () { toggleGate(g.key); }
              },
                h("i", { "aria-hidden": "true" }),
                h("span", null, g.label + " · " + (on ? "审核开" : "审核关"))
              );
            })
          )
        ),
        (barClass && barMsg) ? h("div", { className: "lgd-runbar " + barClass, role: (barClass === "is-err" ? "alert" : "status") },
          (barClass === "is-run") ? h("i", { className: "lgd-spin", "aria-hidden": "true" }) : null,
          h("b", null, barLabel),
          h("span", { className: "lgd-rb-msg" }, barMsg),
          (runSt === "running") ? h("span", { className: "lgd-pbar", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pctN }, h("i", { style: { width: pctN + "%" } })) : null,
          (runSt === "running") ? h("span", null, "· " + doneN + "/" + totalN + " · " + pctN + "%") : null,
          h("button", { type: "button", className: "lgd-pbtn", onClick: function () { setProgOpen(true); } }, "查看进度")
        ) : null,
        h("div", { className: "lgd-canvas" },
          h("div", {
            className: "lgd-stage", ref: stageRef,
            onPointerDown: onPointerDown, onPointerMove: onPointerMove,
            onPointerUp: endDrag, onPointerCancel: endDrag,
            onKeyDown: onStageKeyDown,
            onDoubleClick: resetView,
            dangerouslySetInnerHTML: { __html: box.text }
          })
        ),
        h("div", { className: "lgd-bar" },
          h(FlowLegend, { tone: props.tone }),
          h("div", { className: "lgd-zoom" },
            h("button", { type: "button", className: "lgd-zbtn", title: "缩小", onClick: function () { zoomBy(1 / 1.25); } }, "−"),
            h("span", { className: "lgd-zval" }, zoomPct + "%"),
            h("button", { type: "button", className: "lgd-zbtn", title: "放大", onClick: function () { zoomBy(1.25); } }, "+"),
            h("button", { type: "button", className: "lgd-zbtn lgd-zfit", title: "适应窗口（也可双击画布）", onClick: resetView }, "适应")
          )
        ),
        h(Modal, {
          open: !!gateDlg, title: "视频筛选", width: 480, maskClosable: false,
          onCancel: closeGateDlg,
          footer: gateDlg ? [
            h(Button, { key: "cancel", disabled: !!gateDlg.busy, onClick: closeGateDlg }, "取消"),
            h(Button, { key: "go", disabled: !!gateDlg.busy, onClick: goReview }, "前往审核"),
            h(Button, { key: "ok", type: "primary", loading: !!gateDlg.busy, onClick: approveGate }, "通过审核")
          ] : null
        },
          gateDlg ? h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
            h("div", { style: { fontSize: "13px", lineHeight: 1.6 } },
              (status.nodes.reviewVideo && status.nodes.reviewVideo.note) ? String(status.nodes.reviewVideo.note) : "等待你审核候选视频"),
            h("div", { className: "lg-muted", style: { fontSize: "12px", lineHeight: 1.6 } },
              "「通过审核」：未标记不通过的候选按默认通过处理，随后自动开始下一个节点（抓评论并分类 Fn2），直到完成或停在下一个需要你审核的节点；「前往审核」：到「抓取结果」逐条审核（默认通过，不通过需填理由）。"),
            gateDlg.err ? h("div", { className: "lg-note is-err" }, gateDlg.err) : null
          ) : null
        ),
        progDlg
      );
    }
    /* ── 本次目标：可以录入多个目标，每条都能修改 / 删除 ──────────────────
       目标只描述「想找什么人」；分类、评级、话术始终共用会话里同一套规则。
       找视频时 AI 会先理解这些目标：相似的合并成一次搜索，不同的分开搜索。 */
    function GoalsPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/goals", sid);
      var ms = React.useState(""); var msg = ms[0]; var setMsg = ms[1];
      var ns = React.useState(""); var draft = ns[0]; var setDraft = ns[1];
      var es = React.useState(null); var editing = es[0]; var setEditing = es[1];
      var bs = React.useState(false); var busy = bs[0]; var setBusy = bs[1];
      if (g.state.loading) return h(Muted, null, "读取目标…");
      if (g.state.error) return h(Err, null, "读取失败：" + g.state.error);
      var goals = (g.state.data && g.state.data.goals) || [];

      function post(body, okText) {
        if (busy) return Promise.resolve(false);
        setBusy(true);
        return apiPost("/api/leadgen/goals", sid, body)
          .then(function () { setMsg(okText); g.reload(true); return true; })
          .catch(function (e) { setMsg("操作失败：" + String(e.message || e)); return false; })
          .then(function (ok) { setBusy(false); return ok; });
      }
      function add() {
        var t = draft.trim();
        if (!t) { setMsg("先输入一句目标"); return; }
        post({ action: "add", text: t }, "已添加目标").then(function (ok) { if (ok) setDraft(""); });
      }
      function save() {
        if (!editing) return;
        var t = String(editing.text || "").trim();
        if (!t) { setMsg("目标不能为空"); return; }
        post({ action: "update", id: editing.id, text: t }, "已保存修改").then(function (ok) { if (ok) setEditing(null); });
      }
      function remove(id) {
        post({ action: "remove", id: id }, "已删除目标");
      }
      return h("div", { className: "lg-goals" },
        h("div", { className: "lg-hero" },
          h("span", { className: "lg-hero-dot" }),
          h("div", { style: { flex: "1" } },
            h("h1", null, "本次目标（" + goals.length + "）"),
            h("p", null, "目标可以有多个。找视频时 AI 会先理解这些目标：相似的合并成一次搜索，不同的分开搜索；判断标准与话术始终只有一套，所有目标共用。")
          )
        ),
        msg ? h("div", { className: "lg-note " + (/失败|不能为空|先输入/.test(msg) ? "is-err" : "is-ok") }, msg) : null,
        h(Card, null,
          h("p", { style: S.cardTitle }, "录入目标"),
          h(Input.TextArea, {
            autoSize: { minRows: 2 },
            value: draft,
            placeholder: "一句话描述想找的人，例如：土木转行学编程的年轻人",
            onChange: function (e) { setDraft(e.target.value); },
            onKeyDown: function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); } }
          }),
          h("div", { style: S.row },
            h(Btn, { primary: true, disabled: busy, onClick: add }, "添加目标"),
            h(Muted, null, "Ctrl + Enter 快速添加")
          )
        ),
        h(Card, null,
          h("p", { style: S.cardTitle }, "目标清单"),
          !goals.length ? h("div", { className: "lg-note" }, "还没有目标。在上面写一句想法，它就会成为本次的第一个目标。") :
            goals.map(function (goal, i) {
              var isEdit = editing && editing.id === goal.id;
              return h("div", { key: goal.id, className: "lg-goal" },
                h("span", { className: "lg-goal-i lg-mono" }, String(i + 1)),
                h("div", { style: { flex: "1", minWidth: 0 } },
                  isEdit
                    ? h(Input.TextArea, {
                        autoSize: { minRows: 2 },
                        value: editing.text,
                        onChange: function (e) { setEditing({ id: goal.id, text: e.target.value }); }
                      })
                    : h("div", { className: "lg-goal-t" }, goal.text),
                  h("div", { className: "lg-goal-m" }, "更新于 " + fmtTime(goal.updatedAt || goal.createdAt))
                ),
                h("div", { className: "lg-goal-act" },
                  isEdit
                    ? [h(Btn, { key: "s", primary: true, disabled: busy, onClick: save }, "保存"),
                       h(Btn, { key: "c", onClick: function () { setEditing(null); } }, "取消")]
                    : [h(Btn, { key: "e", onClick: function () { setMsg(""); setEditing({ id: goal.id, text: goal.text }); } }, "编辑"),
                       h(Btn, { key: "d", disabled: busy, onClick: function () { remove(goal.id); } }, "删除")]
                )
              );
            })
        ),
        h(Card, null,
          h("p", { style: S.cardTitle }, "共用规则"),
          h(Muted, null, "所有目标共用会话里的同一套判断标准与话术；目标本身不带规则。改规则请到「判断标准」与「开场话术」。"),
          h("div", { style: S.row },
            h(Btn, { onClick: function () { props.onNav && props.onNav("rules"); } }, "去看判断标准"),
            h(Btn, { onClick: function () { props.onNav && props.onNav("flow"); } }, "回到全流程")
          )
        )
      );
    }

    /* ── 判断标准页：只维护「评论分类标准」────────────────────────────────
       用户只维护评论分类细则（表格 + 表单增删改）；评级标准与判定词表由 AI 在后台维护，
       不在界面展示（数据仍保留在版本快照里，保存时原样带回）。
       数据校验与增删改统一走 lib/rules-model.js（与自测共用）。
       所有改动先落到草稿，点「保存为新版本」才 POST /rules/add；原版本不受影响。 */
    var REPLY_OPTIONS = ["需回复", "无需回复", "待人工"];
    var RULES_CAT_TONE = { A: "red", B: "orange", C: "default", D: "purple", E: "default" };
    var RULES_REPLY_TONE = { "需回复": "green", "无需回复": "default", "待人工": "orange" };

    function RulesField(props) {
      return h("label", { style: { display: "flex", flexDirection: "column", gap: "4px" } },
        h("span", { style: { fontSize: "12.5px", fontWeight: 600 } }, props.label,
          props.required ? h("em", { style: { color: "#dc2626", fontStyle: "normal", marginLeft: "2px" } }, "*") : null),
        props.children,
        props.help ? h("span", { className: "lg-muted" }, props.help) : null
      );
    }

    function RulesFormModal(props) {
      return h(Modal, {
        open: !!props.open, title: props.title, onCancel: props.onCancel, onOk: props.onSubmit,
        okText: "确定", cancelText: "取消", width: 640, maskClosable: false, confirmLoading: !!props.busy
      },
        props.error ? h(Alert, { type: "error", showIcon: true, message: props.error, style: { marginBottom: "10px" } }) : null,
        h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } }, props.children)
      );
    }

    // 删除确认气泡（判断标准页与开场话术页共用）
    function delBtn(title, desc, onConfirm) {
      return h(Popconfirm, { title: title, description: desc || undefined, okText: "删除", cancelText: "取消", okButtonProps: { danger: true }, onConfirm: onConfirm },
        h(Button, { size: "small", type: "text", danger: true }, "删除"));
    }

    function RulesPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/rules", sid);
      var ms = React.useState(null); var msg = ms[0]; var setMsg = ms[1];
      var vs = React.useState(null); var viewNo = vs[0]; var setViewNo = vs[1];
      var ds = React.useState(null); var draft = ds[0]; var setDraft = ds[1];
      var fs = React.useState(null); var form = fs[0]; var setForm = fs[1];
      var ss = React.useState(false); var saving = ss[0]; var setSaving = ss[1];
      var data = g.state.data;

      // 数据加载 / 保存 / 替换版本后，草稿重置为当前版本内容
      React.useEffect(function () {
        if (data) setDraft(cleanRulesData(data.currentData || {}));
      }, [data]);

      if (g.state.loading) return h(Muted, null, "读取规则…");
      if (g.state.error) return h(Err, null, "读取失败：" + g.state.error);
      if (!draft) return h(Muted, null, "读取规则…");

      var base = cleanRulesData(data.currentData || {});
      var dirty = JSON.stringify(cleanRulesData(draft)) !== JSON.stringify(base);
      var versions = data.versions || [];
      var curNo = Number(data.current);
      var selNo = viewNo == null ? curNo : Number(viewNo);
      var selVer = versions.filter(function (v) { return Number(v.no) === selNo; })[0] || null;
      var selIsCurrent = selNo === curNo;

      function patch(fn) {
        setDraft(function (old) { var next = cleanRulesData(old); fn(next); return next; });
        setMsg(null);
      }

      // 规则版本下拉：选中的版本只在下方信息条里查看；要切回该版本需点「替换为当前版本」
      function pickVersion(no) {
        var n = Number(no);
        setViewNo(n === curNo ? null : n);
        setMsg(null);
      }

      function switchTo(no) {
        if (dirty) { setMsg({ kind: "err", text: "有未保存的修改：请先「保存为新版本」或「放弃修改」，再替换版本。" }); return; }
        apiPost("/api/leadgen/rules/switch", sid, { version: no })
          .then(function () { setMsg({ kind: "ok", text: "已切换到 v" + no }); setViewNo(null); setForm(null); g.reload(); })
          .catch(function (e) { setMsg({ kind: "err", text: "切换失败：" + String(e.message || e) }); });
      }

      function discard() {
        setDraft(cleanRulesData(data.currentData || {}));
        setForm(null);
        setMsg({ kind: "ok", text: "已放弃未保存的修改" });
      }

      function saveNew() {
        if (saving || !dirty) return;
        setSaving(true);
        var payload = cleanRulesData(draft);
        var changed = diffOf(base, payload).length;
        apiPost("/api/leadgen/rules/add", sid, {
          payload: payload, source: "manual", note: "手动维护",
          summary: "手动维护（" + changed + " 处变更）"
        })
          .then(function (r) { setMsg({ kind: "ok", text: "已新增 v" + r.version.no + "（" + r.diff.length + " 处变更）" }); setViewNo(null); setForm(null); g.reload(); })
          .catch(function (e) { setMsg({ kind: "err", text: "保存失败：" + String(e.message || e) }); })
          .then(function () { setSaving(false); });
      }

      /* ── 表单：只维护评论分类 ─────────────────────────────────────── */
      function setFormVal(k, v) {
        setForm(function (f) {
          if (!f) return f;
          var vals = Object.assign({}, f.values); vals[k] = v;
          return Object.assign({}, f, { values: vals, error: "" });
        });
      }

      function openCat(code) {
        if (!selIsCurrent) return;
        var c = code ? (draft.categories[code] || {}) : null;
        var maxOrder = 0;
        Object.keys(draft.categories).forEach(function (k) { maxOrder = Math.max(maxOrder, Number(draft.categories[k].order) || 0); });
        setMsg(null);
        setForm({
          mode: code ? "edit" : "add", key: code || "", error: "",
          values: c
            ? { code: code, name: c.name || "", trait: c.trait || "", reply: c.reply || "", order: c.order == null ? 0 : Number(c.order) }
            : { code: "", name: "", trait: "", reply: "需回复", order: maxOrder + 1 }
        });
      }

      function submitForm() {
        if (!form) return;
        var f = form; var v = f.values;
        var err = validateCategory(draft, f.mode, f.key, v);
        if (err) { setForm(Object.assign({}, f, { error: err })); return; }
        patch(function (next) { upsertCategory(next, f.mode, f.key, v); });
        setForm(null);
      }

      function renderForm() {
        var f = form; var v = f.values;
        var title = f.mode === "edit" ? "编辑分类 " + f.key : "新增分类";
        var fields = [
          h(RulesField, { key: "code", label: "编码", required: true, help: f.mode === "edit" ? "编码是分类的唯一标识，创建后不可修改" : "字母开头，1~8 位字母 / 数字 / 下划线 / 短横线" },
            h(Input, { value: v.code, disabled: f.mode === "edit", maxLength: 8, placeholder: "如 F", onChange: function (e) { setFormVal("code", e.target.value); } })),
          h(RulesField, { key: "name", label: "名称", required: true },
            h(Input, { value: v.name, placeholder: "如 F-合作咨询", onChange: function (e) { setFormVal("name", e.target.value); } })),
          h(RulesField, { key: "trait", label: "判定标准", required: true },
            h(Input.TextArea, { autoSize: { minRows: 2, maxRows: 5 }, value: v.trait, placeholder: "什么样的评论归到这一类", onChange: function (e) { setFormVal("trait", e.target.value); } })),
          h(RulesField, { key: "reply", label: "回复处理", help: "AI 看到这类评论后要不要回复" },
            h(Select, { value: v.reply || undefined, style: { width: "100%" }, placeholder: "选择回复处理", options: REPLY_OPTIONS.map(function (x) { return { value: x, label: x }; }), onChange: function (val) { setFormVal("reply", val); } })),
          h(RulesField, { key: "order", label: "顺序", required: true, help: "数字越小越靠前" },
            h(InputNumber, { value: v.order == null || v.order === "" ? null : Number(v.order), style: { width: 140 }, onChange: function (val) { setFormVal("order", val); } }))
        ];
        return h(RulesFormModal, { open: true, title: title, error: f.error, onCancel: function () { setForm(null); }, onSubmit: submitForm }, fields);
      }

      /* ── 表格数据 ─────────────────────────────────────────────────── */
      // 选中历史版本时表格只读展示那一版的内容；切回当前版本继续编辑草稿
      var shownCats = selIsCurrent ? draft.categories : (((selVer && selVer.data) || {}).categories || {});
      var catRows = Object.keys(shownCats).map(function (code) { return Object.assign({ code: code }, shownCats[code] || {}); })
        .sort(function (a, b) { return (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.code).localeCompare(String(b.code)); });

      var catCols = [
        { title: "顺序", dataIndex: "order", width: 64, align: "center", render: function (v) { return String(v == null ? "" : v); } },
        { title: "编码", dataIndex: "code", width: 76, render: function (v) { return h(Tag, { color: RULES_CAT_TONE[v] || "default", style: { margin: 0, fontWeight: 600 } }, v); } },
        { title: "名称", dataIndex: "name", width: 150, render: function (v) { return h("strong", null, v || "-"); } },
        { title: "判定标准", dataIndex: "trait", render: function (v) { return v || h(Muted, null, "（未填写）"); } },
        { title: "回复处理", dataIndex: "reply", width: 96, render: function (v) { return v ? h(Tag, { color: RULES_REPLY_TONE[v] || "default", style: { margin: 0 } }, v) : "-"; } },
        { title: "操作", key: "op", width: 132, render: function (_, r) {
            return h(Space, { size: 0 },
              h(Button, { size: "small", type: "link", onClick: function () { openCat(r.code); } }, "编辑"),
              delBtn("删除分类 " + r.code + "？", "保存为新版本后生效；旧版本仍可回滚。", function () { patch(function (next) { removeCategory(next, r.code); }); }));
          } }
      ];
      if (!selIsCurrent) catCols = catCols.filter(function (c) { return c.key !== "op"; });

      function section(title, desc, actions, table) {
        return h(Card, null,
          h("div", { className: "lg-rules-hd" },
            h("div", null, h("p", { style: S.cardTitle }, title), desc ? h(Muted, null, desc) : null),
            h(Space, { size: 8, wrap: true }, actions)
          ),
          table);
      }

      var versionOpts = versions.slice().reverse().map(function (v) {
        return { value: Number(v.no), label: "v" + v.no + (Number(v.no) === curNo ? " · 当前" : "") + " · " + (SOURCE_LABEL[v.source] || v.source || "") };
      });

      return h("div", { className: "lg-rules" },
        h("div", { className: "lg-rules-bar" },
          h("div", { style: { flex: "1 1 380px", minWidth: 0 } },
            h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
              h("b", { style: { fontSize: "13.5px" } }, "判断标准"),
              dirty ? h(Tag, { color: "orange", style: { margin: 0 } }, "有未保存的修改") : h(Tag, { color: "default", style: { margin: 0 } }, "与已保存版本一致"),
              h("span", { style: { display: "inline-flex", alignItems: "center", gap: "6px" } },
                h("span", { className: "lg-muted", style: { fontSize: "12.5px" } }, "规则版本"),
                h(Select, {
                  size: "small", style: { minWidth: 176 }, value: selNo, options: versionOpts, onChange: pickVersion,
                  "aria-label": "规则版本"
                })
              )
            ),
            h("div", { className: "lg-muted", style: { marginTop: "3px" } }, selIsCurrent
              ? "改完保存为新版本。"
              : "历史版本，只读。")
          ),
          h(Space, { size: 8, wrap: true },
            selIsCurrent ? [
              h(Btn, { key: "discard", disabled: !dirty || saving, onClick: discard }, "放弃修改"),
              h(Btn, { key: "save", primary: true, disabled: !dirty || saving, onClick: saveNew }, saving ? "保存中…" : "保存为新版本")
            ] : [
              h(Btn, { key: "switch", primary: true, onClick: function () { switchTo(selVer.no); } }, "替换为当前版本")
            ])
        ),
        msg ? (msg.kind === "err" ? h(Err, null, msg.text) : h(Ok, null, msg.text)) : null,
        section("评论分类标准", "",
          selIsCurrent ? [h(Btn, { onClick: function () { openCat(""); } }, "新增分类")] : [],
          h(Table, { rowKey: "code", size: "small", columns: catCols, dataSource: catRows, pagination: false, scroll: { x: 860 }, locale: { emptyText: "还没有分类，点「新增分类」" } })),
        form ? renderForm() : null,
      );
    }

    /* ── 开场话术页：按「需回复」的判断标准维护话术 ─────────────────────────
       左侧列出判断标准里回复处理为「需回复」的分类，右侧维护该分类下的话术：
       每条话术 = 模板内容 + 顺序 + 给 AI 看的生成说明。
       数据校验与增删改统一走 lib/talk-model.js（与自测共用）。
       所有改动先落到草稿，点「保存为新版本」才 POST /talk/add；原版本不受影响。 */
    function TalkPage(props) {
      var sid = props.sid;
      var t = useGet("/api/leadgen/talk", sid);
      var r = useGet("/api/leadgen/rules", sid);
      var ms = React.useState(null); var msg = ms[0]; var setMsg = ms[1];
      var vs = React.useState(null); var viewNo = vs[0]; var setViewNo = vs[1];
      var ds = React.useState(null); var draft = ds[0]; var setDraft = ds[1];
      var fs = React.useState(null); var form = fs[0]; var setForm = fs[1];
      var ss = React.useState(false); var saving = ss[0]; var setSaving = ss[1];
      var cs = React.useState(""); var selCode = cs[0]; var setSelCode = cs[1];
      var data = t.state.data;
      var rulesData = r.state.data;

      // 数据加载 / 保存 / 替换版本后，草稿重置为当前版本内容
      React.useEffect(function () {
        if (data) setDraft(cleanTalkData(data.currentData || {}));
      }, [data]);

      if (t.state.loading || r.state.loading) return h(Muted, null, "读取话术…");
      if (t.state.error) return h(Err, null, "读取失败：" + t.state.error);
      if (r.state.error) return h(Err, null, "读取判断标准失败：" + r.state.error);
      if (!draft) return h(Muted, null, "读取话术…");

      var base = cleanTalkData(data.currentData || {});
      var dirty = JSON.stringify(cleanTalkData(draft)) !== JSON.stringify(base);
      var versions = data.versions || [];
      var curNo = Number(data.current);
      var selNo = viewNo == null ? curNo : Number(viewNo);
      var selVer = versions.filter(function (v) { return Number(v.no) === selNo; })[0] || null;
      var selIsCurrent = selNo === curNo;

      // 左侧只列「需回复」的判断标准；选中的分类不存在时回落到第一条
      var cats = replyCategories(rulesData.currentData || {});
      var catMap = {};
      cats.forEach(function (c) { catMap[c.code] = c; });
      var shownCode = catMap[selCode] ? selCode : (cats.length ? cats[0].code : "");
      var shownCat = catMap[shownCode] || null;
      // 选中历史版本时右侧只读展示那一版的话术；切回当前版本继续编辑草稿
      var shownTemplates = selIsCurrent ? draft : cleanTalkData((selVer && selVer.data) || {});

      function patch(fn) {
        setDraft(function (old) { var next = cleanTalkData(old); fn(next); return next; });
        setMsg(null);
      }

      function pickVersion(no) {
        var n = Number(no);
        setViewNo(n === curNo ? null : n);
        setForm(null);
        setMsg(null);
      }

      function switchTo(no) {
        if (dirty) { setMsg({ kind: "err", text: "有未保存的修改：请先「保存为新版本」或「放弃修改」，再替换版本。" }); return; }
        apiPost("/api/leadgen/talk/switch", sid, { version: no })
          .then(function () { setMsg({ kind: "ok", text: "已切换到 v" + no }); setViewNo(null); setForm(null); t.reload(); })
          .catch(function (e) { setMsg({ kind: "err", text: "切换失败：" + String(e.message || e) }); });
      }

      function discard() {
        setDraft(cleanTalkData(data.currentData || {}));
        setForm(null);
        setMsg({ kind: "ok", text: "已放弃未保存的修改" });
      }

      function saveNew() {
        if (saving || !dirty) return;
        setSaving(true);
        var payload = cleanTalkData(draft);
        var changed = diffOf(base, payload).length;
        apiPost("/api/leadgen/talk/add", sid, {
          payload: payload, source: "manual", note: "手动维护",
          summary: "手动维护（" + changed + " 处变更）"
        })
          .then(function (res) { setMsg({ kind: "ok", text: "已新增 v" + res.version.no + "（" + res.diff.length + " 处变更）" }); setViewNo(null); setForm(null); t.reload(); })
          .catch(function (e) { setMsg({ kind: "err", text: "保存失败：" + String(e.message || e) }); })
          .then(function () { setSaving(false); });
      }

      /* ── 话术表单（弹窗）───────────────────────────────────────── */
      function setFormVal(k, v) {
        setForm(function (f) {
          if (!f) return f;
          var vals = Object.assign({}, f.values); vals[k] = v;
          return Object.assign({}, f, { values: vals, error: "" });
        });
      }

      function openAdd(code) {
        if (!selIsCurrent || !code) return;
        var maxOrder = 0;
        sortedTemplates(draft, code).forEach(function (x) { maxOrder = Math.max(maxOrder, Number(x.order) || 0); });
        setMsg(null);
        setForm({ mode: "add", code: code, idx: -1, error: "", values: { text: "", order: maxOrder + 1, note: "" } });
      }

      function openEdit(code, row) {
        if (!selIsCurrent) return;
        setMsg(null);
        setForm({ mode: "edit", code: code, idx: row.idx, error: "", values: { text: row.text, order: row.order, note: row.note || "" } });
      }

      function submitForm() {
        if (!form) return;
        var f = form; var v = f.values;
        var err = validateTemplate((rulesData.currentData && rulesData.currentData.categories) || {}, draft, f.mode, f.code, f.idx, v);
        if (err) { setForm(Object.assign({}, f, { error: err })); return; }
        patch(function (next) { upsertTemplate(next, f.mode, f.code, f.idx, v); });
        setForm(null);
      }

      function renderForm(f) {
        var v = f.values;
        var c = catMap[f.code];
        return h(RulesFormModal, {
          open: true,
          title: f.mode === "edit" ? "编辑话术" : "新增话术",
          error: f.error,
          onCancel: function () { setForm(null); },
          onSubmit: submitForm
        },
          c ? h(Muted, null, "所属分类：" + c.code + " " + (c.name || "")) : null,
          h(RulesField, { label: "模板内容", required: true },
            h(Input.TextArea, { autoSize: { minRows: 3, maxRows: 8 }, value: v.text, placeholder: "输入话术模板", onChange: function (e) { setFormVal("text", e.target.value); } })),
          h(RulesField, { label: "顺序", required: true },
            h(InputNumber, { value: v.order == null || v.order === "" ? null : Number(v.order), style: { width: 120 }, onChange: function (val) { setFormVal("order", val); } })),
          h(RulesField, { label: "生成说明" },
            h(Input.TextArea, { autoSize: { minRows: 3, maxRows: 8 }, value: v.note, placeholder: "给 AI 看的生成说明（选填）", onChange: function (e) { setFormVal("note", e.target.value); } }))
        );
      }

      var rows = sortedTemplates(shownTemplates, shownCode);
      var cols = [
        { title: "顺序", dataIndex: "order", width: 64, align: "center", render: function (v) { return String(v == null ? "" : v); } },
        { title: "模板内容", dataIndex: "text", render: function (v) { return h("div", { className: "lg-talk-text" }, v || ""); } },
        { title: "生成说明", dataIndex: "note", width: "30%", render: function (v) { return v ? h("div", { className: "lg-talk-text" }, v) : h(Muted, null, "—"); } },
        { title: "操作", key: "op", width: 120, render: function (_, row) {
            return h(Space, { size: 0 },
              h(Button, { size: "small", type: "link", onClick: function () { openEdit(shownCode, row); } }, "编辑"),
              delBtn("删除这条话术？", "保存为新版本后生效；旧版本仍可回滚。", function () {
                patch(function (next) { removeTemplate(next, shownCode, row.idx); });
                setForm(null);
              }));
          } }
      ];
      if (!selIsCurrent) cols = cols.filter(function (c) { return c.key !== "op"; });

      var versionOpts = versions.slice().reverse().map(function (v) {
        return { value: Number(v.no), label: "v" + v.no + (Number(v.no) === curNo ? " · 当前" : "") + " · " + (SOURCE_LABEL[v.source] || v.source || "") };
      });

      return h("div", { className: "lg-rules lg-talk" },
        h("div", { className: "lg-rules-bar" },
          h("div", { style: { flex: "1 1 380px", minWidth: 0 } },
            h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
              h("b", { style: { fontSize: "13.5px" } }, "开场话术"),
              dirty ? h(Tag, { color: "orange", style: { margin: 0 } }, "有未保存的修改") : h(Tag, { color: "default", style: { margin: 0 } }, "与已保存版本一致"),
              h("span", { style: { display: "inline-flex", alignItems: "center", gap: "6px" } },
                h("span", { className: "lg-muted", style: { fontSize: "12.5px" } }, "话术版本"),
                h(Select, {
                  size: "small", style: { minWidth: 176 }, value: selNo, options: versionOpts, onChange: pickVersion,
                  "aria-label": "话术版本"
                })
              )
            ),
            h("div", { className: "lg-muted", style: { marginTop: "3px" } }, selIsCurrent ? "改完保存为新版本。" : "历史版本，只读。")
          ),
          h(Space, { size: 8, wrap: true },
            selIsCurrent ? [
              h(Btn, { key: "discard", disabled: !dirty || saving, onClick: discard }, "放弃修改"),
              h(Btn, { key: "save", primary: true, disabled: !dirty || saving, onClick: saveNew }, saving ? "保存中…" : "保存为新版本")
            ] : [
              h(Btn, { key: "switch", primary: true, onClick: function () { switchTo(selVer.no); } }, "替换为当前版本")
            ])
        ),
        msg ? (msg.kind === "err" ? h(Err, null, msg.text) : h(Ok, null, msg.text)) : null,
        !cats.length
          ? h(Card, null, h(Empty, { description: "判断标准里没有标记为「需回复」的分类，先去「判断标准」设置。", image: Empty.PRESENTED_IMAGE_SIMPLE }))
          : h("div", { className: "lg-talk-split" },
              h("div", { className: "lg-talk-nav" },
                h("p", { className: "lg-talk-nav-t" }, "需要回复的判断标准"),
                h("div", { className: "lg-talk-cats" }, cats.map(function (c) {
                  var n = sortedTemplates(shownTemplates, c.code).length;
                  var on = c.code === shownCode;
                  return h("button", {
                    key: c.code, type: "button", className: "lg-talk-cat" + (on ? " is-on" : ""), "aria-pressed": on,
                    onClick: function () { setSelCode(c.code); setForm(null); setMsg(null); }
                  },
                    h("div", { className: "lg-talk-cat-hd" },
                      h(Tag, { color: RULES_CAT_TONE[c.code] || "default", style: { margin: 0, fontWeight: 600 } }, c.code),
                      h("strong", null, c.name || c.code),
                      h("span", { className: "lg-talk-cat-n" }, n + " 条")),
                    c.trait ? h("div", { className: "lg-talk-cat-tr" }, c.trait) : null);
                }))
              ),
              h("div", { className: "lg-talk-main" },
                h(Card, null,
                  h("div", { className: "lg-talk-hd" },
                    h("div", { style: { minWidth: 0 } },
                      h("p", { style: S.cardTitle }, shownCat ? (shownCat.code + " " + (shownCat.name || "")) : ""),
                      shownCat && shownCat.trait ? h(Muted, null, shownCat.trait) : null),
                    selIsCurrent ? h(Btn, { onClick: function () { openAdd(shownCode); } }, "新增话术") : null),
                  h(Table, {
                    rowKey: "idx", size: "small", columns: cols, dataSource: rows, pagination: false,
                    locale: { emptyText: selIsCurrent ? "这个分类还没有话术，点「新增话术」" : "这一版没有话术" }
                  })
                )
              )
            ),
        form ? renderForm(form) : null
      );
    }

    function LeadsPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/leads", sid);
      if (g.state.loading) return h(Muted, null, "读取线索池…");
      if (g.state.error) return h(Err, null, "读取失败：" + g.state.error);
      var leads = g.state.data.leads || [];
      var columns = [
        { title: "昵称", dataIndex: "nickname", width: 140, ellipsis: true, render: function (t) { return t || "-"; } },
        { title: "评级", dataIndex: "verdict", width: 90, render: function (t) { return h(Tag, { color: GRADE_TONE[t] || "default", style: { margin: 0 } }, t || "待判"); } },
        { title: "评论", dataIndex: "text", width: 380, ellipsis: true, render: function (t) { return h("span", { title: String(t || "") }, String(t || "")); } },
        { title: "标签", dataIndex: "tags", width: 130, render: function (t) { return (t || []).join(", ") || "-"; } },
        { title: "来源视频", dataIndex: "videos", width: 100, render: function (v) { return String((v || []).length); } },
        { title: "更新时间", dataIndex: "updatedAt", width: 140, render: function (t, l) { return h("span", { className: "lg-mono" }, fmtTime(l.updatedAt || l.createdAt)); } }
      ];
      return h(Card, null,
        h("p", { style: S.cardTitle }, "线索池（" + leads.length + "）"),
        h(Muted, null, "来自 Fn2 分类结果：评级 S（强动机）与 A（有动机）的评论作者。点「抓取结果 → 同步到会话」后更新。"),
        !leads.length ? h(Empty, { description: "还没有线索。线索池依赖评论抓取与分类跑通，当前先用占位数据验证界面。", image: Empty.PRESENTED_IMAGE_SIMPLE }) :
          h(Table, {
            rowKey: function (l, i) { return String(l.uid || i); }, size: "small", columns: columns, dataSource: leads, scroll: { x: 980 },
            pagination: {
              defaultPageSize: 20, showSizeChanger: true, pageSizeOptions: ["10", "20", "50", "100"], showQuickJumper: true,
              showTotal: function (t, r) { return "第 " + r[0] + "–" + r[1] + " 条 / 共 " + t + " 条"; }
            }
          })
      );
    }

    /* 账号与设置：按平台分组，每个平台一张卡片网格。添加账号 = 打开真实浏览器窗口，
       由用户自己扫码或密码登录。平台清单独立于账号数据：以后接小红书/视频号，
       只需往 PLATFORMS 里加一项，账号卡片按 platform 字段自动归组。 */
    var PLATFORMS = [{ id: "douyin", name: "抖音", icon: "抖", tone: "rose" }];

    function SettingsPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/accounts", sid);
      var ms = React.useState(null); var msg = ms[0]; var setMsg = ms[1];
      var mo = React.useState(false); var modal = mo[0]; var setModal = mo[1];
      var lg = React.useState(null); var login = lg[0]; var setLogin = lg[1];
      var data = g.state.data;
      var accounts = (data && data.accounts) || [];
      var imSync = data && data.imSync;
      var browser = data && data.browser;

      // 弹窗开着时轮询登录状态：登录要等用户操作，最长 5 分钟
      React.useEffect(function () {
        if (!modal) return;
        var stop = false;
        function tick() {
          apiGet("/api/leadgen/accounts/login", sid)
            .then(function (r) { if (!stop) setLogin(r.state); })
            .catch(function (e) { if (!stop) setLogin({ status: "error", message: "读取登录状态失败：" + String(e.message || e) }); });
        }
        tick();
        var t = setInterval(tick, 2000);
        return function () { stop = true; clearInterval(t); };
      }, [modal, sid]);

      // 登录成功：刷新列表、关弹窗、在页面顶部提示
      React.useEffect(function () {
        if (!login || login.status !== "success") return;
        g.reload(true);
        setModal(false);
        setMsg({ kind: "ok", text: login.message || "已添加账号" });
      }, [login && login.status]);

      // 私信同步、打开浏览器都在后台跑：进行中轮询刷新进度
      var imStatus = imSync && imSync.status;
      React.useEffect(function () {
        if (imStatus !== "starting" && imStatus !== "syncing") return;
        var t = setInterval(function () { g.reload(true); }, 2000);
        return function () { clearInterval(t); };
      }, [imStatus]);
      React.useEffect(function () {
        if (imStatus !== "done") return;
        setMsg({ kind: "ok", text: (imSync && imSync.message) || "私信已同步" });
      }, [imStatus]);
      var brStatus = browser && browser.status;
      React.useEffect(function () {
        if (brStatus !== "opening" && brStatus !== "ready") return;
        var t = setInterval(function () { g.reload(true); }, brStatus === "opening" ? 1500 : 4000);
        return function () { clearInterval(t); };
      }, [brStatus]);
      React.useEffect(function () {
        if (brStatus !== "ready") return;
        setMsg({ kind: "ok", text: (browser && browser.message) || "浏览器窗口已打开" });
      }, [brStatus]);

      function openLogin() {
        setLogin({ status: "starting", message: "正在打开浏览器…" });
        setModal(true);
        apiPost("/api/leadgen/accounts", sid, { action: "login" })
          .then(function (r) { setLogin(r.state); })
          .catch(function (e) {
            setLogin({ status: "error", message: "启动登录失败：" + String(e.message || e) });
          });
      }
      function cancelLogin() {
        apiPost("/api/leadgen/accounts", sid, { action: "cancel" }).catch(function () {});
        setModal(false);
        setLogin(null);
      }
      function remove(id) {
        apiPost("/api/leadgen/accounts", sid, { action: "remove", id: id })
          .then(function () { setMsg({ kind: "ok", text: "已删除账号" }); g.reload(true); })
          .catch(function (e) { setMsg({ kind: "err", text: "删除失败：" + String(e.message || e) }); });
      }
      function syncIm(a) {
        setMsg(null);
        apiPost("/api/leadgen/accounts", sid, { action: "syncIm", id: a.id })
          .then(function (r) { setMsg({ kind: "ok", text: (r.state && r.state.message) || "开始同步私信" }); g.reload(true); })
          .catch(function (e) { setMsg({ kind: "err", text: "同步失败：" + String(e.message || e) }); });
      }
      function cancelIm() {
        apiPost("/api/leadgen/accounts", sid, { action: "cancelIm" }).catch(function () {});
        g.reload(true);
      }
      function openBrowser(a) {
        setMsg(null);
        apiPost("/api/leadgen/accounts", sid, { action: "openBrowser", id: a.id })
          .then(function (r) { setMsg({ kind: "ok", text: (r.state && r.state.message) || "正在打开浏览器" }); g.reload(true); })
          .catch(function (e) { setMsg({ kind: "err", text: "打开浏览器失败：" + String(e.message || e) }); });
      }
      function stateOf(a) {
        if (!a.lastLoginAt) return { text: "待登录", tone: "amber" };
        if ((Date.now() - new Date(a.lastLoginAt).getTime()) > 20 * 86400000) return { text: "可能已过期", tone: "amber" };
        return { text: "已登录", tone: "emerald" };
      }
      function loginNote() {
        if (!login) return h(Muted, null, "准备中…");
        if (login.status === "error") return h("div", { className: "lg-note is-err" }, login.message || "登录失败");
        if (login.status === "success") return h("div", { className: "lg-note is-ok" }, login.message || "登录成功");
        if (login.status === "cancelled") return h(Muted, null, "已取消登录");
        var tail = (login.status === "waiting" && login.left) ? "（剩余 " + Math.ceil(login.left / 60) + " 分钟）" : "";
        return h("div", { className: "lg-note" }, (login.message || "正在等待登录…") + tail);
      }

      return h("div", { className: "lg-set" },
        h("div", { className: "lg-set-hd" },
          h("div", null,
            h("h1", null, "账号与设置"),
            h("p", null, "添加账号时，在打开的浏览器窗口里扫码或输密码登录抖音。")
          ),
          h("div", { className: "lg-set-act" }, h(Btn, { primary: true, onClick: openLogin }, "添加账号"))
        ),
        msg ? (msg.kind === "err" ? h(Err, null, msg.text) : h(Ok, null, msg.text)) : null,
        g.state.error ? h(Err, null, "账号读取失败：" + g.state.error) : null,
        PLATFORMS.map(function (p) {
          var items = accounts.filter(function (a) { return (a.platform || "douyin") === p.id; });
          return h("div", { key: p.id, className: "lg-plat", style: { "--t": toneVar(p.tone) } },
            h("div", { className: "lg-plat-hd" },
              h("span", { className: "lg-plat-ic" }, p.icon),
              h("span", null, p.name),
              h("span", { className: "lg-plat-n" }, items.length + " 个账号")
            ),
            items.length
              ? h("div", { className: "lg-plat-grid" }, items.map(function (a) {
                  var busy = !!(imSync && (imSync.status === "starting" || imSync.status === "syncing") && imSync.accountId === a.id);
                  return h(AccountCard, {
                    key: a.id, acc: a, state: stateOf(a), busy: busy, browser: browser,
                    onOpen: function () { openBrowser(a); },
                    onSync: function () { syncIm(a); },
                    onCancel: cancelIm,
                    onRemove: function () { remove(a.id); }
                  });
                }))
              : h("div", { className: "lg-plat-empty" }, "还没有账号。")
          );
        }),

        modal ? h("div", { style: S.mask, onClick: cancelLogin },
          h("div", { style: S.modal, onClick: function (e) { e.stopPropagation(); } },
            h("p", { style: S.cardTitle }, "添加抖音账号"),
            h(Muted, null, "在浏览器窗口里扫码或输密码登录，成功后自动登记。"),
            loginNote(),
            h("div", { style: S.row },
              (login && (login.status === "starting" || login.status === "waiting"))
                ? h(Btn, { onClick: cancelLogin }, "取消登录")
                : h(Btn, { onClick: openLogin }, (login && login.status === "error") ? "重试" : "打开登录窗口")
            )
          )
        ) : null
      );
    }

    /* 账号卡片：身份 + 「私信 / 回复」条数 + 快捷入口。只展示数量，不展开对话内容。 */
    function AccountCard(props) {
      var a = props.acc;
      var st = props.state;
      var im = a.im;
      var busy = props.busy;
      var b = props.browser;
      var opened = !!(b && b.status === "ready" && b.accountId === a.id);
      var opening = !!(b && b.status === "opening" && b.accountId === a.id);
      var sub = [a.douyinId ? "抖音号 " + a.douyinId : null, a.lastLoginAt ? "上次登录 " + fmtTime(a.lastLoginAt) : "从未登录"].filter(Boolean).join(" · ");
      return h("div", { className: "lg-acc" },
        h("div", { className: "lg-acc-hd" },
          a.avatarUrl
            ? h("img", { className: "lg-acc-av", src: a.avatarUrl, alt: "" })
            : h("span", { className: "lg-acc-av-ph" }, (a.nickname || "?").slice(0, 1)),
          h("div", { className: "lg-acc-id" },
            h("div", { className: "lg-acc-n" },
              h("strong", null, a.nickname || a.id),
              h("span", { className: "lg-pill", style: { "--t": toneVar(st.tone) } }, h("i", null), st.text)
            ),
            h("div", { className: "lg-acc-sub" }, sub)
          )
        ),
        h("div", { className: "lg-mr" },
          h("div", { className: "lg-mr-i", title: "对方发来的私信" }, h("b", null, im ? String(im.fromThem) : "—"), h("span", null, "私信")),
          h("div", { className: "lg-mr-i", title: "我发出的回复" }, h("b", null, im ? String(im.fromMe) : "—"), h("span", null, "回复"))
        ),
        h("div", { className: "lg-acc-ft" },
          h("button", { type: "button", className: "lg-acc-open", disabled: opening, onClick: props.onOpen },
            opening ? "打开中…" : (opened ? "窗口已打开" : "打开浏览器")),
          h("span", { title: im && im.syncedAt ? "同步于 " + fmtTime(im.syncedAt) : "" },
            busy ? h(Btn, { onClick: props.onCancel }, "停止") : h(Btn, { onClick: props.onSync }, "同步")),
          h(Btn, { onClick: props.onRemove }, "删除")
        )
      );
    }
    /* ── 抓取结果：Fn1 / Fn2 真实产物（产出/_state 下的机器数据）───────────
       2026-12-28 改版（UI 框架：Ant Design 6）：
         · 左侧树形菜单以「目标」为第一层目录，每个目标下挂 Fn1（找视频）/ Fn2（抓评论）；
         · 右侧只显示当前选中的那一个节点，不再有 Tab、顶部卡片与指标卡；
         · 整块固定为可用高度，外层不滚动，滚动只发生在左侧树和表格内部；
         · 列表带筛选 / 搜索 / 排序 / 分页（每页条数 / 跳页）；
         · 线索池不在这里展示（去「线索池」页）。
       数字全部来自文件，不在这里编造。 */
    var GRADE_TONE = { S: "violet", A: "cyan", B: "emerald", C: "slate", X: "rose" };
    var CAT_TONE = { A: "rose", B: "amber", C: "slate", D: "violet", E: "slate" };
    var GRADE_TEXT = { S: "强动机", A: "有动机", B: "潜在", C: "观察", X: "排除" };
    var CAT_TEXT = { A: "意向", B: "共鸣", C: "附和", D: "同行", E: "未命中" };
    var STOP_TEXT = {
      bottom: "已到底", idle: "未到底（无新增）", "rate-limited": "触发限流", blocked: "被拦截",
      error: "失败", skipped: "已跳过", maxScroll: "达到轮数上限", "eval-error": "页面读取失败"
    };

    function shortText(s, n) {
      var a = Array.from(String(s == null ? "" : s));
      return a.length > n ? a.slice(0, n).join("") + "…" : a.join("");
    }

    function fmtDate(ts) {
      if (!ts) return "-";
      var d = new Date(Number(ts) * 1000);
      if (isNaN(d.getTime())) return "-";
      var p = function (n) { return n < 10 ? "0" + n : "" + n; };
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
    }

    function StackBar(props) {
      var parts = props.parts || [];
      var total = props.total || 0;
      return h("div", { style: { display: "flex", height: "7px", borderRadius: "999px", overflow: "hidden", background: "var(--lg-hover)", width: "100%" } },
        parts.map(function (p) {
          if (!p.n) return null;
          return h("div", {
            key: p.k, title: p.label + " " + p.n,
            style: { width: (total ? (p.n / total) * 100 : 0) + "%", background: "var(--lg-" + p.tone + ")" }
          });
        })
      );
    }

    function CountChips(props) {
      var parts = props.parts || [];
      return h("div", { style: { display: "flex", flexWrap: "wrap", gap: "4px 10px" } },
        parts.map(function (p) {
          return h("span", { key: p.k, style: { display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", lineHeight: "18px", color: "var(--lg-muted)" } },
            h("i", { style: { width: "7px", height: "7px", borderRadius: "2px", background: "var(--lg-" + p.tone + ")", flex: "none" } }),
            p.label + " " + p.n);
        })
      );
    }

    /** 每个关键词一张小标签：条数 + 是否真的到底（has_more=0）。未到底/失败用黄/红标出来，不当全量用 */
    function KeywordChips(props) {
      var list = props.keywordLog || [];
      if (!list.length) return h(Muted, null, "（无关键词记录）");
      return h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, list.map(function (k, i) {
        var isErr = !!k.err || !!k.rateLimited;
        var color = isErr ? "error" : (k.skipped ? "default" : (k.complete ? "success" : "warning"));
        var label = k.kw + " · " + (k.got || 0) + " 条";
        var tip = k.complete
          ? "已到底（has_more=0），共抓到 " + (k.got || 0) + " 条"
          : (k.err ? ("失败：" + k.err) : ("未到底：" + (STOP_TEXT[k.stopReason] || k.stopReason || "未知") + "；抓到 " + (k.got || 0) + " 条，不能当全量"));
        return h(Tooltip, { key: k.kw + ":" + i, title: tip },
          h(Tag, { color: color, style: { margin: 0 } }, (k.complete ? "✓ " : (isErr ? "✕ " : "! ")) + label));
      }));
    }

    function keywordIssues(run) {
      return (run.keywordLog || []).filter(function (k) { return !k.complete; });
    }

    // ── Fn1：一个目标的候选表（带筛选 / 搜索 / 分页）──────────────────────────
    function Fn1Table(props) {
      var run = props.run;
      var fy = useFillY(run && (run.goalId || run.stamp));
      var ss = React.useState("all"); var status = ss[0]; var setStatus = ss[1];
      var qs = React.useState(""); var q = qs[0]; var setQ = qs[1];
      var ps = React.useState(1); var page = ps[0]; var setPage = ps[1];
      var zs = React.useState(20); var pageSize = zs[0]; var setPageSize = zs[1];
      var rv = React.useState(null); var review = rv[0]; var setReview = rv[1];
      // 打开「不通过」弹窗：只填理由；已经标记过不通过的，回填上次写的理由
      function openReview(r) {
        var d = r.decision;
        setReview({ row: r, why: (d && d.why) || "", err: "", busy: false });
      }
      function saveReview() {
        var s = review;
        if (!s || s.busy) return;
        var why = String(s.why || "").trim();
        if (!why) { setReview(Object.assign({}, s, { err: "审核不通过时必须填写理由" })); return; }
        setReview(Object.assign({}, s, { busy: true, err: "" }));
        apiPost("/api/leadgen/runs/review", props.sid, { stamp: run.stamp, i: s.row.i, keep: false, why: why })
          .then(function () { setReview(null); if (props.onChanged) props.onChanged(); })
          .catch(function (e) {
            setReview(function (o) { return o ? Object.assign({}, o, { busy: false, err: "保存失败：" + String(e.message || e) }) : o; });
          });
      }
      // 撤销「不通过」：改回默认的「通过」（只有已标记不通过的行才会出现这个入口）
      function restorePass() {
        var s = review;
        if (!s || s.busy) return;
        setReview(Object.assign({}, s, { busy: true, err: "" }));
        apiPost("/api/leadgen/runs/review", props.sid, { stamp: run.stamp, i: s.row.i, keep: true, why: "" })
          .then(function () { setReview(null); if (props.onChanged) props.onChanged(); })
          .catch(function (e) {
            setReview(function (o) { return o ? Object.assign({}, o, { busy: false, err: "保存失败：" + String(e.message || e) }) : o; });
          });
      }
      var all = (run.candidates || []).map(function (c) { return Object.assign({ goalId: run.goalId }, c); });
      // 人工审核：没有人工结论的候选默认通过；只有明确标记「不通过」的才剔除
      function passed(c) { return !(c.decision && c.decision.keep === false); }
      var passN = all.filter(passed).length;
      var failN = all.length - passN;
      var needle = q.trim().toLowerCase();
      var rows = all.filter(function (c) {
        if (status === "pass" && !passed(c)) return false;
        if (status === "fail" && passed(c)) return false;
        if (needle) {
          var s = ((c.desc || "") + " " + (c.author || "") + " " + (c.kw || "")).toLowerCase();
          if (s.indexOf(needle) < 0) return false;
        }
        return true;
      });
      var maxPage = Math.max(1, Math.ceil(rows.length / pageSize));
      var curPage = Math.min(page, maxPage);
      var columns = [
        { title: "#", dataIndex: "i", width: 36, fixed: "left" },
        { title: "标题", dataIndex: "desc", width: 170, ellipsis: true, render: function (t, r) {
            return h("a", { href: r.url, target: "_blank", rel: "noreferrer", title: String(t || ""), style: { color: "var(--lg-text)" } }, String(t || ""));
          } },
        { title: "作者", dataIndex: "author", width: 70, ellipsis: true, render: function (t) { return t || "-"; } },
        { title: "评论", dataIndex: "cmt", width: 56, align: "right", sorter: function (a, b) { return (a.cmt || 0) - (b.cmt || 0); }, render: function (n) { return h("span", { className: "lg-mono" }, String(n || 0)); } },
        { title: "点赞", dataIndex: "digg", width: 64, align: "right", sorter: function (a, b) { return (a.digg || 0) - (b.digg || 0); }, render: function (n) { return h("span", { className: "lg-mono" }, String(n || 0)); } },
        { title: "发布时间", dataIndex: "ct", width: 86, sorter: function (a, b) { return (a.ct || 0) - (b.ct || 0); }, render: function (t) { return h("span", { className: "lg-mono" }, fmtDate(t)); } },
        { title: "命中关键词", dataIndex: "kw", width: 96, ellipsis: true, render: function (t) { return t ? h(Tag, { color: "cyan", style: { margin: 0 } }, t) : "-"; } },
        { title: "审核状态", key: "decision", width: 84, render: function (t, r) {
            var d = r.decision;
            if (d && d.keep === false) {
              var bad = h(Tag, { color: "error", style: { margin: 0 } }, "不通过");
              return d.why ? h(Tooltip, { title: String(d.why) }, bad) : bad;
            }
            return h(Tag, { color: "success", style: { margin: 0 } }, "通过");
          } },
        { title: "操作", key: "op", width: 120, fixed: "right", render: function (t, r) {
            return h("span", { style: { display: "inline-flex", gap: "4px" } },
              h(Button, { size: "small", type: "primary", onClick: function () { openReview(r); } }, "不通过"),
              h(Button, { size: "small", href: r.url, target: "_blank", rel: "noreferrer" }, "抖音"));
          } }
      ];
      return h("div", { ref: fy[0], className: "lg-res-table" },
        h("div", { className: "lg-res-filter" },
          h(Segmented, {
            value: status, onChange: function (v) { setStatus(v); setPage(1); },
            options: [
              { label: "全部候选 " + all.length, value: "all" },
              { label: "通过 " + passN, value: "pass" },
              { label: "不通过 " + failN, value: "fail" }
            ]
          }),
          h("span", { style: { flex: "1" } }),
          h(Input, {
            allowClear: true, prefix: h(SearchOutlined), placeholder: "搜索标题 / 作者 / 关键词", value: q,
            style: { width: 240 }, onChange: function (e) { setQ(e.target.value); setPage(1); }
          })
        ),
        h(Table, {
          rowKey: "i", size: "small", columns: columns, dataSource: rows, className: rows.length ? "" : "lg-tbl-empty", scroll: { x: 782, y: fy[1] || undefined },
          pagination: {
            current: curPage, pageSize: pageSize, total: rows.length,
            showSizeChanger: true, pageSizeOptions: ["10", "20", "50", "100"], showQuickJumper: true,
            showTotal: function (t, r) { return "第 " + r[0] + "–" + r[1] + " 条 / 共 " + t + " 条"; },
            onChange: function (p, s) {
              if (s !== pageSize) { setPageSize(s); setPage(1); } else setPage(p);
            }
          },
          locale: { emptyText: h(Empty, { description: "没有符合条件的候选", image: Empty.PRESENTED_IMAGE_SIMPLE }) }
        }),
        h(Modal, {
          open: !!review, title: "不通过", width: 520, cancelText: "取消",
          maskClosable: false,
          onCancel: function () { if (!(review && review.busy)) setReview(null); },
          footer: review ? [
            h(Button, { key: "cancel", disabled: !!review.busy, onClick: function () { setReview(null); } }, "取消"),
            (review.row.decision && review.row.decision.keep === false)
              ? h(Button, { key: "pass", disabled: !!review.busy, onClick: restorePass }, "改为通过")
              : null,
            h(Button, { key: "save", type: "primary", loading: !!review.busy, onClick: saveReview }, "保存")
          ] : null
        },
          review ? h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } },
            h("div", { className: "lg-muted", style: { fontSize: "12.5px", lineHeight: 1.5, wordBreak: "break-word" } }, shortText(review.row.desc, 70) || "（无标题）"),
            h("label", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
              h("span", { style: { fontSize: "12.5px", fontWeight: 600 } }, "审核不通过的理由", h("em", { style: { color: "#dc2626", fontStyle: "normal", marginLeft: "2px" } }, "*")),
              h(Input.TextArea, {
                value: review.why, autoSize: { minRows: 3, maxRows: 6 }, maxLength: 300,
                placeholder: "格式：【原因类别】具体哪里不符｜我要的是什么\n示例：【内容不符】拍的是大学生工地日常，没提电气专业或求职｜我要找电气应届生找工作/招聘的视频",
                onChange: function (e) { setReview(function (o) { return o ? Object.assign({}, o, { why: e.target.value, err: "" }) : o; }); }
              }),
              // 计数器自己做：antd 的 showCount 在 autoSize 下会掉到框外压住提示文字
              h("span", { style: { display: "flex", alignItems: "flex-start", gap: "10px" } },
                h("span", { style: { flex: "1", minWidth: 0, fontSize: "12px", color: "var(--lg-muted)", lineHeight: 1.5 } },
                  "写清具体依据，别只写「不喜欢」；这条理由会作为反面示例带给下一轮 AI 筛选（仅本目标）。常用类别：内容不符 / 人群不符 / 信息不足 / 广告营销 / 低质。"),
                h("span", { style: { flex: "none", fontSize: "12px", color: "var(--lg-muted)", lineHeight: 1.5, fontVariantNumeric: "tabular-nums" } },
                  String((review.why || "").length) + " / 300")
              )
            ),
            review.err ? h("div", { className: "lg-note is-err" }, review.err) : null
          ) : null
        )
      );
    }

    // 右侧只放当前选中的那一块：没有 Tab、没有外层滚动，信息都来自左侧目标树选中的节点
    function Fn1Pane(props) {
      var active = props.run || null;
      if (!active) return h("div", { className: "lg-res-main" }, h(Empty, { description: "没有找到这个目标的本批结果" }));
      return h("div", { className: "lg-res-main" },
        h("div", { className: "lg-res-hd" },
          h("h2", null, active.goalText || active.idea || "（未写）"),
          h("div", { className: "lg-res-sub" },
            "Fn1 · 按想法找视频 · 候选 " + (active.total || 0) + " 条 → 审核通过 " + ((active.candidates || []).filter(function (c) { return !(c.decision && c.decision.keep === false); }).length) + " 条"
            + " · 不通过 " + ((active.candidates || []).filter(function (c) { return c.decision && c.decision.keep === false; }).length) + " 条"
            + (active.review && active.review.mode ? " · 审核方式：" + active.review.mode : "")
            + " · 开始 " + fmtTime(active.startedAt) + " · 耗时 " + Math.round((active.durationMs || 0) / 1000) + " 秒"
            + (props.stamp ? " · 批次 " + props.stamp : "")
          )
        ),
        h("div", { className: "lg-res-kw" },
          h("span", { style: { fontSize: "12px", color: "var(--lg-muted)" } }, "关键词（条数 / 是否到底）："),
          h(KeywordChips, { keywordLog: active.keywordLog })
        ),
        active.complete ? null : h(Alert, {
          style: { flex: "none" }, type: "warning", showIcon: true, message: "本目标不是全量",
          description: "有 " + keywordIssues(active).length + " 个关键词未到底或失败，下表只是已抓到的候选；请以浏览器里关键词的实际结果数为准。"
        }),
        h(Fn1Table, { key: active.goalId || active.stamp, run: active, sid: props.sid, onChanged: props.onChanged })
      );
    }

    // ── Fn2：按目标分组的视频表 + 评论抽屉 ────────────────────────────────
    function fn2Groups(videos, fn1) {
      var map = {};
      var runs = (fn1 && fn1.runs) || [];
      runs.forEach(function (r) { (r.candidates || []).forEach(function (c) { map[String(c.id)] = r.goalId; }); });
      var groups = [];
      runs.forEach(function (r, i) {
        var list = videos.filter(function (v) { return map[String(v.awemeId)] === r.goalId; });
        groups.push({ key: r.goalId || r.stamp || ("g" + i), goalId: r.goalId, goalText: r.goalText, videos: list });
      });
      var other = videos.filter(function (v) { return !map[String(v.awemeId)]; });
      if (other.length) groups.push({ key: "__other", goalId: "", goalText: "未归属到 Fn1 目标", videos: other });
      return groups;
    }

    function CommentTable(props) {
      var rows = props.rows || [];
      var columns = [
        { title: "昵称", dataIndex: "nick", width: 130, ellipsis: true, render: function (t) { return shortText(t, 12) || "-"; } },
        { title: "类别", dataIndex: "code", width: 110, render: function (t, r) { return h(Tag, { color: CAT_TONE[t] || "default", style: { margin: 0 } }, (t || "") + " " + (CAT_TEXT[t] || r.name || "")); } },
        { title: "评级", dataIndex: "grade", width: 80, render: function (t) { return h(Tag, { color: GRADE_TONE[t] || "default", style: { margin: 0 } }, t || "-"); } },
        { title: "评论", dataIndex: "text", width: 420, ellipsis: true, render: function (t) { return h("span", { title: String(t || "") }, String(t || "")); } },
        { title: "赞", dataIndex: "like", width: 70, align: "right", render: function (n) { return h("span", { className: "lg-mono" }, String(n || 0)); } }
      ];
      return h(Table, {
        rowKey: function (r, i) { return String(r.cid || r.no || i) + ":" + i; },
        size: "small", columns: columns, dataSource: rows, scroll: { x: 820 },
        pagination: {
          defaultPageSize: 20, showSizeChanger: true, pageSizeOptions: ["10", "20", "50", "100"],
          showTotal: function (t) { return "共 " + t + " 条"; }
        },
        locale: { emptyText: h(Empty, { description: props.error ? ("读取失败：" + props.error) : "没有评论", image: Empty.PRESENTED_IMAGE_SIMPLE }) }
      });
    }

    function Fn2Table(props) {
      var videos = props.videos || [];
      var fy = useFillY(props.groupKey);
      var columns = [
        { title: "标题", dataIndex: "title", width: 380, ellipsis: true, render: function (t, v) {
            return v.awemeId
              ? h("a", { href: "https://www.douyin.com/video/" + v.awemeId, target: "_blank", rel: "noreferrer", title: String(t || ""), style: { color: "var(--lg-text)" } }, String(t || ""))
              : h("span", { title: String(t || "") }, String(t || ""));
          } },
        { title: "作者", dataIndex: "author", width: 130, ellipsis: true, render: function (t) { return t || "-"; } },
        { title: "评论", dataIndex: "total", width: 84, align: "right", sorter: function (a, b) { return (a.total || 0) - (b.total || 0); }, render: function (n) { return h("span", { className: "lg-mono" }, String(n || 0)); } },
        { title: "一级", dataIndex: "topLevel", width: 76, align: "right", render: function (n) { return h("span", { className: "lg-mono" }, String(n || 0)); } },
        { title: "回复", dataIndex: "replies", width: 76, align: "right", render: function (n) { return h("span", { className: "lg-mono" }, String(n || 0)); } },
        { title: "需跟进", dataIndex: "actionable", width: 86, align: "right", sorter: function (a, b) { return (a.actionable || 0) - (b.actionable || 0); }, render: function (n) { return h("span", { style: { color: "var(--lg-amber)", fontWeight: 600 } }, String(n || 0)); } },
        { title: "抓取时间", dataIndex: "generatedAt", width: 130, render: function (t) { return h("span", { className: "lg-mono" }, fmtTime(t)); } },
        { title: "操作", key: "op", width: 96, fixed: "right", render: function (t, v) {
            return h(Button, { size: "small", onClick: function () { props.onOpen(v); } }, "看评论");
          } }
      ];
      return h("div", { ref: fy[0], className: "lg-res-table" },
        h(Table, {
          rowKey: "folder", size: "small", columns: columns, dataSource: videos, className: videos.length ? "" : "lg-tbl-empty", scroll: { x: 1080, y: fy[1] || undefined },
          pagination: {
            defaultPageSize: 20, showSizeChanger: true, pageSizeOptions: ["10", "20", "50", "100"], showQuickJumper: true,
            showTotal: function (t, r) { return "第 " + r[0] + "–" + r[1] + " 条 / 共 " + t + " 条"; }
          },
          locale: { emptyText: h(Empty, { description: "这个目标还没有抓取到的视频", image: Empty.PRESENTED_IMAGE_SIMPLE }) }
        })
      );
    }

    function Fn2Pane(props) {
      var active = props.group || null;
      if (!active) return h("div", { className: "lg-res-main" }, h(Empty, { description: "没有 Fn2 结果" }));
      var cmtN = active.videos.reduce(function (s, v) { return s + (v.total || 0); }, 0);
      var actN = active.videos.reduce(function (s, v) { return s + (v.actionable || 0); }, 0);
      return h("div", { className: "lg-res-main" },
        h("div", { className: "lg-res-hd" },
          h("h2", null, active.goalText || "未归属到 Fn1 目标"),
          h("div", { className: "lg-res-sub" },
            "Fn2 · 抓评论并分类 · 已抓 " + active.videos.length + " 个视频 · 评论 " + cmtN + " 条 · 需跟进 " + actN + " 条 · 点「看评论」看明细"
          )
        ),
        h("div", { className: "lg-res-kw" }, h(CountChips, { parts: props.gradeParts })),
        h(Fn2Table, { key: active.key, groupKey: active.key, videos: active.videos, onOpen: props.onOpen })
      );
    }

    function ResultsPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/runs", sid);
      var ms = React.useState(""); var msg = ms[0]; var setMsg = ms[1];
      var bs = React.useState(false); var busy = bs[0]; var setBusy = bs[1];
      var cs = React.useState(null); var box = cs[0]; var setBox = cs[1];
      var ds = React.useState(null); var drawer = ds[0]; var setDrawer = ds[1];
      var ss = React.useState(null); var sel = ss[0]; var setSel = ss[1];
      var es = React.useState(null); var expKeys = es[0]; var setExpKeys = es[1];
      var uw = useWidth(g.state.loading ? "loading" : "ready");
      var wrapRef = uw[0], W = uw[1];
      function sync() {
        setMsg(""); setBusy(true);
        apiPost("/api/leadgen/runs/sync", sid, {})
          .then(function (r) {
            setMsg("已同步：流程状态与线索池按真实产物重算（线索 " + (((r.leads || {}).count) || 0) + " 条）");
            g.reload(true);
          })
          .catch(function (e) { setMsg("同步失败：" + String(e.message || e)); })
          .then(function () { setBusy(false); });
      }
      function openComments(v) {
        setDrawer(v);
        setBox({ folder: v.folder, loading: true, rows: [] });
        apiGet("/api/leadgen/runs/comments?folder=" + encodeURIComponent(v.folder), sid)
          .then(function (r) { setBox({ folder: v.folder, loading: false, rows: r.rows || [] }); })
          .catch(function (e) { setBox({ folder: v.folder, loading: false, rows: [], error: String(e.message || e) }); });
      }
      if (g.state.loading) return h("div", { className: "lg-muted" }, "读取结果…");
      if (g.state.error) return h("div", { className: "lg-note is-err" }, "读取失败：" + g.state.error);
      var d = g.state.data || {};
      var fn1 = d.fn1;
      var videos = d.videos || [];
      var totals = d.totals || {};
      var fn1Runs = (fn1 && fn1.runs) || [];
      var groups = fn2Groups(videos, fn1);
      var narrow = W > 0 && W < 860;
      var gradeParts = ["S", "A", "B", "C", "X"].map(function (k) {
        return { k: k, label: k + " " + (GRADE_TEXT[k] || ""), n: (totals.grades || {})[k] || 0, tone: GRADE_TONE[k] };
      });
      // 目标为第一层目录：每个目标下挂 Fn1（找视频）与 Fn2（抓评论），右侧只显示当前选中的节点
      function nodeTitle(label, n) {
        return h("span", { className: "lg-tree-t" },
          h("span", { className: "lg-tree-n" }, label),
          h("span", { className: "lg-muted lg-mono", style: { flex: "none" } }, String(n))
        );
      }
      var goals = fn1Runs.map(function (r) {
        var key = r.goalId || r.stamp;
        var grp = groups.filter(function (x) { return x.key === key; })[0] || null;
        return { key: key, goalText: r.goalText || r.idea || "", fn1: r, fn2: grp };
      });
      groups.forEach(function (g2) {
        var hit = goals.filter(function (x) { return x.key === g2.key; })[0];
        if (!hit) goals.push({ key: g2.key, goalText: g2.goalText || "未归属到 Fn1 目标", fn1: null, fn2: g2 });
      });
      function nodeOf(k) {
        var key = k.slice(4);
        var isFn1 = k.indexOf("fn1:") === 0;
        return goals.filter(function (x) { return x.key === key && (isFn1 ? !!x.fn1 : !!x.fn2); })[0] || null;
      }
      var defKey = "";
      goals.some(function (x) { if (x.fn1) { defKey = "fn1:" + x.key; return true; } return false; });
      if (!defKey) goals.some(function (x) { if (x.fn2) { defKey = "fn2:" + x.key; return true; } return false; });
      var curSel = (sel && nodeOf(sel)) ? sel : defKey;
      var allKeys = goals.map(function (x) { return x.key; });
      var treeData = goals.map(function (x, i) {
        var kids = [];
        if (x.fn1) kids.push({ key: "fn1:" + x.key, title: nodeTitle("Fn1 · 找视频", x.fn1.total || 0) });
        if (x.fn2) kids.push({ key: "fn2:" + x.key, title: nodeTitle("Fn2 · 抓评论", x.fn2.videos.length) });
        return {
          key: x.key, isLeaf: false,
          title: h("span", { className: "lg-tree-t", title: x.goalText },
            h("span", { className: "lg-tree-n" }, "目标 " + (i + 1) + " · " + shortText(x.goalText || "（未写）", 12)),
            h("span", { className: "lg-muted lg-mono", style: { flex: "none" } }, String(x.fn1 ? (x.fn1.total || 0) : x.fn2.videos.length))
          ),
          children: kids
        };
      });
      var pane = null;
      var gKey = curSel ? curSel.slice(4) : "";
      if (curSel && curSel.indexOf("fn1:") === 0) {
        pane = h(Fn1Pane, {
          key: curSel,
          run: fn1Runs.filter(function (r) { return (r.goalId || r.stamp) === gKey; })[0],
          stamp: fn1 && fn1.stamp,
          sid: sid,
          onChanged: function () { setMsg("审核结论已保存"); g.reload(true); }
        });
      } else if (curSel && curSel.indexOf("fn2:") === 0) {
        pane = h(Fn2Pane, { key: curSel, group: groups.filter(function (x) { return x.key === gKey; })[0], gradeParts: gradeParts, onOpen: openComments });
      }
      if (!pane) pane = h("div", { className: "lg-res-main" }, h(Empty, { description: "还没有 Fn1 / Fn2 的产物。跑一次（或让 agent 跑）再点「同步到会话」。" }));
      return h("div", { ref: wrapRef, className: "lg-res" + (narrow ? " is-narrow" : "") },
        h("div", { className: "lg-res-nav" },
          h("div", { className: "lg-res-tree" },
            goals.length ? h(Tree, {
              treeData: treeData, blockNode: true, selectedKeys: curSel ? [curSel] : [],
              expandedKeys: expKeys || allKeys,
              onExpand: function (keys) { setExpKeys(keys); },
              onSelect: function (keys, info) {
                var k = info && info.node ? info.node.key : (keys && keys[0]);
                if (!k) return;
                if (k.indexOf("fn1:") === 0 || k.indexOf("fn2:") === 0) { setSel(k); return; }
                // 目标节点本身不是结果页：点击它只是展开 / 收起
                var cur = expKeys || allKeys;
                var open = cur.indexOf(k) >= 0;
                setExpKeys(open ? cur.filter(function (x) { return x !== k; }) : cur.concat([k]));
              }
            }) : h(Empty, { description: "还没有 Fn1 / Fn2 的产物", image: Empty.PRESENTED_IMAGE_SIMPLE })
          ),
          h("div", { className: "lg-res-foot" },
            msg ? h("div", { className: "lg-note is-ok" }, msg) : null,
            h(Button, { block: true, icon: h(ReloadOutlined), loading: busy, onClick: sync }, "同步到会话")
          )
        ),
        pane,
        drawer ? h(Drawer, {
          open: !!drawer, onClose: function () { setDrawer(null); },
          width: "min(980px, 96vw)", title: shortText(drawer.title, 46),
          extra: h(Muted, null, "评论 " + (drawer.total || 0) + " 条")
        },
          box && box.loading ? h("div", { className: "lg-muted" }, "读取评论…") : h(CommentTable, { rows: (box && box.rows) || [], error: box && box.error })
        ) : null
      );
    }

    var PAGE = { flow: FlowPage, goals: GoalsPage, results: ResultsPage, rules: RulesPage, talk: TalkPage, leads: LeadsPage, settings: SettingsPage };

    // 获客页签的选中状态按会话记住：切到别的视图或刷新页面后再回到「获客」，仍停留在原页签
    var TAB_CACHE = {};
    function tabKeyOf(sid) { return "dsh-leadgen:tab:" + (sid || ""); }
    function readActiveTab(sid) {
      var key = tabKeyOf(sid);
      if (TAB_CACHE[key]) return TAB_CACHE[key];
      var v = "";
      try { v = window.sessionStorage.getItem(key) || ""; } catch (e) { v = ""; }
      if (!v || !TABS.some(function (t) { return t.id === v; })) v = "flow";
      TAB_CACHE[key] = v;
      return v;
    }
    function rememberActiveTab(sid, id) {
      var key = tabKeyOf(sid);
      TAB_CACHE[key] = id;
      try { window.sessionStorage.setItem(key, id); } catch (e) { /* 隐私模式等不可写时仅保留内存态 */ }
    }

    function LeadgenView(props) {
      var sid = sessionOf(props);
      var state = React.useState(function () { return readActiveTab(sid); });
      var active = state[0];
      var setActive = state[1];
      var sidRef = React.useRef(sid);
      // 同一实例切换到另一个会话时，读取那个会话记住的页签
      React.useEffect(function () {
        if (sidRef.current === sid) return;
        sidRef.current = sid;
        setActive(readActiveTab(sid));
      }, [sid]);
      function goTab(id) {
        rememberActiveTab(sid, id);
        setActive(id);
      }
      var tone = useTone();
      var Page = PAGE[active] || FlowPage;
      // 关掉 antd 的点击波纹（wave）：它走 rc-util render → react-dom/client.createRoot，
      // 而 DSH 共享的 react-dom/client 没有 createRoot，点 antd 按钮会抛 TypeError
      return h(ConfigProvider, {
        wave: { disabled: true },
        theme: {
          algorithm: tone === "dark" ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
          token: {
            colorPrimary: tone === "dark" ? "#22d3ee" : "#0891b2",
            borderRadius: 8, controlHeight: 30, fontSize: 13,
            colorBgContainer: tone === "dark" ? "rgba(30,41,59,.35)" : "#ffffff",
            colorBorderSecondary: tone === "dark" ? "#1e293b" : "#e5e7eb"
          }
        }
      },
      h("div", { className: "lg-shell", "data-lg-theme": tone, "data-plugin": "dsh-lead-gen" },
        h(LgStyle, null),
        h("div", { className: "lg-tabs", role: "tablist" }, TABS.map(function (t) {
          var on = t.id === active;
          return h("button", {
            key: t.id, type: "button", role: "tab", "aria-selected": on, className: "lg-tab",
            onClick: function () { goTab(t.id); }
          },
            h("span", { className: "lg-tab-dot", style: { opacity: on ? 1 : 0 } }),
            t.label
          );
        })),
        h("div", { className: "lg-body" + (active === "flow" ? " is-flow" : "") + (active === "results" ? " is-results" : "") },
          sid ? h(Page, { sid: sid, onNav: goTab, tone: tone }) : h("div", { className: "lg-note is-err" }, "未识别到会话 ID，请刷新页面后重试。")
        )
      ));
    }

    function apply(ctx) {
      ctx.slots.inject("conversation.view", function () {
        return ctx.slots.register({
          name: "conversation.view",
          id: VIEW_ID,
          order: 50,
          label: function () { return "获客"; }
        }, LeadgenView);
      });
    }

  exports.inject = ["slots"];
  exports.apply = apply;
  return module.exports;
}
