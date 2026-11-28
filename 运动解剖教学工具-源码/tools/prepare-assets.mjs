// 一键准备解剖资产：解压 → 构建 atlas.json / anatomy.bin
// 需要 assets/_raw/isa.zip 与 assets/_raw/isa_element_parts.txt
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve('.');
const raw = path.join(root, 'assets', '_raw');
const zip = path.join(raw, 'isa.zip');
const listFile = path.join(raw, 'isa_element_parts.txt');
const objDir = path.join(raw, 'obj');

if (!fs.existsSync(zip)) {
  console.error('缺少 assets/_raw/isa.zip');
  console.error('下载地址：https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip');
  process.exit(1);
}
if (!fs.existsSync(listFile)) {
  console.error('缺少 assets/_raw/isa_element_parts.txt');
  console.error('下载地址：https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_element_parts.txt');
  process.exit(1);
}

if (!fs.existsSync(objDir) || fs.readdirSync(objDir).length === 0) {
  fs.mkdirSync(objDir, { recursive: true });
  console.log('解压网格…');
  execFileSync('tar', ['-xf', zip, '-C', objDir], { stdio: 'inherit' });
}

const inner = path.join(objDir, 'isa_BP3D_4.0_obj_99');
if (!fs.existsSync(inner)) {
  console.error('解压后未找到 isa_BP3D_4.0_obj_99 目录');
  process.exit(1);
}

console.log('构建图谱…');
execFileSync(
  process.execPath,
  [path.join(root, 'tools', 'build-atlas.mjs'), inner, listFile, path.join(root, 'product', 'data')],
  { stdio: 'inherit', env: process.env }
);
