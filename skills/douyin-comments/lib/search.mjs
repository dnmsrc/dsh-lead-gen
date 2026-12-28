/**
 * search.mjs — 按关键词找视频（Fn 1 的数据源）
 *
 * 2026-12-25 实测结论，改代码前先读这一段：
 *
 * 1) 直接访问 https://www.douyin.com/search/<kw> 会被重定向到「验证码中间页」，
 *    iframe 指向 rmc.bytedance.com/verifycenter/captcha/v2，verify_data.subtype = slide，
 *    即字节验证中心 3.5.2 的滑块。登录了也一样，headful 也一样。
 * 2) 从首页用真实交互（点搜索框 → 输入 → 回车）触发，会走 /jingxuan/search/，正常返回结果。
 *    所以入口必须是首页，不能是搜索页 URL。
 * 3) 抖音搜索用的是 XMLHttpRequest（不是 fetch），接口 general/search/single。
 *    手改 offset 复用旧 a_bogus 能拿到部分数据，但翻不了底。
 * 4) 正确做法：hook XHR 捕获页面自己发出的请求，滚动列表容器（.route-scroll-container）
 *    触发平台自己加载下一页。实测「土木转行」滚到 offset=150 出现 has_more=0，全量 126 条。
 *    只翻 3 页会得到 25 条——那不是全量，是没翻完。
 */

export const HOME = 'https://www.douyin.com/';
export const SEARCH_BOX = 'input[data-e2e="searchbar-input"]';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 把 aweme 对象压成出表需要的字段 */
export function slimVideo(a) {
  const st = a.statistics || {};
  const au = a.author || {};
  return {
    id: a.aweme_id,
    desc: String(a.desc || ''),
    ct: a.create_time || 0,
    cmt: st.comment_count || 0,
    digg: st.digg_count || 0,
    play: st.play_count || 0,
    share: st.share_count || 0,
    author: au.nickname || '',
    sec: au.sec_uid || '',
    fans: au.follower_count || 0,
    tags: (a.text_extra || []).map((t) => t.hashtag_name).filter(Boolean),
    url: 'https://www.douyin.com/video/' + a.aweme_id,
  };
}

/** 在首页用真实交互触发一次搜索（这是绕过滑块的关键，不能改成直接访问 URL） */
export async function triggerSearch(cdp, keyword) {
  const sel = JSON.stringify(SEARCH_BOX);
  const focused = await cdp.eval(
    '(()=>{const el=document.querySelector(' + sel + ');if(!el)return 0;el.focus();el.click();try{el.select&&el.select()}catch(e){}return 1})()',
    20000,
  );
  if (!focused) throw new Error('首页没找到搜索框，页面可能没正常加载');
  await cdp.send('Input.insertText', { text: keyword });
  await sleep(600);
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: 13, key: 'Enter', code: 'Enter' });
  }
}

/** 注入 XHR 钩子：只留出表需要的字段，避免把整个响应体搬回 Node */
const HOOK = [
  '(()=>{',
  'window.__cap=[];window.__seen={};',
  'const ox=XMLHttpRequest.prototype.open;',
  'XMLHttpRequest.prototype.open=function(m,u){this.__u=u;return ox.apply(this,arguments)};',
  'const os=XMLHttpRequest.prototype.send;',
  'XMLHttpRequest.prototype.send=function(){var self=this;',
  '  this.addEventListener("load",function(){try{',
  '    var u=String(self.__u||"");',
  '    if(!/general\\/search\\/single/.test(u))return;',
  '    var j=JSON.parse(self.responseText);var arr=j.data||[];var out=[];',
  '    for(var i=0;i<arr.length;i++){var a=arr[i].aweme_info;if(!a||!a.aweme_id)continue;',
  '      if(window.__seen[a.aweme_id])continue;window.__seen[a.aweme_id]=1;',
  '      var st=a.statistics||{},au=a.author||{};',
  '      out.push({id:a.aweme_id,desc:String(a.desc||""),ct:a.create_time||0,cmt:st.comment_count||0,digg:st.digg_count||0,play:st.play_count||0,share:st.share_count||0,author:au.nickname||"",sec:au.sec_uid||"",fans:au.follower_count||0,tags:(a.text_extra||[]).map(function(t){return t.hashtag_name}).filter(Boolean),url:"https://www.douyin.com/video/"+a.aweme_id})}',
  '    window.__cap.push({off:(u.match(/offset=(\\d+)/)||[])[1],more:j.has_more,n:arr.length,items:out});',
  '  }catch(e){}});',
  '  return os.apply(this,arguments)};',
  'return 1})()',
].join('');

/** 滚到列表容器底部，触发平台自己加载下一页 */
const SCROLL = '(()=>{var all=document.querySelectorAll("div");var best=null;for(var i=0;i<all.length;i++){var el=all[i];var s=getComputedStyle(el);if((s.overflowY==="auto"||s.overflowY==="scroll")&&el.scrollHeight>el.clientHeight+80){if(!best||el.scrollHeight>best.scrollHeight)best=el}}if(best){best.scrollTop=best.scrollHeight;return best.scrollTop+"/"+best.scrollHeight}return "-1"})()';

/**
 * 搜一个关键词，滚到底取全量。
 * 返回 { keyword, videos, log, pages }
 * cdp 必须是已打开抖音首页的页面上下文。
 */
function slimStreamVideo(a) {
  const st = a.statistics || {};
  const au = a.author || {};
  return {
    id: a.aweme_id,
    desc: String(a.desc || ''),
    ct: a.create_time || 0,
    cmt: st.comment_count || 0,
    digg: st.digg_count || 0,
    play: st.play_count || 0,
    share: st.share_count || 0,
    author: au.nickname || '',
    sec: au.sec_uid || '',
    fans: au.follower_count || 0,
    tags: (a.text_extra || []).map((t) => t.hashtag_name).filter(Boolean),
    url: 'https://www.douyin.com/video/' + a.aweme_id,
  };
}

/** 从 general/search/stream 的分块响应体里抽出每个 JSON 对象（形如 23a8\r\n{...}\r\nca8cf\r\n{...}） */
function extractStreamJson(body) {
  const out = [];
  const s = String(body || '');
  let i = 0;
  while ((i = s.indexOf('{"status_code"', i)) >= 0) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    let j = i;
    for (; j < s.length; j++) {
      const c = s[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { j++; break; } }
    }
    try { out.push(JSON.parse(s.slice(i, j))); } catch (e) { /* 跳过坏块 */ }
    i = j;
  }
  return out;
}

export async function searchVideos(cdp, keyword, opts) {
  const o = opts || {};
  const maxScroll = Number(o.maxScroll || o.pages || 200);
  const idleLimit = Number(o.idleLimit || 6);
  const onLog = o.onLog || (() => {});

  // ── 网络层捕获：整页跳转型搜索走 general/search/stream（分块响应），
  //    页面里的 XHR 钩子看不到它；这里直接订阅 CDP 网络事件，响应完成后解析。
  const streamItems = [];
  const streamIds = new Map();
  let streamMore = null;
  let streamSeen = false;
  const netHandler = (msg) => {
    try {
      if (msg.method === 'Network.responseReceived') {
        const u = String((msg.params.response && msg.params.response.url) || '');
        if (/general\/search\/stream/.test(u)) {
          streamIds.set(msg.params.requestId, u);
          if (process.env.LEADGEN_DEBUG_NET) console.error('[search:net] responseReceived', msg.params.requestId);
        }
      } else if (msg.method === 'Network.loadingFinished' && streamIds.has(msg.params.requestId)) {
        const id = msg.params.requestId;
        streamIds.delete(id);
        cdp.send('Network.getResponseBody', { requestId: id }, 20000).then((b) => {
          let body = b.body || '';
          if (b.base64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
          const objs = extractStreamJson(body);
          if (objs.length) streamSeen = true;
          if (process.env.LEADGEN_DEBUG_NET) console.error('[search:net] body', body.length, 'objs', objs.length);
          for (const obj of objs) {
            if (obj && obj.has_more !== undefined) streamMore = Number(obj.has_more);
            const data = Array.isArray(obj.data) ? obj.data : [];
            for (const it of data) {
              const a = it && it.aweme_info;
              if (a && a.aweme_id) streamItems.push(slimStreamVideo(a));
            }
          }
          if (process.env.LEADGEN_DEBUG_NET) console.error('[search:net] streamItems', streamItems.length, 'more', streamMore);
        }).catch((e) => { if (process.env.LEADGEN_DEBUG_NET) console.error('[search:net] body fail', e.message.slice(0, 120)); });
      }
    } catch (e) { /* 网络事件处理失败不影响主流程 */ }
  };
  const offNet = cdp.onEvent(netHandler);

  const waitCap = async (ms) => {
    const deadline = Date.now() + ms;
    let n = 0;
    while (Date.now() < deadline) {
      await sleep(1000);
      try { n = Number(await cdp.eval('(window.__cap||[]).length', 10000)); } catch (e) { n = 0; }
      if (n > 0 || streamItems.length > 0) break;
    }
    return n || streamItems.length;
  };
  // 抖音有时把搜索做成整页跳转（/jingxuan/search/<kw>），钩子会随旧文档失效：
  // 用 addScriptToEvaluateOnNewDocument 把钩子预装到之后的每个新文档，页面自己发出的搜索请求也能捕获。
  let hookId = '';
  try {
    const r = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK }, 10000);
    hookId = (r && r.identifier) || '';
  } catch (e) { hookId = ''; }
  await cdp.eval(HOOK, 20000);
  await sleep(300);
  await triggerSearch(cdp, keyword);
  let got = await waitCap(30000);
  if (!got) {
    let href = '';
    try { href = String(await cdp.eval('location.href', 10000)); } catch (e) { href = ''; }
    if (/\/search\//.test(href) && !streamSeen) {
      // 兜底：等新页面稳定后在结果页上再挂钩、重搜一次（结果页同样有搜索框）
      try {
        await sleep(2500);
        await cdp.eval(HOOK, 20000);
        await sleep(500);
        await triggerSearch(cdp, keyword);
        got = await waitCap(20000);
      } catch (e) { got = 0; }
    }
  }
  if (hookId) {
    try { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: hookId }, 10000); } catch (e) {}
  }
  if (!got) {
    offNet();
    let t = 'n/a';
    try { t = String(await cdp.eval('document.title', 10000)); } catch (e) { t = 'n/a'; }
    if (streamSeen) throw new Error('搜索结果为空（可能被限流，稍后重试）：当前页 ' + t);
    throw new Error('没捕获到搜索请求（当前页: ' + t + '）：可能被滑块拦截，或首页没登录');
  }

  const seen = new Set();
  const videos = [];
  const log = [];
  let idle = 0;
  let lastCount = -1;
  let more = 1;
  let streamRead = 0;
  let lastXhrMore = undefined;

  for (let r = 0; r < maxScroll; r++) {
    const pos = String(await cdp.eval(SCROLL, 15000));
    await sleep(2400 + Math.floor(Math.random() * 700));
    let all = [];
    try { all = JSON.parse(String(await cdp.eval('JSON.stringify(window.__cap||[])', 60000))); } catch (e) { log.push({ r, err: String(e.message).slice(0, 60) }); break; }
    let fresh = 0;
    for (const p of all) {
      for (const v of p.items || []) {
        if (seen.has(v.id)) continue;
        seen.add(v.id);
        videos.push(v);
        fresh++;
      }
    }
    for (; streamRead < streamItems.length; streamRead++) {
      const v = streamItems[streamRead];
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      videos.push(v);
      fresh++;
    }
    const last = all[all.length - 1] || {};
    if (last.more !== undefined) lastXhrMore = last.more;
    more = (lastXhrMore === 0 || streamMore === 0) ? 0 : (lastXhrMore !== undefined ? lastXhrMore : (streamMore !== null ? streamMore : 1));
    log.push({ r, scroll: pos, pages: all.length, fresh, unique: videos.length, more });
    if (all.length === lastCount && fresh === 0) idle++; else idle = 0;
    lastCount = all.length;
    if (more === 0) { onLog('  has_more=0，已到底'); break; }
    if (idle >= idleLimit) { onLog('  连续', idleLimit, '轮无新增，停止'); break; }
  }

  offNet();
  return { keyword, videos, log, pages: Math.max(lastCount, streamItems.length > 0 ? 1 : 0), cursor: 0 };
}
