/**
 * test-roles.mjs — 实景「发力肌群」链路回归。
 *
 * 用户反馈「实景推断时动作的发力肌群识别不到」。这条链路有四段，任何一段断了
 * 都会表现成「没有高亮」：
 *   1. computeJoints        关键点 → 关节角
 *   2. classifyActionDetailed 关节角 → 动作（含俯卧撑/平板的区分）
 *   3. mergeRoles           候选动作 → 角色表（state.roles 的来源）
 *   4. atlas.parts          角色 id → 是否有网格可上色
 *
 * 这里用构造的 MediaPipe world landmarks 把四段串起来跑，谁断了就报谁。
 *
 *   node tools/test-roles.mjs
 */
import fs from 'node:fs';
import { computeJoints, classifyActionDetailed, mergeRoles, pickPhase } from '../product/js/rules.js';

const actions = JSON.parse(fs.readFileSync('product/data/actions.json', 'utf8')).actions;
const atlas = JSON.parse(fs.readFileSync('product/data/atlas.json', 'utf8'));

let pass = 0, fail = 0;
const check = (name, ok, info = '') => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✖ ${name}  ${info}`); }
};

/** 造一组 33 点的 world landmarks。y 向下，z 向前为负。 */
function landmarks(spec) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const put = (i, x, y, z) => { lm[i] = { x, y, z, visibility: 1 }; };
  const { shoulderY = 0, elbowZ = 0, elbowY = 0.1, hipZ = 0.8, kneeZ = 1.3, ankleZ = 1.8, armSpread = 0.2 } = spec;
  // 肩：左右对称（x 为左右，±0.2）
  put(11, -0.2, shoulderY, 0);
  put(12, 0.2, shoulderY, 0);
  // 肘 / 腕
  put(13, -armSpread, shoulderY + elbowY, elbowZ);
  put(14, armSpread, shoulderY + elbowY, elbowZ);
  put(15, -armSpread, shoulderY + elbowY + 0.15, elbowZ - 0.15);
  put(16, armSpread, shoulderY + elbowY + 0.15, elbowZ - 0.15);
  // 髋 / 膝 / 踝
  put(23, -0.18, shoulderY + 0.2, hipZ);
  put(24, 0.18, shoulderY + 0.2, hipZ);
  put(25, -0.18, shoulderY + 0.25, kneeZ);
  put(26, 0.18, shoulderY + 0.25, kneeZ);
  put(27, -0.18, shoulderY + 0.3, ankleZ);
  put(28, 0.18, shoulderY + 0.3, ankleZ);
  put(29, -0.18, shoulderY + 0.3, ankleZ + 0.05);
  put(30, 0.18, shoulderY + 0.3, ankleZ + 0.05);
  put(31, -0.18, shoulderY + 0.3, ankleZ + 0.15);
  put(32, 0.18, shoulderY + 0.3, ankleZ + 0.15);
  // 鼻 / 耳（头部朝向用）
  put(0, 0, shoulderY - 0.1, -0.18);
  put(7, -0.08, shoulderY - 0.08, -0.05);
  put(8, 0.08, shoulderY - 0.08, -0.05);
  return lm;
}

const meshById = new Map();
for (const p of atlas.parts) {
  if (!p.muscle) continue;
  meshById.set(p.muscle, (meshById.get(p.muscle) || 0) + 1);
}

// ---------------------------------------------------------------- 俯卧撑
console.log('\n[1] 俯卧撑（身体水平、肘屈 100° 左右、向心推起）');
{
  const lm = landmarks({ shoulderY: 0, elbowY: 0.1, elbowZ: 0, hipZ: 0.8 });
  const { joints, visibility } = computeJoints(lm, lm, null);
  console.log(`    关节：躯干 ${joints.trunk_inclination?.toFixed(0)}° 肘屈 ${joints.elbow_flexion?.toFixed(0)}° 肩屈 ${joints.shoulder_flexion?.toFixed(0)}°`);
  check('躯干接近水平（≥60°）', joints.trunk_inclination >= 60, joints.trunk_inclination);
  check('肘屈 > 60°', joints.elbow_flexion > 60, joints.elbow_flexion);
  check('肩屈 ≤ 95°', joints.shoulder_flexion <= 95, joints.shoulder_flexion);

  // moving=true（向心推起）→ static 的平板应被 mismatch 压到后面
  const detail = classifyActionDetailed(actions, joints, { velocity: 30 });
  const ids = (detail.candidates || []).map((c) => c.id);
  console.log(`    命中候选：${ids.join(',') || '（无）'}`);
  check('动作判为 pushup', detail.action?.id === 'pushup', detail.action?.id);

  const roles = mergeRoles(detail.candidates, { elbow_flexion: 30 });
  const total = roles.prime.length + roles.synergist.length + roles.antagonist.length;
  console.log(`    原动 ${roles.prime.length} / 协同 ${roles.synergist.length} / 拮抗 ${roles.antagonist.length}`);
  check('至少 2 个原动肌', roles.prime.length >= 2, roles.prime.length);
  check('胸大肌在原动肌里', roles.prime.includes('muscle.pectoralis_major'));
  check('肱三头肌在原动肌里', roles.prime.includes('muscle.triceps_brachii'));

  const noMesh = [...roles.prime, ...roles.synergist, ...roles.antagonist]
    .filter((id) => !meshById.has(id));
  check('角色 id 全部有网格', noMesh.length === 0, noMesh.join(','));

  const phase = pickPhase(actions.find((a) => a.id === 'pushup'), 30);
  check('相位为向心', phase.id === 'concentric', phase.id);
}

// ---------------------------------------------------------------- 深蹲
console.log('\n[2] 深蹲（膝屈 100°、躯干前倾 40°、向心起身）');
{
  // 深蹲：肩在髋上方（y 更小），膝在髋前下方，踝在膝下
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const put = (i, x, y, z) => { lm[i] = { x, y, z, visibility: 1 }; };
  put(11, -0.2, 0, 0.15); put(12, 0.2, 0, 0.15);          // 肩（略前）
  put(13, -0.22, 0.3, 0.12); put(14, 0.22, 0.3, 0.12);    // 肘
  put(15, -0.22, 0.55, 0.2); put(16, 0.22, 0.55, 0.2);    // 腕
  put(23, -0.18, 0.45, 0); put(24, 0.18, 0.45, 0);        // 髋
  put(25, -0.18, 0.95, 0.25); put(26, 0.18, 0.95, 0.25);  // 膝（前伸）
  put(27, -0.18, 1.35, 0); put(28, 0.18, 1.35, 0);        // 踝
  put(29, -0.18, 1.4, -0.05); put(30, 0.18, 1.4, -0.05);
  put(31, -0.18, 1.4, 0.1); put(32, 0.18, 1.4, 0.1);
  put(0, 0, -0.1, 0.25); put(7, -0.08, -0.08, 0.05); put(8, 0.08, -0.08, 0.05);

  const { joints } = computeJoints(lm, lm, null);
  console.log(`    关节：膝屈 ${joints.knee_flexion?.toFixed(0)}° 髋屈 ${joints.hip_flexion?.toFixed(0)}° 躯干 ${joints.trunk_inclination?.toFixed(0)}°`);
  const detail = classifyActionDetailed(actions, joints, { velocity: 25 });
  const ids = (detail.candidates || []).map((c) => c.id);
  console.log(`    命中候选：${ids.join(',') || '（无）'}`);
  const roles = mergeRoles(detail.candidates, { knee_flexion: 25 });
  check('深蹲/弓步被命中', ids.includes('squat') || ids.includes('lunge'), ids.join(','));
  check('股四头肌在角色表里', roles.prime.some((id) => id.includes('vastus') || id.includes('rectus_femoris')),
    roles.prime.join(','));
}

// ---------------------------------------------------------------- 全库一致性
console.log('\n[3] 动作规则里的每个 id 都能落到网格');
{
  const used = new Set();
  for (const act of actions) {
    for (const ph of Object.values(act.roles || {})) {
      for (const arr of Object.values(ph)) for (const id of arr) used.add(id);
    }
  }
  const missing = [...used].filter((id) => !meshById.has(id));
  check(`${used.size} 个 id 全部有网格`, missing.length === 0, missing.join(','));
}

console.log(`\n${fail === 0 ? '全部通过' : fail + ' 项失败'}  (${pass} 通过 / ${fail} 失败)`);
process.exit(fail === 0 ? 0 : 1);
