// 并行分段下载 BodyParts3D 资产
// 单连接速度会衰减到 5KB/s，用多路 Range 请求（服务端支持 Accept-Ranges）。
// 支持断点续传：已完整下载的分片会跳过。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip';
const SIZE = 142_903_898;
const OUT = 'assets/_raw/isa.zip';
const PARTS_DIR = 'assets/_raw/.parts';
const PARTS = 16;
const CONCURRENCY = 8;

if (fs.existsSync(OUT) && fs.statSync(OUT).size === SIZE) {
  console.log(`已存在完整文件（${SIZE} 字节），跳过下载`);
  process.exit(0);
}

fs.mkdirSync(PARTS_DIR, { recursive: true });

const chunk = Math.ceil(SIZE / PARTS);
const ranges = Array.from({ length: PARTS }, (_, i) => {
  const start = i * chunk;
  const end = Math.min(start + chunk - 1, SIZE - 1);
  return { i, start, end, size: end - start + 1, file: path.join(PARTS_DIR, `part_${String(i).padStart(2, '0')}`) };
});

const partOk = (r) => fs.existsSync(r.file) && fs.statSync(r.file).size === r.size;

function fetchPart(r) {
  return new Promise((resolve, reject) => {
    if (partOk(r)) { resolve({ ...r, skipped: true }); return; }
    // 先删掉半截文件，避免 Range 起点错位
    if (fs.existsSync(r.file)) fs.unlinkSync(r.file);
    const args = [
      '-sS', '-L', '--retry', '5', '--retry-delay', '2', '--retry-all-errors',
      '--max-time', '3600',
      '-r', `${r.start}-${r.end}`,
      '-o', r.file, URL,
    ];
    const p = spawn('curl', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('close', (code) => {
      if (code === 0 && partOk(r)) resolve(r);
      else reject(new Error(`分片 ${r.i} 失败 code=${code} ${err.slice(0, 200)}`));
    });
    p.on('error', reject);
  });
}

async function pool(items, n, fn) {
  const results = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

const t0 = Date.now();
let lastReport = 0;
const timer = setInterval(() => {
  const got = ranges.reduce((s, r) => s + (fs.existsSync(r.file) ? fs.statSync(r.file).size : 0), 0);
  const pct = ((got / SIZE) * 100).toFixed(1);
  const sec = (Date.now() - t0) / 1000;
  const speed = got / sec / 1024;
  if (Date.now() - lastReport > 3000) {
    lastReport = Date.now();
    console.log(`进度 ${pct}%  ${(got / 1048576).toFixed(1)}/${(SIZE / 1048576).toFixed(1)} MB  均速 ${speed.toFixed(0)} KB/s  已用 ${Math.round(sec)}s`);
  }
}, 1000);

console.log(`开始并行下载：${PARTS} 片，并发 ${CONCURRENCY}，总计 ${(SIZE / 1048576).toFixed(1)} MB`);

try {
  await pool(ranges, CONCURRENCY, fetchPart);
} catch (e) {
  clearInterval(timer);
  console.error('下载失败：', e.message);
  process.exit(1);
}
clearInterval(timer);

// 合并
console.log('合并分片…');
const fd = fs.openSync(OUT, 'w');
let written = 0;
for (const r of ranges) {
  const buf = fs.readFileSync(r.file);
  fs.writeSync(fd, buf);
  written += buf.length;
}
fs.closeSync(fd);

if (written !== SIZE) {
  console.error(`合并后大小不符：${written} ≠ ${SIZE}`);
  process.exit(1);
}
fs.rmSync(PARTS_DIR, { recursive: true, force: true });
const sec = (Date.now() - t0) / 1000;
console.log(`完成：${OUT}  ${(written / 1048576).toFixed(1)} MB  用时 ${Math.round(sec)}s  均速 ${(written / sec / 1024).toFixed(0)} KB/s`);
