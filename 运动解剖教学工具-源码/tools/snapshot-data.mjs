// 冻结当前资产快照。重建资产前必须先跑一次 —— 本项目不是 git 仓库，没有别的回滚手段。
// 用法：node tools/snapshot-data.mjs [备注]
// 输出：backup/data-YYYYMMDD-HHmm[-备注]/
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'product', 'data');
const note = process.argv[2] ? `-${process.argv[2].replace(/[^\w-]/g, '')}` : '';

const d = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const DST = path.join(ROOT, 'backup', `data-${stamp}${note}`);

if (!fs.existsSync(SRC)) {
  console.error(`源目录不存在：${SRC}`);
  process.exit(1);
}

// 注意：fs.cpSync 在本机会原生崩溃（退出码 127、无输出），必须逐文件复制。
// 单文件 copyFileSync 是安全的。
fs.mkdirSync(DST, { recursive: true });
let total = 0;
for (const f of fs.readdirSync(SRC)) {
  const sp = path.join(SRC, f);
  const st = fs.statSync(sp);
  if (!st.isFile()) continue;
  fs.copyFileSync(sp, path.join(DST, f));
  total += st.size;
  console.log(`  ${f.padEnd(20)} ${(st.size / 1048576).toFixed(2)} MB`);
}

// 记录一份校验信息，便于之后确认快照完整性
const manifest = {
  createdAt: new Date().toISOString(),
  source: 'product/data',
  files: Object.fromEntries(
    fs.readdirSync(DST).filter((f) => f !== 'manifest.json').map((f) => {
      const st = fs.statSync(path.join(DST, f));
      return [f, { size: st.size }];
    })
  ),
};
fs.writeFileSync(path.join(DST, 'manifest.json'), JSON.stringify(manifest, null, 2));

console.log(`\n快照完成：${path.relative(ROOT, DST)}  共 ${(total / 1048576).toFixed(1)} MB`);
