/**
 * diag-skin.mjs — 蒙皮几何诊断（不依赖截图，纯数值定位问题结构）
 *
 * 原理：线性混合蒙皮（LBS）在正常权重下近似保长，边长比 should ≈ 1。
 *   ratio << 1  → 顶点被两根差异很大的骨拉扯，几何被压扁（糖纸收细 / 塌陷）
 *   ratio >> 1  → 顶点被绑到了错误的骨上，摆姿势时被拉长（串位）
 * 另外统计每个结构的「贴骨度」：摆完姿势后质心到最近骨段的距离，
 * 偏离过大说明该结构已经飘在体外。
 *
 * 用法：node tools/diag-skin.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { SkeletonDriver } from '../product/js/skeleton-pose.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'product', 'data');

const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'atlas.json'), 'utf8'));
const buf = fs.readFileSync(path.join(DATA, 'anatomy.bin'));
const pos = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, meta.vertexCount * 3);
const idx = new Uint32Array(buf.buffer, buf.byteOffset + meta.offsets.index, meta.indexCount);
const skinRaw = fs.readFileSync(path.join(DATA, 'skin.bin'));
const skin = new Uint8Array(skinRaw.buffer, skinRaw.byteOffset, skinRaw.length);
const skeleton = JSON.parse(fs.readFileSync(path.join(DATA, 'skeleton.json'), 'utf8'));

const BONE_NAMES = skeleton.bones.map((b) => b.label || b.id);

// ---- 权重合法性 ----
let badSum = 0, zeroW = 0;
for (let v = 0; v < meta.vertexCount; v++) {
  const w0 = skin[v * 4 + 2] / 255, w1 = skin[v * 4 + 3] / 255;
  const s = w0 + w1;
  if (s < 0.98 || s > 1.02) badSum++;
  if (s < 1e-6) zeroW++;
}
console.log(`权重检查：顶点 ${meta.vertexCount}，权重和异常 ${badSum}，零权重 ${zeroW}`);

// ---- 构造与冒烟场景完全一致的人工姿势 ----
const J = skeleton.joints;
const drv = new SkeletonDriver(skeleton);
drv.reset();

const hc = [
  (J.hipL[0] + J.hipR[0]) / 2,
  (J.hipL[1] + J.hipR[1]) / 2,
  (J.hipL[2] + J.hipR[2]) / 2,
];
const toMp = (p) => ({ x: p[0] - hc[0], y: -(p[1] - hc[1]), z: -(p[2] - hc[2]), visibility: 1 });
const rotZ = (p, c, deg) => {
  const vx = p[0] - c[0], vy = p[1] - c[1];
  const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return [c[0] + vx * ca - vy * sa, c[1] + vx * sa + vy * ca, p[2]];
};
const rotX = (p, c, deg) => {
  const vy = p[1] - c[1], vz = p[2] - c[2];
  const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return [p[0], c[1] + vy * ca - vz * sa, c[2] + vy * sa + vz * ca];
};
const ov = {};
ov.elbowR = rotZ(J.elbowR, J.shoulderR, -85);
ov.wristR = rotZ(J.wristR, J.shoulderR, -85);
ov.wristL = rotX(J.wristL, J.elbowL, -95);
ov.kneeL = rotX(J.kneeL, J.hipL, -70);
ov.ankleL = rotX(J.ankleL, J.hipL, -70);

const MAP = [
  [11, 'shoulderL'], [12, 'shoulderR'], [13, 'elbowL'], [14, 'elbowR'],
  [15, 'wristL'], [16, 'wristR'], [23, 'hipL'], [24, 'hipR'],
  [25, 'kneeL'], [26, 'kneeR'], [27, 'ankleL'], [28, 'ankleR'],
  [31, 'toeL'], [32, 'toeR'],
];
const lms = new Array(33).fill(null).map(() => ({ x: 0, y: 0, z: 0, visibility: 1 }));
for (const [i, k] of MAP) lms[i] = toMp(ov[k] || J[k]);
lms[0] = toMp(J.nose);

const mats = drv.update(lms, 1000);

// rest 矩阵（恒等）
const restMats = skeleton.bones.map(() => new THREE.Matrix4());

// ---- 逐顶点摆姿势 ----
const posed = new Float32Array(pos.length);
const m = new THREE.Matrix4();
const tmp = new THREE.Matrix4();
const v = new THREE.Vector3();
for (let i = 0; i < meta.vertexCount; i++) {
  const i0 = skin[i * 4], i1 = skin[i * 4 + 1];
  const w0 = skin[i * 4 + 2] / 255, w1 = skin[i * 4 + 3] / 255;
  // m = w0 * M0 + w1 * M1
  const A = mats[i0], B = mats[i1];
  for (let k = 0; k < 16; k++) tmp.elements[k] = A.elements[k] * w0 + B.elements[k] * w1;
  v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(tmp);
  posed[i * 3] = v.x;
  posed[i * 3 + 1] = v.y;
  posed[i * 3 + 2] = v.z;
}

// ---- 摆姿势后的骨段（用于贴骨度） ----
// 必须用摆完姿势的骨段。拿静止骨架去量摆完姿势的顶点，距离没有意义。
const posedBones = skeleton.bones.map((b, i) => ({
  a: new THREE.Vector3(J[b.head][0], J[b.head][1], J[b.head][2]).applyMatrix4(mats[i]),
  c: new THREE.Vector3(J[b.tail][0], J[b.tail][1], J[b.tail][2]).applyMatrix4(mats[i]),
}));

// ---- 逐结构统计 ----
const distPointSeg = (p, a, b) => {
  const ab = b.clone().sub(a);
  const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / (ab.lengthSq() || 1)));
  return p.distanceTo(a.clone().add(ab.multiplyScalar(t)));
};

/** 该结构实际绑在哪些骨上（按权重降序），这是判断串位最直接的依据 */
function boundLabel(vertSet) {
  const acc = new Map();
  for (const vi of vertSet) {
    const i0 = skin[vi * 4], i1 = skin[vi * 4 + 1];
    const w0 = skin[vi * 4 + 2] / 255, w1 = skin[vi * 4 + 3] / 255;
    acc.set(i0, (acc.get(i0) || 0) + w0);
    acc.set(i1, (acc.get(i1) || 0) + w1);
  }
  const tot = [...acc.values()].reduce((a, b) => a + b, 0) || 1;
  return [...acc.entries()]
    .sort((a, b) => b[1] - a[1])
    .filter(([, w]) => w / tot > 0.02)
    .map(([i, w]) => `${BONE_NAMES[i] || i} ${Math.round((w / tot) * 100)}%`)
    .join(' + ');
}

/**
 * 跟随残差：用主导骨的刚体变换预测质心应该到哪，再看实际到了哪。
 *   接近 0  → 这块肌肉老老实实跟着自己的骨走
 *   很大    → 被别的骨拽住/留在原地，视觉上就是「肌肉没跟过来」
 */
const _rc = new THREE.Vector3();
function followResidual(cenRest, cenPosed, vertSet) {
  const acc = new Map();
  for (const vi of vertSet) {
    const i0 = skin[vi * 4], i1 = skin[vi * 4 + 1];
    acc.set(i0, (acc.get(i0) || 0) + skin[vi * 4 + 2] / 255);
    acc.set(i1, (acc.get(i1) || 0) + skin[vi * 4 + 3] / 255);
  }
  const dom = [...acc.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!dom) return 0;
  _rc.copy(cenRest).applyMatrix4(mats[dom[0]]);
  return _rc.distanceTo(cenPosed);
}

const rows = [];
for (const part of meta.parts) {
  const f0 = part.iOffset / 3, fn = part.iCount / 3;
  if (fn < 1) continue;
  // 采样最多 240 个三角面，取其三条边算长度比
  const step = Math.max(1, Math.floor(fn / 240));
  let sum = 0, n = 0, worst = 1;
  let cenRest = new THREE.Vector3(), cenPosed = new THREE.Vector3(), vn = 0;
  const seen = new Set();
  for (let f = f0; f < f0 + fn; f += step) {
    const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const lr = Math.hypot(pos[x * 3] - pos[y * 3], pos[x * 3 + 1] - pos[y * 3 + 1], pos[x * 3 + 2] - pos[y * 3 + 2]);
      const lp = Math.hypot(posed[x * 3] - posed[y * 3], posed[x * 3 + 1] - posed[y * 3 + 1], posed[x * 3 + 2] - posed[y * 3 + 2]);
      if (lr < 0.5) continue;
      const r = lp / lr;
      sum += r; n++;
      if (Math.abs(Math.log(r)) > Math.abs(Math.log(worst))) worst = r;
    }
    for (const vi of [a, b, c]) {
      if (seen.has(vi)) continue;
      seen.add(vi);
      cenRest.add(new THREE.Vector3(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]));
      cenPosed.add(new THREE.Vector3(posed[vi * 3], posed[vi * 3 + 1], posed[vi * 3 + 2]));
      vn++;
    }
  }
  if (!n || !vn) continue;
  cenRest.divideScalar(vn); cenPosed.divideScalar(vn);

  // 质心贴骨度：到摆姿势后骨段的最近距离
  let near = Infinity, nearIdx = -1;
  posedBones.forEach((b, i) => {
    const d = distPointSeg(cenPosed, b.a, b.c);
    if (d < near) { near = d; nearIdx = i; }
  });

  rows.push({
    zh: part.zh, kind: part.kind, muscle: part.muscle || '',
    faces: fn, mean: sum / n, worst, offBone: near, bone: BONE_NAMES[nearIdx] || nearIdx,
    bound: boundLabel(seen),
    follow: followResidual(cenRest, cenPosed, seen),
  });
}

const fmt = (r) =>
  `残差 ${r.follow.toFixed(0)}mm  比值 ${r.mean.toFixed(2)}  离骨 ${r.offBone.toFixed(0)}mm  绑[${r.bound}]  ${r.faces}面  ${r.zh}${r.kind === 'bone' ? '(骨)' : ''}`;

console.log('\n=== 跟随残差最大（被别的骨拽住 / 留在原地）===');
rows.slice().sort((a, b) => b.follow - a.follow).slice(0, 18).forEach((r) => console.log('  ' + fmt(r)));

console.log('\n=== 边长被压缩最严重（糖纸收细 / 塌陷）===');
rows.slice().sort((a, b) => a.mean - b.mean).slice(0, 14).forEach((r) => console.log('  ' + fmt(r)));

console.log('\n=== 边长被拉伸最严重（权重串位）===');
rows.slice().sort((a, b) => b.mean - a.mean).slice(0, 14).forEach((r) => console.log('  ' + fmt(r)));

console.log('\n=== 摆姿势后离骨最远（飘在体外）===');
rows.slice().sort((a, b) => b.offBone - a.offBone).slice(0, 20).forEach((r) => console.log('  ' + fmt(r)));

const bad = rows.filter((r) => r.mean < 0.6 || r.mean > 1.7 || r.offBone > 260);
console.log(`\n问题结构合计 ${bad.length} / ${rows.length}`);
fs.writeFileSync(path.join(ROOT, 'tools', 'out', 'diag-skin.json'), JSON.stringify(rows, null, 1));
