/**
 * datahub.mjs — 技能侧的数据中台写入桥（可选）。
 *
 * 数据中台代码在工作区仓库的 data/ 下（线上维护），运行期库在
 * <工作区>/.leadgen/sessions/<会话ID>/datahub/datahub.db。
 * 宿主（插件）通过环境变量把库路径与代码目录传给技能脚本：
 *   LEADGEN_DATAHUB_DB   库文件绝对路径
 *   LEADGEN_DATAHUB_LIB  数据中台代码目录（<仓库>/data/lib），不传则按工作区下的 data/lib 找
 * 独立 CLI 没有会话上下文、不传这两个变量时返回 null，技能照旧只出文件，不碰库。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function openDatahub(ws, args) {
  const dbPath = (args && (args['datahub-db'] || args.datahub)) || process.env.LEADGEN_DATAHUB_DB || '';
  if (!dbPath) return null;
  const libDir = process.env.LEADGEN_DATAHUB_LIB || path.join(ws, 'data', 'lib');
  try {
    if (!fs.existsSync(path.join(libDir, 'db.mjs'))) throw new Error('找不到数据中台代码：' + path.join(libDir, 'db.mjs'));
    const dbm = await import(pathToFileURL(path.join(libDir, 'db.mjs')).href);
    const ing = await import(pathToFileURL(path.join(libDir, 'ingest.mjs')).href);
    const imp = await import(pathToFileURL(path.join(libDir, 'importer.mjs')).href);
    const { db, file } = dbm.openDbFile(path.resolve(dbPath));
    return {
      db, file, dbm, ing, imp,
      close() { try { db.close(); } catch (e) { /* 忽略 */ } },
    };
  } catch (e) {
    console.error('[douyin] 数据中台写入不可用，跳过入库：' + String((e && e.message) || e).slice(0, 200));
    return null;
  }
}
