// 运动学计算 + 肌肉角色推断
// 关键约定：所有关节角都是「夹角」语义，180° = 伸直，便于与教材描述对齐
// 肩屈角例外：0° = 手臂自然下垂（与躯干同向），180° = 举过头顶

const L = {
  nose: 0, lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14,
  lWrist: 15, rWrist: 16, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26,
  lAnkle: 27, rAnkle: 28, lHeel: 29, rHeel: 30, lFoot: 31, rFoot: 32,
  lEar: 7, rEar: 8,
};

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a) => Math.hypot(a.x, a.y, a.z);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 });

function angle(a, b, c) {
  const u = sub(a, b), v = sub(c, b);
  const lu = len(u), lv = len(v);
  if (lu < 1e-6 || lv < 1e-6) return null;
  const cos = Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)));
  return (Math.acos(cos) * 180) / Math.PI;
}

function vis(lm, ids) {
  if (!lm) return 0;
  let s = 0, n = 0;
  for (const i of ids) {
    const p = lm[i];
    if (!p) continue;
    s += p.visibility ?? 1;
    n++;
  }
  return n ? s / n : 0;
}

/** 先做左右侧选择：取可见度更高的一侧，避免双侧平均导致角度失真。
 *  带迟滞：转身时左右侧可见度交替，若每帧都重选，关节角会在两套值之间来回跳。
 *  只有对侧可见度明显高出一截（>SIDE_HYST）才切换，否则保持当前侧。 */
const SIDE_HYST = 0.15;
function pickSide(lm, prevSide) {
  const l = vis(lm, [L.lShoulder, L.lElbow, L.lWrist, L.lHip, L.lKnee, L.lAnkle]);
  const r = vis(lm, [L.rShoulder, L.rElbow, L.rWrist, L.rHip, L.rKnee, L.rAnkle]);
  if (prevSide === 'left' && r - l > SIDE_HYST) return 'right';
  if (prevSide === 'right' && l - r > SIDE_HYST) return 'left';
  if (!prevSide) return l >= r ? 'left' : 'right';
  return prevSide;
}

export function computeJoints(world, norm, prevSide) {
  const lm = world || norm;
  if (!lm || lm.length < 33) return { joints: {}, visibility: 0, side: 'left' };

  const side = pickSide(lm, prevSide);
  const S = side === 'left' ? L.lShoulder : L.rShoulder;
  const E = side === 'left' ? L.lElbow : L.rElbow;
  const W = side === 'left' ? L.lWrist : L.rWrist;
  const H = side === 'left' ? L.lHip : L.rHip;
  const K = side === 'left' ? L.lKnee : L.rKnee;
  const A = side === 'left' ? L.lAnkle : L.rAnkle;
  const F = side === 'left' ? L.lFoot : L.rFoot;

  const shMid = mid(lm[L.lShoulder], lm[L.rShoulder]);
  const hipMid = mid(lm[L.lHip], lm[L.rHip]);

  const j = {};
  j.knee_flexion = angle(lm[H], lm[K], lm[A]);
  j.hip_flexion = angle(lm[S], lm[H], lm[K]);
  j.elbow_flexion = angle(lm[S], lm[E], lm[W]);
  j.shoulder_flexion = angle(lm[H], lm[S], lm[E]);
  j.ankle_dorsiflexion = angle(lm[K], lm[A], lm[F]);

  // 躯干前倾：躯干与竖直轴的夹角（0 = 直立，90 = 水平；负 = 后仰）
  //
  // 这里有个致命陷阱：MediaPipe world 的 y 轴**向下**，直立时
  //   trunk = 肩中点 − 髋中点 → trunk.y < 0
  // 若直接 acos(trunk.y/tl) 会得到 180°（而非 0°），后果是
  //   squat(<55) / hip_hinge(≥18) / overhead_press(<22) 永远不可达，
  //   plank(≥62) / pushup(≥60) 恒为真 —— 即「无论做什么都判俯卧撑」。
  // 必须先取绝对值，才得到与竖直轴的真实夹角。
  const trunk = sub(shMid, hipMid);
  const tl = len(trunk);
  if (tl > 1e-6) {
    const cosT = Math.max(-1, Math.min(1, Math.abs(trunk.y || 0) / tl));
    const lean = (Math.acos(cosT) * 180) / Math.PI; // 0..90
    // 用 z 分量区分前倾/后仰：躯干前倾时肩比髋更靠近相机（world 的 z 越小越近）。
    // 但身体接近水平（lean > 75）时前后已无意义，统一取正，
    // 否则俯卧撑/平板会因符号翻转而判不出来。
    j.trunk_inclination = lean > 75 || (trunk.z || 0) <= 0 ? lean : -lean;
    j.trunk_lean = lean; // 无符号版本，供需要「绝对倾斜度」的场景使用
  }

  // 膝外翻（knee valgus）：冠面内膝相对髋-踝连线的横向偏移角，只统计向内的方向。
  // 原实现在分子里只取 x/z 却除以含 y 的 3D 长度平方 → t 恒接近 0 →
  // 垂足退化到髋点 → atan2(x, ~0) 恒为 90°，导致「膝内扣」代偿恒定触发。
  const hipKnee = sub(lm[K], lm[H]);
  const hipAnkle = sub(lm[A], lm[H]);
  const haX = hipAnkle.x, haZ = hipAnkle.z;
  const haxz = Math.hypot(haX, haZ);
  if (haxz > 1e-6) {
    const t = (hipKnee.x * haX + hipKnee.z * haZ) / (haxz * haxz);
    const perpX = hipKnee.x - haX * t;
    // 内扣 = 膝向身体中线偏移。模型 x 右为负，所以左腿的中线在 +x 方向。
    const inward = side === 'left' ? perpX : -perpX;
    // 深蹲时髋踝在冠面几乎重叠，用竖向距离兜底，避免角度爆炸
    const refLen = Math.max(haxz, Math.abs(hipAnkle.y || 0), 1e-3);
    j.knee_valgus = (Math.atan2(Math.max(0, inward), refLen) * 180) / Math.PI;
  }

  // 肩外展：上臂相对「竖直向下」的夹角（0 = 手臂贴身，90 = 侧平举，180 = 举过头）。
  // pushup 的 elbow_flare 代偿一直引用这个关节，但 computeJoints 从来没产出过它，
  // 代偿等于写了个永假条件。
  const armV = sub(lm[E], lm[S]);
  const armLen = len(armV);
  if (armLen > 1e-6) {
    // world 的 y 轴向下，所以手臂下垂时 armV.y > 0、上举时 < 0
    const cosA = Math.max(-1, Math.min(1, (armV.y || 0) / armLen));
    j.shoulder_abduction = (Math.acos(cosA) * 180) / Math.PI;
  }

  // 颈肩间距（耸肩指标）：耳-肩 距离 / 肩宽 × 100，单位是「肩宽的百分比」。
  // 直立约 45~60，耸肩时降到 25~30。判定阈值见 actions.json。
  const earIdx = side === 'left' ? L.lEar : L.rEar;
  const shWidth = len(sub(lm[L.lShoulder], lm[L.rShoulder])) || 1;
  const gap = len(sub(lm[S], lm[earIdx])) / shWidth;
  j.neck_shoulder_gap = gap * 100;

  const visibility = vis(lm, [S, E, W, H, K, A]);
  return { joints: j, visibility, side };
}

/**
 * 归一化 0..1 的置信度。
 *
 * 旧版是 `0.25 + 可见度*0.6 + actionScore*0.15`，而 passes 要求条件全中、
 * 分数只有 0/1 —— 于是「什么都没命中」时也会显示 64%（可见度 0.71 正好算出
 * 这个数），用户把它当成「识别把握 64%」，完全被误导。
 * 现在拆成三项：条件覆盖率 + 关键点可见度 + 领先幅度（margin = 离阈值有多远）。
 */
export function confidenceOf(visibility, coverage = 0, margin = 0) {
  const v = Math.max(0, Math.min(1, (visibility - 0.3) / 0.7));
  return Math.max(0, Math.min(1, 0.55 * coverage + 0.25 * v + 0.2 * margin));
}

const cmp = (v, op, t) =>
  op === '<' ? v < t :
  op === '<=' ? v <= t :
  op === '>' ? v > t :
  op === '>=' ? v >= t : false;

/**
 * 逐条件求值，同时留下「差多少」。
 * fails 里带 current / diff，面板据此显示「差：膝屈曲 ≤140（当前 152）」——
 * 这比一句「未识别」有用得多：用户立刻知道差多少、该蹲深一点还是浅一点。
 */
function evalConds(joints, conds) {
  let hit = 0, total = 0, gap = 0;
  const fails = [];
  for (const c of conds) {
    const v = joints[c.joint];
    if (v == null || Number.isNaN(v)) continue;   // 缺关节 = 这条无法评估
    total++;
    if (cmp(v, c.op, c.value)) hit++;
    else {
      gap += Math.abs(v - c.value);
      fails.push({ joint: c.joint, op: c.op, value: c.value, current: v, diff: v - c.value });
    }
  }
  return { hit, total, gap, fails, ok: total > 0 && hit === total, score: total ? hit / total : 0 };
}

/** 近似命中的最大总违反量（度）。超过这个值说明姿势跟这条规则没关系 */
const GAP_MAX = 34;

/**
 * 动作识别（详细版）。
 *
 * 两个关键改动：
 *  1. `motion` 从硬门控改成打分惩罚。原来 velocity 取自「上一帧认定的动作」的
 *     phaseDriver，而 standing/plank 的 driver 是 null → velocity 恒 0 →
 *     motion:'dynamic' 的俯卧撑永远被排除。门控化之后俯卧撑在实景里根本进不去。
 *  2. 全条件硬门控之外加一层「最近的候选」。MediaPipe 的 z 噪声把屈曲系统性
 *     高估 20~30°，半程动作常常差十几度就全灭，而「未识别」对教学毫无价值。
 *     取总违反量最小的一条，够近就用，置信度按接近程度打折。
 */
export function classifyActionDetailed(actions, joints, opts = {}) {
  const velocity = opts.velocity;
  const motionThreshold = opts.motionThreshold ?? 8;
  const moving = velocity == null ? null : Math.abs(velocity) > motionThreshold;

  const rows = [];
  for (const a of actions) {
    if (!a.detect || !a.detect.length) continue;
    const r = evalConds(joints, a.detect);
    if (!r.total) continue;               // 关键点不足，这条规则无法评估
    const mismatch =
      a.motion === 'static' ? moving === true :
      a.motion === 'dynamic' ? moving === false : false;
    rows.push({ action: a, ...r, mismatch });
  }

  const rank = (list) => list.slice().sort((x, y) =>
    (x.mismatch ? 1 : 0) - (y.mismatch ? 1 : 0) ||
    // priority 在条件数之前比：高抬腿（髋≤105 膝≤125 躯干<18）在数值上是深蹲的
    // 子集，两边都是 3 条条件，只靠「条数多者优先」会五五开。显式压过更可靠。
    (y.action.priority ?? 0) - (x.action.priority ?? 0) ||
    y.action.detect.length - x.action.detect.length ||
    x.gap - y.gap
  );

  const full = rank(rows.filter((r) => r.ok));
  if (full.length) {
    const top = full[0];
    return {
      action: top.action,
      score: 1,
      approx: false,
      // 存在并列候选时不能报 100%：平板与俯卧撑在单帧姿势上本来就一样
      margin: full.length > 1 ? 0.7 : 1,
      candidates: full.map((r) => r.action),
      fails: [],
      best: top,
    };
  }

  const nearRows = rank(rows.filter((r) => r.action.id !== 'standing' && r.action.id !== 'unknown'));
  const near = nearRows[0];
  if (near && near.gap <= GAP_MAX) {
    return {
      action: near.action,
      score: near.hit / near.total,
      approx: true,
      margin: Math.max(0, 1 - near.gap / GAP_MAX),
      candidates: [near.action],
      fails: near.fails,
      best: near,
    };
  }

  const fallback =
    actions.find((a) => a.id === 'unknown') ||
    actions.find((a) => a.id === 'standing') ||
    actions[actions.length - 1];
  return { action: fallback, score: 0, approx: false, margin: 0, candidates: [], fails: [], best: null };
}

/** 兼容旧调用：只返回动作对象 */
export function classifyAction(actions, joints, opts) {
  return classifyActionDetailed(actions, joints, opts).action;
}

export function pickPhase(action, driverVelocity) {
  const phases = action.phases || [];
  for (const p of phases) {
    let expr = (p.when || '').trim();
    if (expr === 'true') return p;
    const m = expr.match(/^abs\(velocity\)\s*<=\s*(-?[\d.]+)$/);
    if (m) {
      if (Math.abs(driverVelocity) <= parseFloat(m[1])) return p;
      continue;
    }
    const m2 = expr.match(/^velocity\s*([<>]=?)\s*(-?[\d.]+)$/);
    if (m2) {
      const t = parseFloat(m2[2]);
      const v = driverVelocity;
      const ok =
        (m2[1] === '<' && v < t) ||
        (m2[1] === '<=' && v <= t) ||
        (m2[1] === '>' && v > t) ||
        (m2[1] === '>=' && v >= t);
      if (ok) return p;
    }
  }
  return phases[phases.length - 1] || { id: 'isometric', zh: '等长' };
}

export function inferRoles(action, phaseId, joints) {
  const set = action?.roles?.[phaseId] || action?.roles?.isometric || {};
  const comps = [];
  for (const c of action?.compensations || []) {
    const v = joints[c.joint];
    if (v == null || Number.isNaN(v)) continue;
    const hit =
      (c.op === '>' && v > c.value) ||
      (c.op === '<' && v < c.value) ||
      (c.op === '>=' && v >= c.value) ||
      (c.op === '<=' && v <= c.value);
    if (hit) comps.push(c);
  }
  return { roles: set, compensations: comps };
}

const ROLE_PRIO = { fixator: 0, antagonist: 1, synergist: 2, prime: 3 };

/**
 * 复合动作：把多个「同时命中」的动作的发力肌群合并成一份。
 *
 * 原来只取 rank 第一名的一个动作，于是「提踵 + 弯举」这种复合动作只高亮小腿、
 * 漏掉正在发力的肱二头肌。这里遍历 classifyActionDetailed 返回的 candidates，
 * 对每个动作按各自的 phaseDriver 取相位、读它的 roles，按
 * prime > synergist > antagonist > fixator 的优先级合并（同一块肌肉在多个动作里
 * 角色冲突时取更高优先级）。
 *
 * standing / unknown 是「基线态」不是正在做的动作，直接跳过，避免站姿固定肌
 * （比目鱼肌/臀中肌）把真正的发力肌群冲淡。
 */
export function mergeRoles(candidates, jointVel) {
  const merged = new Map();
  for (const a of candidates || []) {
    if (!a || a.id === 'standing' || a.id === 'unknown') continue;
    const driverVel = a.phaseDriver ? (jointVel?.[a.phaseDriver] || 0) : 0;
    const phase = pickPhase(a, driverVel);
    const roles = a.roles?.[phase.id] || a.roles?.isometric || {};
    for (const role of ['fixator', 'antagonist', 'synergist', 'prime']) {
      for (const id of roles[role] || []) {
        const cur = merged.get(id);
        if (!cur || ROLE_PRIO[role] > ROLE_PRIO[cur]) merged.set(id, role);
      }
    }
  }
  const out = { prime: [], synergist: [], antagonist: [], fixator: [] };
  for (const [id, role] of merged) out[role].push(id);
  return out;
}

/** One-Euro 滤波：低延迟 + 抗抖，适合关节角平滑 */
export class OneEuro {
  constructor({ minCutoff = 1.2, beta = 0.08, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = 0;
  }
  static _alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(x, t) {
    if (this.xPrev == null) {
      this.xPrev = x;
      this.tPrev = t;
      return x;
    }
    const dt = Math.max(1e-3, (t - this.tPrev) / 1000);
    const dx = (x - this.xPrev) / dt;
    const aD = OneEuro._alpha(this.dCutoff, dt);
    this.dxPrev = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dxPrev);
    const a = OneEuro._alpha(cutoff, dt);
    this.xPrev = a * x + (1 - a) * this.xPrev;
    this.tPrev = t;
    return this.xPrev;
  }
}
