// SkeletonDriver 单元测试
// 用人工构造的 landmarks 验证：坐标系方向、左右手归属、矩阵正确性、降级行为
// 用法：node tools/test-skeleton-pose.mjs
import fs from 'node:fs';
import * as THREE from 'three';
import { SkeletonDriver } from '../product/js/skeleton-pose.js';

const skel = JSON.parse(fs.readFileSync('product/data/skeleton.json', 'utf8'));
const J = skel.joints;
const R1 = (v) => Math.round(v * 10) / 10;

const restHipC = [
  (J.hipL[0] + J.hipR[0]) / 2,
  (J.hipL[1] + J.hipR[1]) / 2,
  (J.hipL[2] + J.hipR[2]) / 2,
];

const LM_MAP = [
  [11, 'shoulderL'], [12, 'shoulderR'],
  [13, 'elbowL'], [14, 'elbowR'],
  [15, 'wristL'], [16, 'wristR'],
  [23, 'hipL'], [24, 'hipR'],
  [25, 'kneeL'], [26, 'kneeR'],
  [27, 'ankleL'], [28, 'ankleR'],
  [31, 'toeL'], [32, 'toeR'],
];

/** 把模型关节坐标转成 MediaPipe 形式（髋中心为原点，mm 单位，y 向下、z 朝里） */
function makeLandmarks(overrides = {}) {
  const out = new Array(33).fill(null).map(() => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const toMp = (p) => ({
    x: p[0] - restHipC[0],
    y: -(p[1] - restHipC[1]),
    z: -(p[2] - restHipC[2]),
    visibility: 1,
  });
  for (const [idx, name] of LM_MAP) out[idx] = toMp(overrides[name] || J[name]);
  out[0] = toMp(overrides.nose || J.nose);
  return out;
}

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✖'} ${name}${detail ? '  ' + detail : ''}`);
  ok ? pass++ : fail++;
};

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const isIdentity = (m, eps = 1e-3) => {
  const e = m.elements;
  for (let i = 0; i < 16; i++) if (Math.abs(e[i] - IDENTITY[i]) > eps) return false;
  return true;
};
const apply = (m, p) => new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(m);
const boneIndex = Object.fromEntries(skel.bones.map((b, i) => [b.id, i]));

// 姿态构造工具：必须「绕关节旋转」而不是直接改坐标，
// 否则骨骼长度会变，而 LBS 只保证方向、不保证长度（硬骨不可伸缩）
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const rotVec = (v, axis, deg) => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis).normalize(), (deg * Math.PI) / 180);
  return new THREE.Vector3(...v).applyQuaternion(q).toArray();
};
/** 让 point 绕 pivot 沿 axis 旋转 deg 度 */
const orbit = (point, pivot, axis, deg) => add(pivot, rotVec(sub(point, pivot), axis, deg));

// ---------------------------------------------------------------- 1
console.log('\n[1] 静止姿势：输出应为单位矩阵');
{
  const d = new SkeletonDriver(skel);
  const out = d.update(makeLandmarks(), 33);
  let maxDev = 0;
  for (const m of out) {
    const e = m.elements;
    for (let i = 0; i < 16; i++) maxDev = Math.max(maxDev, Math.abs(e[i] - IDENTITY[i]));
  }
  // 骨架坐标保留 0.1mm 精度，允许 3mm 取整误差
  check('全骨接近单位矩阵', maxDev < 3.0, `最大偏差 ${maxDev.toFixed(2)}mm`);
}

// ---------------------------------------------------------------- 2
console.log('\n[2] 抬右臂（绕肩向外上转 60°）：右臂骨旋转，左臂不动');
{
  const d = new SkeletonDriver(skel);
  const sh = J.shoulderR;
  // 绕 Z 轴负向旋转：右侧（X<0）手臂向外抬起，骨长保持不变
  const ov = {
    elbowR: orbit(J.elbowR, sh, [0, 0, 1], -60),
    wristR: orbit(J.wristR, sh, [0, 0, 1], -60),
  };
  const out = d.update(makeLandmarks(ov), 33);

  const elbowNow = apply(out[boneIndex.upperarmR], J.elbowR);
  const err = elbowNow.distanceTo(new THREE.Vector3(...ov.elbowR));
  check('右肘到达目标位置', err < 2, `误差 ${R1(err)}mm`);
  check('左上臂不受影响', isIdentity(out[boneIndex.upperarmL]));
  check('左前臂不受影响', isIdentity(out[boneIndex.forearmL]));
  check('右臂确实抬起（Y 增大）', elbowNow.y > J.elbowR[1] + 150, `${R1(J.elbowR[1])} → ${R1(elbowNow.y)}`);
  check('抬起的是模型右侧（X<0）', elbowNow.x < 0, `X=${R1(elbowNow.x)}`);
}

// ---------------------------------------------------------------- 3
console.log('\n[3] 屈左肘（绕肘转 70°）：前臂转动，右上肢不动');
{
  const d = new SkeletonDriver(skel);
  const ov = { wristL: orbit(J.wristL, J.elbowL, [1, 0, 0], -70) };
  const out = d.update(makeLandmarks(ov), 33);

  const w = apply(out[boneIndex.forearmL], J.wristL);
  const err = w.distanceTo(new THREE.Vector3(...ov.wristL));
  check('左腕到达目标位置', err < 2, `误差 ${R1(err)}mm`);
  check('左上臂不受影响', isIdentity(out[boneIndex.upperarmL]));
  check('右上臂不受影响', isIdentity(out[boneIndex.upperarmR]));
  check('左肘本身没位移', apply(out[boneIndex.forearmL], J.elbowL).distanceTo(new THREE.Vector3(...J.elbowL)) < 2);
}

// ---------------------------------------------------------------- 4
console.log('\n[4] 深蹲：脚踩地不动，髋在模型里应当下沉');
{
  const d = new SkeletonDriver(skel);
  const dHip = [0, -180, 20];
  const hipL = add(J.hipL, dHip), hipR = add(J.hipR, dHip);
  // 膝绕髋向前转（绕 X 轴），骨长不变
  const kneeL = add(hipL, rotVec(sub(J.kneeL, J.hipL), [1, 0, 0], -30));
  const kneeR = add(hipR, rotVec(sub(J.kneeR, J.hipR), [1, 0, 0], -30));

  const out = d.update(makeLandmarks({ hipL, hipR, kneeL, kneeR }), 33);

  const kL = apply(out[boneIndex.thighL], J.kneeL);
  const eL = kL.distanceTo(new THREE.Vector3(...kneeL));
  // 这个合成姿势物理上不自洽（膝绕髋转了，踝却没跟着动），小腿长度因此变了约 5%，
  // 八段拟合会把全局尺度定在 1.007，2.7mm 属于标定折中，不是接缝问题。
  // 真正的接缝不变式由 [6]/[7] 用自洽的真人比例断言。
  check('左膝到达目标', eL < 6, `误差 ${R1(eL)}mm`);

  const kR = apply(out[boneIndex.thighR], J.kneeR);
  const eR = kR.distanceTo(new THREE.Vector3(...kneeR));
  check('右膝到达目标', eR < 6, `误差 ${R1(eR)}mm`);

  // 锚点是踝：MP 里髋下移 180，模型里髋也应下移 180
  const pelvis = apply(out[boneIndex.pelvis], J.hipCenter);
  const drop = J.hipCenter[1] - pelvis.y;
  check('骨盆在模型里下沉', Math.abs(drop - 180) < 8, `下沉 ${R1(drop)}mm`);
}

// ---------------------------------------------------------------- 5
console.log('\n[5] 降级：无 landmarks 保持上一帧，30 帧后回 rest');
{
  const d = new SkeletonDriver(skel);
  d.update(makeLandmarks({ elbowR: [J.elbowR[0] - 40, J.elbowR[1] + 240, J.elbowR[2]] }), 33);
  const heldY = apply(d.update(null, 33)[boneIndex.upperarmR], J.elbowR).y;
  check('短期保持姿势', Math.abs(heldY - J.elbowR[1]) > 100, `与 rest 差 ${R1(heldY - J.elbowR[1])}mm`);

  let last;
  for (let i = 0; i < 35; i++) last = d.update(null, 33);
  const restY = apply(last[boneIndex.upperarmR], J.elbowR).y;
  check('30 帧后回 rest pose', Math.abs(restY - J.elbowR[1]) < 2, `Y=${R1(restY)}`);
}

// ---------------------------------------------------------------- 6
// 真人比例：身高 1.75m、髋宽 0.20m（MediaPipe 的 23/24 落在股骨大转子外缘）。
// 旧版只用髋宽标定，全身被映射小 22%，而骨仍按 rest 长度绘制
// → 股骨末端错过膝盖约 90mm。这就是用户说的「骨头错位」。
function realPerson() {
  const ys = Object.values(J).map((p) => p[1]);
  const k = 1750 / (Math.max(...ys) - Math.min(...ys));
  const p = {};
  for (const [n, q] of Object.entries(J)) {
    p[n] = [
      (q[0] - restHipC[0]) * k + restHipC[0],
      (q[1] - restHipC[1]) * k + restHipC[1],
      (q[2] - restHipC[2]) * k + restHipC[2],
    ];
  }
  const w = Math.hypot(p.hipL[0] - p.hipR[0], p.hipL[1] - p.hipR[1], p.hipL[2] - p.hipR[2]);
  const dw = (200 - w) / 2;
  p.hipL[0] += dw;
  p.hipR[0] -= dw;
  return p;
}
/** 换成米，模拟真实的 MediaPipe world 数值。visibility 原样保留（测试需要造「低可见度」） */
const toMeters = (lms) =>
  lms.map((p) => (p
    ? { x: p.x * 0.001, y: p.y * 0.001, z: p.z * 0.001, visibility: p.visibility ?? 1 }
    : p));

/** 共关节的两根骨，各自把 rest 端点搬到当前姿势后应当重合 */
function worstSeam(out) {
  let worst = 0;
  let where = '';
  for (let i = 0; i < skel.bones.length; i++) {
    const child = skel.bones[i];
    const pi = skel.bones.findIndex((b) => b.id === child.parent);
    if (pi < 0) continue;
    if (skel.bones[pi].tail !== child.head) continue;   // 端点不同名 → 本来就不共点
    const a = apply(out[pi], J[skel.bones[pi].tail]);
    const b = apply(out[i], J[child.head]);
    const d = a.distanceTo(b);
    if (d > worst) { worst = d; where = `${skel.bones[pi].id}→${child.id}`; }
  }
  return { worst, where };
}

console.log('\n[6] 真人比例（1.75m / 髋宽 0.20m）：骨尾必须落在关节上');
{
  const person = realPerson();
  const d = new SkeletonDriver(skel);
  const out = d.update(toMeters(makeLandmarks(person)), 33);
  const { worst, where } = worstSeam(out);
  check('关节接缝闭合', worst < 1, `最大 ${R1(worst)}mm ${where}`);
  check('标定接近 1000（米→mm）', d.scale > 900 && d.scale < 1100, `s=${R1(d.scale)}`);
  const kMax = Math.max(...Array.from(d.k, (v) => Math.abs(v - 1)));
  check('骨长伸缩在 3% 以内', kMax < 0.03, `max|k−1|=${kMax.toFixed(4)}`);

  // 对照：旧版只用髋宽一个比值会错多少
  const hipW = Math.hypot(J.hipL[0] - J.hipR[0], J.hipL[1] - J.hipR[1], J.hipL[2] - J.hipR[2]);
  const sOld = hipW / 0.2;
  const thighRest = Math.hypot(...sub(J.kneeL, J.hipL));
  const thighCur = Math.hypot(...sub(person.kneeL, person.hipL)) / 1000;
  console.log(`    参考：旧版只用髋宽 → s=${R1(sOld)}，股骨末端错过膝盖 ${R1(Math.abs(thighRest - thighCur * sOld))}mm`);
}

console.log('\n[7] 真人比例 + 双臂外展 85°：接缝仍然闭合');
{
  const p = realPerson();
  const a = (85 * Math.PI) / 180;
  for (const S of ['L', 'R']) {
    const sh = p[`shoulder${S}`];
    const sg = S === 'L' ? 1 : -1;
    for (const key of [`elbow${S}`, `wrist${S}`]) {
      const v = sub(p[key], sh);
      p[key] = add(sh, [
        v[0] * Math.cos(a) - sg * v[1] * Math.sin(a),
        sg * v[0] * Math.sin(a) + v[1] * Math.cos(a),
        v[2],
      ]);
    }
  }
  const d = new SkeletonDriver(skel);
  const out = d.update(toMeters(makeLandmarks(p)), 33);
  const { worst, where } = worstSeam(out);
  check('大角度下接缝仍闭合', worst < 1, `最大 ${R1(worst)}mm ${where}`);
}

// ---------------------------------------------------------------- 8
console.log('\n[8] 转体 45°：胸廓跟随肩线，骨盆不跟（髋没转）');
{
  const p = realPerson();
  const pivot = [
    (p.shoulderL[0] + p.shoulderR[0]) / 2,
    (p.shoulderL[1] + p.shoulderR[1]) / 2,
    (p.shoulderL[2] + p.shoulderR[2]) / 2,
  ];
  for (const key of ['shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR']) {
    p[key] = orbit(p[key], pivot, [0, 1, 0], 45);
  }
  const d = new SkeletonDriver(skel);
  const out = d.update(toMeters(makeLandmarks(p)), 33);
  const deg = (i) => (d.twistAngle[i] * 180) / Math.PI;
  check('胸廓扭转 45°', Math.abs(Math.abs(deg(boneIndex.chest)) - 45) < 3, `${R1(deg(boneIndex.chest))}°`);
  check('骨盆不跟着转', Math.abs(deg(boneIndex.pelvis)) < 1, `${R1(deg(boneIndex.pelvis))}°`);
  check('腰椎分担一半', Math.abs(Math.abs(deg(boneIndex.spine)) - 22.5) < 2, `${R1(deg(boneIndex.spine))}°`);
  const { worst } = worstSeam(out);
  check('扭转不破坏接缝', worst < 1, `最大 ${R1(worst)}mm`);
}

// ---------------------------------------------------------------- 9
// 回归：踝不可信时锚点回退必须把脚放在髋**下方**。
// 这条曾经符号写反，锚点跑到髋上方 842mm，整个人下沉 1.68m ——
// 就是「打开实景时模型跑到画面外」的直接原因。之前的用例全部 visibility=1，
// 永远走不到这个分支，所以一直没被发现。
console.log('\n[9] 踝不可信（visibility=0.3）：髋必须仍在 846.6mm 附近');
for (const vis of [0.3, 0]) {
  const lms = toMeters(makeLandmarks());
  lms[27].visibility = vis;
  lms[28].visibility = vis;
  const d = new SkeletonDriver(skel);
  d.reset();
  for (let f = 0; f < 5; f++) d.update(lms, 33);
  const hipY = (d.js.hipL.y + d.js.hipR.y) / 2;
  const dev = Math.abs(hipY - restHipC[1]);
  check(`踝 vis=${vis} 时髋不漂移`, dev < 100, `髋 y=${R1(hipY)}mm  偏差 ${R1(dev)}mm`);
}

console.log(`\n${fail === 0 ? '全部通过' : fail + ' 项失败'}  (${pass} 通过 / ${fail} 失败)`);
process.exit(fail ? 1 : 0);