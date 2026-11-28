/**
 * mp4-remux.js — 把 MediaRecorder 产出的 fragmented MP4 重封装成普通 MP4。
 *
 * 为什么需要：
 * Chromium 的 MediaRecorder 在 `video/mp4` 下写的是 **fragmented MP4**
 * （ftyp isom + moov(含 mvex) + moof/mdat 分片），而且
 *   - `mvhd.duration = 0`、`tkhd.timescale = 0`
 *   - 没有 sidx / mfra 索引
 * 播放器拿不到总时长，也不知道「某个时间点在文件的哪个字节」，
 * 于是进度条拖不动、不能快进快退。
 *
 * 做法：把分片里的 sample 全部取出来，重建一份带 stbl 索引的 moov
 * （stts/stss/stsc/stsz/stco），后面接一个连续的 mdat。
 * 这就是普通 MP4，任何播放器都能随机访问。
 *
 * 约束：
 * - 只处理**单条视频轨**（avc1/hvc1）。开了麦克风的录制会返回 null，
 *   由调用方降级保存原文件 —— 宁可不能拖，不能丢录像。
 * - 纯 Uint8Array 实现：渲染进程没有 Node Buffer（contextIsolation 开启）。
 */

// ---------------------------------------------------------------- 字节读写

const rdU32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const rdI32 = (b, o) => (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
const rdU16 = (b, o) => (b[o] << 8) | b[o + 1];
const rdU64 = (b, o) => rdU32(b, o) * 4294967296 + rdU32(b, o + 4);

function wrU32(b, o, v) {
  b[o] = (v >>> 24) & 0xff;
  b[o + 1] = (v >>> 16) & 0xff;
  b[o + 2] = (v >>> 8) & 0xff;
  b[o + 3] = v & 0xff;
}

function wrU64(b, o, v) {
  const hi = Math.floor(v / 4294967296);
  wrU32(b, o, hi);
  wrU32(b, o + 4, v - hi * 4294967296);
}

const ascii = (b, o, n) => {
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]);
  return s;
};

function concat(list) {
  let n = 0;
  for (const a of list) n += a.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const a of list) { out.set(a, o); o += a.length; }
  return out;
}

// ---------------------------------------------------------------- box 解析

function boxes(buf, start, end) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = rdU32(buf, o);
    const type = ascii(buf, o + 4, 4);
    let hdr = 8;
    if (size === 1) {
      size = rdU64(buf, o + 8);
      hdr = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < 8 || o + size > end) break;
    out.push({ type, size, off: o, hdr });
    o += size;
  }
  return out;
}

function child(buf, parent, type) {
  return boxes(buf, parent.off + parent.hdr, parent.off + parent.size).find((b) => b.type === type) || null;
}

// ---------------------------------------------------------------- box 构造

function box(type, ...parts) {
  const body = concat(parts);
  const out = new Uint8Array(8 + body.length);
  wrU32(out, 0, 8 + body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out;
}

const u32b = (v) => { const b = new Uint8Array(4); wrU32(b, 0, v); return b; };
const u16b = (v) => { const b = new Uint8Array(2); b[0] = (v >> 8) & 0xff; b[1] = v & 0xff; return b; };
const u64b = (v) => { const b = new Uint8Array(8); wrU64(b, 0, v); return b; };
const zero = (n) => new Uint8Array(n);

/** unity matrix（16.16 / 2.30 混合定点） */
const MATRIX = new Uint8Array([
  0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00,
]);

const mvhd = (movieTimescale, duration) => box('mvhd',
  new Uint8Array([1, 0, 0, 0]),      // version 1, flags 0
  u64b(0), u64b(0),
  u32b(movieTimescale),
  u64b(duration),
  u32b(0x00010000),                   // rate 1.0
  u16b(0x0100), zero(2),              // volume 1.0 + reserved
  zero(8),
  MATRIX,
  zero(24),
  u32b(2),                            // next_track_ID
);

const tkhd = (trackId, movieTimescale, duration, width, height) => box('tkhd',
  new Uint8Array([1, 0, 0, 7]),       // version 1, flags 7 = enabled|in_movie|in_preview
  u64b(0), u64b(0),
  u32b(trackId), u32b(0),
  u64b(duration),
  zero(8),
  u16b(0), u16b(0),
  u16b(0), u16b(0),                   // volume = 0（视频轨）
  MATRIX,
  u32b(Math.round(width * 65536)),
  u32b(Math.round(height * 65536)),
);

const mdhd = (mediaTimescale, duration) => box('mdhd',
  new Uint8Array([1, 0, 0, 0]),
  u64b(0), u64b(0),
  u32b(mediaTimescale),
  u64b(duration),
  u16b(0x55c4),                       // language = und
  u16b(0),
);

const vmhd = () => box('vmhd',
  new Uint8Array([0, 0, 0, 1]),
  u16b(0), zero(6),
);

/** stts：连续相同 duration 合并成一项 */
function stts(durations) {
  const runs = [];
  for (const d of durations) {
    const last = runs[runs.length - 1];
    if (last && last.d === d) last.n++;
    else runs.push({ n: 1, d });
  }
  const parts = [u32b(0), u32b(runs.length)];           // version/flags + entry_count
  for (const r of runs) { parts.push(u32b(r.n)); parts.push(u32b(r.d)); }
  return box('stts', concat(parts));
}

/** stss：关键帧序号（1 基）。全是关键帧时省略该 box */
function stss(samples) {
  const keys = [];
  samples.forEach((s, i) => { if (s.sync) keys.push(i + 1); });
  if (keys.length === samples.length) return null;
  const parts = [u32b(0), u32b(keys.length)];           // version/flags + entry_count
  for (const k of keys) parts.push(u32b(k));
  return box('stss', concat(parts));
}

/** stsc：每个 sample 单独一个 chunk（最简且正确） */
// version/flags + entry_count=1 + (first_chunk=1, samples_per_chunk=1, desc=1)
const stsc = () => box('stsc', concat([u32b(0), u32b(1), u32b(1), u32b(1), u32b(1)]));

function stsz(samples) {
  const parts = [u32b(0), u32b(0), u32b(samples.length)];  // version/flags + sample_size(0=变长) + count
  for (const s of samples) parts.push(u32b(s.size));
  return box('stsz', concat(parts));
}

/** stco：**文件绝对偏移**（不是 mdat 内偏移），这是最容易写错的一处 */
function stco(offsets) {
  const parts = [u32b(0), u32b(offsets.length)];         // version/flags + entry_count
  for (const o of offsets) parts.push(u32b(o));
  return box('stco', concat(parts));
}

// ---------------------------------------------------------------- 分片解析

function readTraf(buf, moof) {
  const traf = child(buf, moof, 'traf');
  if (!traf) return null;
  const tfhd = child(buf, traf, 'tfhd');
  const tfdt = child(buf, traf, 'tfdt');
  const trun = child(buf, traf, 'trun');
  if (!tfhd || !trun) return null;

  const tfhdFlags = rdU32(buf, tfhd.off + 8) & 0xffffff;
  let p = tfhd.off + 12;
  const trackId = rdU32(buf, p); p += 4;
  if (tfhdFlags & 0x01) p += 8;              // base_data_offset
  if (tfhdFlags & 0x02) p += 4;              // sample_description_index
  let defDur = 0;
  let defSize = 0;
  let defFlags = 0;
  if (tfhdFlags & 0x08) { defDur = rdU32(buf, p); p += 4; }
  if (tfhdFlags & 0x10) { defSize = rdU32(buf, p); p += 4; }
  if (tfhdFlags & 0x20) { defFlags = rdU32(buf, p); p += 4; }

  let baseTime = 0;
  if (tfdt) baseTime = buf[tfdt.off + 8] === 0 ? rdU32(buf, tfdt.off + 12) : rdU64(buf, tfdt.off + 12);

  const trunFlags = rdU32(buf, trun.off + 8) & 0xffffff;
  const count = rdU32(buf, trun.off + 12);
  let q = trun.off + 16;
  let dataOffset = null;
  if (trunFlags & 0x001) { dataOffset = rdI32(buf, q); q += 4; }
  let firstFlags = null;
  if (trunFlags & 0x004) { firstFlags = rdU32(buf, q); q += 4; }
  // 没有 data_offset 时 sample 紧跟在 moof 之后（tfhd default-base-is-moof）
  if (dataOffset == null) dataOffset = moof.size;
  let cursor = moof.off + dataOffset;

  const samples = [];
  for (let i = 0; i < count; i++) {
    const dur = (trunFlags & 0x100) ? rdU32(buf, q) : defDur;
    if (trunFlags & 0x100) q += 4;
    const size = (trunFlags & 0x200) ? rdU32(buf, q) : defSize;
    if (trunFlags & 0x200) q += 4;
    const flags = (trunFlags & 0x400) ? rdU32(buf, q) : (i === 0 && firstFlags != null ? firstFlags : defFlags);
    if (trunFlags & 0x400) q += 4;
    if (trunFlags & 0x800) q += 4;           // composition offset（无 B 帧时忽略）
    samples.push({
      offset: cursor,
      size,
      duration: dur || 1000,
      sync: (flags & 0x00010000) === 0,      // sample_is_non_sync_sample
    });
    cursor += size;
  }
  return { samples, baseTime, trackId };
}

// ---------------------------------------------------------------- 主入口

/** 含 moof 就是分片，需要重封装 */
export function needsRemux(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 16) return false;
  const top = boxes(b, 0, b.length);
  if (!top.length || top[0].type !== 'ftyp') return false;
  return top.some((x) => x.type === 'moof');
}

/**
 * @param {Uint8Array|ArrayBuffer} input
 * @returns {{data: Uint8Array, durationSec: number, width: number, height: number,
 *            samples: number, keyframes: number, mdatStart: number}|null}
 *          非「单视频轨」时返回 null，调用方应降级保存原文件
 */
export function remuxMp4(input) {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  const top = boxes(buf, 0, buf.length);
  const ftyp = top.find((b) => b.type === 'ftyp');
  const moov = top.find((b) => b.type === 'moov');
  if (!ftyp || !moov) return null;

  const traks = boxes(buf, moov.off + moov.hdr, moov.off + moov.size).filter((b) => b.type === 'trak');
  if (traks.length !== 1) return null;        // 多轨（含音频）不支持

  const trak = traks[0];
  const mdia = child(buf, trak, 'mdia');
  if (!mdia) return null;
  const mdhdBox = child(buf, mdia, 'mdhd');
  const hdlr = child(buf, mdia, 'hdlr');
  const minf = child(buf, mdia, 'minf');
  if (!mdhdBox || !hdlr || !minf) return null;
  const stbl = child(buf, minf, 'stbl');
  const stsd = stbl ? child(buf, stbl, 'stsd') : null;
  if (!stsd) return null;

  const v = buf[mdhdBox.off + 8];
  const mediaTimescale = v === 0 ? rdU32(buf, mdhdBox.off + 12 + 4) : rdU32(buf, mdhdBox.off + 12 + 16);
  if (!mediaTimescale) return null;

  // hdlr: version/flags(4) + pre_defined(4) + handler_type(4)
  const handler = ascii(buf, hdlr.off + 16, 4);
  if (handler !== 'vide') return null;

  // 宽高：tkhd 的 width/height（16.16 fixed）
  const tkhdBox = child(buf, trak, 'tkhd');
  let width = 0;
  let height = 0;
  if (tkhdBox) {
    const tv = buf[tkhdBox.off + 8];
    // v1: ver/flags(4) + ctime(8) + mtime(8) + trackID(4) + reserved(4) + duration(8)
    //     + reserved(8) + layer(2) + alt(2) + vol(2) + reserved(2) + matrix(36)
    const base = tv === 0
      ? tkhdBox.off + 8 + 4 + 4 + 4 + 4 + 4 + 4 + 8 + 8
      : tkhdBox.off + 8 + 4 + 8 + 8 + 4 + 4 + 8 + 8;
    width = rdU32(buf, base) / 65536;
    height = rdU32(buf, base + 4) / 65536;
  }
  // MediaRecorder 的 tkhd 常常把 width/height 写成 0（实测就是）。
  // 真实尺寸在 stsd 的 avc1/hvc1 里（VisualSampleEntry 的 +32/+34，16 位）。
  if (!width || !height) {
    const entry = stsd.off + stsd.hdr + 8;    // fullbox(4) + entry_count(4)
    width = rdU16(buf, entry + 32) || width;
    height = rdU16(buf, entry + 34) || height;
  }

  const samples = [];
  for (const moof of top.filter((b) => b.type === 'moof')) {
    const r = readTraf(buf, moof);
    if (!r) return null;
    for (const s of r.samples) samples.push(s);
  }
  if (!samples.length) return null;

  const totalDur = samples.reduce((a, s) => a + s.duration, 0);
  const movieTimescale = 1000;
  const movieDur = Math.round((totalDur / mediaTimescale) * movieTimescale);

  const dinf = child(buf, minf, 'dinf');
  const dinfBytes = dinf ? buf.subarray(dinf.off, dinf.off + dinf.size) : zero(0);
  const stsdBytes = buf.subarray(stsd.off, stsd.off + stsd.size);
  const hdlrBytes = buf.subarray(hdlr.off, hdlr.off + hdlr.size);

  // ---- 先算 moov 长度（stco 是定长，偏移值不影响长度）----
  const mkStbl = (offsets) => box('stbl',
    stsdBytes,
    stts(samples.map((s) => s.duration)),
    stss(samples) || zero(0),
    stsc(),
    stsz(samples),
    stco(offsets),
  );
  const mkMinf = (offsets) => box('minf', vmhd(), dinfBytes, mkStbl(offsets));
  const mkMdia = (offsets) => box('mdia', mdhd(mediaTimescale, totalDur), hdlrBytes, mkMinf(offsets));
  const mkTrak = (offsets) => box('trak', tkhd(1, movieTimescale, movieDur, width, height), mkMdia(offsets));
  const mkMoov = (offsets) => box('moov', mvhd(movieTimescale, movieDur), mkTrak(offsets));

  // 预算长度必须用**满长度**的占位数组：stco 的条目数等于 sample 数，
  // 给 [0] 会少算 (n−1)×4 字节，mdat 起点随之偏移，stco 全错。
  const moovSize = mkMoov(new Array(samples.length).fill(0)).length;
  const mdatStart = ftyp.size + moovSize + 8;   // mdat 数据区起点

  // stco 存的是**文件绝对偏移**
  const offsets = [];
  let cursor = 0;
  for (const s of samples) { offsets.push(mdatStart + cursor); cursor += s.size; }
  const newMoov = mkMoov(offsets);
  if (newMoov.length !== moovSize) {
    throw new Error(`moov 长度不自洽：预算 ${moovSize}，实际 ${newMoov.length}`);
  }

  // ---- mdat ----
  const mdat = new Uint8Array(8 + cursor);
  wrU32(mdat, 0, 8 + cursor);
  for (let i = 0; i < 4; i++) mdat[4 + i] = 'mdat'.charCodeAt(i);
  let w = 8;
  for (const s of samples) {
    mdat.set(buf.subarray(s.offset, s.offset + s.size), w);
    w += s.size;
  }

  const data = concat([buf.subarray(ftyp.off, ftyp.off + ftyp.size), newMoov, mdat]);

  return {
    data,
    durationSec: totalDur / mediaTimescale,
    width,
    height,
    samples: samples.length,
    keyframes: samples.filter((s) => s.sync).length,
    mdatStart,
  };
}
