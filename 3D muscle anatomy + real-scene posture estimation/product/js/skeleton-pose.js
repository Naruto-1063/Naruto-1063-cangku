// 姿态 → 骨骼矩阵
// 输入：MediaPipe Pose 的 poseWorldLandmarks（33 点，米，y 向下、z 越小越靠相机，原点在两髋中点）
// 输出：19 根骨的世界矩阵（模型 mm 空间，y 向上、z 向前）
//
// 坐标系：x 直接沿用，y 取反，z 取反（模型 +x = 人体左侧，视频层已 scaleX(-1)，两者同向）。
//
// ── 本文件的核心：骨长可伸缩 ─────────────────────────────────────────────
// 旧版每根骨按 rest 长度绘制、只做旋转，于是「实测关节位置」与「骨末端」各走各的：
// 真人髋宽 0.20m 时全局缩放为 781（理想 1000），股骨末端会错过膝盖 89.8mm，
// 抬臂时骨端互相穿插，看起来就是骨头散架。
//
// 现在改为沿骨轴伸缩：
//   M = T(curHead) · R(q) · L(k) · T(−restHead)
//   k = |curTail − curHead| / restLen
//   L(k) = I + (k−1)·r0 r0ᵀ     （r0 是 rest 骨方向，对称阵，det = k > 0）
//
// 推导（为什么两端都精确命中）：
//   T(−restHead)·restTail = L0·r0
//   L(k)·(L0 r0)          = k·L0·r0
//   R(q)·(k L0 r0)        = k·L0·d        （q 把 r0 转到当前方向 d）
//   T(curHead) + k L0 d   = curHead + |curTail−curHead|·d = curTail   ✓
// head 点同理（全零 → 平移回 curHead）。因此相邻两骨的接缝误差恒为 0，
// 与人物比例、标定精度都无关 —— 标定只影响"骨被拉伸多少"，不再影响连续性。
//
// 代价：k≠1 时刚性绑定到该骨的骨网格会沿轴缩放 k 倍。所以标定要尽量准（见 _calibrateScale），
// 把 |k−1| 压到 0.10 以内就肉眼不可辨。
import * as THREE from 'three';
import { deriveJoints } from './skeleton-derive.js';

const LM = {
  nose: 0,
  lShoulder: 11, rShoulder: 12,
  lElbow: 13, rElbow: 14,
  lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24,
  lKnee: 25, rKnee: 26,
  lAnkle: 27, rAnkle: 28,
  lHeel: 29, rHeel: 30,
  lToe: 31, rToe: 32,
};

/** 关节名 → MediaPipe 关键点在 JOINT_OF 里的键 */
const JOINT_OF = {
  shoulderL: 'lShoulder', shoulderR: 'rShoulder',
  elbowL: 'lElbow', elbowR: 'rElbow',
  wristL: 'lWrist', wristR: 'rWrist',
  hipL: 'lHip', hipR: 'rHip',
  kneeL: 'lKnee', kneeR: 'rKnee',
  ankleL: 'lAnkle', ankleR: 'rAnkle',
  toeL: 'lToe', toeR: 'rToe',
};

/** 关节名 → 关键点索引（标定要用） */
const IDX_OF_JOINT = Object.fromEntries(
  Object.entries(JOINT_OF).map(([joint, key]) => [joint, LM[key]])
);

// 标定用的肢体段：[骨 id, 头关节, 尾关节, 权重]
//
// 为什么不用髋宽：rest 髋宽 156.2mm 是「股骨头中心间距」，而 MediaPipe 的 23/24 是
// 髋关节体表投影（真人约 200mm）。这是一个 +25% 的语义偏差，不是噪声，
// 单比值标定会把它原样吃进 s。肩宽同理（模型 328.9mm 是肱骨头中心，真人肩峰约 390mm）。
// 所以只用品语义对齐的四肢长骨，髋宽/肩宽只当合理性闸门。
const CALIB_SEGMENTS = [
  ['thighL', 'hipL', 'kneeL', 1.0],
  ['thighR', 'hipR', 'kneeR', 1.0],
  ['shinL', 'kneeL', 'ankleL', 1.0],
  ['shinR', 'kneeR', 'ankleR', 1.0],
  ['upperarmL', 'shoulderL', 'elbowL', 0.9],
  ['upperarmR', 'shoulderR', 'elbowR', 0.9],
  ['forearmL', 'elbowL', 'wristL', 0.9],
  ['forearmR', 'elbowR', 'wristR', 0.9],
];

// 躯干扭转：哪根骨吃多少 yaw。只给轴向骨（rest 方向接近竖直），
// 因为 twist 是绕骨自身轴的；头骨的轴是斜的（headDir 前倾约 19°），
// 绕它转 yaw 会变成"歪头"，留到以后单独处理。
const TWIST_SHARE = {
  pelvis: { from: 'hip', share: 1.0 },
  spine: { from: 'shoulder', share: 0.5 },
  chest: { from: 'shoulder', share: 1.0 },
};

/** 关节位移单帧上限（mm）：挡住 MediaPipe 偶发的 z 方向大跳 */
const MAX_JOINT_STEP = 180;
/** 骨长伸缩的软饱和幅度：k ∈ (0.7, 1.3)，tanh 保证 C¹ 连续，不会在临界点顿挫 */
const SOFT_K = 0.30;

const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 软饱和：k_raw → (1−SOFT_K, 1+SOFT_K) 之间的光滑值，且 k=1 时严格不动 */
const softK = (k) => 1 + SOFT_K * Math.tanh((k - 1) / SOFT_K);

/** 加权中位数 */
function wMedian(values, weights) {
  const order = values.map((v, i) => [v, weights[i]]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  for (const [, w] of order) total += w;
  let acc = 0;
  for (const [v, w] of order) {
    acc += w;
    if (acc >= total / 2) return v;
  }
  return order.length ? order[order.length - 1][0] : 0;
}

export class SkeletonDriver {
  /**
   * @param {object} skeleton  skeleton.json
   * @param {object} [opts]
   * @param {number} [opts.tau]        关节平滑时间常数（秒）。越小越跟手、越大越稳
   * @param {number} [opts.tauScale]   全局尺度平滑时间常数（秒），体型不该呼吸
   * @param {number} [opts.minVis]     可见度迟滞的高位阈值
   */
  constructor(skeleton, opts = {}) {
    this.skel = skeleton;
    this.tau = opts.tau ?? 0.07;
    this.tauScale = opts.tauScale ?? 0.6;
    this.minVis = opts.minVis ?? 0.65;
    this.bones = skeleton.bones;

    const J = skeleton.joints;
    this.J = J;

    // rest pose：每根骨的起点、方向、长度
    this.rest = this.bones.map((b) => {
      const a = V3(J[b.head]);
      const c = V3(J[b.tail]);
      const d = c.clone().sub(a);
      const len = d.length() || 1;
      return { a, dir: d.clone().divideScalar(len), len };
    });
    this.idx = new Map(this.bones.map((b, i) => [b.id, i]));

    // 需要做平滑与闭合的关节名（= 所有骨的端点去重）
    this.jointNames = [...new Set(this.bones.flatMap((b) => [b.head, b.tail]))];

    // 缩放与锚点基准
    this.restHipWidth = V3(J.hipL).distanceTo(V3(J.hipR)) || 1;
    this.restHipCenter = mid(V3(J.hipL), V3(J.hipR));
    // 锚点语义恒为「踝中点 = 脚踩地」。MediaPipe 的 world 原点就在两髋中点，
    // 髋恒为 (0,0,0)，拿它当锚点会导致深蹲时髋不下降、脚反而离地。
    this.restAnkleCenter = mid(V3(J.ankleL), V3(J.ankleR));
    this.restTorsoLen = V3(J.chestUp).distanceTo(V3(J.hipCenter)) || 1;

    // rest 的髋线/肩线（求 yaw 用）
    this.restHipLine = V3(J.hipL).sub(V3(J.hipR)).setY(0);
    this.restShLine = V3(J.shoulderL).sub(V3(J.shoulderR)).setY(0);

    // 平滑状态：关节位置（不是每骨四元数 —— 见 update 里的注释）
    this.js = {};
    for (const n of this.jointNames) this.js[n] = V3(J[n] ?? [0, 0, 0]);

    this.k = new Float32Array(this.bones.length).fill(1);
    this.twistAngle = new Float32Array(this.bones.length);
    this.twistBones = Object.keys(TWIST_SHARE)
      .map((id) => this.idx.get(id))
      .filter((i) => i != null);

    this.scale = 0;          // 0 = 还没标定过
    this.trust = new Array(33).fill(true);
    this.anchorLive = new THREE.Vector3();
    this.anchorSm = new THREE.Vector3();
    this.prevHipC = new THREE.Vector3();
    this.anchorReady = false;

    this.inited = false;
    this.lostFrames = 0;
    this.clippedFrames = 0;  // 供诊断：k 饱和帧计数
    this.anchorClamped = 0;  // 供诊断：锚点被护栏夹正的次数

    // 复用对象，避免每帧产生垃圾
    this._q = new THREE.Quaternion();
    this._qt = new THREE.Quaternion();
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();
    this._v4 = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._len = new THREE.Matrix4();
    this._t1 = new THREE.Matrix4();
    this._t2 = new THREE.Matrix4();
    this._out = this.bones.map(() => new THREE.Matrix4());
  }

  /** 回到 rest pose（解除蒙皮后的直立姿态） */
  reset() {
    this.inited = false;
    this.lostFrames = 0;
    this.scale = 0;
    this.anchorReady = false;
    this.anchorClamped = 0;
    this.trust.fill(true);
    for (let i = 0; i < this.bones.length; i++) {
      this.k[i] = 1;
      this.twistAngle[i] = 0;
      this.js[this.bones[i].head] = V3(this.J[this.bones[i].head]);
      this.js[this.bones[i].tail] = V3(this.J[this.bones[i].tail]);
      this.matrixOf(i, this.js[this.bones[i].head], new THREE.Quaternion(), 1, this._out[i]);
    }
    return this._out;
  }

  /**
   * @param {Array} world   poseWorldLandmarks
   * @param {number} dtMs   距上一帧的毫秒数
   * @returns {THREE.Matrix4[]}
   */
  update(world, dtMs = 33) {
    if (!world || world.length < 33) return this._loseTracking();

    // ---- 1) 统一到「y 向上、z 向前」的模型方向 ----
    const P = world.map((p) => ({
      x: p.x, y: -p.y, z: -p.z, visibility: p.visibility ?? 1,
    }));

    this._updateTrust(P);

    // 肩与髋是躯干的四根桩，缺一个整帧就没有意义
    if (!this.trust[11] || !this.trust[12] || !this.trust[23] || !this.trust[24]) {
      return this._loseTracking();
    }

    // ---- 2) 标定：四肢八段鲁棒拟合 ----
    const s = this._calibrateScale(P, dtMs);
    if (!s) return this._loseTracking();

    // ---- 3) 锚点：单一语义 + 死推算 + 一条平滑 ----
    const anchor = this._updateAnchor(P, dtMs, s);
    const ra = this.restAnkleCenter;
    const toModel = (p) => new THREE.Vector3(
      ra.x + (p.x - anchor.x) * s,
      ra.y + (p.y - anchor.y) * s,
      ra.z + (p.z - anchor.z) * s
    );

    // ---- 4) 组装基础关节（躯干中线等派生点走与离线构建完全相同的公式）----
    const base = {};
    for (const [name, key] of Object.entries(JOINT_OF)) {
      const p = P[LM[key]];
      if (p) base[name] = toModel(p);
    }
    if (!base.shoulderL || !base.shoulderR || !base.hipL || !base.hipR) {
      return this._loseTracking();
    }
    if (P[0]) base.nose = toModel(P[0]);

    const cur = deriveJoints(base);

    // ---- 5) 关节空间平滑 ----
    // 关键：只平滑「关节位置」，q 与 k 都由平滑后的关节解析出来。
    // 若分别对 q 和 k 做 EMA，父骨的尾用滞后的 k、子骨的头用另一路位置，
    // 两者不再相等，刚焊好的接缝会重新撕开十几毫米（还随动作呼吸）。
    const dt = Math.max(dtMs, 1);
    const alpha = this.inited ? 1 - Math.exp(-dt / 1000 / this.tau) : 1;
    for (const name of this.jointNames) {
      const raw = cur[name];
      if (!raw) continue;
      const sm = this.js[name];
      if (!this.inited) { sm.copy(raw); continue; }
      this._v1.subVectors(raw, sm);
      const len = this._v1.length();
      if (len > MAX_JOINT_STEP) {
        raw.copy(sm).addScaledVector(this._v1.divideScalar(len), MAX_JOINT_STEP);
      }
      sm.lerp(raw, alpha);
    }

    // ---- 6) 躯干扭转（髋线给骨盆、肩线给胸廓）----
    this._updateTwist(cur);

    // ---- 7) 逐骨求旋转 + 伸缩 ----
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      const a = this.js[b.head];
      const c = this.js[b.tail];
      if (!a || !c) continue;

      this._v1.subVectors(c, a);
      const L = this._v1.length();
      if (L < 1e-6) continue;
      this._v1.divideScalar(L);

      const kRaw = L / this.rest[i].len;
      const k = softK(kRaw);
      if (Math.abs(kRaw - 1) > SOFT_K * 0.98) this.clippedFrames++;
      this.k[i] = k;

      this._q.setFromUnitVectors(this.rest[i].dir, this._v1);
      const ang = this.twistAngle[i];
      if (ang && Math.abs(ang) > 1e-5) {
        // twist 绕 rest 轴 r0，与 L(k) 可交换，所以不会破坏上面的 tail 精确命中
        this._qt.setFromAxisAngle(this.rest[i].dir, ang);
        this._q.multiply(this._qt);
      }

      this.matrixOf(i, this.js[b.head], this._q, k, this._out[i]);
    }

    this.inited = true;
    return this._out;
  }

  _loseTracking() {
    this.lostFrames++;
    if (this.lostFrames > 30 && this.inited) return this.reset();
    return this._out;
  }

  /**
   * 逐点可信度，带迟滞。
   * 单阈值会在 0.5 附近一帧可信一帧不可信，表现为锚点/骨骼来回跳。
   */
  _updateTrust(P) {
    const hi = this.minVis;
    const lo = Math.max(0.15, this.minVis - 0.25);
    for (let i = 0; i < 33; i++) {
      const v = P[i] ? P[i].visibility : 0;
      this.trust[i] = v > hi ? true : v < lo ? false : this.trust[i];
    }
  }

  /**
   * 全局尺度：四肢八段在对数域做 Huber-IRLS。
   * 比值是乘性的，对数域最小二乘 = 最小化相对误差；Huber 压掉遮挡/透视缩短造成的离群段。
   */
  _calibrateScale(P, dtMs) {
    const ratios = [];
    for (const [id, h, t, w] of CALIB_SEGMENTS) {
      const hi = IDX_OF_JOINT[h];
      const ti = IDX_OF_JOINT[t];
      if (!this.trust[hi] || !this.trust[ti]) continue;
      const d = Math.hypot(P[hi].x - P[ti].x, P[hi].y - P[ti].y, P[hi].z - P[ti].z);
      if (!(d > 1e-3)) continue;
      const bi = this.idx.get(id);
      if (bi == null) continue;
      ratios.push([this.rest[bi].len / d, w]);
    }

    if (ratios.length < 4) {
      // 可用段太少：冻结上一次结果，绝不回退到髋宽（那会抖）
      if (this.scale) return this.scale;
      const hipW = Math.hypot(P[23].x - P[24].x, P[23].y - P[24].y, P[23].z - P[24].z);
      if (!(hipW > 1e-4)) return 0;
      this.scale = this.restHipWidth / hipW;
      return this.scale;
    }

    const logs = ratios.map(([r]) => Math.log(r));
    const ws = ratios.map(([, w]) => w);
    let est = wMedian(logs, ws);

    for (let it = 0; it < 3; it++) {
      const res = logs.map((l) => l - est);
      const mad = wMedian(res.map(Math.abs), ws) || 0;
      const delta = Math.max(1.345 * 1.4826 * mad, 0.02);
      let num = 0, den = 0;
      for (let i = 0; i < logs.length; i++) {
        const u = Math.abs(res[i]) / delta;
        const hw = ws[i] * (u <= 1 ? 1 : 1 / u);
        num += hw * logs[i];
        den += hw;
      }
      if (den <= 0) break;
      est = num / den;
    }

    // 离散度闸门：四分位距过大说明这一帧被严重透视缩短，宁可用上一帧
    const sorted = [...logs].sort((a, b) => a - b);
    const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
    if (q(0.75) - q(0.25) > 0.18 && this.scale) return this.scale;

    const hipW = Math.hypot(P[23].x - P[24].x, P[23].y - P[24].y, P[23].z - P[24].z);
    const sHip = hipW > 1e-4 ? this.restHipWidth / hipW : Math.exp(est);
    const target = clamp(Math.exp(est), sHip * 0.5, sHip * 2.0);

    if (!this.scale) {
      this.scale = target;
    } else {
      // 对数域平滑 + 每帧 ±2% 限幅（体型不该呼吸）
      const a = 1 - Math.exp(-Math.max(dtMs, 1) / 1000 / this.tauScale);
      const next = Math.exp(Math.log(this.scale) + a * (Math.log(target) - Math.log(this.scale)));
      this.scale = clamp(next, this.scale / 1.02, this.scale * 1.02);
    }
    return this.scale;
  }

  /**
   * 锚点：语义永远是「踝中点 = 脚踩地」。
   * 踝不可信时用髋中点的一阶差分死推算（脚仍随身体走），再统一走同一条平滑。
   * 旧版在「踝中点 ↔ 髋中点」之间硬切换，两者 y 差 843mm，脚一出画整个人就瞬移。
   */
  _updateAnchor(P, dtMs, s) {
    const hipC = this._v2.set(
      (P[23].x + P[24].x) / 2,
      (P[23].y + P[24].y) / 2,
      (P[23].z + P[24].z) / 2
    );

    const okA = this.trust[27] && this.trust[28];
    if (okA) {
      this.anchorLive.set(
        (P[27].x + P[28].x) / 2,
        (P[27].y + P[28].y) / 2,
        (P[27].z + P[28].z) / 2
      );
    } else if (this.anchorReady) {
      this.anchorLive.add(this._v3.subVectors(hipC, this.prevHipC));
    } else {
      // 首帧就没看到踝：用 rest 踝相对髋的偏移反推一个合理起点。
      // 注意 P 空间里 y 向上（P.y = -world.y），踝在髋**下方**，所以偏移要取负。
      // 这里曾经写成 +1/s，锚点被放到髋上方 842mm，整个人下沉约 1.68m —— 就是
      // 「实景模式下模型跑到画面外」的直接原因。
      const off = this.restHipCenter.clone().sub(this.restAnkleCenter);   // +y，指向"上"
      this.anchorLive.copy(hipC).addScaledVector(off, -1 / (s || 1));
      // 护栏：这个分支只在首帧看不到踝时走一次，但算错会陪着人走完全程，
      // 宁可夹进解剖合理区也不要放任。
      this._clampAnchor(hipC, off.y / (s || 1));
    }
    this.prevHipC.copy(hipC);

    if (!this.anchorReady) {
      this.anchorSm.copy(this.anchorLive);
      this.anchorReady = true;
    } else {
      // 超过 0.8m 的偏差只可能是跟踪抖动，不是人体位移。用 150ms 平滑去追
      // 1.7m 的跳变会拖出一条明显的滑移，这种情况直接吸附更干净。
      if (this.anchorSm.distanceToSquared(this.anchorLive) > 0.8 * 0.8) {
        this.anchorSm.copy(this.anchorLive);
      } else {
        const a = 1 - Math.exp(-Math.max(dtMs, 1) / 1000 / 0.15);
        this.anchorSm.lerp(this.anchorLive, a);
      }
    }
    return this.anchorSm;
  }

  /**
   * 把锚点夹进「髋下方 0.55–1.45 倍髋高、水平偏移 <0.7 倍髋高」的合理区。
   * 用「髋高」当尺度而不是写死米数 —— landmark 可能是米也可能是毫米，
   * 写死 0.6m 在毫米输入下会把正确的值夹坏。
   */
  _clampAnchor(hipC, hipHeight) {
    const unit = Math.abs(hipHeight) || 1;
    const dy = this.anchorLive.y - hipC.y;
    const lo = -1.45 * unit;
    const hi = -0.55 * unit;
    if (dy > hi || dy < lo) {
      this.anchorLive.y = hipC.y + clamp(dy, lo, hi);
      this.anchorClamped++;
    }
    const dx = this.anchorLive.x - hipC.x;
    const dz = this.anchorLive.z - hipC.z;
    const dh = Math.hypot(dx, dz);
    const hMax = 0.7 * unit;
    if (dh > hMax) {
      const k = hMax / dh;
      this.anchorLive.x = hipC.x + dx * k;
      this.anchorLive.z = hipC.z + dz * k;
      this.anchorClamped++;
    }
  }

  /**
   * 当前关节位置（模型 mm 空间，已平滑）。
   * 相机取景要用它 —— 拿 rest 包围盒去框一个举手的姿势必然切头切脚。
   */
  jointList() {
    const out = [];
    for (const name of this.jointNames) {
      const v = this.js[name];
      if (v) out.push(v.clone());
    }
    return out;
  }

  /** 髋线 → 骨盆 yaw；肩线 → 胸廓 yaw（都是绕竖直轴，正好是轴向骨的 twist） */
  _updateTwist(cur) {
    for (const i of this.twistBones) this.twistAngle[i] = 0;
    if (!cur.hipL || !cur.hipR || !cur.shoulderL || !cur.shoulderR) return;

    const yawHip = this._yawDelta(this._v3.subVectors(cur.hipL, cur.hipR).setY(0), this.restHipLine);
    const yawSh = this._yawDelta(this._v4.subVectors(cur.shoulderL, cur.shoulderR).setY(0), this.restShLine);

    for (const i of this.twistBones) {
      const id = this.bones[i].id;
      const cfg = TWIST_SHARE[id];
      if (!cfg) continue;
      const yaw = cfg.from === 'hip' ? yawHip : yawSh;
      // 符号：绕 +y 转 θ 会把 +x 送到 −z，而 yaw 是按 atan2(z, x) 量的，故取反
      this.twistAngle[i] = -yaw * cfg.share;
    }
  }

  _yawDelta(lineCur, lineRest) {
    if (Math.hypot(lineCur.x, lineCur.z) < 20) return 0;   // 侧身时投影退化，别乱转
    let d = Math.atan2(lineCur.z, lineCur.x) - Math.atan2(lineRest.z, lineRest.x);
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  /** M = T(curHead) · R(q) · L(k) · T(−restHead) */
  matrixOf(i, curHead, q, k, out) {
    const ra = this.rest[i].a;
    this._t1.makeTranslation(-ra.x, -ra.y, -ra.z);
    this._t2.makeTranslation(curHead.x, curHead.y, curHead.z);
    this._m.makeRotationFromQuaternion(q);
    this._lenMatrix(i, k);
    out.multiplyMatrices(this._t2, this._m);   // T · R
    out.multiply(this._len);                   // · L(k)
    out.multiply(this._t1);                    // · T(−restHead)
    return out;
  }

  /** L(k) = I + (k−1)·r0 r0ᵀ，写进 Matrix4 的左上 3×3（列主序，对称阵） */
  _lenMatrix(i, k) {
    const r = this.rest[i].dir;
    const d = k - 1;
    const e = this._len.elements;
    e[0] = 1 + d * r.x * r.x; e[1] = d * r.y * r.x; e[2] = d * r.z * r.x; e[3] = 0;
    e[4] = d * r.x * r.y; e[5] = 1 + d * r.y * r.y; e[6] = d * r.z * r.y; e[7] = 0;
    e[8] = d * r.x * r.z; e[9] = d * r.y * r.z; e[10] = 1 + d * r.z * r.z; e[11] = 0;
    e[12] = 0; e[13] = 0; e[14] = 0; e[15] = 1;
  }
}

export { LM as MEDIAPIPE_LM };
