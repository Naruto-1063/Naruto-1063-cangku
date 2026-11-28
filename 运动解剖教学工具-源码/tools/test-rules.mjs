// 动作识别断言测试：用合成关键点跑 computeJoints → classifyAction，
// 验证每个动作都能被正确识别、且不会被别的动作抢走。
//
// 为什么需要这个脚本：躯干角符号错误（B1）在无摄像头环境下不可能被发现 ——
// 站立会算出 180° 从而恒判俯卧撑。只有把关键点固定下来做断言，才能防回归。
//
// 用法：node tools/test-rules.mjs
// 关键点坐标系：MediaPipe world（y 向下、z 越小越靠近相机、单位米）
import fs from 'node:fs';
import path from 'node:path';
import { computeJoints, classifyAction, classifyActionDetailed, mergeRoles } from '../product/js/rules.js';
import { JointCalibrator } from '../product/js/calibrate.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const actions = JSON.parse(fs.readFileSync(path.join(ROOT, 'product', 'data', 'actions.json'), 'utf8')).actions;

// ---------------------------------------------------------------- 关键点构造
const IDX = {
  nose: 0, lEar: 7, rEar: 8,
  lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28,
  lHeel: 29, rHeel: 30, lFoot: 31, rFoot: 32,
};

const P = (x, y, z = 0, visibility = 0.98) => ({ x, y, z, visibility });

/** 从一圈位置参数构造 33 点数组；未指定的点填 0 */
function makeLandmarks(spec) {
  const arr = Array.from({ length: 33 }, () => P(0, 0, 0, 0));
  for (const [name, p] of Object.entries(spec)) {
    const i = IDX[name];
    if (i == null) throw new Error(`未知关键点 ${name}`);
    arr[i] = p;
  }
  // 未提供侧别的手肘腕时，用肩位置兜底（避免 null 导致角度算不出）
  const fill = (a, b) => {
    for (const i of a) if (!arr[i].visibility) arr[i] = { ...arr[b] };
  };
  fill([IDX.lElbow, IDX.lWrist], IDX.lShoulder);
  fill([IDX.rElbow, IDX.rWrist], IDX.rShoulder);
  fill([IDX.lKnee, IDX.lAnkle, IDX.lFoot, IDX.lHeel], IDX.lHip);
  fill([IDX.rKnee, IDX.rAnkle, IDX.rFoot, IDX.rHeel], IDX.rHip);
  fill([IDX.lEar], IDX.nose);
  fill([IDX.rEar], IDX.nose);
  return arr;
}

/** 让手自然下垂：肘在肩下方 0.16、腕在肘下方 0.15 */
function armsDown(side, sh, sink = 0) {
  const s = side === 'l' ? 'l' : 'r';
  const elbow = P(sh.x, sh.y + 0.16 + sink, sh.z);
  const wrist = P(sh.x, sh.y + 0.31 + sink, sh.z);
  return { [`${s}Elbow`]: elbow, [`${s}Wrist`]: wrist };
}

// ---------------------------------------------------------------- 姿势库
const POSES = [];

// 1. 站立
{
  const spec = {
    nose: P(0, -0.72, -0.06),
    lEar: P(-0.09, -0.70, 0), rEar: P(0.09, -0.70, 0),
    lShoulder: P(-0.19, -0.50, 0), rShoulder: P(0.19, -0.50, 0),
    lHip: P(-0.14, 0, 0), rHip: P(0.14, 0, 0),
    lKnee: P(-0.15, 0.43, -0.01), rKnee: P(0.15, 0.43, -0.01),
    lAnkle: P(-0.16, 0.86, 0.02), rAnkle: P(0.16, 0.86, 0.02),
    lFoot: P(-0.16, 0.94, -0.14), rFoot: P(0.16, 0.94, -0.14),
    lHeel: P(-0.16, 0.92, 0.04), rHeel: P(0.16, 0.92, 0.04),
    ...armsDown('l', P(-0.19, -0.50, 0)),
    ...armsDown('r', P(0.19, -0.50, 0)),
  };
  POSES.push({ name: '站立', expect: 'standing', spec, velocity: 0 });
}

// 2. 深蹲（半蹲：膝约 100°，躯干前倾约 35°）
{
  const spec = {
    nose: P(0, -0.22, -0.32),
    lEar: P(-0.09, -0.24, -0.28), rEar: P(0.09, -0.24, -0.28),
    lShoulder: P(-0.19, -0.06, -0.24), rShoulder: P(0.19, -0.06, -0.24),
    lHip: P(-0.15, 0.40, 0.04), rHip: P(0.15, 0.40, 0.04),
    lKnee: P(-0.17, 0.72, -0.26), rKnee: P(0.17, 0.72, -0.26),
    lAnkle: P(-0.16, 0.88, 0.02), rAnkle: P(0.16, 0.88, 0.02),
    lFoot: P(-0.16, 0.94, -0.12), rFoot: P(0.16, 0.94, -0.12),
    lHeel: P(-0.16, 0.93, 0.03), rHeel: P(0.16, 0.93, 0.03),
    ...armsDown('r', P(0.19, -0.06, -0.24)),
  };
  // 左臂前平伸（深蹲常见抱胸/前伸），避免被当成下垂
  spec.lElbow = P(-0.19, -0.10, -0.42);
  spec.lWrist = P(-0.16, -0.12, -0.58);
  POSES.push({ name: '深蹲', expect: 'squat', spec, velocity: -15 });
}

// 3. 髋铰链 / 硬拉（髋屈约 117°，膝接近伸直，躯干前倾约 49°）
{
  const spec = {
    nose: P(0, -0.30, -0.50),
    lEar: P(-0.09, -0.32, -0.46), rEar: P(0.09, -0.32, -0.46),
    lShoulder: P(-0.19, -0.16, -0.42), rShoulder: P(0.19, -0.16, -0.42),
    lHip: P(-0.15, 0.30, 0.06), rHip: P(0.15, 0.30, 0.06),
    lKnee: P(-0.16, 0.70, -0.06), rKnee: P(0.16, 0.70, -0.06),
    lAnkle: P(-0.16, 1.12, 0.02), rAnkle: P(0.16, 1.12, 0.02),
    lFoot: P(-0.16, 1.18, -0.12), rFoot: P(0.16, 1.18, -0.12),
    lHeel: P(-0.16, 1.17, 0.04), rHeel: P(0.16, 1.17, 0.04),
    ...armsDown('l', P(-0.19, -0.16, -0.42)),
    ...armsDown('r', P(0.19, -0.16, -0.42)),
  };
  POSES.push({ name: '髋铰链', expect: 'hip_hinge', spec, velocity: -12 });
}

// 4. 平板支撑（躯干水平、肘屈约 90°、双肘撑地）
{
  const spec = {
    nose: P(0, -0.16, -0.78),
    lEar: P(-0.09, -0.14, -0.74), rEar: P(0.09, -0.14, -0.74),
    lShoulder: P(-0.19, -0.02, -0.66), rShoulder: P(0.19, -0.02, -0.66),
    lHip: P(-0.14, 0, 0), rHip: P(0.14, 0, 0),
    lKnee: P(-0.15, 0.04, 0.42), rKnee: P(0.15, 0.04, 0.42),
    lAnkle: P(-0.16, 0.10, 0.82), rAnkle: P(0.16, 0.10, 0.82),
    lFoot: P(-0.16, 0.16, 0.90), rFoot: P(0.16, 0.16, 0.90),
    lHeel: P(-0.16, 0.14, 0.82), rHeel: P(0.16, 0.14, 0.82),
    // 肘撑地：肘在肩正下方，腕在肘前方
    lElbow: P(-0.19, 0.28, -0.62), rElbow: P(0.19, 0.28, -0.62),
    lWrist: P(-0.19, 0.30, -0.80), rWrist: P(0.19, 0.30, -0.80),
  };
  POSES.push({ name: '平板支撑', expect: 'plank', spec, velocity: 0 });
}

// 5. 俯卧撑（躯干水平、肘深屈、手在肩下方撑地）
{
  const spec = {
    nose: P(0, 0.06, -0.72),
    lEar: P(-0.09, 0.04, -0.68), rEar: P(0.09, 0.04, -0.68),
    lShoulder: P(-0.19, 0, -0.60), rShoulder: P(0.19, 0, -0.60),
    lHip: P(-0.14, 0, 0), rHip: P(0.14, 0, 0),
    lKnee: P(-0.15, 0.04, 0.40), rKnee: P(0.15, 0.04, 0.40),
    lAnkle: P(-0.16, 0.10, 0.80), rAnkle: P(0.16, 0.10, 0.80),
    lFoot: P(-0.16, 0.16, 0.88), rFoot: P(0.16, 0.16, 0.88),
    lHeel: P(-0.16, 0.14, 0.80), rHeel: P(0.16, 0.14, 0.80),
    // 俯卧撑底部：肘后上方、腕在肩下方
    lElbow: P(-0.30, 0.16, -0.46), rElbow: P(0.30, 0.16, -0.46),
    lWrist: P(-0.20, 0.34, -0.60), rWrist: P(0.20, 0.34, -0.60),
  };
  POSES.push({ name: '俯卧撑', expect: 'pushup', spec, velocity: -18 });
}

// 6. 过头推举（肩屈约 165°、躯干直立）
{
  const spec = {
    nose: P(0, -0.72, -0.06),
    lEar: P(-0.09, -0.70, 0), rEar: P(0.09, -0.70, 0),
    lShoulder: P(-0.19, -0.50, 0), rShoulder: P(0.19, -0.50, 0),
    lHip: P(-0.14, 0, 0), rHip: P(0.14, 0, 0),
    lKnee: P(-0.15, 0.43, -0.01), rKnee: P(0.15, 0.43, -0.01),
    lAnkle: P(-0.16, 0.86, 0.02), rAnkle: P(0.16, 0.86, 0.02),
    lFoot: P(-0.16, 0.94, -0.14), rFoot: P(0.16, 0.94, -0.14),
    lHeel: P(-0.16, 0.92, 0.04), rHeel: P(0.16, 0.92, 0.04),
    // 双臂上举过头
    lElbow: P(-0.22, -0.68, -0.02), rElbow: P(0.22, -0.68, -0.02),
    lWrist: P(-0.20, -0.86, -0.04), rWrist: P(0.20, -0.86, -0.04),
  };
  POSES.push({ name: '过头推举', expect: 'overhead_press', spec, velocity: 15 });
}

// 7. 划船（躯干前倾约 45°、膝接近伸直、肘屈约 110°）
{
  const spec = {
    nose: P(0, -0.34, -0.46),
    lEar: P(-0.09, -0.36, -0.42), rEar: P(0.09, -0.36, -0.42),
    lShoulder: P(-0.19, -0.20, -0.38), rShoulder: P(0.19, -0.20, -0.38),
    lHip: P(-0.15, 0.28, 0.08), rHip: P(0.15, 0.28, 0.08),
    lKnee: P(-0.16, 0.68, 0.02), rKnee: P(0.16, 0.68, 0.02),
    lAnkle: P(-0.16, 1.10, 0.02), rAnkle: P(0.16, 1.10, 0.02),
    lFoot: P(-0.16, 1.16, -0.12), rFoot: P(0.16, 1.16, -0.12),
    lHeel: P(-0.16, 1.15, 0.04), rHeel: P(0.16, 1.15, 0.04),
    // 拉至体侧：肘在肩后方
    lElbow: P(-0.22, -0.10, -0.16), rElbow: P(0.22, -0.10, -0.16),
    lWrist: P(-0.16, -0.04, -0.06), rWrist: P(0.16, -0.04, -0.06),
  };
  POSES.push({ name: '划船', expect: 'row', spec, velocity: -14 });
}

// ---------------------------------------------------------------- 跑断言
let pass = 0, fail = 0;
const fmtJ = (j) => Object.entries(j).map(([k, v]) => `${k}=${v == null ? '-' : v.toFixed(1)}`).join(' ');

function poseOf(name) {
  const p = POSES.find((x) => x.name === name);
  const lms = makeLandmarks(p.spec);
  return computeJoints(lms, lms).joints;
}

// 标定后的关节。真实流程里 classifyAction 吃到的永远是标定后的值（进实景先站
// 1.8 秒取基线），只有标定后「站立≈180 / 躯干≈0 / 踝≈0」成立，actions.json 里
// 按解剖学写的阈值才对得上。以前这些断言直接喂原始角，等于在测一条现实中不存在
// 的链路 —— 提踵这类新规则一进来就会把「站立」抢走。
const calRef = new JointCalibrator({ frames: 18 });
{
  const j0 = poseOf('站立');
  for (let i = 0; i < 18; i++) calRef.feed({ ...j0 }, 0.95);
}
const CAL = (j) => calRef.apply({ ...j });

for (const pose of POSES) {
  const lms = makeLandmarks(pose.spec);
  const { joints: rawJ, visibility, side } = computeJoints(lms, lms);
  const joints = CAL(rawJ);
  const picked = classifyAction(actions, joints, { velocity: pose.velocity ?? 0 });
  const ok = picked.id === pose.expect;
  if (ok) pass++; else fail++;

  console.log(`${ok ? '✓' : '✗'} ${pose.name.padEnd(6)} 期望 ${pose.expect.padEnd(15)} 实际 ${picked.id.padEnd(15)} (${picked.zh})  side=${side} vis=${visibility.toFixed(2)}`);
  if (!ok) console.log(`   关节: ${fmtJ(joints)}`);
}

console.log('');
console.log(`通过 ${pass} / ${pass + fail}`);

// ---------------------------------------------------------------- 语义断言
// 上面 7 条只验证「这个姿势会不会判成这个动作」。真正害人的是另外几件事：
// 站立走兜底、静止/动态互串、没关键点时返回站立、标定没生效。
console.log('\n语义断言：');


const say = (ok, label, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? '  ' + detail : ''}`);
  ok ? pass++ : fail++;
};

// 站立必须由「正向规则」命中，score 为 1，而不是没命中任何东西的兜底。
// 旧版 standing.detect 是空数组，永远只能当兜底、score 恒 0，
// 面板上「站立 / 未识别」把两种状态写成一个词，用户看不出到底识没识别。
{
  const j = CAL(poseOf('站立'));
  const d = classifyActionDetailed(actions, j, { velocity: 0 });
  say(d.action.id === 'standing' && !d.approx && d.score === 1,
    '站立由正向规则命中（非兜底）', `${d.action.zh} score=${d.score} approx=${d.approx}`);
}

// 没有任何可用关节时必须返回 unknown，而不是误报「站立」
{
  const empty = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 }));
  const { joints } = computeJoints(empty, empty);
  const d = classifyActionDetailed(actions, joints, { velocity: 0 });
  say(d.action.id === 'unknown', '关键点全缺 → 未识别', `实际 ${d.action.id}（${d.action.zh}）`);
}

// 移动 / 静止要能真正区分：同一套关键点，只改速度。
// 旧版速度恒为 0（依赖环），俯卧撑在实景里根本进不去。
{
  const j = CAL(poseOf('俯卧撑'));
  const moving = classifyActionDetailed(actions, j, { velocity: 25 });
  const still = classifyActionDetailed(actions, j, { velocity: 0 });
  say(moving.action.id === 'pushup', '俯卧撑姿势 + 有速度 → 俯卧撑', `实际 ${moving.action.id}`);
  // 静止时俯卧撑与平板在单帧姿势上无法区分，取更保守的静态动作才是对的
  say(still.action.id === 'plank', '俯卧撑姿势 + 静止 → 平板（无法区分时取静态）', `实际 ${still.action.id}`);
}
{
  const j = CAL(poseOf('平板支撑'));
  // 8 正好等于门限（> 8 才算在动），必须仍判平板
  const edge = classifyActionDetailed(actions, j, { velocity: 8 });
  const moving = classifyActionDetailed(actions, j, { velocity: 25 });
  say(edge.action.id === 'plank', '平板 + 速度 8（门限边界）→ 仍判平板', `实际 ${edge.action.id}`);
  say(moving.action.id === 'pushup', '平板 + 速度 25 → 判俯卧撑（确实在动）', `实际 ${moving.action.id}`);
}

// 站立基线标定：拿用户面板上的真实读数（膝 152 / 髋 157 / 肘 145 / 肩 25 /
// 躯干 10 / 踝 94）喂 18 帧，标定后站立必须归一化成 180 / 0。
{
  const cal = new JointCalibrator({ frames: 18 });
  const raw = {
    knee_flexion: 152, hip_flexion: 157, elbow_flexion: 145, shoulder_flexion: 25,
    trunk_inclination: 10, ankle_dorsiflexion: 94, knee_valgus: 0, neck_shoulder_gap: 50,
    shoulder_abduction: 12,
  };
  for (let i = 0; i < 18; i++) cal.feed({ ...raw }, 0.9);
  const j = cal.apply({ ...raw });
  say(cal.ready, '标定完成', cal.status);
  say(Math.abs(j.knee_flexion - 180) < 0.1, '膝 152° → 180°', `实际 ${j.knee_flexion.toFixed(1)}°`);
  say(Math.abs(j.hip_flexion - 180) < 0.1, '髋 157° → 180°', `实际 ${j.hip_flexion.toFixed(1)}°`);
  say(Math.abs(j.trunk_inclination) < 0.1, '躯干 10° → 0°', `实际 ${j.trunk_inclination.toFixed(1)}°`);
  say(Math.abs(j.ankle_dorsiflexion) < 0.1, '踝 94° → 0°', `实际 ${j.ankle_dorsiflexion.toFixed(1)}°`);

  // 标定后的「站立」必须被识别成站立，而不是因为阈值是按原始角写的就全灭
  const d = classifyActionDetailed(actions, j, { velocity: 0 });
  say(d.action.id === 'standing', '标定后站立仍判站立', `实际 ${d.action.id}（${d.action.zh}）`);

  // 蹲着进实景会被合理性闸门拦掉，否则基线会被拉成「一直深蹲」
  const cal2 = new JointCalibrator({ frames: 6 });
  for (let i = 0; i < 6; i++) cal2.feed({ ...raw, knee_flexion: 95, hip_flexion: 100 }, 0.9);
  say(!cal2.ready && cal2.retries > 0, '蹲着进实景 → 基线判无效并重来', `retries=${cal2.retries}`);
}

// ---------------------------------------------------------------- 动作库扩容
//
// 直接喂关节值，不走关键点。理由：扩到 15 条之后每个动作都造一套关键点会写
// 上千行合成数据，而真正要守住的不变量只有两条 ——「这条规则能被它自己的姿势
// 命中」和「不会被别的动作抢走」。关节值是这两条的充分输入。
//
// 注意语义（标定后）：膝/髋/肘 伸直≈180；躯干竖直≈0；踝自然站立≈0；
// 肩屈 手臂下垂≈0、过头≈180；肩外展 贴身≈0、侧平举≈90、过头≈180。
console.log('\n动作库（15 条）识别：');
const BASE = {
  knee_flexion: 178, hip_flexion: 178, elbow_flexion: 175, shoulder_flexion: 20,
  trunk_inclination: 3, ankle_dorsiflexion: 0, shoulder_abduction: 15,
  knee_valgus: 0, neck_shoulder_gap: 50,
};
const CASES = [
  ['站立', 'standing', {}, 0],
  // 深蹲必然伴随踝背屈（20~30°），少了这一条会与卷腹撞车
  ['深蹲底', 'squat', { knee_flexion: 95, hip_flexion: 105, trunk_inclination: 42, ankle_dorsiflexion: 26 }, 0],
  ['髋铰链', 'hip_hinge', { hip_flexion: 100, knee_flexion: 160, trunk_inclination: 65, elbow_flexion: 178 }, 0],
  ['平板支撑', 'plank', { trunk_inclination: 78, elbow_flexion: 92, hip_flexion: 172, shoulder_abduction: 12 }, 0],
  ['俯卧撑', 'pushup', { trunk_inclination: 80, elbow_flexion: 85, hip_flexion: 172, shoulder_flexion: 60 }, 20],
  // 过头推举手臂是举起来的：外展必须一起给，否则「站立」的四条条件全中反而更优先
  ['过头推举', 'overhead_press', { shoulder_flexion: 168, shoulder_abduction: 165, trunk_inclination: 5, elbow_flexion: 60 }, 20],
  ['划船', 'row', { trunk_inclination: 55, elbow_flexion: 70, hip_flexion: 120, knee_flexion: 168 }, 20],
  ['弓步蹲', 'lunge', { knee_flexion: 100, hip_flexion: 130, trunk_inclination: 16, ankle_dorsiflexion: -26 }, 0],
  ['侧平举', 'lateral_raise', { shoulder_abduction: 92, elbow_flexion: 170, trunk_inclination: 6 }, 15],
  ['弯举', 'biceps_curl', { elbow_flexion: 70, shoulder_abduction: 18, shoulder_flexion: 22, trunk_inclination: 4 }, 12],
  ['提踵', 'calf_raise', { ankle_dorsiflexion: 22, knee_flexion: 176, hip_flexion: 176, trunk_inclination: 2 }, 8],
  ['臀桥', 'glute_bridge', { trunk_inclination: 86, knee_flexion: 92, hip_flexion: 112, elbow_flexion: 168 }, 8],
  ['卷腹', 'crunch', { trunk_inclination: 42, knee_flexion: 95, ankle_dorsiflexion: 2 }, 6],
  ['开合跳', 'jumping_jack', { shoulder_abduction: 150, knee_flexion: 172, trunk_inclination: 6 }, 40],
  ['高抬腿', 'high_knee', { hip_flexion: 92, knee_flexion: 105, trunk_inclination: 8 }, 40],
];
for (const [name, expect, over, vel] of CASES) {
  const j = { ...BASE, ...over };
  const d = classifyActionDetailed(actions, j, { velocity: vel });
  say(d.action.id === expect, `${name} → ${expect}`, `实际 ${d.action.id}（${d.action.zh}）conf=${d.score.toFixed(2)}`);
}

// 站立 + 外展 80°（侧平举中段）：standing 的 <=100 会把整段侧平举吃掉。
// 这是扩容里唯一一处改到旧规则的地方，必须锁死。
{
  const j = { ...BASE, shoulder_abduction: 80 };
  const d = classifyActionDetailed(actions, j, { velocity: 0 });
  say(d.action.id !== 'standing', '站立 + 外展 80° → 不再判站立', `实际 ${d.action.id}`);
}
// 高抬腿在数值上是深蹲的子集（两者都是 3 条条件），靠 priority 才能压过
{
  const j = { ...BASE, hip_flexion: 95, knee_flexion: 115, trunk_inclination: 10 };
  const d = classifyActionDetailed(actions, j, { velocity: 35 });
  say(d.action.id === 'high_knee', '高抬腿不被深蹲抢走（priority）', `实际 ${d.action.id}`);
}
// dynamic 动作靠「惩罚」而不是「硬门控」：静止时让位给同样全中的静态动作。
// 这条守的是规则引擎的设计取舍 —— 旧版用门控，结果俯卧撑在实景里永远进不去。
{
  const j = { ...BASE, hip_flexion: 95, knee_flexion: 115, trunk_inclination: 10 };
  const still = classifyActionDetailed(actions, j, { velocity: 0 });
  const moving = classifyActionDetailed(actions, j, { velocity: 35 });
  say(still.action.id === 'squat', '高抬腿姿势 + 静止 → 让位给深蹲', `实际 ${still.action.id}`);
  say(moving.action.id === 'high_knee', '高抬腿姿势 + 在动 → 高抬腿', `实际 ${moving.action.id}`);
}
// 肩屈不再被标定夹成常数：手臂下垂 25° 必须原样保留
{
  const cal = new JointCalibrator({ frames: 18 });
  const raw = {
    knee_flexion: 152, hip_flexion: 157, elbow_flexion: 145, shoulder_flexion: 25,
    trunk_inclination: 10, ankle_dorsiflexion: 94, knee_valgus: 0, neck_shoulder_gap: 50,
    shoulder_abduction: 12,
  };
  for (let i = 0; i < 18; i++) cal.feed({ ...raw }, 0.9);
  const j = cal.apply({ ...raw });
  say(Math.abs(j.shoulder_flexion - 25) < 0.1, '肩屈不参与标定（25° 原样保留）', `实际 ${j.shoulder_flexion.toFixed(1)}°`);
  const up = cal.apply({ ...raw, shoulder_flexion: 170 });
  say(up.shoulder_flexion > 160, '肩屈过头不改写', `实际 ${up.shoulder_flexion.toFixed(1)}°`);
}

// 复合动作：提踵 + 弯举同时命中 → 发力肌群合并（小腿 + 肱二头肌都进原动肌），
// 而不是只认排名第一的那个动作。这是本轮「发力肌群识别整体优化」的核心。
{
  const j = { ...BASE, ankle_dorsiflexion: 22, elbow_flexion: 70, shoulder_abduction: 18, shoulder_flexion: 22 };
  const d = classifyActionDetailed(actions, j, { velocity: 8 });
  const roles = mergeRoles(d.candidates, { ankle_dorsiflexion: 0, elbow_flexion: 0 });
  const prime = roles.prime || [];
  const hasCalf = prime.some((id) => id.includes('gastrocnemius') || id.includes('soleus'));
  const hasBiceps = prime.some((id) => id.includes('biceps_brachii') || id.includes('brachialis'));
  say(hasCalf && hasBiceps, '复合动作（提踵+弯举）→ 小腿与肱二头肌同时进原动肌', `prime=${prime.join(',')}`);
}
// 复合动作的合并优先级：同一块肌肉在不同动作里角色冲突时取更高优先级
{
  const j = { ...BASE, ankle_dorsiflexion: 22, elbow_flexion: 70, shoulder_abduction: 18, shoulder_flexion: 22 };
  const d = classifyActionDetailed(actions, j, { velocity: 8 });
  const roles = mergeRoles(d.candidates, { ankle_dorsiflexion: 0, elbow_flexion: 0 });
  // 腹横肌在弯举/提踵里都是 fixator，应稳定落在 fixator，不会跑到 prime
  say((roles.fixator || []).includes('muscle.transversus_abdominis'), '复合动作固定肌稳定（腹横肌仍为 fixator）', `fixator=${(roles.fixator || []).join(',')}`);
}

console.log(`\n合计 ${pass} 通过 / ${fail} 失败`);

// 单独把躯干角打出来，这是 B1 的核心指标
console.log('\n躯干角检查（0=直立，90=水平；负=后仰）:');
for (const pose of POSES) {
  const lms = makeLandmarks(pose.spec);
  const { joints } = computeJoints(lms, lms);
  const v = joints.trunk_inclination;
  console.log(`  ${pose.name.padEnd(6)} trunk_inclination = ${v == null ? '(未定义)' : v.toFixed(1)}`);
}

process.exit(fail ? 1 : 0);
