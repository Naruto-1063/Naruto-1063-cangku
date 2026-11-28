/**
 * _fit-zanatomy.mjs — 求 Z-Anatomy 空间 → 本资产空间的相似变换。
 *
 * 两套资产都源自 BodyParts3D，但导出管线不同（Z-Anatomy 经 Blender/glTF，
 * 本资产经 build-atlas 的重排），原点、轴向、尺度都可能不一致。
 * 这里用同名骨（股骨/胫骨/肱骨/锁骨/胸骨/跟骨…）的质心做最小二乘，
 * 枚举 4 种 x/z 符号组合，取残差最小的一组。
 *
 *   node tools/_fit-zanatomy.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { glbMeshes } from './lib/zanatomy.mjs';

const DATA = 'product/data';
const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'atlas.json'), 'utf8'));
const buf = fs.readFileSync(path.join(DATA, 'anatomy.bin'));
const P = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, meta.vertexCount * 3);

// 本资产的 name_en 带侧别前缀（"left femur"），所以正则用 (^| ) 锚词尾
const OUR = [
  ['femur', /(^| )femur$/],
  ['tibia', /(^| )tibia$/],
  ['humerus', /(^| )humerus$/],
  ['radius', /(^| )radius$/],
  ['ulna', /(^| )ulna$/],
  ['clavicle', /(^| )clavicle$/],
  ['scapula', /(^| )scapula$/],
  ['mandible', /(^| )mandible$/],
  ['calcaneus', /(^| )calcaneus$/],
  ['sacrum', /(^| )sacrum$/],
];

function ourCentroid(re, side) {
  const ps = meta.parts.filter((p) => p.kind === 'bone' && p.side === side && re.test((p.name_en || '').toLowerCase()));
  if (!ps.length) return null;
  let n = 0, c = [0, 0, 0];
  for (const p of ps) {
    for (let i = 0; i < p.vCount; i++) {
      const o = (p.vOffset + i) * 3;
      c[0] += P[o]; c[1] += P[o + 1]; c[2] += P[o + 2];
      n++;
    }
  }
  return c.map((v) => v / n);
}

const zms = await glbMeshes('assets/_raw/z-anatomy/skeletal_male.glb');
function zCentroid(key, side) {
  const suffix = side === 'R' ? '.r' : '.l';
  const k = key.toLowerCase();   // 名字已转小写，键也必须转
  const hit = zms.filter((m) => {
    const n = m.name.toLowerCase();
    return n.startsWith(k) && n.endsWith(suffix);
  });
  if (!hit.length) return null;
  let n = 0, c = [0, 0, 0];
  for (const m of hit) {
    for (let i = 0; i < m.pos.length; i += 3) {
      c[0] += m.pos[i]; c[1] += m.pos[i + 1]; c[2] += m.pos[i + 2];
      n++;
    }
  }
  return c.map((v) => (v / n) * 1000); // 米 → 毫米
}

const pairs = [];
for (const [key, re] of OUR) {
  for (const side of ['R', 'L']) {
    const zk = key.replace(/^\w/, (c) => c.toUpperCase());
    const a = ourCentroid(re, side);
    const b = zCentroid(zk, side);
    if (a && b) pairs.push({ key, side, o: a, z: b });
  }
}
console.log(`匹配到 ${pairs.length} 对骨质心：`, pairs.map((p) => `${p.key}.${p.side}`).join(' '));

let best = null;
for (const sx of [1, -1]) {
  for (const sz of [1, -1]) {
    // z' = (sx*zx, zy, sz*zz)
    const zs = pairs.map((p) => [p.z[0] * sx, p.z[1], p.z[2] * sz]);
    const os = pairs.map((p) => p.o);
    const mean = (arr) => [0, 1, 2].map((k) => arr.reduce((s, v) => s + v[k], 0) / arr.length);
    const mz = mean(zs), mo = mean(os);
    let num = 0, den = 0;
    for (let i = 0; i < zs.length; i++) {
      for (let k = 0; k < 3; k++) {
        num += (zs[i][k] - mz[k]) * (os[i][k] - mo[k]);
        den += (zs[i][k] - mz[k]) ** 2;
      }
    }
    const s = num / den;
    const t = [0, 1, 2].map((k) => mo[k] - s * mz[k]);
    let se = 0, maxE = 0;
    for (let i = 0; i < zs.length; i++) {
      for (let k = 0; k < 3; k++) {
        const e = s * zs[i][k] + t[k] - os[i][k];
        se += e * e;
        maxE = Math.max(maxE, Math.abs(e));
      }
    }
    const rms = Math.sqrt(se / (zs.length * 3));
    if (!best || rms < best.rms) best = { sx, sz, s, t, rms, maxE };
  }
}
console.log('\n最优变换：');
console.log(`  x' = ${best.sx} · x_z · ${best.s.toFixed(4)} + ${best.t[0].toFixed(1)}`);
console.log(`  y' = y_z · ${best.s.toFixed(4)} + ${best.t[1].toFixed(1)}`);
console.log(`  z' = ${best.sz} · z_z · ${best.s.toFixed(4)} + ${best.t[2].toFixed(1)}`);
console.log(`  残差 RMS ${best.rms.toFixed(1)}mm / 最大 ${best.maxE.toFixed(1)}mm`);
console.log('\n逐骨残差：');
for (const p of pairs) {
  const q = [best.s * p.z[0] * best.sx + best.t[0], best.s * p.z[1] + best.t[1], best.s * p.z[2] * best.sz + best.t[2]];
  const e = Math.hypot(q[0] - p.o[0], q[1] - p.o[1], q[2] - p.o[2]);
  console.log(`  ${(p.key + '.' + p.side).padEnd(16)} ${e.toFixed(1)}mm`);
}
fs.writeFileSync('tools/.cache/zanatomy-xform.json', JSON.stringify(best, null, 1));
console.log('\n写出 tools/.cache/zanatomy-xform.json');
