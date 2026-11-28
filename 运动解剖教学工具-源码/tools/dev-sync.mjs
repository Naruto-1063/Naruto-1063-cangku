/**
 * dev-sync.mjs — 把项目的 app/ 同步到已打包运行时里，供开发期冒烟与人工验收。
 *
 * 背景：AnatomyAtlas.exe 就是改名的 electron.exe，但它旁边存在 resources/app，
 * Electron 就把自己当成已打包应用，**命令行上的 app 参数会被完全忽略**。
 * 所以想在改完 product/ 之后立刻跑起来看，只能把代码推进 resources/app。
 *
 * 注意：不要用 fs.cpSync 递归复制 data 目录，本地沙箱在 20MB 级别的批量复制上
 * 会把进程直接杀掉（退出码 127、无任何输出）。这里逐文件 copyFileSync。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'app');
const RUNTIME = path.join(ROOT, 'AnatomyAtlas-win32-x64');
const DST = path.join(RUNTIME, 'resources', 'app');

/** 需要同步的顶层文件 */
const FILES = ['main.js', 'preload.js', 'package.json'];
/** renderer 下需要同步的项 */
const RENDERER_ITEMS = ['bundle.js', 'index.html', 'styles.css', 'data', 'vendor'];

let count = 0;

/** 逐文件递归复制，返回复制数量 */
function copyTree(from, to) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    let n = 0;
    for (const name of fs.readdirSync(from)) n += copyTree(path.join(from, name), path.join(to, name));
    return n;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  // 大小与 mtime 都一致就跳过，避免每次同步都重写 17MB 的 anatomy.bin
  if (fs.existsSync(to)) {
    const cur = fs.statSync(to);
    if (cur.size === st.size && cur.mtimeMs >= st.mtimeMs) return 0;
  }
  fs.copyFileSync(from, to);
  fs.utimesSync(to, new Date(), st.mtime);
  count++;
  return 1;
}

function syncItem(from, to) {
  if (!fs.existsSync(from)) return;
  copyTree(from, to);
}

function main() {
  if (!fs.existsSync(RUNTIME)) {
    console.error(`[dev-sync] 找不到运行时目录：${RUNTIME}`);
    process.exit(1);
  }
  if (!fs.existsSync(SRC)) {
    console.error(`[dev-sync] 找不到源码目录：${SRC}，先跑 npm run build`);
    process.exit(1);
  }

  for (const f of FILES) syncItem(path.join(SRC, f), path.join(DST, f));
  for (const r of RENDERER_ITEMS) {
    syncItem(path.join(SRC, 'renderer', r), path.join(DST, 'renderer', r));
  }

  const kb = (p) => {
    if (!fs.existsSync(p)) return '缺失';
    const s = fs.statSync(p);
    return `${(s.size / 1024).toFixed(0)}K @${new Date(s.mtimeMs).toTimeString().slice(0, 8)}`;
  };
  console.log(`[dev-sync] 更新 ${count} 个文件 → ${path.relative(ROOT, DST)}`);
  console.log(`  main.js    ${kb(path.join(DST, 'main.js'))}`);
  console.log(`  bundle.js  ${kb(path.join(DST, 'renderer', 'bundle.js'))}`);
  const sk = path.join(DST, 'renderer', 'data', 'skeleton.json');
  const skin = path.join(DST, 'renderer', 'data', 'skin.bin');
  console.log(`  skeleton   ${kb(sk)}`);
  console.log(`  skin.bin   ${kb(skin)}${fs.existsSync(skin) ? '' : '  ← 蒙皮数据未就位，三维跟随会失效'}`);
}

main();
