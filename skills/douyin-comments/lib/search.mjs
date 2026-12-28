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
 *
 * 2026-12-28 修正（全量性 + 限流）：
 * 5) 之前「滚到底」是把 scrollTop 直接设成 scrollHeight，并且只在 has_more=0 时认为到底；
 *    多目标并行开多个窗口时，后台窗口的懒加载会被浏览器暂停，日志里 scroll 已经停在
 *    「4919/6168」（= 到底），但 has_more 一直是 1、没有新数据，于是被当成「已到底」——
 *    实际只拿到 62/16/17 条，不是全量。现在改为：
 *      - 真正的滚轮事件（Input.dispatchMouseEvent type=mouseWheel）分步滚动，模拟人翻页；
 *      - 明确返回 complete / stopReason：只有 has_more=0 才算「到底」，
 *        连续无新增而停下的标为 'idle'（未到底），数据不能当全量用。
 * 6) 限流：同一浏览器短时间连续搜索（尤其多窗口并行 + 失败后 8 秒立刻重试）会拿到空结果
 *    （data: []）。现在：
 *      - 一次只跑一个目标、一个关键词（串行，不用后台窗口）；
 *      - 逐字输入、随机停顿、滚动中夹杂「阅读停顿」与偶尔回滚，像人在翻；
 *      - 关键词之间强制长间隔（由 pipeline 的 pacing 文件跨运行生效）；
 *      - 空结果单独标记 rateLimited，交给 pipeline 冷却后再试，不在这一层抢跑。
 */

export const HOME = 'https://www.douyin.com/';
export const SEARCH_BOX = 'input[data-e2e="searchbar-input"]';

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const jitter = (min, max) => Math.round(min + Math.random() * Math.max(0, max - min));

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

function slimStreamVideo(a) {
  return slimVideo(a);
}

/** 拟人按键：按下与抬起之间留一点间隔 */
async function pressKey(cdp, key, code, vk, modifiers) {
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  if (modifiers) base.modifiers = modifiers;
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base));
  await sleep(jitter(45, 130));
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
}

/** 拟人点击：先移动鼠标、稍停，再按下/抬起 */
async function humanClick(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(jitter(120, 380));
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(jitter(40, 110));
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

/**
 * 在搜索框里像人一样输入：点一下 → 清空旧内容 → 逐字输入（带随机停顿）→ 停顿 → 回车。
 * 不走「一次性 insertText 整串 + 立刻回车」，那种节奏明显是脚本。
 */
export async function triggerSearch(cdp, keyword) {
  const sel = JSON.stringify(SEARCH_BOX);
  const boxRaw = await cdp.eval(
    '(()=>{const el=document.querySelector(' + sel + ');if(!el)return "0";const r=el.getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top,w:r.width,h:r.height,vis:r.width>0&&r.height>0})})()',
    20000,
  );
  const box = boxRaw && boxRaw !== '0' ? JSON.parse(String(boxRaw)) : null;
  if (!box || !box.vis) {
    // 兜底：元素在但不可见时用脚本聚焦
    const focused = await cdp.eval(
      '(()=>{const el=document.querySelector(' + sel + ');if(!el)return 0;el.focus();try{el.select&&el.select()}catch(e){}return 1})()',
      20000,
    );
    if (!focused) throw new Error('首页没找到搜索框，页面可能没正常加载');
  } else {
    const px = Math.round(box.x + box.w * (0.35 + Math.random() * 0.3));
    const py = Math.round(box.y + box.h * (0.4 + Math.random() * 0.2));
    await humanClick(cdp, px, py);
    await sleep(jitter(220, 620));
    // 全选 → 退格清空旧关键词（结果页上换词时）
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
    await sleep(jitter(50, 110));
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
    await sleep(jitter(80, 200));
    await pressKey(cdp, 'Backspace', 'Backspace', 8);
    await sleep(jitter(160, 420));
  }
  const chars = Array.from(String(keyword));
  for (let i = 0; i < chars.length; i++) {
    await cdp.send('Input.insertText', { text: chars[i] });
    await sleep(jitter(95, 260));
    // 偶尔在输入中间停一下（像人想一下/看一眼）
    if (i < chars.length - 1 && Math.random() < 0.18) await sleep(jitter(500, 1400));
  }
  await sleep(jitter(380, 1150));
  await pressKey(cdp, 'Enter', 'Enter', 13);
}

/** 注入 XHR 钩子：只留出表需要的字段，避免把整个响应体搬回 Node。可重复执行（幂等） */
const HOOK = [
  '(()=>{',
  'if(window.__capHooked)return 1;window.__capHooked=1;',
  'window.__cap=window.__cap||[];window.__seen=window.__seen||{};',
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

/** 找到结果列表的滚动容器（返回鼠标要停留的位置与滚动状态） */
const SCROLLER = '(()=>{var all=document.querySelectorAll("div");var best=null;for(var i=0;i<all.length;i++){var el=all[i];var s=getComputedStyle(el);if((s.overflowY==="auto"||s.overflowY==="scroll")&&el.scrollHeight>el.clientHeight+80){if(!best||el.scrollHeight>best.scrollHeight)best=el}}if(!best)return JSON.stringify({x:Math.round(innerWidth/2),y:Math.round(innerHeight/2),top:0,h:0,ch:0,found:false});var r=best.getBoundingClientRect();return JSON.stringify({x:Math.round(r.left+r.width/2),y:Math.round(r.top+Math.min(r.height/2,320)),top:best.scrollTop,h:best.scrollHeight,ch:best.clientHeight,found:true})})()';

/** 拟人滚动：真实滚轮事件，分步、变速、带阅读停顿与偶尔回滚 */
async function wheelRound(cdp) {
  const raw = String(await cdp.eval(SCROLLER, 15000));
  let info = null;
  try { info = JSON.parse(raw); } catch (e) { info = null; }
  if (!info) return { top: 0, h: 0, ch: 0, found: false };
  // 鼠标在容器里稍微挪一下，再滚动
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x + jitter(-40, 40), y: info.y + jitter(-30, 30) });
  await sleep(jitter(120, 300));
  const steps = 3 + Math.floor(Math.random() * 2); // 每轮 3~4 次滚轮
  for (let i = 0; i < steps; i++) {
    const dy = jitter(260, 560);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: info.x, y: info.y, deltaX: 0, deltaY: dy });
    await sleep(jitter(320, 780));
    if (Math.random() < 0.12) await sleep(jitter(1200, 2400)); // 阅读停顿
  }
  // 偶尔往上回滚一小段（人翻页时回头看一眼）
  if (Math.random() < 0.10) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: info.x, y: info.y, deltaX: 0, deltaY: -jitter(120, 260) });
    await sleep(jitter(280, 620));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: info.x, y: info.y, deltaX: 0, deltaY: jitter(200, 380) });
    await sleep(jitter(260, 520));
  }
  let after = info;
  try { after = JSON.parse(String(await cdp.eval(SCROLLER, 15000))); } catch (e) { /* 用旧值 */ }
  return after || info;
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
  let streamMore = null;
  let streamSeen = false;
  let emptyResponses = 0;
  const streamIds = new Set();
  const netHandler = (msg) => {
    try {
      if (msg.method === 'Network.responseReceived') {
        const u = String((msg.params.response && msg.params.response.url) || '');
        if (/general\/search\/stream/.test(u)) streamIds.add(msg.params.requestId);
      } else if (msg.method === 'Network.loadingFinished' && streamIds.has(msg.params.requestId)) {
        const id = msg.params.requestId;
        streamIds.delete(id);
        cdp.send('Network.getResponseBody', { requestId: id }, 20000).then((b) => {
          let body = b.body || '';
          if (b.base64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
          const objs = extractStreamJson(body);
          if (objs.length) streamSeen = true;
          for (const obj of objs) {
            if (obj && obj.has_more !== undefined) streamMore = Number(obj.has_more);
            const data = Array.isArray(obj.data) ? obj.data : [];
            if (!data.length) emptyResponses++;
            for (const it of data) {
              const a = it && it.aweme_info;
              if (a && a.aweme_id) streamItems.push(slimStreamVideo(a));
            }
          }
        }).catch(() => { /* 响应体读取失败不影响主流程 */ });
      }
    } catch (e) { /* 网络事件处理失败不影响主流程 */ }
  };
  const offNet = cdp.onEvent(netHandler);

  const waitCap = async (ms) => {
    const deadline = Date.now() + ms;
    let n = 0;
    while (Date.now() < deadline) {
      await sleep(900 + Math.random() * 500);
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
  // 同一页面上换关键词时，清掉上一次的捕获；钩子本身是幂等的，不会重复包装 XHR
  try { await cdp.eval('window.__cap=[];window.__seen={};1', 10000); } catch (e) { /* 新文档会自己初始化 */ }
  await cdp.eval(HOOK, 20000);
  await sleep(jitter(250, 600));
  await triggerSearch(cdp, keyword);
  let got = await waitCap(30000);
  if (!got) {
    let href = '';
    try { href = String(await cdp.eval('location.href', 10000)); } catch (e) { href = ''; }
    if (/\/search\//.test(href) && !streamSeen) {
      // 兜底：等新页面稳定后在结果页上再搜一次（结果页同样有搜索框）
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
    try { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: hookId }, 10000); } catch (e) { /* ignore */ }
  }
  if (!got) {
    offNet();
    // 平台明确回了 has_more=0 且一条都没有：这是「真的没有结果」，不是限流
    if (streamSeen && streamMore === 0) {
      return { keyword, videos: [], log: [], pages: 0, cursor: 0, complete: true, stopReason: 'bottom', more: 0, empty: true };
    }
    let t = 'n/a';
    try { t = String(await cdp.eval('document.title', 10000)); } catch (e) { t = 'n/a'; }
    const err = new Error(streamSeen
      ? '搜索结果为空（可能被限流，稍后重试）：当前页 ' + t
      : '没捕获到搜索请求（当前页: ' + t + '）：可能被滑块拦截，或首页没登录');
    err.code = streamSeen ? 'EMPTY_RESULT' : 'NO_CAPTURE';
    err.rateLimited = streamSeen;
    throw err;
  }

  const seen = new Set();
  const videos = [];
  const log = [];
  let idle = 0;
  let lastCount = -1;
  let more = 1;
  let streamRead = 0;
  let lastXhrMore = undefined;
  let atBottomRounds = 0;
  let stopReason = 'maxScroll';

  for (let r = 0; r < maxScroll; r++) {
    const pos = await wheelRound(cdp);
    await sleep(jitter(700, 1500));
    let all = [];
    try { all = JSON.parse(String(await cdp.eval('JSON.stringify(window.__cap||[])', 60000))); } catch (e) { log.push({ r, err: String(e.message).slice(0, 60) }); stopReason = 'eval-error'; break; }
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
    const scrollPos = pos ? (pos.top + '/' + pos.h) : 'n/a';
    const bottom = !!(pos && pos.found && pos.top + pos.ch >= pos.h - 4);
    log.push({ r, scroll: scrollPos, pages: all.length, fresh, unique: videos.length, more, bottom });
    if (all.length === lastCount && fresh === 0) idle++; else idle = 0;
    lastCount = all.length;
    if (bottom && fresh === 0) atBottomRounds++; else atBottomRounds = 0;
    if (more === 0) { onLog('  has_more=0，已到底'); stopReason = 'bottom'; break; }
    if (idle >= idleLimit) { onLog('  连续', idleLimit, '轮无新增，停止（未到底）'); stopReason = 'idle'; break; }
  }

  offNet();
  const complete = stopReason === 'bottom';
  return {
    keyword, videos, log,
    pages: Math.max(lastCount, streamItems.length > 0 ? 1 : 0),
    cursor: 0,
    complete,
    stopReason,
    more,
    emptyResponses,
    rateLimited: !complete && videos.length > 0 && emptyResponses > 0,
  };
}
