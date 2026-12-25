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
 * 3) 搜索接口 general/search/single 的 URL 带 a_bogus 签名（1861 字符），
 *    手搓 URL 必失败；但原样复用捕获到的 URL、只改 offset，翻页仍然有效（实测 offset=20 返回 7 条）。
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
    '(()=>{const el=document.querySelector(' + sel + ');if(!el)return 0;el.focus();el.click();return 1})()',
    20000,
  );
  if (!focused) throw new Error('首页没找到搜索框，页面可能没正常加载');
  await cdp.send('Input.insertText', { text: keyword });
  await sleep(600);
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: 13, key: 'Enter', code: 'Enter' });
  }
}

/**
 * 搜一个关键词，返回 { videos, pages, firstUrl, captured }
 * cdp 必须来自带 onEvent 的 CDP 客户端。
 */
export async function searchVideos(cdp, keyword, opts) {
  const o = opts || {};
  const pages = o.pages || 30;
  const onLog = o.onLog || (() => {});
  let captured = '';
  const off = cdp.onEvent((msg) => {
    if (msg.method !== 'Network.responseReceived') return;
    const u = (msg.params && msg.params.response && msg.params.response.url) || '';
    if (!captured && /general\/search\/single/.test(u)) captured = u;
  });
  // Network.enable 是异步的：立刻发搜索会在事件通道就绪前漏掉请求。
  // 重复 enable 也会让事件通道重建，所以调用方已开过网络域时用 skipEnable 跳过。
  if (!o.skipEnable) await cdp.send('Network.enable');
  await sleep(1500);
  await triggerSearch(cdp, keyword);
  const deadline = Date.now() + 25000;
  while (!captured && Date.now() < deadline) await sleep(500);
  off();
  if (!captured) {
    let t = '';
    try { t = String(await cdp.eval('document.title', 10000)); } catch (e) { t = 'n/a'; }
    throw new Error('没捕获到搜索请求（当前页: ' + t + '）：可能被滑块拦截，或首页没登录');
  }
  onLog('捕获到搜索请求，长度', captured.length);

  const videos = [];
  const seen = new Set();
  const log = [];
  let cursor = 0;
  for (let i = 0; i < pages; i++) {
    const offset = i * 10;
    const url = captured.replace(/([?&])offset=\d+/, '$1offset=' + offset);
    const script = '(async()=>{try{const r=await fetch(' + JSON.stringify(url) + ',{credentials:"include"});'
      + 'const t=await r.text();const j=JSON.parse(t);'
      + 'return JSON.stringify({sc:j.status_code,data:j.data||[],more:j.has_more,cursor:j.cursor});'
      + '}catch(e){return JSON.stringify({err:String(e).slice(0,100)});}})()';
    let res;
    try { res = JSON.parse(String(await cdp.eval(script, 30000))); }
    catch (e) { log.push({ offset, err: String(e.message).slice(0, 80) }); break; }
    if (res.err || res.sc !== 0) { log.push({ offset, err: res.err || 'status_' + res.sc }); break; }
    let fresh = 0;
    for (const it of res.data || []) {
      const a = it.aweme_info;
      if (!a || !a.aweme_id) continue;
      if (seen.has(a.aweme_id)) continue;
      seen.add(a.aweme_id);
      videos.push(slimVideo(a));
      fresh++;
    }
    log.push({ offset, n: (res.data || []).length, fresh, more: res.more });
    if (!res.more) break;
    cursor = res.cursor || 0;
    await sleep(1200 + Math.floor(Math.random() * 900));
  }
  return { keyword, videos, log, cursor, firstUrl: captured.slice(0, 120) };
}