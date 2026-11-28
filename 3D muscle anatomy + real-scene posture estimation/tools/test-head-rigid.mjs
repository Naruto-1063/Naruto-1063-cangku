/**
 * test-head-rigid.mjs — 头部两个老问题的回归。
 *
 * 一、网格刚性：头部结构必须全部单骨 head。上一版阈值卡 1450，漏掉口唇颏
 *     26 件（2 万顶点），它们 head/neck 各 50%，头一转就被撕开。
 * 二、朝向稳定：侧身时头顶不能被鼻点的横向分量拽歪。判据是「headDir 与竖直的
 *     夹角」在 yaw 0/45/90 下必须一致（都等于 rest 的 18.9°），且 headDir
 *     必须落在身体矢状面内（与左右轴的点积 ≈ 0）。
 *
 *   node tools/test-head-rigid.mjs
 */
import fs from 'node:fs';
import * as THREE from 'three';
import { deriveJoints } from '../product/js/skeleton-derive.js';

let pass = 0, fail = 0;
const check = (name, ok, info = '') => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✖ ${name}  ${info}`); }
};

// ---------------------------------------------------------------- 一、刚性
console.log('\n[1] 头部网格刚性（y > 1420 的结构全部单骨 head）');
{
  const meta = JSON.parse(fs.readFileSync('product/data/atlas.json', 'utf8'));
  const sk = JSON.parse(fs.readFileSync('product/data/skeleton.json', 'utf8'));
  const ids = sk.bones.map((b) => b.id);
  const S = new Uint8Array(fs.readFileSync('product/data/skin.bin'));

  let total = 0, ok = 0;
  const mixed = [];
  const wrong = [];
  for (const p of meta.parts) {
    if (!p.centroid || p.centroid[1] <= 1420 || Math.abs(p.centroid[0]) >= 130) continue;
    if (/椎/.test(p.zh || '')) continue;
    total++;
    const bones = new Set();
    for (let i = 0; i < p.vCount; i++) {
      const o = (p.vOffset + i) * 4;
      bones.add(S[o]);
      if (S[o + 3] > 0 && S[o + 1] !== S[o]) bones.add(-1);
    }
    if (bones.size === 1 && bones.has(4)) ok++;
    else if (bones.size === 1) wrong.push(`${p.zh}→${ids[[...bones][0]]}`);
    else mixed.push(p.zh);
  }
  console.log(`    头面结构 ${total} 件`);
  check('全部单骨 head', ok === total, `混合 ${mixed.length}（${mixed.slice(0, 4).join('、')}）非 head ${wrong.slice(0, 4).join('、')}`);
}

// ---------------------------------------------------------------- 二、朝向
console.log('\n[2] 头部朝向：侧身不歪头（headDir 与竖直夹角恒定）');
{
  /** 造一组直立的人体关节，整体绕 y 轴转 yawDeg */
  function baseAt(yawDeg) {
    const t = (yawDeg * Math.PI) / 180;
    const rot = (x, y, z) => new THREE.Vector3(
      x * Math.cos(t) + z * Math.sin(t),
      y,
      -x * Math.sin(t) + z * Math.cos(t),
    );
    return {
      shoulderL: rot(-200, 1500, 0),
      shoulderR: rot(200, 1500, 0),
      hipL: rot(-100, 1000, 0),
      hipR: rot(100, 1000, 0),
      // neckUp = (0,1628,0)，鼻点在颈上 90、前 100
      nose: rot(0, 1718, 100),
    };
  }

  const up = new THREE.Vector3(0, 1, 0);
  const rows = [];
  for (const yaw of [0, 45, 90]) {
    const out = deriveJoints(baseAt(yaw));
    const dir = out.headTop.clone().sub(out.neckUp).normalize();
    const tilt = (Math.acos(Math.min(1, dir.dot(up))) * 180) / Math.PI;
    // 身体左右轴 = 肩线去掉沿躯干分量
    const t = (yaw * Math.PI) / 180;
    const right = new THREE.Vector3(Math.cos(t), 0, -Math.sin(t));
    const inSagittal = Math.abs(dir.dot(right));
    rows.push({ yaw, tilt, inSagittal, dir });
    console.log(`    yaw ${String(yaw).padStart(2)}° → 头顶偏离竖直 ${tilt.toFixed(1)}° · 矢状面外分量 ${inSagittal.toFixed(3)}`);
  }

  const tilts = rows.map((r) => r.tilt);
  const spread = Math.max(...tilts) - Math.min(...tilts);
  check('三个 yaw 的头顶倾角一致（差 < 1°）', spread < 1.0, `实测 ${tilts.map((v) => v.toFixed(1)).join(' / ')}`);
  check('倾角等于 rest 的 18.9°（±1.5°）', Math.abs(tilts[0] - 18.9) < 1.5, tilts[0].toFixed(1));
  check('headDir 落在矢状面内（|右侧分量| < 0.02）',
    rows.every((r) => r.inSagittal < 0.02),
    rows.map((r) => r.inSagittal.toFixed(3)).join('/'));
}

// ---------------------------------------------------------------- 三、低头/仰头
console.log('\n[3] 点头仍然有效（鼻点前移 → 头前倾）');
{
  const mk = (noseZ, noseY) => ({
    shoulderL: new THREE.Vector3(-200, 1500, 0),
    shoulderR: new THREE.Vector3(200, 1500, 0),
    hipL: new THREE.Vector3(-100, 1000, 0),
    hipR: new THREE.Vector3(100, 1000, 0),
    nose: new THREE.Vector3(0, noseY, noseZ),
  });
  const up = new THREE.Vector3(0, 1, 0);
  const tiltOf = (base) => {
    const out = deriveJoints(base);
    const dir = out.headTop.clone().sub(out.neckUp).normalize();
    return (Math.acos(Math.min(1, dir.dot(up))) * 180) / Math.PI;
  };
  const neutral = tiltOf(mk(100, 1718));
  const lookDown = tiltOf(mk(160, 1700));   // 鼻子更低更前
  const lookUp = tiltOf(mk(40, 1740));      // 鼻子更高
  console.log(`    平视 ${neutral.toFixed(1)}° · 低头 ${lookDown.toFixed(1)}° · 仰头 ${lookUp.toFixed(1)}°`);
  check('低头时头顶更前倾', lookDown > neutral + 3, `${lookDown.toFixed(1)} vs ${neutral.toFixed(1)}`);
  check('仰头时头顶更靠后', lookUp < neutral - 3, `${lookUp.toFixed(1)} vs ${neutral.toFixed(1)}`);
}

console.log(`\n${fail === 0 ? '全部通过' : fail + ' 项失败'}  (${pass} 通过 / ${fail} 失败)`);
process.exit(fail === 0 ? 0 : 1);
