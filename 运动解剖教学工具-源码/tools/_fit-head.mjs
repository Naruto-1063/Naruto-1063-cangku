/**
 * _fit-head.mjs — 头部局部配准
 *
 * 为什么需要：Z-Anatomy 的面肌是按它自己的颅骨建模的，我们的头骨来自
 * BodyParts3D。全局拟合（10 根四肢/躯干骨，RMS 8mm）在头部残差到 14mm，
 * 而且方向上是系统性的 —— Z 的头比我们「高 7.8%、浅 3.4%、整体靠前 14mm」。
 * 面肌贴在那条更长的弧上，套到我们的头骨就整片悬空、正中出现宽缝。
 *
 * 做法：只用头部 8 对同名骨（额/顶/枕/颞/蝶/筛/颧/鼻）的质心，
 * 解一个 x 不变的非均匀相似变换（sy, ty, sz, tz）。x 方向左右对称，
 * 没有信息，保持 1。
 *
 * 输出：tools/.cache/zanatomy-xform-head.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { glbMeshes } from './lib/zanatomy.mjs';

const ROOT = process.cwd();
const RAW = path.join(ROOT, 'assets/_raw/z-anatomy');
const XF = JSON.parse(fs.readFileSync('tools/.cache/zanatomy-xform.json', 'utf8'));
const META = JSON.parse(fs.readFileSync('product/data/atlas.json', 'utf8'));

// Z 侧：名称前缀 → 我们的中文名
const PAIRS = [
  ['frontal bone', '额骨'],
  ['parietal bone', '顶骨'],
  ['occipital bone', '枕骨'],
  ['temporal bone', '颞骨'],
  ['sphenoid bone', '蝶骨'],
  ['ethmoid bone', '筛骨'],
  ['zygomatic bone', '颧骨'],
  ['nasal bone', '鼻骨'],
];

const zms = await glbMeshes(path.join(RAW, 'skeletal_male.glb'));
const sc = XF.s * 1000;

function zCentroid(prefix) {
  const re = new RegExp('^' + prefix, 'i');
  const hit = zms.filter((m) => re.test(m.name));
  if (!hit.length) return null;
  let n = 0, c = [0, 0, 0];
  for (const m of hit) {
    for (let i = 0; i < m.pos.length; i += 3) {
      n++;
      for (let j = 0; j < 3; j++) c[j] += m.pos[i + j];
    }
  }
  return [
    sc * (c[0] / n) + XF.t[0],
    sc * (c[1] / n) + XF.t[1],
    sc * (c[2] / n) + XF.t[2],
  ];
}

function ourCentroid(zh) {
  const ps = META.parts.filter((p) => p.zh === zh && p.kind === 'bone');
  if (!ps.length) return null;
  let tw = 0, c = [0, 0, 0];
  for (const p of ps) {
    const w = p.tris || 1;
    for (let j = 0; j < 3; j++) c[j] += p.centroid[j] * w;
    tw += w;
  }
  return c.map((v) => v / tw);
}

const zy = [], oy = [], zz = [], oz = [];
console.log('骨\tZ-Anatomy\t\t我们\t\tΔ');
for (const [prefix, zh] of PAIRS) {
  const a = zCentroid(prefix);
  const b = ourCentroid(zh);
  if (!a || !b) { console.log(`${zh}\t缺失`); continue; }
  zy.push(a[1]); oy.push(b[1]);
  zz.push(a[2]); oz.push(b[2]);
  console.log(`${zh}\t${a.map((v) => v.toFixed(0)).join(',')}\t${b.map((v) => v.toFixed(0)).join(',')}\t${(a[1] - b[1]).toFixed(0)},${(a[2] - b[2]).toFixed(0)}`);
}

// 最小二乘：z = s * o + t（一维）
function fit1(ov, zv) {
  const n = ov.length;
  let so = 0, sz = 0, soo = 0, soz = 0;
  for (let i = 0; i < n; i++) { so += ov[i]; sz += zv[i]; soo += ov[i] * ov[i]; soz += ov[i] * zv[i]; }
  const den = n * soo - so * so;
  const s = den === 0 ? 1 : (n * soz - so * sz) / den;
  const t = (sz - s * so) / n;
  let rms = 0, maxE = 0;
  for (let i = 0; i < n; i++) {
    const e = Math.abs(zv[i] - (s * ov[i] + t));
    rms += e * e;
    if (e > maxE) maxE = e;
  }
  return { s, t, rms: Math.sqrt(rms / n), maxE };
}

const fy = fit1(oy, zy);
const fz = fit1(oz, zz);

// 头部局部变换：把「我们的坐标」映射到「Z 坐标」= 对 Z 几何施加逆变换
// 我们要的是：给定 Z 的点，输出应该落在我们骨上的点。
// 即 p_our = (p_z - t) / s
const out = {
  note: 'Z-Anatomy 头部 → BodyParts3D 头骨：p_our = (p_z - t) / s（x 不动）',
  y: { s: +(1 / fy.s).toFixed(6), t: +(-fy.t / fy.s).toFixed(4) },
  z: { s: +(1 / fz.s).toFixed(6), t: +(-fz.t / fz.s).toFixed(4) },
  raw: { fy, fz },
  pairs: PAIRS.length,
  rms_y: +fy.rms.toFixed(2),
  rms_z: +fz.rms.toFixed(2),
  max_y: +fy.maxE.toFixed(2),
  max_z: +fz.maxE.toFixed(2),
};
fs.writeFileSync('tools/.cache/zanatomy-xform-head.json', JSON.stringify(out, null, 1));
console.log('\n头部局部变换：y = %s * y + %s；z = %s * z + %s',
  out.y.s.toFixed(4), out.y.t.toFixed(2), out.z.s.toFixed(4), out.z.t.toFixed(2));
console.log('残差 RMS：y %smm / z %smm；最大 y %s / z %s',
  out.rms_y, out.rms_z, out.max_y, out.max_z);
