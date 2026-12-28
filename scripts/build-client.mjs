#!/usr/bin/env node
/**
 * build-client.mjs — 把 src/client.js（ESM + Ant Design）打成 lib/client.js（DSH 浏览器插件 bundle）。
 *
 * 为什么要打包：DSH Web Client 的插件是浏览器里按 CJS 工厂加载的脚本，只有宿主共享模块表
 * （react / react-dom / react/jsx-runtime）能 require。antd 这类 npm 包必须提前打进单文件。
 *
 * 做法：
 *   1. esbuild 把 src/client.js + antd 打成一份 CJS（不压缩成 IIFE），react 系走「共享模块垫片」：
 *      垫片模块在运行时读取 globalThis.__LEADGEN_SHARED__，由外层工厂注入宿主 require("react") 的返回值，
 *      这样不会打第二份 React（React 19 下两份 React 会直接报错）。
 *   2. 外面包一层 window.__ModuleLoader__.load({ id, factory })：
 *      外层工厂先注入共享模块，再调用 bundle 导出的 createPlugin(require) 得到插件导出。
 *
 * 运行：npm run build:client
 */
import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'src', 'client.js');
const outFile = path.join(root, 'lib', 'client.js');

const sharedPlugin = {
  name: 'dsh-shared-react',
  setup(build) {
    build.onResolve({ filter: /^(react|react-dom(\/client)?|react\/(jsx-runtime|jsx-dev-runtime))$/ }, (args) => ({
      path: args.path, namespace: 'shared-react',
    }));
    build.onLoad({ filter: /.*/, namespace: 'shared-react' }, (args) => {
      let key = 'react';
      if (args.path.startsWith('react-dom')) key = 'reactDom';
      else if (args.path.startsWith('react/')) key = 'jsxRuntime';
      return { contents: 'module.exports = globalThis.__LEADGEN_SHARED__.' + key + ';', loader: 'js' };
    });
  },
};

const result = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome110'],
  jsx: 'transform',
  minify: true,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [sharedPlugin],
  loader: { '.css': 'empty' },
  logLevel: 'warning',
});

const code = result.outputFiles[0].text;
const banner = [
  '/* 由 scripts/build-client.mjs 从 src/client.js 生成，请勿直接修改本文件；改源码后运行 npm run build:client */',
  'window.__ModuleLoader__.load({',
  '  id: "dsh-lead-gen",',
  '  factory: (require) => {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  '    var shared = {};',
  '    shared.react = require("react");',
  '    try { shared.reactDom = require("react-dom"); } catch (e) { /* 宿主没有 react-dom 时 antd 的门户不可用，基础组件仍可用 */ }',
  '    try { shared.jsxRuntime = require("react/jsx-runtime"); } catch (e) {}',
  '    globalThis.__LEADGEN_SHARED__ = shared;',
  '',
].join('\n');
const footer = [
  '',
  '    return module.exports && module.exports.createPlugin ? module.exports.createPlugin(require) : module.exports;',
  '  }',
  '});',
  '',
].join('\n');
fs.writeFileSync(outFile, banner + code + footer, 'utf8');
const kb = Math.round(fs.statSync(outFile).size / 1024);
console.log('[build:client] ' + path.relative(root, outFile) + '  ' + kb + ' KB');
