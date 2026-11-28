/**
 * check-bundle.mjs — 打包产物冒烟：在最小 DOM 桩里 import bundle.js。
 *
 * 为什么需要：esbuild 不校验「未定义全局」。上一次 `main.js` 少了一行
 * `import { DEFAULT_SYSTEMS }`，esbuild 照样构建成功，运行时却在模块求值阶段
 * 抛 ReferenceError —— 整个 app 停在「正在载入解剖模型 / 准备中…」，
 * 右侧系统面板也不生成。这种错误必须在构建阶段拦住。
 *
 * 判定：模块求值抛 ReferenceError / SyntaxError / TypeError → 失败；
 * 只是 fetch / WebGL 不可用（Node 里本来就没有）→ 通过，说明模块已求值。
 *
 *   node tools/check-bundle.mjs [bundle.js]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const file = process.argv[2] || 'app/renderer/bundle.js';
if (!fs.existsSync(file)) {
  console.error(`找不到 ${file}`);
  process.exit(1);
}
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundlechk-'));
const tmp = path.join(tmpDir, 'b.mjs');
fs.copyFileSync(file, tmp);

const noop = () => {};
const el = {
  style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  dataset: {}, append: noop, appendChild: noop, remove: noop, addEventListener: noop,
  querySelector: () => null, querySelectorAll: () => [], textContent: '', innerHTML: '', children: [],
};
globalThis.window = {
  addEventListener: noop, location: { search: '' },
  matchMedia: () => ({ matches: false, addEventListener: noop }),
};
globalThis.document = {
  querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
  createElement: () => el, addEventListener: noop, body: el, documentElement: el,
};
globalThis.location = { search: '' };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', clipboard: {} }, configurable: true });
globalThis.requestAnimationFrame = (f) => setTimeout(() => f(0), 0);
globalThis.cancelAnimationFrame = noop;
globalThis.HTMLCanvasElement = class {};
globalThis.Image = class {};

let err = null;
try {
  await import(pathToFileURL(tmp).href);
} catch (e) {
  err = e;
}

// Node 里必然缺的东西：fetch 数据、WebGL 上下文。这些不算打包错误。
const BENIGN = /fetch|Failed to fetch|WebGL|canvas|getContext|createElementNS|not implemented|Cannot read properties of null|undefined \(reading 'addEventListener'\)|is not a function/i;

if (!err) {
  console.log('bundle 冒烟：模块求值通过');
} else if (err instanceof ReferenceError) {
  console.error(`bundle 冒烟失败：ReferenceError ${err.message}`);
  console.error((err.stack || '').split('\n').slice(0, 4).join('\n'));
  process.exit(1);
} else if (BENIGN.test(err.message || '')) {
  console.log(`bundle 冒烟：模块求值通过（运行期报 ${err.constructor.name}: ${String(err.message).slice(0, 80)}，Node 环境正常）`);
} else {
  console.error(`bundle 冒烟失败：${err.constructor.name} ${err.message}`);
  console.error((err.stack || '').split('\n').slice(0, 4).join('\n'));
  process.exit(1);
}
