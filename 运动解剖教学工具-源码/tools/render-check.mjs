// 骨架与蒙皮分区可视化：纯 Node 生成 PNG（无第三方依赖）
// 用法：node tools/render-check.mjs
// 输出：tools/out/front.png / side.png / bones.png
//
// 目的：把「每根骨绑了哪些顶点」画成彩色分区图，叠上骨段连线，
//       人眼即可判断关节位置是否落在骨头上、分区有没有串位。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DATA = process.argv[2] || 'product/data';
const OUT = process.argv[3] || 'tools/out';
fs.mkdirSync(OUT, { recursive: true });

const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'atlas.json'), 'utf8'));
const skel = JSON.parse(fs.readFileSync(path.join(DATA, 'skeleton.json'), 'utf8'));
const buf = fs.readFileSync(path.join(DATA, 'anatomy.bin'));
const pos = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, meta.vertexCount * 3);
const skinRaw = fs.readFileSync(path.join(DATA, 'skin.bin'));

// ---------------------------------------------------------------- PNG 编码
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function writePNG(file, w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  // 每行前加 filter byte 0
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)),
  ]));
}

// ---------------------------------------------------------------- 画布
class Canvas {
  constructor(w, h, bg) {
    this.w = w; this.h = h;
    this.buf = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      this.buf[i * 4] = bg[0]; this.buf[i * 4 + 1] = bg[1];
      this.buf[i * 4 + 2] = bg[2]; this.buf[i * 4 + 3] = 255;
    }
  }
  px(x, y, c, a = 1) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const o = (y * this.w + x) * 4;
    this.buf[o] = this.buf[o] * (1 - a) + c[0] * a;
    this.buf[o + 1] = this.buf[o + 1] * (1 - a) + c[1] * a;
    this.buf[o + 2] = this.buf[o + 2] * (1 - a) + c[2] * a;
  }
  line(x0, y0, x1, y1, c, width = 1) {
    const dx = x1 - x0, dy = y1 - y0;
    const n = Math.max(Math.abs(dx), Math.abs(dy)) | 0;
    for (let i = 0; i <= n; i++) {
      const t = n ? i / n : 0;
      const x = x0 + dx * t, y = y0 + dy * t;
      for (let ox = -width; ox <= width; ox++)
        for (let oy = -width; oy <= width; oy++)
          if (ox * ox + oy * oy <= width * width + 0.5) this.px(x + ox, y + oy, c, 1);
    }
  }
  disc(x, y, r, c) {
    for (let oy = -r; oy <= r; oy++)
      for (let ox = -r; ox <= r; ox++)
        if (ox * ox + oy * oy <= r * r) this.px(x + ox, y + oy, c, 1);
  }
}

// 骨段配色（按索引轮转，相邻骨尽量不同色）
const PALETTE = [
  [220, 80, 80], [80, 150, 220], [90, 190, 110], [230, 170, 60], [170, 100, 210],
  [60, 200, 200], [230, 120, 180], [150, 200, 60], [120, 130, 220], [210, 110, 60],
  [90, 160, 140], [190, 90, 130], [110, 190, 200], [200, 200, 90], [140, 110, 190],
  [80, 180, 80], [210, 140, 100], [100, 120, 160], [180, 170, 130],
];
const boneColor = (i) => PALETTE[i % PALETTE.length];

const J = skel.joints;
const BONES = skel.bones;

// 世界包围盒
let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < meta.vertexCount; i++)
  for (let k = 0; k < 3; k++) {
    const v = pos[i * 3 + k];
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }

function project(view, W, H, pad = 40) {
  // view: 'front' → (x, y)；'side' → (z, y)
  const hMin = mn[1], hMax = mx[1];
  const wMin = view === 'front' ? mn[0] : mn[2];
  const wMax = view === 'front' ? mx[0] : mx[2];
  const sc = Math.min((W - pad * 2) / (wMax - wMin), (H - pad * 2) / (hMax - hMin));
  const ox = W / 2 - ((wMin + wMax) / 2) * sc;
  const oy = H - pad + hMin * sc;
  return (p) => {
    const a = view === 'front' ? p[0] : p[2];
    return [ox + a * sc, oy - p[1] * sc];
  };
}

// ---------------------------------------------------------------- 1) 分区图
function renderPartition(view, file, onlyBone = false) {
  const W = view === 'front' ? 620 : 460, H = 940;
  const cv = new Canvas(W, H, [252, 249, 244]);
  const proj = project(view, W, H);
  const s = skinRaw;

  for (let i = 0; i < meta.vertexCount; i += 2) {
    // 找到该顶点所属 part（用二分或顺序扫）
    let p = null;
    for (const q of meta.parts) if (i >= q.vOffset && i < q.vOffset + q.vCount) { p = q; break; }
    if (!p) continue;
    if (onlyBone && p.kind !== 'bone') continue;
    const b0 = s[i * 4];
    const w0 = s[i * 4 + 2] / 255;
    const c = boneColor(w0 > 0.5 ? b0 : s[i * 4 + 1]);
    const [x, y] = proj([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
    cv.px(x, y, c, onlyBone ? 0.9 : 0.35);
  }

  // 骨段连线
  for (const b of BONES) {
    const A = proj(J[b.head]), B = proj(J[b.tail]);
    cv.line(A[0], A[1], B[0], B[1], [25, 20, 18], 1);
  }
  for (const [name, p] of Object.entries(J)) {
    const [x, y] = proj(p);
    cv.disc(x, y, 4, [20, 16, 14]);
    cv.disc(x, y, 2, [255, 235, 59]);
  }
  writePNG(path.join(OUT, file), W, H, cv.buf);
  console.log('写出', file);
}

renderPartition('front', 'front.png', false);
renderPartition('side', 'side.png', false);
renderPartition('front', 'bones.png', true);

// ---------------------------------------------------------------- 2) 权重统计
console.log('\n各骨绑定顶点数（前 3 骨权重和 ≥50% 记为归属）：');
const count = new Array(BONES.length).fill(0);
for (let i = 0; i < meta.vertexCount; i++) {
  const w0 = skinRaw[i * 4 + 2];
  count[w0 >= 128 ? skinRaw[i * 4] : skinRaw[i * 4 + 1]]++;
}
BONES.forEach((b, i) => {
  const bar = '█'.repeat(Math.round((count[i] / meta.vertexCount) * 120));
  console.log(`  ${String(i).padStart(2)} ${b.id.padEnd(10)} ${String(count[i]).padStart(7)}  ${bar}`);
});

// ---------------------------------------------------------------- 3) 串位检查
// 手臂骨的顶点不应该跑到腿的高度，反之亦然
console.log('\n分区串位检查：');
const yRange = BONES.map(() => [Infinity, -Infinity]);
for (let i = 0; i < meta.vertexCount; i++) {
  const w0 = skinRaw[i * 4 + 2];
  const b = w0 >= 128 ? skinRaw[i * 4] : skinRaw[i * 4 + 1];
  const y = pos[i * 3 + 1];
  if (y < yRange[b][0]) yRange[b][0] = y;
  if (y > yRange[b][1]) yRange[b][1] = y;
}
let issues = 0;
BONES.forEach((b, i) => {
  const [lo, hi] = yRange[i];
  const span = hi - lo;
  // 用骨段 3D 长度而非 Y 跨度：锁骨等横向骨 Y 跨度很小，用它判断会误报
  const boneLen = Math.hypot(
    J[b.tail][0] - J[b.head][0], J[b.tail][1] - J[b.head][1], J[b.tail][2] - J[b.head][2]
  ) + 1;
  const limit = boneLen * 1.8 + 180;
  const ok = span <= limit;
  if (!ok) issues++;
  console.log(`  ${ok ? '✓' : '✖'} ${b.id.padEnd(10)} 顶点Y跨度 ${(span | 0).toString().padStart(4)}mm  骨长 ${(boneLen | 0).toString().padStart(4)}mm  上限 ${(limit | 0)}`);
});
console.log(issues ? `\n⚠ ${issues} 根骨存在跨度过大，可能有顶点串位` : '\n无串位');
