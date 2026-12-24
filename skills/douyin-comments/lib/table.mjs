/**
 * table.mjs — 表格命名、目录规则、CSV 读写、去重合并
 * 规则（用户定稿）：
 *   1. 产出目录固定在工作区下的「产出」文件夹
 *   2. 每个视频一个子文件夹，文件夹名 = 完整视频名称（清洗后，超长才截断）
 *   3. 表名前缀固定 10 字，超出用省略号
 *   4. 评论表是树级的：层级 / 所属一级评论 / 父评论 / 回复对象
 */
import fs from 'node:fs';
import path from 'node:path';

export const HEADER = [
  '序号', '层级', '所属一级评论ID', '父评论ID', '回复对象',
  '评论用户昵称', '抖音号', '用户UID', 'sec_uid', 'IP属地', '评论内容',
  '点赞数', '该评论回复数', '评论时间(北京时间)', '是否热评', '作者是否点赞', '认证信息',
  '性别', '年龄', '地区', '学校', '个人简介', '粉丝数', '作品数',
  '头像URL', '评论ID',
];

export const WIDTHS = [6, 6, 20, 20, 18, 20, 15, 17, 44, 8, 50, 7, 10, 19, 8, 10, 20, 6, 6, 14, 14, 34, 8, 8, 38, 20];
export const WRAP_COLS = [11, 22];

const BAD_CHARS = /[\\/:*?"<>|\r\n\t\u0000-\u001f]/g;

export function sanitizeName(s) {
  let v = String(s || '')
    .replace(/\s*-\s*抖音$/, '')
    .replace(BAD_CHARS, ' ')
    .replace(/[？！，。、；："'（）《》【】·…—~@$%^&+=]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  return v;
}

/** 视频短名：固定 10 个字，超出用省略号 */
export function shortTitle(title, limit = 10) {
  const clean = sanitizeName(title);
  const chars = Array.from(clean);
  if (chars.length === 0) return '';
  if (chars.length <= limit) return chars.join('');
  return chars.slice(0, limit).join('') + '…';
}

/** 完整视频名（用于文件夹名），仅做清洗与超长保护，不做 10 字截断 */
export function fullTitle(title, limit = 60) {
  const clean = sanitizeName(title);
  const chars = Array.from(clean);
  if (chars.length === 0) return '';
  if (chars.length <= limit) return chars.join('');
  return chars.slice(0, limit).join('') + '…';
}

/** 视频专属目录名；同名不同作品时追加作品尾号避免互相覆盖 */
export function videoFolderName(shortName, awemeId, foldersState) {
  const base = shortName || ('作品' + String(awemeId).slice(-6));
  const map = foldersState || {};
  if (!map[base]) return base;
  if (map[base] === String(awemeId)) return base;
  return base + '-' + String(awemeId).slice(-6);
}

export function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

export function bjTime(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000 + 8 * 3600 * 1000);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function writeCsv(file, header, rows) {
  const body = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  fs.writeFileSync(file, '\uFEFF' + body, 'utf8');
}

export function readCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r[0] && r[0].trim()));
}

const GENDER = { 0: '', 1: '男', 2: '女' };

/** 统一行结构：一级评论与回复都走这里 */
export function toRow(m, index, prof) {
  const p = prof || {};
  const u = m.u || {};
  const region = [p.province, p.city].filter(Boolean).join(' ');
  return [
    index,
    m.level || 1,
    m.root || '',
    m.pid || '',
    m.to || '',
    u.n || '',
    u.uniq || u.sid || '',
    u.uid || '',
    u.sec || '',
    m.ip || '',
    m.text || '',
    Number(m.digg) || 0,
    Number(m.reply_total) || 0,
    bjTime(m.create_time),
    m.hot ? '是' : '否',
    m.digged ? '是' : '否',
    [u.cv, u.ent].filter(Boolean).join(' / '),
    GENDER[p.gender] || '',
    p.age === undefined || p.age === null || p.age === '' ? '' : p.age,
    region,
    p.school || '',
    p.sig || '',
    p.fans === undefined ? '' : p.fans,
    p.aweme === undefined ? '' : p.aweme,
    u.av || '',
    m.cid || '',
  ];
}

/** 读取历史总表，返回 cid -> 行 */
export function loadMaster(csvFile) {
  const map = new Map();
  if (!fs.existsSync(csvFile)) return map;
  const rows = readCsv(fs.readFileSync(csvFile, 'utf8'));
  if (!rows.length) return map;
  const head = rows[0];
  const cidCol = head.indexOf('评论ID');
  if (cidCol === -1) return map;
  for (const r of rows.slice(1)) {
    const cid = r[cidCol];
    if (cid) map.set(cid, r);
  }
  return map;
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}
