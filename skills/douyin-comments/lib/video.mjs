/**
 * video.mjs — 视频目录解析（产出/<视频短名>/，同名不同作品自动加作品尾号）
 */
import path from 'node:path';
import { shortTitle, fullTitle, videoFolderName } from './table.mjs';
import { readJson, writeJson, ensureDir } from './cli.mjs';

export function resolveVideoDir(outDir, awemeId, title) {
  const stateDir = ensureDir(path.join(outDir, '_state'));
  const foldersFile = path.join(stateDir, 'folders.json');
  const folders = readJson(foldersFile, {});
  const fallback = '作品' + String(awemeId).slice(-6);
  const short = shortTitle(title) || fallback;
  const base = fullTitle(title) || fallback;
  const folder = videoFolderName(base, awemeId, folders);
  if (folders[folder] !== String(awemeId)) {
    folders[folder] = String(awemeId);
    writeJson(foldersFile, folders);
  }
  return { folder, short, dir: ensureDir(path.join(outDir, folder)) };
}
