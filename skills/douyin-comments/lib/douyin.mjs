/**
 * douyin.mjs — 抖音业务逻辑：链接解析、登录检测、评论树抓取、用户公开资料
 *
 * 设计：翻页由 Node 侧驱动，每次只让页面发一个请求并单独超时重试。
 * 早期版本把所有翻页塞进一个页面脚本，任何一个请求挂住都会让整次抓取卡死，
 * 因此改为「一个请求一次 eval」，页面卡住时只损失一次请求。
 */
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function resolveAwemeId(input) {
  const s = String(input || '').trim();
  if (!s) throw new Error('缺少作品链接或作品ID');
  if (/^\d{15,25}$/.test(s)) return s;
  const direct = s.match(/(?:note|video)\/(\d{15,25})/);
  if (direct) return direct[1];
  const modal = s.match(/modal_id=(\d{15,25})/);
  if (modal) return modal[1];

  let url = s;
  for (let i = 0; i < 8; i++) {
    const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': UA } });
    try { await r.arrayBuffer(); } catch (e) {}
    const loc = r.headers.get('location');
    if (!loc) break;
    const abs = new URL(loc, url).href;
    const m = abs.match(/(?:note|video)\/(\d{15,25})/);
    if (m) return m[1];
    const m2 = abs.match(/modal_id=(\d{15,25})/);
    if (m2) return m2[1];
    url = abs;
  }
  throw new Error('无法解析作品ID：链接可能失效或不是作品页');
}

export async function isLoggedIn(cdp) {
  try {
    const r = await cdp.send('Network.getCookies', { urls: ['https://www.douyin.com/', 'https://www.iesdouyin.com/'] });
    const names = new Set((r.cookies || []).map((x) => x.name));
    return names.has('sessionid') || names.has('sessionid_ss') || names.has('sid_tt');
  } catch (e) {
    return false;
  }
}

export async function waitLogin(cdp, seconds, onTick) {
  const deadline = Date.now() + seconds * 1000;
  let n = 0;
  while (Date.now() < deadline) {
    if (await isLoggedIn(cdp)) return true;
    n++;
    if (onTick) onTick(n, Math.max(0, Math.round((deadline - Date.now()) / 1000)));
    await new Promise((r) => setTimeout(r, 2500));
  }
  return false;
}

export const META_SCRIPT = 'JSON.stringify((() => {'
  + '  const t = (document.title || "").replace(/\\s*-\\s*抖音$/, "").trim();'
  + '  const body = document.body ? document.body.innerText : "";'
  + '  const m = body.match(/粉丝(\\d+)获赞(\\d+)/);'
  + '  const stat = body.match(/评论\\((\\d+)\\)/);'
  + '  const ui = document.querySelector("[data-e2e=\\"user-info\\"]");'
  + '  const author = ui ? (ui.innerText || "").split("\\n")[0] : "";'
  + '  return { title: t, author: author, fans: m ? m[1] : "", likes: m ? m[2] : "", commentCount: stat ? stat[1] : "" };'
  + '})())';

export async function readMeta(cdp) {
  try {
    return JSON.parse(await cdp.eval(META_SCRIPT, 30000));
  } catch (e) {
    return { title: '', author: '', fans: '', likes: '', commentCount: '' };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 在页面上下文发一次请求并返回 JSON（字符串化，避免 CDP 序列化大对象出问题） */
function pageGetScript(url, timeoutMs) {
  return '(' + [
    'async () => {',
    '  const c = new AbortController();',
    '  const t = setTimeout(() => c.abort(), ' + timeoutMs + ');',
    '  try {',
    '    const r = await fetch(' + JSON.stringify(url) + ', { credentials: "include", signal: c.signal });',
    '    const tx = await r.text();',
    '    let o = null;',
    '    try { o = JSON.parse(tx); } catch (e) { return JSON.stringify({ ok: false, err: "parse", raw: tx.slice(0, 120) }); }',
    '    if (o.status_code !== 0) return JSON.stringify({ ok: false, err: "status_" + o.status_code });',
    '    return JSON.stringify({ ok: true, o: o });',
    '  } catch (e) {',
    '    return JSON.stringify({ ok: false, err: String(e).slice(0, 100) });',
    '  } finally { clearTimeout(t); }',
    '}',
  ].join('\n') + ')()';
}

/** 单次页面请求，失败自动重试；返回解析后的对象 */
export async function pageGet(cdp, url, opts) {
  const o = opts || {};
  const reqTimeout = o.timeoutMs || 12000;
  const retries = o.retries === undefined ? 2 : o.retries;
  const script = pageGetScript(url, reqTimeout);
  let last = '';
  for (let i = 0; i <= retries; i++) {
    try {
      const raw = await cdp.eval(script, reqTimeout + 10000);
      const r = JSON.parse(raw);
      if (r.ok) return r.o;
      last = r.err || 'unknown';
      if (r.err === 'parse' && r.raw) last += ':' + r.raw;
    } catch (e) {
      last = 'eval_timeout';
    }
    if (i < retries) await sleep(600);
  }
  throw new Error('页面请求失败(' + last + ')');
}

const LIST_URL = (aid, cursor) => 'https://www.douyin.com/aweme/v1/web/comment/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&aweme_id=' + aid + '&item_type=0&count=20&cursor=' + cursor;
const REPLY_URL = (aid, cid, cursor) => 'https://www.douyin.com/aweme/v1/web/comment/list/reply/?device_platform=webapp&aid=6383&channel=channel_pc_web&item_type=0&count=20&aweme_id=' + aid + '&comment_id=' + cid + '&cursor=' + cursor;
const PROFILE_URL = (sec) => 'https://www.douyin.com/aweme/v1/web/user/profile/other/?device_platform=webapp&aid=6383&channel=channel_pc_web&publish_video_strategy_type=2&sec_user_id=' + encodeURIComponent(sec);

function slimUser(u) {
  const x = u || {};
  return {
    n: x.nickname || '', uid: x.uid || '', sid: x.short_id || '', uniq: x.unique_id || '',
    sec: x.sec_uid || '', cv: x.custom_verify || '', ent: x.enterprise_verify_reason || '',
    av: (x.avatar_thumb && x.avatar_thumb.url_list) ? x.avatar_thumb.url_list[0] : '',
  };
}

/** 抓取整棵评论树；返回 { tops, replies, apiTotal, pages, rlog, stats } */
export async function collectComments(cdp, awemeId, opts) {
  const o = opts || {};
  const maxPages = o.maxPages || 200;
  const maxReplyPages = o.maxReplyPages || 50;
  const replyDays = o.replyDays === undefined ? 3 : Number(o.replyDays);
  const includeReplies = o.includeReplies !== false;
  const knownRoots = new Set(o.knownRoots || []);
  const onLog = o.onLog || (() => {});
  const cutoff = replyDays > 0 ? Math.floor(Date.now() / 1000) - replyDays * 86400 : 0;

  const pages = [];
  const tops = [];
  const seen = new Set();
  let cursor = 0;
  let apiTotal = 0;
  let listErr = null;
  for (let i = 0; i < maxPages; i++) {
    let res;
    try { res = await pageGet(cdp, LIST_URL(awemeId, cursor)); }
    catch (e) { listErr = String(e.message); pages.push({ cursor, err: listErr }); break; }
    const cs = res.comments || [];
    if (i === 0) apiTotal = res.total || 0;
    let fresh = 0;
    for (const c of cs) { if (!seen.has(c.cid)) { seen.add(c.cid); tops.push(c); fresh++; } }
    pages.push({ cursor, n: cs.length, fresh, hasMore: res.has_more });
    if (!res.has_more || cs.length === 0) break;
    const nx = res.cursor;
    if (!nx || nx <= cursor) break;
    cursor = nx;
    await sleep(350);
  }
  onLog('一级评论翻页完成:', tops.length, '条 /', pages.length, '页');

  const replies = [];
  const rlog = [];
  let skippedTop = 0;
  let skippedOld = 0;
  let failStreak = 0;
  let aborted = false;
  if (includeReplies) {
    const need = tops.filter((t) => (t.reply_comment_total || 0) > 0);
    onLog('需要抓回复的一级评论:', need.length, '条');
    let done = 0;
    for (const t of need) {
      const want = t.reply_comment_total || 0;
      const covered = knownRoots.has(t.cid);
      const useCutoff = cutoff > 0 && covered;
      if (useCutoff && (t.create_time || 0) < cutoff) {
        skippedTop++;
        rlog.push({ cid: t.cid, want, got: 0, skip: 'top_older_than_window' });
        continue;
      }
      let c2 = 0;
      let got = 0;
      let err = null;
      for (let j = 0; j < maxReplyPages; j++) {
        let res;
        try { res = await pageGet(cdp, REPLY_URL(awemeId, t.cid, c2)); }
        catch (e) { err = String(e.message); failStreak++; break; }
        failStreak = 0;
        const cs = res.comments || [];
        for (const c of cs) {
          got++;
          if (useCutoff && (c.create_time || 0) < cutoff) { skippedOld++; continue; }
          c.__root = t.cid;
          replies.push(c);
        }
        if (!res.has_more || cs.length === 0) break;
        const nx = res.cursor;
        if (!nx || nx <= c2) break;
        c2 = nx;
        await sleep(300);
      }
      rlog.push({ cid: t.cid, want, got, err });
      done++;
      if (done % 10 === 0) onLog('回复进度', done, '/', need.length, '| 已收', replies.length, '条');
      if (failStreak >= 5) { aborted = true; onLog('回复接口连续失败，提前停止'); break; }
      await sleep(200);
    }
  }

  const slimTop = tops.map((c) => ({
    cid: c.cid, text: c.text || '', create_time: c.create_time || 0, digg: c.digg_count || 0,
    reply_total: c.reply_comment_total || 0, ip: c.ip_label || '',
    hot: !!c.is_hot, digged: !!c.is_author_digged, u: slimUser(c.user),
  }));
  const slimRep = replies.map((c) => ({
    cid: c.cid, text: c.text || '', create_time: c.create_time || 0, digg: c.digg_count || 0,
    ip: c.ip_label || '', hot: !!c.is_hot, digged: !!c.is_author_digged,
    pid: (c.reply_to_reply_id && String(c.reply_to_reply_id) !== '0') ? c.reply_to_reply_id : (c.reply_id || ''),
    root: c.__root || c.reply_id || '', to: c.reply_to_username || '', u: slimUser(c.user),
  }));

  return { tops: slimTop, replies: slimRep, apiTotal, pages, rlog, cutoff, replyDays, skippedTop, skippedOld, aborted, listErr };
}

/** 抓一个用户的公开资料；失败抛错（由调用方决定记 error 还是重试） */
export async function fetchProfile(cdp, sec, opts) {
  const o = opts || {};
  const res = await pageGet(cdp, PROFILE_URL(sec), { retries: o.retries === undefined ? 1 : o.retries });
  const u = res.user || {};
  if (!u.uid && !u.sec_uid && !u.nickname) throw new Error('资料为空');
  return {
    n: u.nickname || '', uid: u.uid || '', gender: u.gender, age: u.user_age,
    city: u.city || '', province: u.province || '', sig: u.signature || '',
    fans: u.follower_count || 0, aweme: u.aweme_count || 0, school: u.school_name || '',
    ent: u.enterprise_verify_reason || '', cv: u.custom_verify || '',
  };
}

/** 批量抓取评论用户公开资料；返回 { sec_uid: {...} } */
export async function collectProfiles(cdp, secUids, opts) {
  const o = opts || {};
  const onLog = o.onLog || (() => {});
  const list = Array.from(new Set((secUids || []).filter(Boolean)));
  const out = {};
  if (!list.length) return out;
  let failStreak = 0;
  let ok = 0;
  for (let i = 0; i < list.length; i++) {
    if (failStreak >= 8) { out.__aborted = true; onLog('用户资料连续失败，提前停止'); break; }
    const sec = list[i];
    try {
      out[sec] = await fetchProfile(cdp, sec);
      failStreak = 0;
      ok++;
    } catch (e) {
      out[sec] = { err: String(e.message).slice(0, 60) };
      failStreak++;
    }
    if ((i + 1) % 20 === 0) onLog('用户资料进度', i + 1, '/', list.length);
    await sleep(280 + Math.floor(Math.random() * 220));
  }
  return out;
}

export const NOTE_URL = (awemeId) => 'https://www.douyin.com/note/' + awemeId;
