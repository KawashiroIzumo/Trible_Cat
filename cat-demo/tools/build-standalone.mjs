/**
 * build-standalone.mjs —— 生成可双击运行的 index.html
 *
 * 为什么需要它：file:// 下浏览器会拦掉 ES 模块与 fetch，页面只剩背景。
 * 做法：把 13 张配置表、两份 CSS、21 个图标 sprite 内联，再把 17 个 ES 模块
 * 打成一个普通 <script>（模块包装成 __def/__req，避免全局变量互相污染）。
 * 图片与音频仍走相对路径——<img> 与 <audio> 在 file:// 下是允许的。
 *
 * 用法：node tools/build-standalone.mjs
 * 产物：index.html（单文件入口）；原开发入口保留为 index.dev.html。
 */

import { readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/* ---------- 1. 配置表内联 ---------- */
const DATA_FILES = [
  'rules',
  'elements',
  'heroes',
  'passives',
  'monsters',
  'intents',
  'cards',
  'effects',
  'decks',
  'presentation',
  'strings',
  'simulation',
  'audio'
];
const dataObject = DATA_FILES.map((name) => `    ${JSON.stringify(name)}: ${read(`data/${name}.json`).trim()}`).join(',\n');

/* ---------- 1.5 图片内联（立绘 / 卡面 / 背景）---------- */
const MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml' };
const inlinedAssets = new Set();

function toDataUri(relPath) {
  const ext = relPath.slice(relPath.lastIndexOf('.') + 1).toLowerCase();
  const buffer = readFileSync(join(ROOT, relPath));
  inlinedAssets.add(relPath);
  return `data:${MIME[ext] || 'application/octet-stream'};base64,${buffer.toString('base64')}`;
}

// 图片转 data URI，但配置表保持原路径（否则 registry 的路径校验会失败）；
// 运行时由 battle-view 的 assetSrc 通过 __CD_ASSET_MAP 换成内联数据。
const assetPaths = new Set();
dataObject.replace(/"assets\/[^"]+\.(?:webp|png|jpe?g|svg)"/g, (m) => {
  assetPaths.add(m.slice(1, -1));
  return m;
});
const assetMap = {};
for (const path of assetPaths) assetMap[path] = toDataUri(path);
const assetMapCode = `  var __ASSET_MAP = ${JSON.stringify(assetMap)};
  window.__CD_ASSET_MAP = __ASSET_MAP;`;

/* ---------- 2. 图标 sprite 内联 ---------- */
const ICON_DIR = 'assets/icons';
const iconNames = readdirSync(join(ROOT, ICON_DIR))
  .filter((f) => f.endsWith('.svg'))
  .map((f) => f.slice(0, -4))
  .sort();

const iconSymbols = iconNames
  .map((name) => {
    const text = readFileSync(join(ROOT, ICON_DIR, `${name}.svg`), 'utf8');
    const match = text.match(/<svg([^>]*)>([\s\S]*)<\/svg>/);
    if (!match) throw new Error(`图标格式异常：${name}.svg`);
    const attrs = {};
    match[1].replace(/([a-zA-Z:-]+)="([^"]*)"/g, (m, key, value) => {
      attrs[key] = value;
      return m;
    });
    const viewBox = attrs.viewBox || '0 0 24 24';
    const carry = Object.entries(attrs)
      .filter(([key]) => !['xmlns', 'viewBox', 'width', 'height'].includes(key))
      .map(([key, value]) => `${key}="${value}"`)
      .join(' ');
    return `<symbol id="icon-${name}" viewBox="${viewBox}" ${carry}>${match[2]}</symbol>`;
  })
  .join('');

/* ---------- 3. 模块打包 ---------- */
const MODULES = [
  'js/core/rng.js',
  'js/core/event-bus.js',
  'js/core/format.js',
  'js/core/audio.js',
  'js/core/registry.js',
  'js/battle/damage.js',
  'js/battle/passives.js',
  'js/battle/state.js',
  'js/battle/effects.js',
  'js/battle/intent.js',
  'js/battle/win-check.js',
  'js/battle/battle-engine.js',
  'js/ui/animator.js',
  'js/ui/error-view.js',
  'js/ui/result-view.js',
  'js/ui/battle-view.js',
  'js/main.js'
];

const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*'([^']+)';\s*$/gm;
const EXPORT_RE = /^export\s+(async\s+function|function|class|const|let)\s+([A-Za-z0-9_$]+)/gm;

function transform(id, source) {
  const dir = posix.dirname(id);
  const imported = [];
  let code = source.replace(IMPORT_RE, (m, names, from) => {
    const target = posix.normalize(posix.join(dir, from));
    imported.push(`  const {${names.trim()}} = __req(${JSON.stringify(target)});`);
    return '';
  });

  const exported = [];
  code = code.replace(EXPORT_RE, (m, kind, name) => {
    exported.push(name);
    return `${kind} ${name}`;
  });

  if (/\bexport\s/.test(code)) throw new Error(`${id} 里仍有未处理的 export 语句`);

  const exportLines = exported.map((name) => `  __exports.${name} = ${name};`).join('\n');
  return `__def(${JSON.stringify(id)}, function (__exports) {
${imported.join('\n')}
${code}
${exportLines}
});`;
}

const modulesCode = MODULES.map((id) => transform(id, read(id))).join('\n\n');

/* ---------- 4. 组装 HTML ---------- */
// 内联后 CSS 的相对路径以 index.html 为基准，原来 css/ 下的 ../assets 需要去掉一层
let css = `${read('css/base.css')}\n${read('css/battle.css')}`.replaceAll("url('../assets/", "url('assets/");
css = css.replace(/url\('assets\/[^']+'\)/g, (m) => `url('${toDataUri(m.slice(5, -2))}')`);

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="dark" />
<title>猫咪英雄·三回合试炼</title>
<style>
${css}
</style>
</head>
<body>
<div id="app"></div>
<noscript>
  <p style="max-width:600px;margin:60px auto;color:#e8ecf6;font:14px/1.7 system-ui,sans-serif">
    这个页面需要 JavaScript，请在浏览器设置中开启后刷新。
  </p>
</noscript>
<script>
/* 启动兜底：任何失败都写成可读文案，而不是黑屏 */
(function () {
  var app = document.getElementById('app');
  window.__cdFail = function (html) {
    if (!app || window.__cdBooted) return;
    app.innerHTML =
      '<div style="max-width:640px;margin:60px auto;padding:0 20px;font:14px/1.8 system-ui,-apple-system,sans-serif;color:#e8ecf6">' +
      '<h2 style="color:#ff6b6b;font-size:18px;font-weight:600;margin:0 0 12px">启动失败</h2>' +
      '<p style="color:#8b96ad;margin:0 0 12px;word-break:break-word">' + html + '</p>' +
      '<p style="color:#6b768c;font-size:12px;margin:0">按 F12 打开控制台可以看到完整错误。</p></div>';
  };
  window.addEventListener('error', function (event) {
    var el = event && event.target;
    if (el && el.tagName === 'SCRIPT') window.__cdFail('脚本加载失败：' + (el.src || '未知地址'));
    else if (event && event.message) window.__cdFail(event.message);
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event && event.reason;
    window.__cdFail('未捕获的异步错误：' + ((reason && reason.message) || reason));
  });
  setTimeout(function () {
    if (!document.querySelector('.title-screen, .battle, .error-view')) {
      window.__cdFail('启动超时（4 秒内没有渲染出界面）。');
    }
  }, 4000);
})();
</script>
<script>
(function () {
  'use strict';

  var __INLINE_DATA = {
${dataObject}
  };

  var __ICON_SPRITE = ${JSON.stringify(iconSymbols)};

${assetMapCode}

  var __modules = {};
  var __cache = {};

  function __def(id, factory) { __modules[id] = factory; }
  function __req(id) {
    if (__cache[id]) return __cache[id];
    if (!__modules[id]) throw new Error('模块未打包：' + id);
    var exports = {};
    __cache[id] = exports;
    __modules[id](exports);
    return exports;
  }

  /* 配置：不再 fetch，直接用内联数据 */
  __def('js/core/config-loader.js', function (__exports) {
    __exports.TABLE_NAMES = Object.keys(__INLINE_DATA);
    __exports.loadAll = function () {
      return Promise.resolve({ raw: __INLINE_DATA, errors: [] });
    };
  });

  /* 图标：不再 fetch，直接把内联 sprite 塞进 body */
  __def('js/core/icon-sheet.js', function (__exports) {
    __exports.loadIconSheet = function () {
      if (document.getElementById('icon-sheet')) return Promise.resolve();
      var holder = document.createElement('div');
      holder.innerHTML = '<svg id="icon-sheet" aria-hidden="true" style="display:none">' + __ICON_SPRITE + '</svg>';
      document.body.insertBefore(holder.firstElementChild, document.body.firstChild);
      return Promise.resolve();
    };
    __exports.icon = function (name, className) {
      return '<svg class="icon ' + (className || '') + '" aria-hidden="true"><use href="#icon-' + name + '"></use></svg>';
    };
  });

${modulesCode}

  __req('js/main.js');
})();
</script>
</body>
</html>
`;

/* ---------- 5. 写盘：保留原开发入口 ---------- */
const index = join(ROOT, 'index.html');
const dev = join(ROOT, 'index.dev.html');
if (existsSync(index) && !existsSync(dev)) copyFileSync(index, dev);
writeFileSync(index, html);

const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
console.log(
  `index.html 已生成：${kb}KB（内联 ${DATA_FILES.length} 张表 / ${iconNames.length} 个图标 / ${MODULES.length} 个模块 / ${inlinedAssets.size} 张图片）`
);
console.log(`开发入口保留在 index.dev.html（走模块 + fetch，需要 http 服务器）`);
