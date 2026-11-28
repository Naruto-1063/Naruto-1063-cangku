// 生成占位解剖资产（仅用于在真实网格到位前联调渲染管线）
// 输出格式与 build-atlas.mjs 完全一致
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'product/data';
fs.mkdirSync(outDir, { recursive: true });

const parts = [];

// 用长方体堆出「体块人」：便于检查分层、剖开、拾取是否正确
function box({ w, h, d, x, y, z, layer, kind, zh, muscle = null, region = 'trunk' }) {
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const v = [
    [-hw, -hh, -hd], [hw, -hh, -hd], [hw, hh, -hd], [-hw, hh, -hd],
    [-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd],
  ].map(([px, py, pz]) => [px + x, py + y, pz + z]);
  const f = [
    [0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6],
    [0, 4, 5], [0, 5, 1], [3, 2, 6], [3, 6, 7],
    [0, 3, 7], [0, 7, 4], [1, 5, 6], [1, 6, 2],
  ];
  const pos = new Float32Array(v.length * 3);
  v.forEach((p, i) => pos.set(p, i * 3));
  const idx = [];
  f.forEach((t) => idx.push(...t));
  // 平滑法线（盒子会是软边，够用）
  const norm = new Float32Array(v.length * 3);
  for (let i = 0; i < v.length; i++) {
    const p = v[i];
    const n = [p[0] - x, p[1] - y, p[2] - z];
    const l = Math.hypot(...n) || 1;
    norm.set([n[0] / l, n[1] / l, n[2] / l], i * 3);
  }
  parts.push({
    rep: 'MOCK' + parts.length,
    fma: '',
    name_en: zh,
    zh,
    kind,
    muscle,
    layer,
    region,
    side: 'C',
    pos, norm,
    idx: new Uint32Array(idx),
    centroid: [x, y, z],
    tris: idx.length / 3,
  });
}

// 骨骼
box({ w: 0.42, h: 0.62, d: 0.24, x: 0, y: 0.78, z: 0, layer: 60, kind: 'bone', zh: '胸廓（示意）' });
box({ w: 0.30, h: 0.18, d: 0.26, x: 0, y: 1.24, z: 0, layer: 60, kind: 'bone', zh: '颅骨（示意）' });
box({ w: 0.30, h: 0.28, d: 0.22, x: 0, y: 0.36, z: 0, layer: 60, kind: 'bone', zh: '骨盆（示意）' });
for (const s of [-1, 1]) {
  box({ w: 0.13, h: 0.44, d: 0.13, x: s * 0.11, y: 0.02, z: 0, layer: 60, kind: 'bone', zh: '股骨（示意）' });
  box({ w: 0.11, h: 0.40, d: 0.11, x: s * 0.11, y: -0.42, z: 0, layer: 60, kind: 'bone', zh: '胫骨（示意）' });
}

// 浅层肌
box({ w: 0.30, h: 0.34, d: 0.09, x: 0, y: 0.80, z: 0.14, layer: 30, kind: 'muscle', zh: '胸大肌（示意）', muscle: 'muscle.pectoralis_major', region: 'chest' });
for (const s of [-1, 1]) {
  box({ w: 0.14, h: 0.36, d: 0.13, x: s * 0.11, y: 0.06, z: 0.07, layer: 30, kind: 'muscle', zh: '股四头肌（示意）', muscle: 'muscle.rectus_femoris', region: 'thigh' });
  box({ w: 0.10, h: 0.26, d: 0.10, x: s * 0.16, y: 0.62, z: 0, layer: 30, kind: 'muscle', zh: '三角肌（示意）', muscle: 'muscle.deltoid', region: 'shoulder' });
}
box({ w: 0.34, h: 0.42, d: 0.07, x: 0, y: 0.80, z: -0.13, layer: 30, kind: 'muscle', zh: '背阔肌（示意）', muscle: 'muscle.latissimus_dorsi', region: 'back' });

// 中层肌
for (const s of [-1, 1]) {
  box({ w: 0.03, h: 0.26, d: 0.05, x: s * 0.20, y: 0.40, z: -0.04, layer: 40, kind: 'muscle', zh: '臀中肌（示意）', muscle: 'muscle.gluteus_medius', region: 'hip' });
}
box({ w: 0.26, h: 0.30, d: 0.03, x: 0, y: 0.80, z: -0.18, layer: 40, kind: 'muscle', zh: '菱形肌（示意）', muscle: 'muscle.rhomboid', region: 'back' });

// 深层肌
box({ w: 0.06, h: 0.30, d: 0.06, x: 0.02, y: 0.44, z: -0.02, layer: 50, kind: 'muscle', zh: '髂腰肌（示意）', muscle: 'muscle.iliopsoas', region: 'hip' });
box({ w: 0.26, h: 0.16, d: 0.14, x: 0, y: 0.78, z: 0, layer: 50, kind: 'muscle', zh: '膈肌（示意）', muscle: 'muscle.diaphragm', region: 'trunk' });

// 皮肤
box({ w: 0.52, h: 1.70, d: 0.32, x: 0, y: 0.30, z: 0, layer: 0, kind: 'skin', zh: '体表（示意）' });

// ---- 写二进制 ----
let vCount = 0, iCount = 0;
for (const p of parts) { vCount += p.pos.length / 3; iCount += p.idx.length; }
const buf = Buffer.alloc(vCount * 3 * 4 * 2 + iCount * 4);
let o = 0;
const outParts = [];
let vb = 0;
for (const p of parts) {
  outParts.push({
    rep: p.rep, fma: p.fma, name_en: p.name_en, zh: p.zh, kind: p.kind, muscle: p.muscle,
    layer: p.layer, region: p.region, side: p.side,
    vOffset: vb, vCount: p.pos.length / 3,
    iOffset: 0, iCount: p.idx.length,
    centroid: p.centroid, tris: p.tris,
  });
  vb += p.pos.length / 3;
}
const nrmStart = parts.reduce((a, p) => a + p.pos.byteLength, 0);
o = 0;
for (const p of parts) { Buffer.from(p.pos.buffer).copy(buf, o); o += p.pos.byteLength; }
for (const p of parts) { Buffer.from(p.norm.buffer).copy(buf, o); o += p.norm.byteLength; }
const idxStart = o;
let vbase = 0;
let ielem = 0;
for (let k = 0; k < parts.length; k++) {
  const p = parts[k];
  outParts[k].iOffset = ielem;
  const arr = new Uint32Array(p.idx.length);
  for (let i = 0; i < p.idx.length; i++) arr[i] = p.idx[i] + vbase;
  Buffer.from(arr.buffer).copy(buf, o);
  o += arr.byteLength;
  vbase += p.pos.length / 3;
  ielem += p.idx.length;
}

fs.writeFileSync(path.join(outDir, 'anatomy.bin'), buf);
fs.writeFileSync(
  path.join(outDir, 'atlas.json'),
  JSON.stringify({
    version: 1,
    source: 'MOCK —— 占位体块，非真实解剖网格',
    generatedAt: new Date().toISOString(),
    vertexCount: vCount,
    indexCount: iCount,
    offsets: { position: 0, normal: nrmStart, index: idxStart },
    parts: outParts,
  })
);
console.log('占位资产已生成:', parts.length, '个结构，', (buf.length / 1024).toFixed(0), 'KB');
