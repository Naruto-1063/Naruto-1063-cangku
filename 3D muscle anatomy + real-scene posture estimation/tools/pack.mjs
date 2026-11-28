// 绿色免安装打包：直接复用 node_modules/electron/dist，不联网
// 产物结构：dist/AnatomyAtlas-win32-x64/
//   AnatomyAtlas.exe           ← electron.exe 改名
//   resources/app/             ← app/ 目录副本（main.js / preload.js / renderer/）
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const src = path.join(root, 'node_modules', 'electron', 'dist');
const appDir = path.join(root, 'app');
const outName = 'AnatomyAtlas';
const outDir = path.join(root, 'dist', `${outName}-win32-x64`);

if (!fs.existsSync(path.join(src, 'electron.exe'))) {
  console.error('未找到 node_modules/electron/dist/electron.exe，请先补全 Electron 运行时');
  process.exit(1);
}

function cpDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) cpDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
console.log('复制 Electron 运行时…');
cpDir(src, outDir);

// 改名可执行文件
const exeOld = path.join(outDir, 'electron.exe');
const exeNew = path.join(outDir, `${outName}.exe`);
fs.renameSync(exeOld, exeNew);

// 放入应用
const targetApp = path.join(outDir, 'resources', 'app');
console.log('复制应用…');
cpDir(appDir, targetApp);
// 不把上游的 default_app.asar 带进去（有 app 目录时它会被忽略，但清掉更干净）
const defAsar = path.join(outDir, 'resources', 'default_app.asar');
if (fs.existsSync(defAsar)) fs.unlinkSync(defAsar);

// 精简：删除不需要的多语言包，只保留中英
const localesDir = path.join(outDir, 'locales');
if (fs.existsSync(localesDir)) {
  const keep = new Set(['zh-CN.pak', 'zh-TW.pak', 'en-US.pak', 'en-GB.pak']);
  for (const f of fs.readdirSync(localesDir)) {
    if (!keep.has(f)) fs.unlinkSync(path.join(localesDir, f));
  }
}

let total = 0;
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const q = path.join(d, e.name);
    if (e.isDirectory()) walk(q);
    else total += fs.statSync(q).size;
  }
};
walk(outDir);

console.log(`打包完成 → ${outDir}`);
console.log(`体积：${(total / 1048576).toFixed(0)} MB`);
console.log(`入口：${exeNew}`);
