/**
 * xlsxread.mjs — 最小 xlsx 读取器（零依赖）
 * 只做自检需要的事：解 ZIP、列工作表、读首行表头、读下拉定义。
 * 不是通用库：不支持公式计算、合并单元格、日期格式。
 */
import { inflateRawSync } from 'node:zlib';

function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 xlsx（未找到 ZIP 结束记录）');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const cmtLen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(lho + 26);
    const lExtraLen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + csize);
    files.set(name, method === 0 ? raw : inflateRawSync(raw));
    off += 46 + nameLen + extraLen + cmtLen;
  }
  return files;
}

function unescapeXml(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

export function readXlsx(buf) {
  const files = unzip(buf);
  const wb = files.get('xl/workbook.xml');
  if (!wb) throw new Error('缺少 xl/workbook.xml');
  const names = [...wb.toString('utf8').matchAll(/<sheet\s+name="([^"]*)"/g)].map((m) => unescapeXml(m[1]));
  const sheets = names.map((name, i) => {
    const xml = (files.get('xl/worksheets/sheet' + (i + 1) + '.xml') || Buffer.alloc(0)).toString('utf8');
    const headers = [...xml.matchAll(/<c\s+r="[A-Z]+1"[^>]*t="inlineStr"[^>]*>\s*<is><t[^>]*>([^<]*)<\/t><\/is><\/c>/g)].map((m) => unescapeXml(m[1]));
    const validations = [...xml.matchAll(/<dataValidation\s+[^>]*sqref="([^"]+)"[^>]*>\s*<formula1>"([^"]*)"<\/formula1>/g)].map((m) => ({ sqref: m[1], list: unescapeXml(m[2]).split(',') }));
    const formulaCount = (xml.match(/<f>/g) || []).length;
    return { name, headers, validations, formulaCount };
  });
  return { sheetCount: sheets.length, sheets };
}
