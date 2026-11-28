// 站立基线标定
//
// 为什么需要它：MediaPipe 的 poseWorldLandmarks 的 z 是单目深度估计，噪声大。
// 关节角由三点定义，z 的误差会系统性把「屈曲」放大 —— 实测自然站立时
// 膝内角只有 152°（真实约 175°）、肘只有 145°（真实约 175°）。
// 于是 actions.json 里按解剖学写的阈值全部差了一档，半蹲、浅蹲必然漏判。
//
// 做法：进实景后先攒 1.8 秒的「自然站立」，按关节取中位数当基线，
// 把站立归一化到教材语义（伸展类关节 → 180°，偏移类关节 → 0°）。
// 阈值不需要再去凑数字，显示出来的角度也是人能读的。

// 伸展类：膝/髋/肘 的内角在自然站立时本来就接近 180°，加一个偏移就能归一到 180。
//
// 肩**不能**放进这一类。shoulder_flexion 算的是「髋-肩-肘」的内角，手臂自然下垂时
// 两条边几乎同向，原始值只有 10~25°；硬套「归一化到 180」会加约 160° 的偏移，
// 再被 clamp(0,180) 一夹 —— 无论举不举手都是 180，等于一个常数关节。
// 旧版 overhead_press 的 shoulder_flexion>=120 因此恒为真。
// 现在把肩留在原始语义：手臂下垂≈0、前平举≈90、过头≈180，这才是教材里的「肩屈」。
const EXT = ['knee_flexion', 'hip_flexion', 'elbow_flexion'];
const DEV = ['trunk_inclination', 'ankle_dorsiflexion'];
const ALL = [...EXT, ...DEV];

// 偏移量的合理范围。两个偏移类关节差得很远：
//   躯干：自然站立本来就该接近竖直，偏差不该超过 30°；
//   踝：膝-踝-足尖 这个角在站立时就是 90~110°（脚掌与小腿近似垂直），
//       要归一化成 0 就得允许 -140 ~ -20 的大偏移。统一按 ±30 夹会把踝卡在 64°。
const OFF_RANGE = {
  trunk_inclination: [-30, 30],
  ankle_dorsiflexion: [-140, -20],
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function median(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  const n = a.length;
  return n % 2 ? a[(n - 1) >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

export class JointCalibrator {
  constructor({ frames = 18, minVis = 0.55 } = {}) {
    this.need = frames;
    this.minVis = minVis;
    this.reset();
  }

  reset() {
    this.samples = new Map();
    this.n = 0;
    this.ready = false;
    this.offsets = null;
    this.retries = 0;      // 被判为「不像站立」而重来的次数
  }

  /**
   * 喂一帧原始关节角。返回 true 表示已经（或本次刚好）完成标定。
   * 任一关节缺失整帧丢弃 —— 只用半帧数据算中位数会让基线偏。
   */
  feed(joints, visibility = 1) {
    if (this.ready) return true;
    if (visibility < this.minVis) return false;
    for (const k of ALL) {
      const v = joints[k];
      if (v == null || Number.isNaN(v)) return false;
    }
    for (const k of ALL) {
      if (!this.samples.has(k)) this.samples.set(k, []);
      this.samples.get(k).push(joints[k]);
    }
    this.n++;
    if (this.n >= this.need) this._finish();
    return this.ready;
  }

  _finish() {
    const med = {};
    for (const [k, arr] of this.samples) med[k] = median(arr);
    // 合理性闸门：正常站立的膝内角不会小于 120°、髋不会小于 130°。
    // 不满足说明用户是蹲着进实景的，这时候标出来的基线会把整个人判成「一直在深蹲」，
    // 宁可清零重来。
    if (med.knee_flexion < 120 || med.hip_flexion < 130) {
      this.retries++;
      this.samples.clear();
      this.n = 0;
      return;
    }
    const off = {};
    for (const k of EXT) off[k] = clamp(180 - med[k], -45, 45);
    for (const k of DEV) {
      const r = OFF_RANGE[k] || [-30, 30];
      off[k] = clamp(-med[k], r[0], r[1]);
    }
    this.offsets = off;
    this.ready = true;
  }

  /** 原地把原始角换成标定角（伸展类收在 0..180，偏移类允许为负） */
  apply(joints) {
    if (!this.ready || !this.offsets) return joints;
    for (const k of EXT) {
      const v = joints[k];
      if (v != null && !Number.isNaN(v)) joints[k] = clamp(v + this.offsets[k], 0, 180);
    }
    for (const k of DEV) {
      const v = joints[k];
      if (v != null && !Number.isNaN(v)) joints[k] = v + this.offsets[k];
    }
    return joints;
  }

  get progress() {
    return this.ready ? 1 : Math.min(1, this.n / this.need);
  }

  get status() {
    if (this.ready) return '基线已标定';
    return `站立标定中 ${this.n}/${this.need}`;
  }
}

export const CAL_JOINTS = ALL;
