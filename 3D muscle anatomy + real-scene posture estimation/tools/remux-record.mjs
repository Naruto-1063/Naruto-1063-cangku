/**
 * remux-record.mjs — 修复已经录好的 fMP4（进度条拖不动的那些）。
 *
 * 用法：
 *   node tools/remux-record.mjs <文件或目录>       # 就地修复，原文件留 .bak
 *   node tools/remux-record.mjs <路径> --dry       # 只报告，不改
 *   node tools/remux-record.mjs <目录> --recursive # 递归子目录（记录夹按日期分层）
 *
 * 只处理「含 moof 的单视频轨 MP4」。WebM、多轨（开了麦克风）跳过并说明原因。
 */
import fs from 'node:fs';
import path from 'node:path';
import { needsRemux, remuxMp4 } from '../product/js/mp4-remux.js';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const recursive = args.includes('--recursive');
const targets = args.filter((a) => !a.startsWith('--'));
if (!targets.length) {
  console.log('用法：node tools/remux-record.mjs <文件或目录> [--dry] [--recursive]');
  process.exit(1);
}

function walk(p, out) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (recursive) walk(path.join(p, e.name), out);
      } else if (/\.mp4$/i.test(e.name)) out.push(path.join(p, e.name));
    }
  } else if (/\.mp4$/i.test(p)) out.push(p);
}

const files = [];
for (const t of targets) {
  if (!fs.existsSync(t)) { console.log('跳过（不存在）：', t); continue; }
  walk(t, files);
}

let fixed = 0, skipped = 0, failed = 0;
for (const f of files) {
  const buf = fs.readFileSync(f);
  const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  const size = (buf.length / 1048576).toFixed(2);
  if (!needsRemux(u8)) {
    console.log(`跳过（已是普通 MP4 或不是 MP4）：${f}  ${size}MB`);
    skipped++;
    continue;
  }
  try {
    const r = remuxMp4(u8);
    if (!r) {
      console.log(`跳过（单视频轨以外，例如含音轨）：${f}`);
      skipped++;
      continue;
    }
    console.log(`${dry ? '可修复' : '修复'}：${path.basename(f)}  ${size}MB → ${(r.data.length / 1048576).toFixed(2)}MB`
      + `  ${r.durationSec.toFixed(2)}s  ${r.samples} 帧 / ${r.keyframes} 关键帧  ${r.width}×${r.height}`);
    if (!dry) {
      if (!fs.existsSync(f + '.bak')) fs.copyFileSync(f, f + '.bak');
      fs.writeFileSync(f, r.data);
    }
    fixed++;
  } catch (e) {
    console.log(`失败：${f}  ${e.message}`);
    failed++;
  }
}

console.log(`\n${dry ? '可修复' : '已修复'} ${fixed} 个 · 跳过 ${skipped} 个 · 失败 ${failed} 个`);
process.exit(failed ? 1 : 0);
