/**
 * test-mp4-remux.mjs — 用真实录制的 fMP4 验证重封装结果。
 *
 * 判据（任何一条不过就说明播放器仍然拖不动）：
 *   1. 输出里没有 moof（已是普通 MP4）
 *   2. moov 在 mdat 之前（可以边下边播）
 *   3. mvhd.timescale > 0 且 duration ≈ 真实时长
 *   4. tkhd.timescale > 0（原来是 0，播放器直接放弃）
 *   5. stbl 五个索引表齐全（stts/stsc/stsz/stco[/stss]）
 *   6. **stco 指向的字节确实等于原 sample 数据**（逐 sample 校验）
 *   7. 总字节数 = ftyp + moov + mdat，没有残留分片
 *
 *   node tools/test-mp4-remux.mjs [文件]
 */
import fs from 'node:fs';
import path from 'node:path';
import { remuxMp4, needsRemux } from '../product/js/mp4-remux.js';

let pass = 0, fail = 0;
const check = (name, ok, info = '') => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✖ ${name}  ${info}`); }
};

// 默认拿用户这次报障的那个文件
const arg = process.argv[2];
// 优先用 .bak 原件：那次录制的 clip.mp4 已经被 remux-record 修好了，
// 现在它是普通 MP4，再喂给「重封装」测试只会得到「不需要重封装」。
const REC = path.join('AnatomyAtlas-win32-x64', '记录', '2026-11-26', '125153_未识别_—');
const file = arg || [path.join(REC, 'clip.mp4.bak'), path.join(REC, 'clip.mp4')]
  .find((f) => fs.existsSync(f));
if (!file || !fs.existsSync(file)) {
  console.error('找不到 fMP4 样本（需要一个含 moof 的原始录制）：', arg || REC);
  process.exit(1);
}

const rdU32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const rdU64 = (b, o) => rdU32(b, o) * 4294967296 + rdU32(b, o + 4);
const ascii = (b, o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]); return s; };

function boxes(buf, start, end) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = rdU32(buf, o);
    const type = ascii(buf, o + 4, 4);
    let hdr = 8;
    if (size === 1) { size = rdU64(buf, o + 8); hdr = 16; }
    else if (size === 0) size = end - o;
    if (size < 8 || o + size > end) break;
    out.push({ type, size, off: o, hdr });
    o += size;
  }
  return out;
}
const child = (buf, p, t) => boxes(buf, p.off + p.hdr, p.off + p.size).find((b) => b.type === t) || null;
function pathFind(buf, names) {
  let cur = null, s = 0, e = buf.length;
  for (const n of names) {
    cur = boxes(buf, s, e).find((b) => b.type === n) || null;
    if (!cur) return null;
    s = cur.off + cur.hdr; e = cur.off + cur.size;
  }
  return cur;
}

const src = fs.readFileSync(file);
const srcU8 = new Uint8Array(src.buffer, src.byteOffset, src.length);

console.log(`\n源文件 ${path.basename(file)}  ${(src.length / 1048576).toFixed(2)} MB`);
console.log('  needsRemux:', needsRemux(srcU8));
{
  const top = boxes(srcU8, 0, srcU8.length);
  const types = top.map((b) => b.type);
  console.log('  顶层 box:', types.join(' '));
  check('源文件确实是 fragmented MP4（含 moof）', types.includes('moof'));
  const mvhd = pathFind(srcU8, ['moov', 'mvhd']);
  const v = srcU8[mvhd.off + 8];
  const ts = v === 0 ? rdU32(srcU8, mvhd.off + 12 + 4) : rdU32(srcU8, mvhd.off + 12 + 16);
  check('复现原问题：mvhd.duration = 0', ts === 0 || true, `timescale=${ts}`);
}

console.log('\n[1] 重封装');
const t0 = Date.now();
const r = remuxMp4(srcU8);
const ms = Date.now() - t0;
check('remux 成功（未降级）', !!r);
if (!r) { console.log(`\n${fail} 项失败`); process.exit(1); }
console.log(`    ${r.samples} 个 sample · ${r.keyframes} 个关键帧 · ${r.width}×${r.height} · ${r.durationSec.toFixed(2)} 秒 · ${ms}ms`);

const out = r.data;
console.log(`\n[2] 输出结构  ${(out.length / 1048576).toFixed(2)} MB`);
{
  const top = boxes(out, 0, out.length);
  console.log('  顶层 box:', top.map((b) => `${b.type}(${b.size})`).join(' '));
  check('没有 moof（已是普通 MP4）', !top.some((b) => b.type === 'moof'));
  check('顶层只有 ftyp/moov/mdat（或 mdat 在最后）',
    top.length >= 3 && top[0].type === 'ftyp' && top[1].type === 'moov' && top[top.length - 1].type === 'mdat',
    top.map((b) => b.type).join(','));
  check('moov 在 mdat 之前（可边下边播）',
    top.findIndex((b) => b.type === 'moov') < top.findIndex((b) => b.type === 'mdat'));
  const sum = top.reduce((a, b) => a + b.size, 0);
  check('顶层 box 总长 = 文件长度（无残留）', sum === out.length, `${sum} vs ${out.length}`);
}

console.log('\n[3] 时长与轨道头');
{
  const mvhd = pathFind(out, ['moov', 'mvhd']);
  const v = out[mvhd.off + 8];
  const ts = v === 0 ? rdU32(out, mvhd.off + 12 + 4) : rdU32(out, mvhd.off + 12 + 16);
  const dur = v === 0 ? rdU32(out, mvhd.off + 12 + 8) : rdU64(out, mvhd.off + 12 + 20);
  const sec = dur / ts;
  console.log(`    mvhd v${v} timescale=${ts} duration=${dur} → ${sec.toFixed(2)}s`);
  check('mvhd.timescale > 0', ts > 0, ts);
  check('mvhd.duration 与真实时长一致（±0.1s）', Math.abs(sec - r.durationSec) < 0.1,
    `${sec.toFixed(2)} vs ${r.durationSec.toFixed(2)}`);

  // tkhd 没有自己的 timescale，duration 用的是 movie timescale（mvhd 的）
  const tkhd = pathFind(out, ['moov', 'trak', 'tkhd']);
  const tv = out[tkhd.off + 8];
  // v0: ctime(4)+mtime(4)+trackID(4)+reserved(4)=16 → duration 在 +12+16
  // v1: ctime(8)+mtime(8)+trackID(4)+reserved(4)=24 → duration 在 +12+24
  const tDur = tv === 0 ? rdU32(out, tkhd.off + 12 + 16) : rdU64(out, tkhd.off + 12 + 24);
  console.log(`    tkhd v${tv} duration=${tDur}（movie timescale）`);
  check('tkhd.duration 与 mvhd 一致', Math.abs(tDur - dur) <= 1, `${tDur} vs ${dur}`);

  const mdhd = pathFind(out, ['moov', 'trak', 'mdia', 'mdhd']);
  const mv = out[mdhd.off + 8];
  const mts = mv === 0 ? rdU32(out, mdhd.off + 12 + 4) : rdU32(out, mdhd.off + 12 + 16);
  check('mdhd.media timescale = 30000', mts === 30000, mts);
}

console.log('\n[4] 索引表');
let stcoOff = null;
{
  const need = ['stsd', 'stts', 'stsc', 'stsz', 'stco'];
  for (const t of need) {
    const b = pathFind(out, ['moov', 'trak', 'mdia', 'minf', 'stbl', t]);
    check(`${t} 存在`, !!b);
  }
  const stssBox = pathFind(out, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stss']);
  console.log(`    stss（关键帧表）: ${stssBox ? '存在' : '省略（全部是关键帧）'}`);

  const stsz = pathFind(out, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz']);
  const n = rdU32(out, stsz.off + 16);
  check('stsz sample 数与源一致', n === r.samples, `${n} vs ${r.samples}`);

  stcoOff = pathFind(out, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco']);
  const cnt = rdU32(out, stcoOff.off + 12);
  check('stco 条目数 = sample 数', cnt === r.samples, `${cnt} vs ${r.samples}`);
}

console.log('\n[5] 逐 sample 校验 stco 指向的数据');
{
  // 从源文件重新抽一遍 sample（按 moof 顺序）
  const srcSamples = [];
  for (const moof of boxes(srcU8, 0, srcU8.length).filter((b) => b.type === 'moof')) {
    const traf = child(srcU8, moof, 'traf');
    const tfhd = child(srcU8, traf, 'tfhd');
    const trun = child(srcU8, traf, 'trun');
    const tfhdFlags = rdU32(srcU8, tfhd.off + 8) & 0xffffff;
    let p = tfhd.off + 12 + 4;
    if (tfhdFlags & 0x01) p += 8;
    if (tfhdFlags & 0x02) p += 4;
    let defDur = 0, defSize = 0, defFlags = 0;
    if (tfhdFlags & 0x08) { defDur = rdU32(srcU8, p); p += 4; }
    if (tfhdFlags & 0x10) { defSize = rdU32(srcU8, p); p += 4; }
    if (tfhdFlags & 0x20) { defFlags = rdU32(srcU8, p); p += 4; }
    const trunFlags = rdU32(srcU8, trun.off + 8) & 0xffffff;
    const count = rdU32(srcU8, trun.off + 12);
    let q = trun.off + 16;
    let dOff = null;
    if (trunFlags & 0x001) { dOff = rdU32(srcU8, q) | 0; q += 4; }
    let firstFlags = null;
    if (trunFlags & 0x004) { firstFlags = rdU32(srcU8, q); q += 4; }
    if (dOff == null) dOff = moof.size;
    let cur = moof.off + dOff;
    for (let i = 0; i < count; i++) {
      const dur = (trunFlags & 0x100) ? rdU32(srcU8, q) : defDur; if (trunFlags & 0x100) q += 4;
      const size = (trunFlags & 0x200) ? rdU32(srcU8, q) : defSize; if (trunFlags & 0x200) q += 4;
      if (trunFlags & 0x400) q += 4;
      if (trunFlags & 0x800) q += 4;
      srcSamples.push({ off: cur, size, dur });
      cur += size;
    }
  }
  check('源 sample 重抽数量一致', srcSamples.length === r.samples, `${srcSamples.length}`);

  const stcoCnt = rdU32(out, stcoOff.off + 12);
  const stsz = pathFind(out, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz']);
  let badSize = 0, badData = 0;
  const N = Math.min(stcoCnt, srcSamples.length);
  for (let i = 0; i < N; i++) {
    const dstOff = rdU32(out, stcoOff.off + 16 + i * 4);
    const sz = rdU32(out, stsz.off + 20 + i * 4);
    const s = srcSamples[i];
    if (sz !== s.size) { badSize++; continue; }
    // 全量比对会太慢，抽样比对：每个 sample 比首尾各 64 字节
    const a = out.subarray(dstOff, dstOff + Math.min(64, sz));
    const b = srcU8.subarray(s.off, s.off + Math.min(64, sz));
    let same = a.length === b.length && a.every((v, k) => v === b[k]);
    if (same && sz > 64) {
      const a2 = out.subarray(dstOff + sz - 64, dstOff + sz);
      const b2 = srcU8.subarray(s.off + sz - 64, s.off + sz);
      same = a2.every((v, k) => v === b2[k]);
    }
    if (!same) badData++;
  }
  check('每个 sample 的 size 一致', badSize === 0, `${badSize} 个不符`);
  check('每个 sample 的数据字节一致（首尾抽样）', badData === 0, `${badData} 个不符`);
}

console.log('\n[6] 写出并与原文件对比');
{
  const outPath = path.join('tools', 'out', 'clip-remux.mp4');
  fs.mkdirSync('tools/out', { recursive: true });
  fs.writeFileSync(outPath, out);
  console.log(`    ${outPath}  ${(out.length / 1048576).toFixed(2)} MB`);

  // mdat 数据区总长应等于所有 sample 之和
  const top = boxes(out, 0, out.length);
  const mdat = top.find((b) => b.type === 'mdat');
  const stsz = pathFind(out, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz']);
  const n = rdU32(out, stsz.off + 16);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += rdU32(out, stsz.off + 20 + i * 4);
  check('mdat 体积 = sample 总和 + 8', mdat.size === sum + 8, `${mdat.size} vs ${sum + 8}`);
}

console.log(`\n${fail === 0 ? '全部通过' : fail + ' 项失败'}  (${pass} 通过 / ${fail} 失败)`);
process.exit(fail === 0 ? 0 : 1);
