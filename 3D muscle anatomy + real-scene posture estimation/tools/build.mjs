// 构建渲染层：product/ → app/renderer/
// 产物：bundle.js（含 three + 应用代码）、静态资源、数据、MediaPipe 运行时
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const root = path.resolve('.');
const src = path.join(root, 'product');
const out = path.join(root, 'app', 'renderer');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 1) 打包 JS
await esbuild.build({
  entryPoints: [path.join(src, 'js', 'main.js')],
  bundle: true,
  format: 'esm',
  target: ['chrome120'],
  outfile: path.join(out, 'bundle.js'),
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
});

// 2) 静态文件
for (const f of ['index.html', 'styles.css']) {
  fs.copyFileSync(path.join(src, f), path.join(out, f));
}

// 手写目录复制：Node 22.22 的 fs.cpSync 在本机会原生崩溃，不用它
function cpDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) cpDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

// 3) 数据
cpDir(path.join(src, 'data'), path.join(out, 'data'));

// 4) 姿态运行时（体积大，按需加载，单独目录）
const poseSrc = path.join(root, 'spike', 'vendor', 'pose');
if (fs.existsSync(poseSrc)) cpDir(poseSrc, path.join(out, 'vendor', 'pose'));

const size = (p) => {
  let total = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const q = path.join(d, e.name);
      if (e.isDirectory()) walk(q);
      else total += fs.statSync(q).size;
    }
  };
  walk(p);
  return (total / 1048576).toFixed(1);
};

console.log('构建完成 →', out, size(out) + ' MB');

// 打包冒烟：esbuild 不校验未定义全局，少一行 import 也能构建成功，
// 但运行时会在模块求值阶段抛 ReferenceError（app 卡在加载遮罩）。
// 这里立刻在 Node 里 import 一次，把这类错误拦在构建阶段。
const { spawnSync } = await import('node:child_process');
const chk = spawnSync(process.execPath, [path.join(root, 'tools', 'check-bundle.mjs'), path.join(out, 'bundle.js')], { stdio: 'inherit' });
if (chk.status !== 0) {
  console.error('bundle 冒烟未通过，产物不可用');
  process.exit(chk.status || 1);
}
