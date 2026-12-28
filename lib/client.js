/**
 * dsh-lead-gen 的浏览器端（DSH Web Client 插件）。
 * 会话顶部「获客」标签页：全流程 / 本次目标 / 抓取结果 / 判断标准 / 开场话术 / 线索池 / 设置。
 * 数据全部走 Host 的 /api/leadgen/*，按会话隔离，落 <工作区>/.leadgen/sessions/<sessionId>/。
 */
window.__ModuleLoader__.load({
  id: "dsh-lead-gen",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    var react = require("react");
    var React = react.default !== undefined ? react.default : react;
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

    function apiGet(path, sid) {
      return fetch(withQuery(path, sid), { headers: { "cache-control": "no-cache" } }).then(function (r) {
        return r.json().then(function (j) { if (!r.ok || j.ok === false) throw new Error(j.error || ("HTTP " + r.status)); return j; });
      });
    }

    function apiPost(path, sid, body) {
      return fetch(withQuery(path, sid), {
        method: "POST",
        headers: { "content-type": "application/json", "cache-control": "no-cache" },
        body: JSON.stringify(body || {})
      }).then(function (r) {
        return r.json().then(function (j) { if (!r.ok || j.ok === false) throw new Error(j.error || ("HTTP " + r.status)); return j; });
      });
    }

    function Card(props) {
      return h("div", { className: "lg-panel", style: { "--t": "var(--lg-slate)" } },
        h("div", { className: "lg-panel-bd" }, props.children));
    }
    function Muted(props) { return h("span", { className: "lg-muted" }, props.children); }
    function Err(props) { return props.children ? h("div", { className: "lg-note is-err" }, props.children) : null; }
    function Ok(props) { return props.children ? h("div", { className: "lg-note is-ok" }, props.children) : null; }
    function Btn(props) {
      return h("button", {
        type: "button", className: "lg-btn" + (props.primary ? " is-primary" : ""),
        disabled: !!props.disabled, onClick: props.onClick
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

    function VersionTable(props) {
      var versions = props.versions || [];
      var current = Number(props.current) || 0;
      if (!versions.length) return h(Muted, null, "还没有版本。");
      return h("table", { className: "lg-tbl" },
        h("thead", null, h("tr", null, ["版本", "时间", "来源", "说明", "变更", ""].map(function (t) { return h("th", { key: t }, t); }))),
        h("tbody", null, versions.slice().reverse().map(function (v) {
          var isCur = Number(v.no) === current;
          return h("tr", { key: v.no },
            h("td", null, "v" + v.no, isCur ? h("span", { style: Object.assign({}, S.badge, { marginLeft: "6px" }) }, "当前") : null),
            h("td", null, fmtTime(v.createdAt)),
            h("td", null, SOURCE_LABEL[v.source] || v.source || ""),
            h("td", null, v.note || v.summary || ""),
            h("td", null, String(v.changed || 0) + " 处"),
            h("td", null,
              h(Btn, { onClick: function () { props.onView(v.no); } }, "查看"),
              isCur ? null : h(Btn, { onClick: function () { props.onSwitch(v.no); } }, "替换")
            )
          );
        }))
      );
    }

    function flat(o, pre, acc) {
      var out = acc || {};
      if (o === null || typeof o !== "object") { if (pre) out[pre] = o; return out; }
      if (Array.isArray(o)) { out[pre] = JSON.stringify(o); return out; }
      for (var k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) flat(o[k], pre ? pre + "." + k : k, out); }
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

    function DiffTable(props) {
      var diff = props.diff || [];
      if (!diff.length) return h(Muted, null, "与上一版相比没有字段差异。");
      return h("table", { className: "lg-tbl" },
        h("thead", null, h("tr", null, ["字段", "上一版", "当前"].map(function (t) { return h("th", { key: t }, t); }))),
        h("tbody", null, diff.map(function (d, i) {
          return h("tr", { key: i },
            h("td", null, h("code", null, d.key)),
            h("td", null, d.before || h(Muted, null, "（空）")),
            h("td", null, d.after || h(Muted, null, "（空）"))
          );
        }))
      );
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
      // 全流程页自己按可用高度排版，整页不滚动
      ".lg-body.is-flow{overflow:hidden}",

      // 页面头部
      ".lg-hero{position:relative;display:flex;align-items:flex-start;gap:10px;padding:15px 17px;border-radius:14px;border:1px solid color-mix(in srgb,var(--lg-cyan) 22%,var(--lg-line));background:linear-gradient(115deg,color-mix(in srgb,var(--lg-cyan) 12%,var(--lg-card-bg)),var(--lg-card-bg) 62%);box-shadow:var(--lg-card-sh)}",
      ".lg-hero-dot{flex:none;width:9px;height:9px;margin-top:7px;border-radius:50%;background:var(--lg-cyan);box-shadow:0 0 0 4px color-mix(in srgb,var(--lg-cyan) 16%,transparent);animation:lgPulse 2s ease-in-out infinite}",
      ".lg-hero h1{margin:0;font-size:1.45rem;font-weight:680;letter-spacing:-.015em;line-height:1.25}",
      ".lg-hero p{margin:4px 0 0;font-size:.8125rem;line-height:1.6;color:var(--lg-muted);max-width:64ch}",

      // 指标
      ".lg-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:10px}",
      ".lg-kpi{display:flex;align-items:center;gap:9px;padding:10px 12px;border-radius:12px;border:1px solid var(--lg-line);background:var(--lg-card-bg);box-shadow:var(--lg-card-sh);min-width:0}",
      ".lg-kpi-ic{flex:none;width:27px;height:27px;border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;background:color-mix(in srgb,var(--t) 18%,transparent);color:var(--t);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--t) 22%,transparent)}",
      ".lg-kpi b{display:block;font-size:15px;line-height:19px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".lg-kpi small{display:block;font-size:10.5px;line-height:14px;color:var(--lg-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",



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
      // 「目标录入」节点可点击跳转到本次目标页
      ".lgd-stage [data-node-id=\"goal\"]{cursor:pointer}",
      ".lgd-stage [data-node-id=\"goal\"]:hover > rect:not(.c-mask){stroke-width:2.6px}",

      // 本次目标页
      ".lg-goals{display:flex;flex-direction:column;gap:14px;max-width:980px;width:100%;margin:0 auto}",
      ".lg-goal-ta{width:100%;min-height:62px;resize:vertical;padding:8px 10px;border-radius:8px;border:1px solid var(--lg-line-strong);background:transparent;color:inherit;font:inherit;font-size:13px;line-height:1.55;box-sizing:border-box}",
      ".lg-goal-ta:focus{outline:none;border-color:var(--lg-cyan);box-shadow:0 0 0 3px color-mix(in srgb,var(--lg-cyan) 15%,transparent)}",
      ".lg-goal{display:flex;align-items:flex-start;gap:12px;padding:11px 12px;border-radius:12px;border:1px solid var(--lg-line);background:var(--lg-card-bg);box-shadow:var(--lg-card-sh)}",
      ".lg-goal-i{flex:none;width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:650;color:var(--lg-cyan);background:color-mix(in srgb,var(--lg-cyan) 13%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--lg-cyan) 22%,transparent)}",
      ".lg-goal-t{font-size:13.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;color:var(--lg-text)}",
      ".lg-goal-m{margin-top:3px;font-size:11px;color:var(--lg-dim)}",
      ".lg-goal-act{display:flex;gap:6px;flex:none;align-items:center}",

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

    function Kpi(props) {
      return h("div", { className: "lg-kpi", style: { "--t": toneVar(props.tone) } },
        h("span", { className: "lg-kpi-ic" }, props.icon),
        h("div", { style: { minWidth: 0 } },
          h("b", { className: "lg-mono" }, props.value),
          h("small", null, props.label)
        )
      );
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
        flowSetNodeSub(svg, g.node, (info.status === "pending" || info.status === "done") ? info.note : "");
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
      flowSetApprovalLane(svg, allOff);
      return allOff;
    }
    /* @flow-dom:end */

    function FlowPage(props) {
      var sid = props.sid;
      var st = React.useState({ text: "", error: "", loading: true });
      var box = st[0]; var setBox = st[1];
      var ss = React.useState({ nodes: {}, gates: {}, note: "" });
      var status = ss[0]; var setStatus = ss[1];
      var zs = React.useState(100);
      var zoomPct = zs[0]; var setZoomPct = zs[1];
      var ts = React.useState("");
      var toggling = ts[0]; var setToggling = ts[1];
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

      // 真实状态：每 5 秒拉一次，页面不可见时跳过
      React.useEffect(function () {
        if (!sid) return undefined;
        var alive = true;
        function load() {
          if (document.hidden) return;
          apiGet("/api/leadgen/flow-status", sid)
            .then(function (d) { if (alive) setStatus({ nodes: d.nodes || {}, gates: d.gates || {}, note: "" }); })
            .catch(function (e) { if (alive) setStatus({ nodes: {}, gates: {}, note: String(e.message || e) }); });
        }
        load();
        var t = setInterval(load, 5000);
        return function () { alive = false; clearInterval(t); };
      }, [sid]);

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
        // 「目标录入」节点：点一下跳到本次目标页（拖动过画布不算点击）
        if (e.type === "pointerup" && !movedRef.current && d.nodeId === "goal" && props.onNav) props.onNav("goals");
      }
      function onStageKeyDown(e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        var t = e.target;
        var node = t && t.closest ? t.closest("[data-node-id]") : null;
        if (node && node.getAttribute("data-node-id") === "goal" && props.onNav) {
          e.preventDefault();
          props.onNav("goals");
        }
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
              return { nodes: old.nodes || {}, gates: gates, note: old.note || "" };
            });
            return apiGet("/api/leadgen/flow-status", sid)
              .then(function (d) { setStatus({ nodes: d.nodes || {}, gates: d.gates || {}, note: "" }); })
              .catch(function () { /* 保留本地状态，下一轮轮询会纠正 */ });
          })
          .catch(function (e) {
            setStatus(function (old) { return { nodes: old.nodes || {}, gates: old.gates || {}, note: "切换失败：" + String(e.message || e) }; });
          })
          .then(function () { setToggling(""); });
      }

      if (box.loading) return h("div", { className: "lg-muted" }, "读取流程图…");
      if (box.error) return h("div", { className: "lg-note is-err" }, "流程图读取失败：" + box.error);
      return h("div", { className: "lgd-flow", ref: boxRef },
        h("div", { className: "lgd-head" },
          h("div", { className: "lgd-head-t" },
            h("b", null, "全流程"),
            h("span", null, status.note ? status.note : "审核开：停在节点等你确认 · 审核关：AI 过一遍，直接连到下一步")
          ),
          h("div", { className: "lgd-gates", role: "group", "aria-label": "审核节点开关" },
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
        )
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
          h("textarea", {
            className: "lg-goal-ta",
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
                    ? h("textarea", {
                        className: "lg-goal-ta",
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
          h(Muted, null, "所有目标共用会话里的同一套判断标准、评级规则与话术；目标本身不带规则。改规则请到「判断标准」与「开场话术」。"),
          h("div", { style: S.row },
            h(Btn, { onClick: function () { props.onNav && props.onNav("rules"); } }, "去看判断标准"),
            h(Btn, { onClick: function () { props.onNav && props.onNav("flow"); } }, "回到全流程")
          )
        )
      );
    }

    function RulesPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/rules", sid);
      var ms = React.useState(""); var msg = ms[0]; var setMsg = ms[1];
      var vs = React.useState(null); var viewing = vs[0]; var setViewing = vs[1];
      var es = React.useState(null); var draft = es[0]; var setDraft = es[1];
      React.useEffect(function () {
        if (g.state.data && draft === null) setDraft(JSON.stringify(g.state.data.currentData || {}, null, 2));
      }, [g.state.data]);
      if (g.state.loading) return h(Muted, null, "读取规则…");
      if (g.state.error) return h(Err, null, "读取失败：" + g.state.error);
      var d = g.state.data;
      function switchTo(no) {
        apiPost("/api/leadgen/rules/switch", sid, { version: no })
          .then(function () { setMsg("已切换到 v" + no); setDraft(null); g.reload(); })
          .catch(function (e) { setMsg("切换失败：" + String(e.message || e)); });
      }
      function saveNew() {
        var payload;
        try { payload = JSON.parse(draft || "{}"); } catch (e) { setMsg("JSON 解析失败：" + String(e.message || e)); return; }
        apiPost("/api/leadgen/rules/add", sid, { payload: payload, source: "manual", note: "手动维护", summary: "手动新增版本" })
          .then(function (r) { setMsg("已新增 v" + r.version.no + "（" + r.diff.length + " 处变更）"); g.reload(); })
          .catch(function (e) { setMsg("保存失败：" + String(e.message || e)); });
      }
      function viewVersion(no) {
        var hit = (d.versions || []).filter(function (v) { return Number(v.no) === Number(no); })[0];
        var prev = (d.versions || []).filter(function (v) { return Number(v.no) === Number(no) - 1; })[0];
        setViewing({ no: no, data: (hit && hit.data) || {}, prev: (prev && prev.data) || {} });
      }
      return h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } },
        h(Card, null,
          h("p", { style: S.cardTitle }, "规则版本"),
          h(Muted, null, "AI 每迭代一次就新增一个版本，不覆盖旧版；替换只改「当前指针」，旧版一直可回滚。"),
          msg ? h(Ok, null, msg) : null,
          h(VersionTable, { versions: d.versions, current: d.current, onView: viewVersion, onSwitch: switchTo }),
          viewing ? h("div", { style: { marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px" } },
            h("strong", null, "v" + viewing.no + " 与上一版差异"),
            h(DiffTable, { diff: diffOf(viewing.prev, viewing.data) }),
            h(Btn, { onClick: function () { setViewing(null); } }, "收起")
          ) : null
        ),
        h(Card, null,
          h("p", { style: S.cardTitle }, "当前版本内容（v" + d.current + "）"),
          h(Muted, null, "改完点保存会生成新版本；原版本不受影响。"),
          h("textarea", { style: S.ta, value: draft || "", onChange: function (e) { setDraft(e.target.value); } }),
          h("div", { style: S.row }, h(Btn, { primary: true, onClick: saveNew }, "保存为新版本"))
        )
      );
    }

    function TalkPage(props) {
      var sid = props.sid;
      var t = useGet("/api/leadgen/talk", sid);
      var r = useGet("/api/leadgen/rules", sid);
      var ms = React.useState(""); var msg = ms[0]; var setMsg = ms[1];
      var as = React.useState({ text: "", cat: "A" }); var adding = as[0]; var setAdding = as[1];
      if (t.state.loading || r.state.loading) return h(Muted, null, "读取话术…");
      if (t.state.error) return h(Err, null, "读取失败：" + t.state.error);
      if (r.state.error) return h(Err, null, "读取规则失败：" + r.state.error);
      var cats = (r.state.data.currentData && r.state.data.currentData.categories) || {};
      var templates = (t.state.data.currentData && t.state.data.currentData.templates) || {};
      function addTemplate() {
        if (!adding.text.trim()) { setMsg("先输入话术模板"); return; }
        var next = {};
        Object.keys(templates).forEach(function (k) { next[k] = (templates[k] || []).slice(); });
        if (!next[adding.cat]) next[adding.cat] = [];
        next[adding.cat].push(adding.text.trim());
        apiPost("/api/leadgen/talk/add", sid, { payload: { templates: next }, source: "manual", note: "手动新增话术" })
          .then(function (res) { setMsg("已新增 v" + res.version.no); setAdding({ text: "", cat: adding.cat }); t.reload(); })
          .catch(function (e) { setMsg("保存失败：" + String(e.message || e)); });
      }
      return h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } },
        h(Card, null,
          h("p", { style: S.cardTitle }, "话术模板"),
          h(Muted, null, "模板只是种子：实际发送前 AI 会改写，保持意思不变、不让人看出是批量。"),
          msg ? h(Ok, null, msg) : null,
          Object.keys(cats).map(function (code) {
            var c = cats[code] || {};
            var list = templates[code] || [];
            return h("div", { key: code, style: { marginTop: "10px" } },
              h("strong", null, code + " " + (c.name || "") + " ", h(Muted, null, c.reply || "")),
              !list.length ? h(Muted, null, "  还没有模板") : h("ol", { style: { margin: "4px 0 0 18px" } }, list.map(function (x, i) { return h("li", { key: i, style: { fontSize: "13px" } }, x); }))
            );
          })
        ),
        h(Card, null,
          h("p", { style: S.cardTitle }, "新增模板"),
          h("div", { style: S.row },
            h("select", { style: S.input, value: adding.cat, onChange: function (e) { setAdding({ text: adding.text, cat: e.target.value }); } },
              Object.keys(cats).map(function (code) { return h("option", { key: code, value: code }, code + " " + (cats[code].name || "")); })
            ),
            h("input", { style: S.input, value: adding.text, placeholder: "输入话术模板", onChange: function (e) { setAdding({ text: e.target.value, cat: adding.cat }); } }),
            h(Btn, { primary: true, onClick: addTemplate }, "保存为新版本")
          )
        ),
        h(Card, null,
          h("p", { style: S.cardTitle }, "话术版本"),
          h(VersionTable, { versions: t.state.data.versions, current: t.state.data.current, onView: function () {}, onSwitch: function (no) {
            apiPost("/api/leadgen/talk/switch", sid, { version: no })
              .then(function () { setMsg("已切换到 v" + no); t.reload(); })
              .catch(function (e) { setMsg("切换失败：" + String(e.message || e)); });
          } })
        )
      );
    }

    function LeadsPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/leads", sid);
      var ms = React.useState(""); var msg = ms[0]; var setMsg = ms[1];
      if (g.state.loading) return h(Muted, null, "读取线索池…");
      if (g.state.error) return h(Err, null, "读取失败：" + g.state.error);
      var leads = g.state.data.leads || [];
      return h(Card, null,
        h("p", { style: S.cardTitle }, "线索池（" + leads.length + "）"),
        h(Muted, null, "来自 Fn2 分类结果：评级 S（强动机）与 A（有动机）的评论作者。点「抓取结果 → 同步到会话」后更新。"),
        msg ? h(Ok, null, msg) : null,
        !leads.length ? h(Muted, null, "还没有线索。线索池依赖评论抓取与分类跑通，当前先用占位数据验证界面。") :
          h("table", { className: "lg-tbl" },
            h("thead", null, h("tr", null, ["昵称", "评级", "评论", "标签", "来源视频", "更新时间"].map(function (t) { return h("th", { key: t }, t); }))),
            h("tbody", null, leads.map(function (l) {
              return h("tr", { key: l.uid },
                h("td", null, l.nickname || "-"),
                h("td", null, h("span", { className: "lg-pill", style: { "--t": "var(--lg-" + (GRADE_TONE[l.verdict] || "slate") + ")" } }, h("i", null), l.verdict || "待判")),
                h("td", null, String(l.text || "").slice(0, 40)),
                h("td", null, (l.tags || []).join(", ")),
                h("td", null, String((l.videos || []).length)),
                h("td", null, fmtTime(l.updatedAt || l.createdAt))
              );
            }))
          )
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
       只读展示 + 一个「同步到会话」动作：把流程节点状态和线索池按真实产物重算。
       数字全部来自文件，不在这里编造。 */
    var GRADE_TONE = { S: "violet", A: "cyan", B: "emerald", C: "slate", X: "rose" };
    var CAT_TONE = { A: "rose", B: "amber", C: "slate", D: "violet", E: "slate" };
    var GRADE_TEXT = { S: "强动机", A: "有动机", B: "潜在", C: "观察", X: "排除" };
    var CAT_TEXT = { A: "意向", B: "共鸣", C: "附和", D: "同行", E: "未命中" };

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

    function ResultsPage(props) {
      var sid = props.sid;
      var g = useGet("/api/leadgen/runs", sid);
      var ms = React.useState(""); var msg = ms[0]; var setMsg = ms[1];
      var os = React.useState(false); var showAll = os[0]; var setShowAll = os[1];
      var cs = React.useState(null); var box = cs[0]; var setBox = cs[1];
      var uw = useWidth(g.state.loading ? "loading" : "ready");
      var wrapRef = uw[0], W = uw[1];
      function sync() {
        setMsg("");
        apiPost("/api/leadgen/runs/sync", sid, {})
          .then(function (r) {
            setMsg("已同步：流程状态与线索池按真实产物重算（线索 " + (((r.leads || {}).count) || 0) + " 条）");
            g.reload(true);
          })
          .catch(function (e) { setMsg("同步失败：" + String(e.message || e)); });
      }
      function openComments(v) {
        if (box && box.folder === v.folder) { setBox(null); return; }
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
      var leadsN = (d.leads && d.leads.count) || 0;
      var cands = (fn1 && fn1.candidates) || [];
      var kept = cands.filter(function (c) { return c.verdict && c.verdict.keep; });
      var list = showAll ? cands : kept;
      var narrow = W > 0 && W < 760;
      var gradeParts = ["S", "A", "B", "C", "X"].map(function (k) {
        return { k: k, label: k + " " + (GRADE_TEXT[k] || ""), n: (totals.grades || {})[k] || 0, tone: GRADE_TONE[k] };
      });
      var catParts = ["A", "B", "C", "D", "E"].map(function (k) {
        return { k: k, label: k + " " + (CAT_TEXT[k] || ""), n: (totals.categories || {})[k] || 0, tone: CAT_TONE[k] };
      });
      return h("div", { style: { display: "flex", flexDirection: "column", gap: "14px" } },
        h("div", { className: "lg-hero" },
          h("span", { className: "lg-hero-dot" }),
          h("div", { style: { flex: "1" } },
            h("h1", null, "这次真跑出来的东西"),
            h("p", null, "数字全部来自工作区「产出/_state」下的真实产物：Fn1 的候选与审核结论、Fn2 的评论分类结果。点「同步到会话」会把流程状态和线索池按这些产物重算。")
          ),
          h(Btn, { primary: true, onClick: sync }, "同步到会话")
        ),
        msg ? h("div", { className: "lg-note is-ok" }, msg) : null,
        !fn1 && !videos.length
          ? h("div", { className: "lg-note" }, "还没有 Fn1 / Fn2 的产物。跑一次（或让 agent 跑）再点「同步到会话」。")
          : null,
        h("div", { className: "lg-kpis" },
          h(Kpi, { label: "Fn1 候选视频", value: ((fn1 && fn1.total) || 0) + " 条", tone: "cyan", icon: "找" }),
          h(Kpi, { label: "审核保留", value: ((fn1 && fn1.review && fn1.review.kept) || 0) + " 条", tone: "emerald", icon: "审" }),
          h(Kpi, { label: "已抓视频", value: videos.length + " 个", tone: "violet", icon: "抓" }),
          h(Kpi, { label: "评论总数", value: ((totals.comments) || 0) + " 条", tone: "slate", icon: "评" }),
          h(Kpi, { label: "需跟进 S+A", value: ((totals.actionable) || 0) + " 条", tone: "amber", icon: "跟" })
        ),
        fn1 ? h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } },
          h("div", { className: "lg-sect" },
            h("h2", null, "Fn1 · 按想法找视频"),
            h("em", null, (fn1.parallel ? "多目标并行：" + (fn1.runs || []).length + " 个目标各自独立" : "按目标筛出值得抓评论的视频")),
            h("span", { style: { flex: "1" } }),
            h("span", { className: "lg-muted lg-mono" }, fn1.stamp)
          ),
          (fn1.runs && fn1.runs.length ? fn1.runs : [{
            stamp: fn1.stamp, goalId: "", goalText: fn1.idea || "", goals: fn1.goals || [], keywords: fn1.keywords || [],
            total: fn1.total, kept: fn1.kept, candidates: fn1.candidates, review: fn1.review, parallel: fn1.parallel
          }]).map(function (run, ri) {
            var rc = (run.candidates || []).map(function (c) { return Object.assign({ goalId: run.goalId, goalText: run.goalText }, c); });
            var rk = rc.filter(function (c) { return c.verdict && c.verdict.keep; });
            var rl = showAll ? rc : rk;
            return h("div", { key: run.stamp + ":" + run.goalId, className: "lg-panel", style: { "--t": "var(--lg-cyan)" } },
              h("div", { className: "lg-panel-hd" },
                h("h3", null, "目标 " + (ri + 1) + " · " + String(run.goalText || run.idea || "（未写）").slice(0, 40)),
                h("span", { style: { flex: "1" } }),
                h("span", { className: "lg-muted lg-mono" }, run.stamp + (run.parallel ? " · 并行" : ""))
              ),
              h("div", { className: "lg-panel-bd", style: { display: "flex", flexDirection: "column", gap: "10px" } },
                h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px 18px", fontSize: "12.5px", color: "var(--lg-muted)" } },
                  h("span", null, "目标：", h("b", { style: { color: "var(--lg-text)" } }, run.goalText || run.idea || "（未写）")),
                  h("span", null, "关键词：" + (run.keywords || []).join("、")),
                  h("span", null, "候选 " + (run.total || 0) + " 条 → 审核保留 " + ((run.review && run.review.kept) || 0) + " 条"),
                  run.review && run.review.mode ? h("span", null, "审核方式：" + run.review.mode) : null
                ),
                h("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
                  h("b", { style: { fontSize: "12.5px" } }, showAll ? "全部候选（" + rc.length + "）" : "审核保留的候选（" + rk.length + "）"),
                  h("span", { style: { flex: "1" } }),
                  h(Btn, { onClick: function () { setShowAll(!showAll); } }, showAll ? "只看保留" : "看全部 " + rc.length + " 条")
                ),
                h("div", { style: { overflowX: "auto" } },
                  h("table", { className: "lg-tbl" },
                    h("thead", null, h("tr", null, ["#", "标题", "作者", "评论", "审核"].map(function (t) { return h("th", { key: t }, t); }))),
                    h("tbody", null, rl.map(function (c) {
                      var v = c.verdict;
                      return h("tr", { key: c.goalId + ":" + c.i },
                        h("td", { className: "lg-mono" }, String(c.i)),
                        h("td", null, h("a", { href: c.url, target: "_blank", rel: "noreferrer", style: { color: "var(--lg-text)" } }, String(c.desc || "").slice(0, 42))),
                        h("td", null, c.author || "-"),
                        h("td", { className: "lg-mono" }, String(c.cmt || 0)),
                        h("td", null,
                          v ? h("span", { className: "lg-pill", style: { "--t": v.keep ? "var(--lg-emerald)" : "var(--lg-slate)" } }, h("i", null), v.keep ? "保留" : "排除") : h(Muted, null, "未审"),
                          v && v.why ? h("div", { className: "lg-muted", style: { fontSize: "11px", marginTop: "2px" } }, v.why) : null)
                      );
                    })))
                )
              )
            );
          })
        ) : null,
        h("div", { className: "lg-sect" },
          h("h2", null, "Fn2 · 抓评论并分类"),
          h("em", null, "每个视频一张卡：评论量、评级分布、分类分布"),
          h("span", { style: { flex: "1" } }),
          h(CountChips, { parts: gradeParts })
        ),
        !videos.length ? h("div", { className: "lg-note" }, "还没有 Fn2 的分类结果。") :
          h("div", { style: { display: "grid", gridTemplateColumns: narrow ? "1fr" : "repeat(auto-fit,minmax(340px,1fr))", gap: "12px" } },
            videos.map(function (v) {
              var gp = ["S", "A", "B", "C", "X"].map(function (k) { return { k: k, label: k, n: (v.grades || {})[k] || 0, tone: GRADE_TONE[k] }; });
              var cp = ["A", "B", "C", "D", "E"].map(function (k) { return { k: k, label: k, n: (v.categories || {})[k] || 0, tone: CAT_TONE[k] }; });
              var open = box && box.folder === v.folder;
              return h("div", { key: v.folder, className: "lg-panel", style: { "--t": "var(--lg-violet)", gridColumn: open ? "1 / -1" : "auto" } },
                h("div", { className: "lg-panel-bd", style: { display: "flex", flexDirection: "column", gap: "8px" } },
                  h("div", { style: { fontSize: "13.5px", fontWeight: 650, lineHeight: "20px" } }, String(v.title || v.folder).slice(0, 60)),
                  h("div", { className: "lg-muted", style: { fontSize: "11.5px" } }, "作者 " + (v.author || "-") + "　·　抓取 " + fmtTime(v.generatedAt || v.fetchedAt)),
                  h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px 14px", fontSize: "12px" } },
                    h("span", null, "评论 " + v.total),
                    h("span", null, "一级 " + v.topLevel),
                    h("span", null, "回复 " + v.replies),
                    h("span", { style: { color: "var(--lg-amber)", fontWeight: 600 } }, "需跟进 " + v.actionable)
                  ),
                  h(StackBar, { parts: gp, total: v.total }),
                  h(CountChips, { parts: gp }),
                  h(StackBar, { parts: cp, total: v.total }),
                  h(CountChips, { parts: cp }),
                  h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
                    h("span", { className: "lg-muted lg-mono", style: { fontSize: "10.5px", flex: "1", minWidth: "120px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, v.xlsx || ""),
                    h(Btn, { onClick: function () { openComments(v); } }, open ? "收起评论" : "看评论")
                  ),
                  open ? h("div", { style: { overflow: "auto", maxHeight: "300px", borderTop: "1px solid var(--lg-line)", paddingTop: "6px" } },
                    box.loading ? h(Muted, null, "读取评论…") :
                      h("table", { className: "lg-tbl" },
                        h("thead", null, h("tr", null, ["昵称", "类别", "评级", "评论", "赞"].map(function (t) { return h("th", { key: t }, t); }))),
                        h("tbody", null, (box.rows || []).slice(0, 80).map(function (r, k) {
                          return h("tr", { key: k },
                            h("td", { style: { whiteSpace: "nowrap" } }, String(r.nick || "").slice(0, 12)),
                            h("td", { style: { whiteSpace: "nowrap" } }, (r.code || "") + " " + (CAT_TEXT[r.code] || "")),
                            h("td", { style: { whiteSpace: "nowrap" } }, h("span", { className: "lg-pill", style: { "--t": "var(--lg-" + (GRADE_TONE[r.grade] || "slate") + ")" } }, h("i", null), r.grade || "-")),
                            h("td", { style: { minWidth: "320px" } }, String(r.text || "").slice(0, 60)),
                            h("td", { className: "lg-mono", style: { whiteSpace: "nowrap" } }, String(r.like || 0))
                          );
                        }))
                      )
                  ) : null
                )
              );
            })
          ),
        h("div", { className: "lg-panel", style: { "--t": "var(--lg-amber)" } },
          h("div", { className: "lg-panel-hd" },
            h("h3", null, "线索池 · 需跟进 " + leadsN + " 条"),
            h("span", { style: { flex: "1" } }),
            h(Btn, { onClick: function () { props.onNav && props.onNav("leads"); } }, "去线索池")
          ),
          h("div", { className: "lg-panel-bd" },
            leadsN ? h("div", { style: { overflowX: "auto" } },
              h("table", { className: "lg-tbl" },
                h("thead", null, h("tr", null, ["昵称", "评级", "评论", "来源视频"].map(function (t) { return h("th", { key: t }, t); }))),
                h("tbody", null, (d.leads && d.leads.top ? d.leads.top : []).map(function (l, k) {
                  return h("tr", { key: k },
                    h("td", null, l.nickname || "-"),
                    h("td", null, h("span", { className: "lg-pill", style: { "--t": "var(--lg-" + (GRADE_TONE[l.verdict] || "slate") + ")" } }, h("i", null), l.verdict || "-")),
                    h("td", null, String(l.text || "").slice(0, 44)),
                    h("td", null, ((l.videos || [])[0] || {}).title ? String(((l.videos || [])[0] || {}).title).slice(0, 20) : "-")
                  );
                }))
              )
            ) : h(Muted, null, "还没有线索。点上面的「同步到会话」，会从分类结果里挑出 S / A 级评论进池。")
          )
        )
      );
    }

    var PAGE = { flow: FlowPage, goals: GoalsPage, results: ResultsPage, rules: RulesPage, talk: TalkPage, leads: LeadsPage, settings: SettingsPage };

    function LeadgenView(props) {
      var state = React.useState("flow");
      var active = state[0];
      var setActive = state[1];
      var sid = sessionOf(props);
      var tone = useTone();
      var Page = PAGE[active] || FlowPage;
      return h("div", { className: "lg-shell", "data-lg-theme": tone, "data-plugin": "dsh-lead-gen" },
        h(LgStyle, null),
        h("div", { className: "lg-tabs", role: "tablist" }, TABS.map(function (t) {
          var on = t.id === active;
          return h("button", {
            key: t.id, type: "button", role: "tab", "aria-selected": on, className: "lg-tab",
            onClick: function () { setActive(t.id); }
          },
            h("span", { className: "lg-tab-dot", style: { opacity: on ? 1 : 0 } }),
            t.label
          );
        })),
        h("div", { className: "lg-body" + (active === "flow" ? " is-flow" : "") },
          sid ? h(Page, { sid: sid, onNav: setActive, tone: tone }) : h("div", { className: "lg-note is-err" }, "未识别到会话 ID，请刷新页面后重试。")
        )
      );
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
});
