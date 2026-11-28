// 派生关节计算 —— 骨架构建（离线）与姿态驱动（运行时）共用的唯一真相
//
// 为什么必须共用：MediaPipe 只直接给出 肩/肘/腕/髋/膝/踝/趾 这些点，
// 躯干中线和锁骨、指尖、头顶都得自己推。如果离线建骨架用解剖学位置、
// 运行时用另一套近似公式，两边对不上，静止时模型就会自己变形。
import * as THREE from 'three';

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

/** 所有可调比例集中在这里，两边共用 */
export const DERIVE = {
  spineLowT: 0.08,   // 腰椎下段：髋→肩 的 8%
  spineMidT: 0.40,   // 胸腰交界：髋→肩 的 40%
  neckLen: 128,      // 肩中点 → 颈椎上端
  headLen: 207,      // 颈 → 头顶（含颅骨）
  headUpMix: 0.6,    // 头顶方向 = 朝脸方向与竖直方向的混合比
  clavT: 0.30,       // 胸骨端 → 肩关节 的 30%
  handLen: 100,      // 腕 → 指尖
  noseUp: 90,        // 无鼻点时，颈上方 90mm
  noseFwd: 100,      // 颈前方 100mm
};

/**
 * @param {object} base 基础关节，值是 Vector3：
 *   shoulderL/R, elbowL/R, wristL/R, hipL/R, kneeL/R, ankleL/R, toeL/R，nose 可选
 * @returns {object} 补全全部关节（含 base 原样展开）
 */
export function deriveJoints(base) {
  const hipCenter = base.hipL.clone().add(base.hipR).multiplyScalar(0.5);
  const chestUp = base.shoulderL.clone().add(base.shoulderR).multiplyScalar(0.5);

  const up = chestUp.clone().sub(hipCenter);
  const upLen = up.length() || 1;
  const upDir = up.clone().divideScalar(upLen);

  const neckUp = chestUp.clone().addScaledVector(upDir, DERIVE.neckLen);

  const nose = base.nose
    ? base.nose.clone()
    : neckUp.clone().add(new THREE.Vector3(0, DERIVE.noseUp, DERIVE.noseFwd));

  // 头顶方向：把「朝脸方向」先投影到**身体矢状面**，再与躯干轴混合。
  //
  // 旧版直接 normalize(face) 再与「世界竖直」插值 0.4:0.6，保留了鼻点的横向分量：
  // 正对镜头时这个分量朝前（正好复现 rest 的前倾 18.9°），侧身时它变成侧向，
  // 头顶轴被 40% 权重横向拽倒 —— 实测身体 yaw 90° 时头顶偏离竖直 25.7°、
  // 面部只转 9.3%、还附带 16.8° 上仰。这就是「侧身时头部扭曲」的来源。
  //
  // 投影到矢状面后，faceSag 与 rest 轴共面，setFromUnitVectors 的短弧旋转轴
  // 退化成左右轴 → 纯俯仰，不会歪头。头部朝向仍随身体转（前向跟着走）。
  const face = nose.clone().sub(neckUp);
  let headDir;
  {
    let fwdDir = null;
    if (base.shoulderL && base.shoulderR) {
      const shLine = base.shoulderR.clone().sub(base.shoulderL);
      // 只保留垂直于躯干轴的分量，避免躯干倾斜把「左右轴」带歪
      const rightRaw = shLine.sub(upDir.clone().multiplyScalar(shLine.dot(upDir)));
      if (rightRaw.lengthSq() > 1e-8) {
        const rightDir = rightRaw.normalize();
        fwdDir = new THREE.Vector3().crossVectors(rightDir, upDir).normalize();
        // 叉积方向取决于左右肩输入顺序与镜像，统一到「与鼻点同侧」
        if (fwdDir.dot(face) < 0) fwdDir.negate();
      }
    }
    if (fwdDir) {
      const fF = face.dot(fwdDir);
      const fU = face.dot(upDir);
      const faceSag = fwdDir.clone().multiplyScalar(fF).add(upDir.clone().multiplyScalar(fU));
      headDir = faceSag.lengthSq() > 1e-6
        ? faceSag.normalize().lerp(upDir, DERIVE.headUpMix).normalize()
        : upDir.clone();
    } else {
      // 没有肩线（离线建骨架的极端输入）：退回旧行为，保证静止姿势不变
      headDir = face.lengthSq() > 1e-8
        ? face.normalize().lerp(new THREE.Vector3(0, 1, 0), DERIVE.headUpMix).normalize()
        : upDir.clone();
    }
  }
  const headTop = neckUp.clone().addScaledVector(headDir, DERIVE.headLen);

  const out = {
    ...base,
    nose,
    hipCenter,
    chestUp,
    neckUp,
    headTop,
    spineLow: hipCenter.clone().lerp(chestUp, DERIVE.spineLowT),
    spineMid: hipCenter.clone().lerp(chestUp, DERIVE.spineMidT),
  };

  for (const S of ['L', 'R']) {
    const sh = base[`shoulder${S}`];
    const el = base[`elbow${S}`];
    const wr = base[`wrist${S}`];
    if (sh) out[`clav${S}`] = chestUp.clone().lerp(sh, DERIVE.clavT);
    if (wr) {
      if (el) {
        const d = wr.clone().sub(el);
        out[`handTip${S}`] = d.lengthSq() > 1e-8
          ? wr.clone().addScaledVector(d.normalize(), DERIVE.handLen)
          : wr.clone();
      } else {
        out[`handTip${S}`] = wr.clone();
      }
    }
  }
  return out;
}

export { V };
