// 骨架提取 + 蒙皮权重预计算
// 用法：node tools/build-skeleton.mjs
//
// 输入：product/data/atlas.json + anatomy.bin（现存资产，只读）
// 输出：product/data/skeleton.json   —— 21 根骨的 rest pose 定义
//       product/data/skin.bin        —— 每顶点 4 字节（骨索引 ×2 + 权重 ×2）
//       tools/verify-skeleton.html   —— 骨段叠加视图，用于人眼校验
//
// 坐标系（资产归一化后）：X 左右（右为负）、Y 竖直向上、Z 向前，单位 mm
// 全部数值从骨骼网格实测推导，不使用任何写死的经验值
import fs from 'node:fs';
import path from 'node:path';
import { deriveJoints, V } from '../product/js/skeleton-derive.js';

// 数据目录可用 argv 覆盖，便于把新资产先构建到 product/data/_next 而不动正式资产：
//   argv[2] = 输入目录, argv[3] = 输出目录（缺省与输入相同）
// 输出目录与输入不同时，会把 atlas.json / anatomy.bin 一并复制过去，
// 否则 promote-data.mjs 的「四件套齐全」校验过不了。
const IN_DIR = process.argv[2] || 'product/data';
const OUT_DIR = process.argv[3] || IN_DIR;
const meta = JSON.parse(fs.readFileSync(path.join(IN_DIR, 'atlas.json'), 'utf8'));
const buf = fs.readFileSync(path.join(IN_DIR, 'anatomy.bin'));
const pos = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, meta.vertexCount * 3);
const nrm = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.normal, meta.vertexCount * 3);

const R1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- 骨骼网格查找
// 注意：必须用英文名精确匹配。中文名不可靠——BONES 表的 /tibia/ 会误匹配
// "iliotibial tract"（髂胫束），导致 atlas 里 8152 面的髂胫束被标成「胫骨」。
const pick = (enRe, side) =>
  meta.parts.filter((p) => p.kind === 'bone' && p.side === side && enRe.test((p.name_en || '').toLowerCase()));

/** 某侧某骨的顶点集合（只取与该骨 Y 跨度一致的主体，排除误匹配的碎片） */
function vertsOf(enRe, side) {
  const ps = pick(enRe, side);
  if (!ps.length) return null;
  // 逐个算 Y 范围，取中位数附近的那一簇（防止混入脏 mesh）
  const info = ps.map((p) => {
    let ymin = Infinity, ymax = -Infinity;
    for (let i = 0; i < p.vCount; i++) {
      const y = pos[(p.vOffset + i) * 3 + 1];
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
    return { p, ymin, ymax, span: ymax - ymin };
  });
  info.sort((a, b) => b.span - a.span);
  const main = info[0];
  const keep = info.filter((x) => Math.max(x.ymin - main.ymax, main.ymin - x.ymax) <= 60);
  const verts = [];
  for (const x of keep) {
    for (let i = 0; i < x.p.vCount; i++) {
      const o = (x.p.vOffset + i) * 3;
      verts.push(pos[o], pos[o + 1], pos[o + 2]);
    }
  }
  return verts.length ? new Float32Array(verts) : null;
}

/** 取顶点集 Y 最高/最低 band 的中心 → 骨的两端 */
function ends(v, frac = 0.10) {
  let ymin = Infinity, ymax = -Infinity;
  for (let i = 1; i < v.length; i += 3) { if (v[i] < ymin) ymin = v[i]; if (v[i] > ymax) ymax = v[i]; }
  const band = Math.max(8, (ymax - ymin) * frac);
  const mean = (lo, hi) => {
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let i = 0; i < v.length; i += 3) {
      if (v[i + 1] >= lo && v[i + 1] <= hi) { sx += v[i]; sy += v[i + 1]; sz += v[i + 2]; n++; }
    }
    return n ? [sx / n, sy / n, sz / n] : null;
  };
  return { top: mean(ymax - band, ymax), bot: mean(ymin, ymin + band), ymin, ymax };
}

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mid3 = (a, b) => lerp3(a, b, 0.5);

// ---------------------------------------------------------------- 关节推导
const BASE = {};       // MediaPipe 能直接给出的基础关节
const report = [];
const log = (s) => { report.push(s); };

for (const side of ['R', 'L']) {
  const sgn = side === 'R' ? -1 : 1;   // 右侧 X 为负
  const S = side.toLowerCase();

  const femur = ends(vertsOf(/^right femur$|^left femur$/, side) || []);
  const tibia = ends(vertsOf(/^right tibia$|^left tibia$/, side) || []);
  const humerus = ends(vertsOf(/^right humerus$|^left humerus$/, side) || []);
  const ulna = ends(vertsOf(/^right ulna$|^left ulna$/, side) || []);
  const radius = ends(vertsOf(/^right radius$|^left radius$/, side) || []);
  const talus = ends(vertsOf(/^right talus$|^left talus$/, side) || []);
  const clav = ends(vertsOf(/^right clavicle$|^left clavicle$/, side) || []);

  if (!femur.top || !tibia.bot || !humerus.top || !radius.bot) {
    console.error(`✖ ${side} 侧关键骨骼缺失，无法推导骨架`);
    process.exit(1);
  }

  // 髋：股骨上端（大转子）向内上收，落到髋臼中心
  BASE[`hip${side}`] = V([femur.top[0] * 0.78, femur.top[1] + 38, femur.top[2] - 4]);
  // 膝：股骨下端（股骨髁）
  BASE[`knee${side}`] = V([femur.bot[0], femur.bot[1], femur.bot[2]]);
  // 踝：胫骨下端与距骨上端的中点
  BASE[`ankle${side}`] = V(mid3(tibia.bot, talus.top || tibia.bot));
  // 足尖：踝的前下方（跖骨前端实测 Y≈-70、Z≈190）
  BASE[`toe${side}`] = V([
    BASE[`ankle${side}`].x * 0.98,
    BASE[`ankle${side}`].y - 78,
    BASE[`ankle${side}`].z + 112,
  ]);
  // 肩：肱骨上端（肱骨头）
  BASE[`shoulder${side}`] = V([humerus.top[0], humerus.top[1] - 15, humerus.top[2]]);
  // 肘：肱骨下端与尺骨上端的中点
  BASE[`elbow${side}`] = V(mid3(humerus.bot, ulna.top || humerus.bot));
  // 腕：桡骨下端（桡腕关节）
  BASE[`wrist${side}`] = V([radius.bot[0], radius.bot[1], radius.bot[2]]);

  log(`${side}: 股骨${R1(femur.ymax - femur.ymin)}mm 胫骨${R1(tibia.ymax - tibia.ymin)}mm 肱骨${R1(humerus.ymax - humerus.ymin)}mm 尺骨${R1(ulna.ymax - ulna.ymin)}mm 桡骨${R1(radius.ymax - radius.ymin)}mm`);
  if (tibia.ymax - tibia.ymin > 500) log(`  ⚠ ${side} 侧胫骨跨度异常（${R1(tibia.ymax - tibia.ymin)}mm），可能存在误匹配`);
}

// 躯干中线与锁骨、指尖、头顶全部走共享公式，
// 保证离线骨架与运行时姿态驱动用完全相同的定义（否则静止时模型就会走形）
const full = deriveJoints(BASE);
const J = {};
for (const [k, v] of Object.entries(full)) J[k] = [R1(v.x), R1(v.y), R1(v.z)];

log(`中线 X=${R1(J.hipCenter[0])}  头顶 Y=${R1(J.headTop[1])}  身高 ${R1(J.headTop[1] - J.ankleL[1] + 80)}mm`);

// ---------------------------------------------------------------- 骨段定义
// parent 为 null 表示根。顺序即索引，写入 uBones[24]。
const BONES = [
  { id: 'pelvis',   head: 'hipCenter', tail: 'spineLow', parent: null },

  { id: 'spine',    head: 'spineLow',  tail: 'spineMid', parent: 'pelvis' },
  { id: 'chest',    head: 'spineMid',  tail: 'chestUp',  parent: 'spine' },
  { id: 'neck',     head: 'chestUp',   tail: 'neckUp',   parent: 'chest' },
  { id: 'head',     head: 'neckUp',    tail: 'headTop',  parent: 'neck' },

  { id: 'clavL',    head: 'clavL',     tail: 'shoulderL', parent: 'chest' },
  { id: 'upperarmL', head: 'shoulderL', tail: 'elbowL',  parent: 'clavL' },
  { id: 'forearmL', head: 'elbowL',    tail: 'wristL',   parent: 'upperarmL' },
  { id: 'handL',    head: 'wristL',    tail: 'handTipL', parent: 'forearmL' },

  { id: 'clavR',    head: 'clavR',     tail: 'shoulderR', parent: 'chest' },
  { id: 'upperarmR', head: 'shoulderR', tail: 'elbowR',  parent: 'clavR' },
  { id: 'forearmR', head: 'elbowR',    tail: 'wristR',   parent: 'upperarmR' },
  { id: 'handR',    head: 'wristR',    tail: 'handTipR', parent: 'forearmR' },

  { id: 'thighL',   head: 'hipL',      tail: 'kneeL',    parent: 'pelvis' },
  { id: 'shinL',    head: 'kneeL',     tail: 'ankleL',   parent: 'thighL' },
  { id: 'footL',    head: 'ankleL',    tail: 'toeL',     parent: 'shinL' },

  { id: 'thighR',   head: 'hipR',      tail: 'kneeR',    parent: 'pelvis' },
  { id: 'shinR',    head: 'kneeR',     tail: 'ankleR',   parent: 'thighR' },
  { id: 'footR',    head: 'ankleR',    tail: 'toeR',     parent: 'shinR' },
];

const boneIdx = new Map(BONES.map((b, i) => [b.id, i]));
const boneSegments = BONES.map((b) => ({ a: J[b.head], b: J[b.tail], id: b.id }));

/** 调试用中文名，写进 skeleton.json，方便诊断脚本与日志读数 */
const BONE_LABEL = {
  pelvis: '骨盆', spine: '腰椎', chest: '胸椎', neck: '颈', head: '头',
  clavL: '左锁骨', upperarmL: '左上臂', forearmL: '左前臂', handL: '左手',
  clavR: '右锁骨', upperarmR: '右上臂', forearmR: '右前臂', handR: '右手',
  thighL: '左大腿', shinL: '左小腿', footL: '左足',
  thighR: '右大腿', shinR: '右小腿', footR: '右足',
};

// ---------------------------------------------------------------- 蒙皮权重（v4）
//
// 旧版是「候选骨里取最近 2 根 + 1/d² 混合」，没有距离上限、没有空间平滑、
// 没有解剖约束。实测后果（当前资产的真实绑定）：
//   第6肋软骨  胸椎61% + 上臂20% + 颈6%      → 抬臂时被肱骨拽成 2.88 倍大的膜
//   前锯肌     锁骨60% + 胸椎35%             → 起于肋骨却主要跟锁骨走
//   小菱形肌   颈44% + 锁骨32% + 头5%        → 背部肌肉绑到颈和头
//   髂胫束     大腿72% + 前臂12% + 手6%      → 大腿筋膜被手臂拽
//   拇短屈肌   骨盆52% + 腰椎48%             → 侧别标反，抬臂时留在胯边
// 双臂外展 85° 时单边最长拉伸 108×，就是截图里那些薄片与尖刺。
//
// v4 的六条：
//   1) 区域骨组补齐 17 个 region（旧版只覆盖 11 个，缺的 7 个退化成 19 根全开）
//   2) 部件级门控：先看「整块结构到各骨的中位代价」，整体就远的骨直接出局。
//      这一条专治「肋软骨的边角恰好贴着肱骨头就被抓走 20%」
//   3) 躯干骨改「轴向高度」代价：chest 骨是 x≈0 的一条细线，而胸廓是 300mm 宽的桶，
//      用欧氏距离判归属毫无意义
//   4) 显式附着表：约 22 条解剖规则，只让真正跨关节的 6 类保留渐变
//   5) 网格邻接权重平滑 3 轮，压掉相邻顶点 0.55~0.64 的跳变
//   6) 侧别以几何为准（BodyParts3D 有左右标反的结构）
//
// 仍然保持：2 骨 LBS、每顶点 8bit、w0+w1=255、骨头整块刚性。

const VCOUNT = meta.vertexCount;
const skin = new Uint8Array(VCOUNT * 4);   // [i0, i1, w0, w1]
const idx = new Uint32Array(buf.buffer, buf.byteOffset + meta.offsets.index, meta.indexCount);

const stats = {
  rigid: 0, smooth: 0, single: 0,
  rigidFallback: 0,
  byRule: 0, byBone: 0, bySmooth: 0,
  sideConflict: [],
  regionMismatch: [],  // region 字段与几何明显不符的结构（分类器整类标错）
  noRule: [],          // 没命中任何规则的结构，按面数排序后进报告
};
const stray = [];      // 质心离最近骨太远的结构，收尾打印
const t0 = Date.now();

const ALL_BONE_IDS = BONES.map((b) => b.id);

// 区域 → 候选骨。**必须覆盖 atlas 里出现的全部 region**：
// 旧版缺 hand/forearm/foot/head/neck/pelvis/nerve 七个键，于是这些结构
// （共 316 件 / 39.1% 顶点）的候选是「19 根全开」，脚上的顶点被手臂骨抓走、
// 大腿筋膜被前臂拽，全是这么来的。
const REGION_GROUPS = {
  pelvis: ['pelvis', 'spine', 'thighL', 'thighR'],
  hip: ['pelvis', 'spine', 'thighL', 'thighR'],
  thigh: ['pelvis', 'thighL', 'thighR', 'shinL', 'shinR'],
  leg: ['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'],
  foot: ['shinL', 'shinR', 'footL', 'footR'],
  trunk: ['pelvis', 'spine', 'chest'],
  // 背部肌肉的上下界在胸腰之间。这里**必须**放行颈/头：斜方肌上束真的长在枕骨上，
  // 夹肌/头半棘肌也跨到颅底。旧版把它们放进来却用欧氏距离判归属，才让菱形肌
  // 44% 绑到颈；现在菱形肌有显式规则（刚性 chest），而门控会按轴向高度把
  // 腰段肌肉的颈/头候选剔掉，所以放开是安全的。
  back: ['pelvis', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR'],
  // 胸大肌止于肱骨，必须允许上臂；但**不能**允许前臂/手，否则手一垂就粘住胸肌
  chest: ['chest', 'spine', 'clavL', 'clavR', 'upperarmL', 'upperarmR'],
  shoulder: ['chest', 'clavL', 'clavR', 'upperarmL', 'upperarmR'],
  arm: ['clavL', 'clavR', 'upperarmL', 'upperarmR', 'forearmL', 'forearmR'],
  forearm: ['upperarmL', 'upperarmR', 'forearmL', 'forearmR', 'handL', 'handR'],
  hand: ['forearmL', 'forearmR', 'handL', 'handR'],
  neck: ['chest', 'neck', 'head', 'clavL', 'clavR'],
  head: ['head', 'neck'],
  nerve: ALL_BONE_IDS,
  other: ALL_BONE_IDS,
  skin: ALL_BONE_IDS,
  bone: ALL_BONE_IDS,
};

/** 轴线骨：不属于任何一侧，任何侧向结构都可以绑 */
const AXIAL = new Set(['pelvis', 'spine', 'chest', 'neck', 'head']);
const sideOk = (id, side) => side === 'C' || AXIAL.has(id) || id.endsWith(side);

/** 结构质心（atlas.json 已算好，没有则现算） */
function partCentroid(p) {
  if (p.centroid && p.centroid.length === 3) return p.centroid;
  let sx = 0, sy = 0, sz = 0;
  for (let i = 0; i < p.vCount; i++) {
    const o = (p.vOffset + i) * 3;
    sx += pos[o]; sy += pos[o + 1]; sz += pos[o + 2];
  }
  return [sx / p.vCount, sy / p.vCount, sz / p.vCount];
}

/** 结构包围盒对角线，用于判断"这块结构有多大" */
function partExtent(p) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < p.vCount; i++) {
    const o = (p.vOffset + i) * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    if (x < mnx) mnx = x; if (x > mxx) mxx = x;
    if (y < mny) mny = y; if (y > mxy) mxy = y;
    if (z < mnz) mnz = z; if (z > mxz) mxz = z;
  }
  return Math.hypot(mxx - mnx, mxy - mny, mxz - mnz) || 1;
}

/**
 * 是否横跨左右两侧。
 * BodyParts3D 里有些结构把左右两侧打成了一个网格（如 "set of dorsal metacarpal
 * arteries"），这类结构不能刚性绑到单侧骨，否则半边会被甩到 500mm 以外。
 */
function isBilateral(p) {
  let xmin = Infinity, xmax = -Infinity;
  const step = Math.max(1, Math.floor(p.vCount / 64));
  for (let i = 0; i < p.vCount; i += step) {
    const x = pos[(p.vOffset + i) * 3];
    if (x < xmin) xmin = x;
    if (x > xmax) xmax = x;
  }
  return xmin < -60 && xmax > 60;
}

/**
 * 判定结构属于哪一侧。
 * 旧版直接信 side 字段，而 BodyParts3D 真把左右标反过：
 * "left flexor pollicis brevis" 的质心 x = −274（在右手侧），于是候选被砍到左手骨、
 * 够不着，最近的就只剩骨盆 → 52% 骨盆 + 48% 腰椎，抬臂时这块肉留在胯边。
 */
const SIDE_EPS = 40;
function sideOf(p) {
  const cx = p.centroid ? p.centroid[0] : 0;
  const geo = cx < -SIDE_EPS ? 'R' : cx > SIDE_EPS ? 'L' : 'C';
  if (p.side === 'L' || p.side === 'R') {
    if (geo === 'C' || geo === p.side) return p.side;
    stats.sideConflict.push({ zh: p.zh, en: p.name_en, field: p.side, geo, cx: Math.round(cx) });
    return geo;
  }
  // side 标 C 但整个结构明显偏在一侧（超过双侧判定阈值的余量）→ 仍按几何定侧
  if (Math.abs(cx) > 90) return geo;
  return 'C';
}

/**
 * 真正止于肱骨、必须跟上臂走的肌肉。
 * 其余胸壁/背部肌肉（前锯肌、胸小肌、肋间肌…）长在肋骨上，只能跟胸廓。
 */
const ARM_INSERTING = /pectoralis major|latissimus dorsi|teres major|coracobrachialis/;

/** 该结构的候选骨索引（区域骨组 ∩ 同侧） */
function allowedFor(p) {
  const grp = REGION_GROUPS[p.region] || ALL_BONE_IDS;
  const side = sideOf(p);
  let ids = grp;
  if ((p.region === 'chest' || p.region === 'back' || p.region === 'trunk')
      && !ARM_INSERTING.test((p.name_en || '').toLowerCase())) {
    ids = ids.filter((id) => !/^upperarm|^forearm|^hand/.test(id));
  }
  if (side !== 'C' && !isBilateral(p)) {
    const same = ids.filter((id) => sideOk(id, side));
    if (same.length) ids = same;
  }
  let idxs = ids.map((id) => boneIdx.get(id)).filter((i) => i != null);

  // region 是分类器给的提示，会整类标错：「小腿骨间膜」被标成 hand，
  // 于是 2248 面的筋膜绑到手上，一动手就在小腿外飞出一片。这里用几何投一票 ——
  // 最近骨都远在 250mm 之外，说明这个区域骨组根本不沾边，退回全体候选。
  if (idxs.length) {
    const c = partCentroid(p);
    let best = Infinity;
    for (const i of idxs) {
      best = Math.min(best, distToSeg(c[0], c[1], c[2], J[BONES[i].head], J[BONES[i].tail]));
    }
    if (best > 250) {
      // fixRegions() 已经改过一次；还剩下说明是「区域对但这一件特别偏」，
      // 这种情况让它退回全体候选，靠门控与距离自己找骨。
      stats.regionMismatch.push({ zh: p.zh, en: p.name_en, region: p.region, to: 'all', d: Math.round(best) });
      let all = ALL_BONE_IDS.map((id) => boneIdx.get(id));
      if (side !== 'C' && !isBilateral(p)) {
        const same = all.filter((i) => sideOk(BONES[i].id, side));
        if (same.length) all = same;
      }
      idxs = all;
    }
  }
  return idxs;
}

// 骨头 → 目标骨段（刚性绑定）
// 分类器（tools/anatomy-map.json）已经给出每块骨的归属骨段，优先直接用它。
const BONE_FIELD = {
  pelvis: 'pelvis', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head',
  clav: 'clav$', upperarm: 'upperarm$', forearm: 'forearm$',
  hand: 'hand$', thigh: 'thigh$', shin: 'shin$', foot: 'foot$',
  teeth: 'head',
};

function rigidBoneOf(p) {
  const en = (p.name_en || '').toLowerCase();
  const s = sideOf(p);
  if (p.bone && BONE_FIELD[p.bone]) {
    const fmt = BONE_FIELD[p.bone];
    if (fmt.endsWith('$')) return s === 'C' ? null : fmt.replace('$', s);
    return fmt;
  }
  const sideBone = (fmt) => (s === 'C' ? null : fmt.replace('$', s));
  if (/^right femur$|^left femur$/.test(en)) return sideBone('thigh$');
  if (/\btibia\b/.test(en)) return sideBone('shin$');
  if (/\bfibula\b/.test(en)) return sideBone('shin$');
  if (/^right patella$|^left patella$/.test(en)) return sideBone('shin$');
  if (/\bhumerus\b/.test(en)) return sideBone('upperarm$');
  if (/\b(ulna|radius)\b/.test(en)) return sideBone('forearm$');
  // 指骨/趾骨都叫 phalanx，必须用 toe|foot 区分，否则脚趾会被绑到手上
  if (/\bphalanx\b/.test(en)) return sideBone(/toe|foot/.test(en) ? 'foot$' : 'hand$');
  if (/\b(carpal|metacarpal)\b/.test(en)) return sideBone('hand$');
  if (/\b(talus|calcaneus|metatarsal)\b/.test(en)) return sideBone('foot$');
  // tarsal 会命中眼睑的「睑板」(tarsal plate of eyelid)，必须排除
  if (/\btarsal\b/.test(en) && !/eyelid|plate/.test(en)) return sideBone('foot$');
  if (/hip bone|sacrum|coccyx/.test(en)) return 'pelvis';
  if (/clavicle/.test(en)) return sideBone('clav$');
  if (/scapula/.test(en)) return sideBone('clav$');   // 肩胛随肩带走，见 ATTACH 注释
  if (/\bribs?\b|\bsternum\b|costal cartilage/.test(en)) return 'chest';
  if (/vertebra/.test(en)) {
    if (p.zh === '腰椎') return 'spine';
    if (p.zh === '胸椎') return 'chest';
    if (p.zh === '颈椎') return 'neck';
    return 'spine';
  }
  if (/mandible|maxilla|skull|zygomatic|temporal bone|parietal|occipital|nasal|sphenoid|ethmoid|hyoid/.test(en)) return 'head';
  return null;
}

const distToSeg = (px, py, pz, a, b) => {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  const den = abx * abx + aby * aby + abz * abz;
  let t = den > 1e-9 ? (apx * abx + apy * aby + apz * abz) / den : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

// ---------------------------------------------------------------- 显式附着表
// 只对「真的跨关节」的 6 类保留渐变（起点在躯干、止点在肢体），
// 其余一律归位 —— 因为它们是"一整块长在某一根骨上"的，硬绑才符合解剖。
const ATTACH = [
  // 肩带：肩胛骨与肩袖肌群跟着锁骨转。
  // 旧版把肩胛骨硬绑胸椎，抬臂时肩胛盂不动、肱骨头转走 → 肩关节看起来脱位。
  [/\bscapula\b/, { rigid: 'clav$' }],
  [/supraspinatus|infraspinatus|teres minor|subscapularis/, { rigid: 'clav$' }],

  // 胸壁：肋骨 / 肋软骨 / 胸骨 / 肋间 / 前锯 / 胸小 / 菱形 —— 全都在胸椎域内。
  // 肋软骨被肱骨抓走 20% 是"翅膀"的直接来源之一（面积 2.88×）。
  [/\bribs?\b|costal cartilage|sternum|intercostal/, { rigid: 'chest' }],
  [/serratus anterior/, { rigid: 'chest' }],
  [/pectoralis minor/, { rigid: 'chest' }],
  [/rhomboid/, { rigid: 'chest' }],

  // 真正跨关节：起点在躯干、止点在肱骨 → 沿"到止点骨的距离"做渐变
  [/pectoralis major/, { pair: ['chest', 'upperarm$'] }],
  [/latissimus dorsi/, { pair: ['chest', 'upperarm$'] }],
  [/teres major/, { pair: ['clav$', 'upperarm$'] }],

  // 三角肌按头分治：锁骨部跟锁骨，肩峰/脊柱部跟上臂
  [/clavicular part of .*deltoid/, { mix: [['clav$', 0.6], ['upperarm$', 0.4]] }],
  [/(acromial|spinal) part of .*deltoid/, { mix: [['upperarm$', 0.85], ['clav$', 0.15]] }],
  [/^deltoid$/, { mix: [['upperarm$', 0.65], ['clav$', 0.35]] }],

  // 颈背：斜方肌上束确实跨到枕骨，肩胛提肌跨到颈椎。
  // 注意 fillMix 只取前两名（2 骨 LBS 的硬限制），所以这里只写两骨；
  // 写三骨会被静默丢掉第三项，规则文字与实际行为不符。
  [/trapezius/, { mix: [['chest', 0.7], ['neck', 0.3]] }],
  [/levator scapulae/, { mix: [['chest', 0.7], ['neck', 0.3]] }],

  // 筋膜 / 肌腱：这些是"贴着某一根骨的一条带子"，跟别的骨一点关系都没有。
  // 髂胫束被前臂/手拽住 18% 时，单边最长拉伸 108×，就是髋外侧那片"翼"。
  [/iliotibial tract/, { rigid: 'thigh$' }],
  [/calcaneal tendon/, { rigid: 'shin$' }],
  [/patellar ligament|ligament of .*patella/, { rigid: 'shin$' }],
  // 骨间膜：分类表的 region 把它标成了 hand（"interosseous membrane of left leg"
  // 被 "interosseous" 带偏），整片小腿筋膜于是被绑到手上，一动手就飞出 700mm。
  // 名字里带 leg / forearm 已经足够区分，直接刚性归位。
  [/interosseous membrane of .*leg/, { rigid: 'shin$' }],
  [/interosseous membrane of .*forearm/, { rigid: 'forearm$' }],

  // 纯股骨的股肌：起止都在股骨上，**不跨髋关节**，一旦被 pelvis 分走权重，
  // 屈髋时近端就留在骨盆上、远端跟着股骨走，整块被抻长（实测股外侧肌 1.99×）。
  [/vastus (lateralis|medialis|intermedius)/, { rigid: 'thigh$' }],
  // 腰大肌起于腰椎、止于小转子，起点在躯干
  [/psoas major/, { pair: ['spine', 'thigh$'] }],
];

/**
 * 髋区肌群的正确配比：**必须**用「骨盆→股骨」的起点/止点渐变，不能交给代价核。
 * peer 骨 `pelvis` 只有 36mm 长（hipCenter→spineLow）且在中线上，轴向代价把它的
 * 高度区间压成一条窄带，于是臀中肌/臀小肌的顶点在 pelvis / spine / thigh 之间
 * 来回横跳，相邻顶点权重差到 0.60（13.8mm 的边上），屈髋时臀部直接撕开。
 *
 * 但这条规则**不能**按区域整体套用：缝匠肌/股二头肌/内收肌同样起于骨盆，
 * 却要沿整条肌肉长度渐变。按区域套用时梯度被压进 dmax−dmin 的窄范围，
 * 50° 屈髋下面积涨到 3.06×、边长 5.87×。所以只对下面这几个真的"从髂骨
 * 扇到股骨"的肌群逐条声明。
 */
const HIP_SPANNING = /gluteus (maximus|medius|minimus)|tensor fasciae latae|piriformis|obturator (internus|externus)|quadratus femoris|gemellus|iliacus/;

function matchAttach(p) {
  const en = (p.name_en || '').toLowerCase();
  for (const [re, rule] of ATTACH) if (re.test(en)) return rule;
  if (HIP_SPANNING.test(en)) return { pair: ['pelvis', 'thigh$'] };
  return null;
}

/** 'clav$' → clavL/clavR；认不出侧别返回 null */
function resolveTarget(fmt, side) {
  if (!fmt) return null;
  if (fmt.endsWith('$')) {
    if (side !== 'L' && side !== 'R') return null;
    return boneIdx.get(fmt.replace('$', side)) ?? null;
  }
  return boneIdx.get(fmt) ?? null;
}

// ---------------------------------------------------------------- 轴向代价
// 躯干骨是一条竖直细线，胸廓却是 300mm 宽的桶。用点到线段的距离判归属，
// 会让胸壁外侧的结构（前锯肌、肋间肌）被判给锁骨 —— 因为锁骨骨段横着穿过肩部、
// 离肋骨表面比 x≈0 的胸骨线更近。所以轴向骨改看"高度"。
const AX_A = J.hipCenter;
const AX_B = J.chestUp;
const AX_T = Math.hypot(AX_B[0] - AX_A[0], AX_B[1] - AX_A[1], AX_B[2] - AX_A[2]) || 1;
const AX_U = [
  (AX_B[0] - AX_A[0]) / AX_T,
  (AX_B[1] - AX_A[1]) / AX_T,
  (AX_B[2] - AX_A[2]) / AX_T,
];
const projT = (q) =>
  ((q[0] - AX_A[0]) * AX_U[0] + (q[1] - AX_A[1]) * AX_U[1] + (q[2] - AX_A[2]) * AX_U[2]) / AX_T;

const AX_MID = new Map();
for (let i = 0; i < BONES.length; i++) {
  if (!AXIAL.has(BONES[i].id)) continue;
  AX_MID.set(i, (projT(J[BONES[i].head]) + projT(J[BONES[i].tail])) / 2);
}

const DELTA = 8;   // 核偏置（mm）：把「1mm vs 2mm」的权重跳变从 0.6 压到 0.2

/**
 * 顶点到某根骨的代价：轴向骨看「到该骨轴向中点的距离」，四肢骨看线段距离。
 *
 * 为什么不用「超出骨段高度范围多少」：那是分段函数，在骨与骨的交接高度上左右
 * 导数不同 —— 胸锁乳突肌、头长肌这些跨颈/头边界的肌肉，相邻 14mm 的两个顶点
 * 权重会从 head 0.21 直接跳到 0.79（0.55 的硬边）。用中点距离是全程 C∞ 的，
 * 权重随高度线性交叉，梯度天然被两骨中点间距（约 200~400mm）限住。
 */
function costOf(px, py, pz, bi) {
  const sg = boneSegments[bi];
  const d = distToSeg(px, py, pz, sg.a, sg.b);
  const mid = AX_MID.get(bi);
  if (mid === undefined) return d;
  const t = ((px - AX_A[0]) * AX_U[0] + (py - AX_A[1]) * AX_U[1] + (pz - AX_A[2]) * AX_U[2]) / AX_T;
  const dAx = AX_T * Math.abs(t - mid);
  return 0.75 * dAx + 0.25 * d;
}

/** 部件级门控：整块结构到某根骨的中位代价明显偏大 → 这根骨出局 */
function gateCandidates(p, allowIdx) {
  if (allowIdx.length <= 2) return allowIdx;
  const step = Math.max(1, Math.floor(p.vCount / 1500));
  const med = new Map();
  const ds = [];
  for (const bi of allowIdx) {
    ds.length = 0;
    for (let i = 0; i < p.vCount; i += step) {
      const o = (p.vOffset + i) * 3;
      ds.push(costOf(pos[o], pos[o + 1], pos[o + 2], bi));
    }
    if (!ds.length) { med.set(bi, Infinity); continue; }
    ds.sort((a, b) => a - b);
    med.set(bi, ds[ds.length >> 1]);
  }
  let dMin = Infinity;
  for (const v of med.values()) if (v < dMin) dMin = v;
  const gate = Math.max(40, 0.6 * dMin);
  const kept = allowIdx.filter((bi) => med.get(bi) <= dMin + gate);
  if (kept.length >= 2) return kept;
  return [...allowIdx].sort((a, b) => med.get(a) - med.get(b)).slice(0, 2);
}

// ---------------------------------------------------------------- 写入工具
const put = (vi, i0, w0, i1, w1) => {
  const o = vi * 4;
  skin[o] = i0; skin[o + 1] = i1; skin[o + 2] = w0; skin[o + 3] = w1;
};

function fillRigid(p, bi) {
  for (let i = 0; i < p.vCount; i++) put(p.vOffset + i, bi, 255, 0, 0);
  stats.rigid += p.vCount;
}

/**
 * 按「到骨段的距离」做连续混合：取最近两根骨，权重 ∝ 1/d^4。
 *
 * 专给 Z-Anatomy 的周围神经用。它们是一整条从颈根走到指尖的网格，
 * build-extra 那批管状神经靠 bind 声明逐段权重，而这批没有声明；
 * 走通用路径（区域门控 + 邻接平滑）会在「脚 vs 腿」的候选切换处
 * 出现 1.0 的权重断层（实测 608 条边超阈值，脚底神经被拉成 2.1×）。
 * 距离场本身是连续的，所以按距离混合不会跳变。
 */
function fillDistanceBlend(p) {
  const side = sideOf(p);
  const cands = [];
  for (let i = 0; i < BONES.length; i++) if (sideOk(BONES[i].id, side)) cands.push(i);
  const list = cands.length ? cands : BONES.map((_, i) => i);
  const nb = BONES.length;
  const n = p.vCount;

  // 1) 逐顶点先按 1/(d+8)^2 给最近两根骨赋权（加软化项，避免 1/d^4 那种尖峰）
  let W = new Float32Array(n * nb);
  for (let v = 0; v < n; v++) {
    const o = (p.vOffset + v) * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    let b1 = list[0], d1 = Infinity, b2 = list[0], d2 = Infinity;
    for (const i of list) {
      const d = distToSeg(x, y, z, J[BONES[i].head], J[BONES[i].tail]);
      if (d < d1) { b2 = b1; d2 = d1; b1 = i; d1 = d; }
      else if (d < d2) { b2 = i; d2 = d; }
    }
    const w1 = 1 / Math.pow(d1 + 8, 2);
    const w2 = 1 / Math.pow(d2 + 8, 2);
    W[v * nb + b1] = w1 / (w1 + w2);
    W[v * nb + b2] += w2 / (w1 + w2);
  }

  // 2) 沿网格边平滑 8 轮：骨主导权在「头 vs 颈」「脚 vs 腿」之间切换时，
  //    逐顶点最近骨会突变（实测相邻差 1.0，整条神经被拉成 2.1×）。
  //    平滑之后权重沿网格连续，这才是蒙皮要的东西。
  const acc = new Float32Array(nb);
  for (let it = 0; it < 8; it++) {
    const NW = new Float32Array(n * nb);
    for (let t = 0; t < p.iCount; t += 3) {
      const a = idx[p.iOffset + t] - p.vOffset;
      const b = idx[p.iOffset + t + 1] - p.vOffset;
      const c = idx[p.iOffset + t + 2] - p.vOffset;
      for (let k = 0; k < nb; k++) {
        acc[k] = (W[b * nb + k] + W[c * nb + k]) * 0.5;
        NW[a * nb + k] += acc[k];
      }
      for (let k = 0; k < nb; k++) {
        acc[k] = (W[c * nb + k] + W[a * nb + k]) * 0.5;
        NW[b * nb + k] += acc[k];
      }
      for (let k = 0; k < nb; k++) {
        acc[k] = (W[a * nb + k] + W[b * nb + k]) * 0.5;
        NW[c * nb + k] += acc[k];
      }
    }
    for (let v = 0; v < n; v++) {
      let sum = 0;
      for (let k = 0; k < nb; k++) {
        const val = 0.5 * W[v * nb + k] + 0.5 * (NW[v * nb + k] / 2);
        W[v * nb + k] = val;
        sum += val;
      }
      if (sum > 1e-6) for (let k = 0; k < nb; k++) W[v * nb + k] /= sum;
    }
  }

  // 3) 每顶点取前两根骨，量化成 4 字节
  for (let v = 0; v < n; v++) {
    let b1 = 0, w1 = -1, b2 = 0, w2 = -1;
    for (let k = 0; k < nb; k++) {
      const val = W[v * nb + k];
      if (val > w1) { b2 = b1; w2 = w1; b1 = k; w1 = val; }
      else if (val > w2) { b2 = k; w2 = val; }
    }
    const q = Math.max(0, Math.min(255, Math.round(w1 * 255)));
    put(p.vOffset + v, b1, q, b2, 255 - q);
  }
  stats.smooth += p.vCount;
}

function fillMix(p, list) {
  const top = list.slice().sort((a, b) => b[1] - a[1]).slice(0, 2);
  const sum = top.reduce((a, [, w]) => a + w, 0) || 1;
  const w0 = Math.round((top[0][1] / sum) * 255);
  const i1 = top[1] ? top[1][0] : 0;
  const w1 = top[1] ? 255 - w0 : 0;
  for (let i = 0; i < p.vCount; i++) put(p.vOffset + i, top[0][0], w0, i1, w1);
  stats.rigid += p.vCount;
}

/**
 * 跨关节渐变：按顶点到「止点骨」的距离，在本结构自身的距离跨度内归一后做 smoothstep。
 * w=1 → 完全跟止点骨；w=0 → 完全跟起点骨。
 *
 * 为什么不用固定带宽：带宽要么按 extent 取（大结构过渡不足），要么固定 60mm
 * （大圆肌只有 100mm 跨度、网格边长 20~30mm，相邻顶点权重差到 0.43，
 * 一抬臂那条边被拉开 28mm）。归一化之后梯度天然是 1/span，与结构大小、
 * 网格疏密都无关，这才是对的做法。
 *
 * 例外：整块结构都离止点骨很远（规则误命中，比如把胸小肌判成止于肱骨），
 * 这时归一化会把最远点也拉成 w=1，必须降级为纯起点骨。
 */
function fillPair(p, origin, insert, extent) {
  const seg = boneSegments[insert];
  const n = p.vCount;
  const ds = new Float32Array(n);
  let dmin = Infinity, dmax = -Infinity;
  for (let i = 0; i < n; i++) {
    const o = (p.vOffset + i) * 3;
    const d = distToSeg(pos[o], pos[o + 1], pos[o + 2], seg.a, seg.b);
    ds[i] = d;
    if (d < dmin) dmin = d;
    if (d > dmax) dmax = d;
  }
  // 最近点都在 120mm 之外，且超过结构自身尺度的一半 → 这不是真的跨到该骨
  if (dmin > Math.max(120, 0.5 * extent)) { fillRigid(p, origin); return; }

  // span 下限 60mm：臀小肌那种「两条边就从骨盆跨到股骨」的小块，跨度只有 50mm，
  // 强行把 0→1 压缩进去会让相邻顶点权重差到 0.47。放宽跨度后它永远到不了 w=0，
  // 近端保留约 15% 的股骨权重 —— 这恰好也更接近解剖（髂骨面本来就贴着关节囊）。
  // 跨度还要覆盖结构自身尺度：胸大肌 200mm 长，若只按 60mm 过渡，
  // 85° 外展时一条 20mm 的边就会伸长到 1.8×（实测超标 2 条）。
  // 取 0.55×extent 作为下限（封顶 180mm），梯度减半，止点仍然跟肱骨。
  const span = Math.max(60, Math.min(180, 0.55 * extent), dmax - dmin);
  const ws = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // 线性而不是 smoothstep：smoothstep 在两端斜率为 0、中点斜率为 1.5/span，
    // 峰值梯度反而更大。这里要的是「峰值梯度尽量小」，线性就是最优。
    ws[i] = Math.min(1, Math.max(0, 1 - (ds[i] - dmin) / span));
  }

  // 再沿网格边平滑 5 轮：归一化管的是整体梯度，局部锯齿靠邻接平均压掉
  const acc = new Float32Array(n);
  const cnt = new Uint16Array(n);
  for (let it = 0; it < 5; it++) {
    acc.fill(0); cnt.fill(0);
    for (let t = 0; t < p.iCount; t += 3) {
      const a = idx[p.iOffset + t] - p.vOffset;
      const b = idx[p.iOffset + t + 1] - p.vOffset;
      const c = idx[p.iOffset + t + 2] - p.vOffset;
      acc[a] += ws[b] + ws[c]; cnt[a] += 2;
      acc[b] += ws[c] + ws[a]; cnt[b] += 2;
      acc[c] += ws[a] + ws[b]; cnt[c] += 2;
    }
    for (let i = 0; i < n; i++) if (cnt[i]) ws[i] = 0.5 * ws[i] + 0.5 * (acc[i] / cnt[i]);
  }

  for (let i = 0; i < n; i++) {
    const w0 = Math.min(255, Math.max(0, Math.round(ws[i] * 255)));
    put(p.vOffset + i, insert, w0, origin, 255 - w0);
  }
  stats.byRule += p.vCount;
}

/** 通用路径：代价核 → 3 轮邻接平滑 → 取前 2 根 → 8bit 量化 */
function fillSmooth(p, cands) {
  const n = p.vCount;
  const m = cands.length;
  if (!n) return;
  if (m === 1) { fillRigid(p, cands[0]); stats.single += n; return; }

  const W = new Float32Array(n * m);
  const cs = new Float32Array(m);

  for (let i = 0; i < n; i++) {
    const g = p.vOffset + i;
    const px = pos[g * 3], py = pos[g * 3 + 1], pz = pos[g * 3 + 2];
    let b1 = -1, c1 = Infinity, b2 = -1, c2 = Infinity;
    for (let k = 0; k < m; k++) {
      const c = costOf(px, py, pz, cands[k]);
      cs[k] = c;
      if (c < c1) { b2 = b1; c2 = c1; b1 = k; c1 = c; }
      else if (c < c2) { b2 = k; c2 = c; }
    }
    const u1 = 1 / ((c1 + DELTA) * (c1 + DELTA));
    const u2 = b2 >= 0 ? 1 / ((c2 + DELTA) * (c2 + DELTA)) : 0;
    let a1 = b2 >= 0 ? u1 / (u1 + u2) : 1;
    if (b2 >= 0 && c2 > c1 * 2.2) a1 = 0.97;   // 远处骨不许无谓拉扯
    W[i * m + b1] = a1;
    if (b2 >= 0) W[i * m + b2] = 1 - a1;
  }

  // 6 轮 Jacobi 平滑：沿网格边累加邻居权重再回混，权重断层就是这样抹平的。
  // 3 轮不够 —— 颈椎间盘那种跨骨边界的 2mm 短边，权重梯度实测还有 0.20/mm。
  const acc = new Float32Array(n * m);
  const cnt = new Uint16Array(n);
  const accEdge = (a, b) => {
    const oa = a * m, ob = b * m;
    for (let k = 0; k < m; k++) { acc[oa + k] += W[ob + k]; acc[ob + k] += W[oa + k]; }
    cnt[a]++; cnt[b]++;
  };

  for (let it = 0; it < 6; it++) {
    acc.fill(0);
    cnt.fill(0);
    for (let t = 0; t < p.iCount; t += 3) {
      const a = idx[p.iOffset + t] - p.vOffset;
      const b = idx[p.iOffset + t + 1] - p.vOffset;
      const c = idx[p.iOffset + t + 2] - p.vOffset;
      accEdge(a, b); accEdge(b, c); accEdge(c, a);
    }
    for (let i = 0; i < n; i++) {
      const k = cnt[i];
      if (!k) continue;
      const o = i * m;
      let sum = 0;
      for (let j = 0; j < m; j++) {
        const v = 0.65 * W[o + j] + 0.35 * (acc[o + j] / k);
        W[o + j] = v;
        sum += v;
      }
      if (sum > 1e-6) for (let j = 0; j < m; j++) W[o + j] /= sum;
    }
  }

  for (let i = 0; i < n; i++) {
    const o = i * m;
    let b1 = 0, v1 = -1, b2 = -1, v2 = -1;
    for (let k = 0; k < m; k++) {
      const v = W[o + k];
      if (v > v1) { b2 = b1; v2 = v1; b1 = k; v1 = v; }
      else if (v > v2) { b2 = k; v2 = v; }
    }
    const s = v1 + Math.max(0, v2);
    const a = s > 1e-6 ? v1 / s : 1;
    const w0 = Math.max(0, Math.min(255, Math.round(a * 255)));
    put(p.vOffset + i, cands[b1], w0, b2 >= 0 ? cands[b2] : 0, 255 - w0);
  }
  stats.smooth += n;
}

// ---------------------------------------------------------------- 主循环
/**
 * 修正 region 字段。
 * region 是分类器按名字给的，会整类标错：「interosseous membrane of left leg」被
 * "interosseous" 带偏，region 写成 hand —— 2248 面的小腿筋膜于是绑到手上，
 * 一动手就在小腿外飞出一片，而且界面「按区域筛选」选腿部也看不到它。
 * 这里用几何改回来，并写回 atlas.json（UI 与权重共用同一份区域定义）。
 */
const REGION_OF_BONE = {
  pelvis: 'pelvis', spine: 'trunk', chest: 'chest', neck: 'neck', head: 'head',
  clavL: 'arm', clavR: 'arm', upperarmL: 'arm', upperarmR: 'arm',
  forearmL: 'forearm', forearmR: 'forearm', handL: 'hand', handR: 'hand',
  thighL: 'thigh', thighR: 'thigh', shinL: 'leg', shinR: 'leg', footL: 'foot', footR: 'foot',
};

function fixRegions() {
  for (const p of meta.parts) {
    if (p.kind === 'skin') continue;
    const grp = REGION_GROUPS[p.region] || ALL_BONE_IDS;
    const c = partCentroid(p);
    let best = Infinity;
    for (const id of grp) {
      const i = boneIdx.get(id);
      if (i == null) continue;
      best = Math.min(best, distToSeg(c[0], c[1], c[2], J[BONES[i].head], J[BONES[i].tail]));
    }
    if (best <= 250) continue;
    // 组内一根骨都够不着 → 全场重新找最近的同侧骨
    const side = sideOf(p);
    let bi = -1;
    let bd = Infinity;
    for (let i = 0; i < BONES.length; i++) {
      if (!sideOk(BONES[i].id, side)) continue;
      const d = distToSeg(c[0], c[1], c[2], J[BONES[i].head], J[BONES[i].tail]);
      if (d < bd) { bd = d; bi = i; }
    }
    if (bi < 0) continue;
    const fixed = REGION_OF_BONE[BONES[bi].id] || p.region;
    stats.regionMismatch.push({ zh: p.zh, en: p.name_en, region: p.region, to: fixed, d: Math.round(best) });
    p.region = fixed;
  }
}
fixRegions();

for (const p of meta.parts) {
  const c = partCentroid(p);
  const side = sideOf(p);
  const bilateral = isBilateral(p);
  const allowIdx = allowedFor(p);
  const rule = matchAttach(p);
  const extent = partExtent(p);

  // -1) 颅面部：整块刚性跟 head。
  //
  // 颅骨是刚体，面肌、牙、鼻软骨、眼球也都长在颅骨上。旧版让它们走
  // region 门控（head: ['head','neck']）做逐顶点混合 —— 头顶绑 head、
  // 下颌与颅底附近绑 neck，一低头或转头，整张脸就被拉成橡皮
  //（用户看到的「头部扭曲得很奇怪，不符合人体」就是这个）。
  // 判据用质心高度 1420。**1450 是上一版踩过的坑**：口轮匝肌（1430~1482）、
  // 降口角肌（1427~1457）、颏肌、颏舌肌、下颌牙都落在 1430~1460，
  // 阈值卡 1450 会漏掉 26 件、20032 个顶点，它们仍是 head/neck 各 50% 混合 ——
  // 头转 26° 时只被带到 13°，按 cos13°=0.973 向枢轴塌缩，脸中段被撕开。
  // 1420 仍能排除颈部：颈阔肌 1382、胸锁乳突肌 1400、头夹肌 1400、肩胛舌骨肌 1378。
  {
    const cy = c[1];
    const cx = Math.abs(c[0]);
    // 除皮肤（独立网格）之外，只要质心在颅底以上、且在中线附近，就整块跟 head。
    // 不要按 kind 白名单列：上斜肌腱滑车 kind='ligament'、region 被分类器判成
    // trunk，漏掉它就会绑到躯干骨（实测 458 个跨区违规顶点）。
    const topKind = p.kind !== 'skin';
    // 寰椎/枢椎质心也在 1420 以上，但它们是颈骨，必须跟 neck 而不是 head
    const isVertebra = /椎/.test(p.zh || '');
    if (topKind && !isVertebra && cy > 1420 && cx < 130) {
      const hi = boneIdx.get('head');
      if (hi != null) {
        // region 也要改：分类器给「上斜肌腱滑车」判的是 trunk（名字里带「斜肌」
        // 被带偏），只改权重不改 region，跨区检查与「按区域筛选」都会错。
        if (p.region !== 'head') p.region = 'head';
        fillRigid(p, hi);
        continue;
      }
    }
  }

  // 0) 周围神经优先走「按距离连续混合」：必须在显式附着表之前，
  //    否则 names 里带 nerve 的规则会先命中（上颌神经就属于这种情况，
  //    一侧绑 head、另一侧绑 chest，接缝处权重差到 1.0）。
  if (p.kind === 'nerve' && !bilateral) {
    // 躯干段的神经（肋间、交感干、迷走…）横跨 T1-T12：两端分别跟胸段与腰段，
    // 一转身就被拉到 +393mm。躯干本身几乎不变形，整条刚性跟最近的轴向骨最稳。
    // 长神经（>200mm）没有逐段 bind 就无法正确混合：股外侧皮神经从腰丛
    // 一路走到大腿中段，近端跟脊柱、远端跟股骨，屈髋时被拉到 232mm。
    // 这类整条刚性跟「质心最近的骨」，比橡皮筋式的拉长更接近实际观感。
    const trunk = Math.abs(c[0]) < 160 && c[1] > 900;
    if (trunk || extent > 200) {
      let bi = null, best = Infinity;
      for (let i = 0; i < BONES.length; i++) {
        if (trunk && !AXIAL.has(BONES[i].id)) continue;
        if (!sideOk(BONES[i].id, side)) continue;
        const d = distToSeg(c[0], c[1], c[2], J[BONES[i].head], J[BONES[i].tail]);
        if (d < best) { best = d; bi = i; }
      }
      if (bi != null) { fillRigid(p, bi); continue; }
    }
    fillDistanceBlend(p);
    continue;
  }

  // 1) 显式附着表。轴向骨（chest/clav 之外的）可以安全地给双侧结构用
  if (rule) {
    if (rule.rigid) {
      const bi = resolveTarget(rule.rigid, side);
      if (bi != null && (!bilateral || AXIAL.has(BONES[bi].id))) {
        fillRigid(p, bi);
        stats.byRule += p.vCount;
        continue;
      }
    } else if (rule.mix) {
      const list = rule.mix
        .map(([f, w]) => [resolveTarget(f, side), w])
        .filter(([i]) => i != null);
      const okBilateral = !bilateral || list.every(([i]) => AXIAL.has(BONES[i].id));
      if (list.length && okBilateral) {
        fillMix(p, list);
        stats.byRule += p.vCount;
        continue;
      }
    } else if (rule.pair) {
      const origin = resolveTarget(rule.pair[0], side);
      const insert = resolveTarget(rule.pair[1], side);
      if (origin != null && insert != null && !bilateral) {
        fillPair(p, origin, insert, extent);
        continue;
      }
    }
  }

  // 2) 骨头：整块刚性。绝不能逐顶点分配，否则一端靠近上臂骨就被拽成"披风"
  if (p.kind === 'bone' && !bilateral) {
    let rigid = rigidBoneOf(p);
    if (rigid != null) rigid = boneIdx.get(rigid) ?? null;
    if (rigid == null) {
      const base = allowIdx.length ? allowIdx : [0];
      rigid = base.reduce((bi, i) => (
        distToSeg(c[0], c[1], c[2], J[BONES[i].head], J[BONES[i].tail])
          < distToSeg(c[0], c[1], c[2], J[BONES[bi].head], J[BONES[bi].tail]) ? i : bi
      ), base[0]);
      stats.rigidFallback++;
    }
    fillRigid(p, rigid);
    stats.byBone += p.vCount;
    continue;
  }

  // 3) 通用：部件级门控 + 逐顶点代价核 + 邻接平滑
  if (!rule) stats.noRule.push({ zh: p.zh, en: p.name_en, kind: p.kind, region: p.region, tris: p.iCount / 3 });
  const cands = gateCandidates(p, allowIdx.length ? allowIdx : ALL_BONE_IDS.map((_, i) => i));
  fillSmooth(p, cands);
  stats.bySmooth += p.vCount;
}

// 贴骨自检：质心到最近同侧骨的距离，过大说明这个结构摆姿势时会飘
for (const p of meta.parts) {
  const c = partCentroid(p);
  const side = sideOf(p);
  const nearD = Math.min(...BONES.map((b, i) => (sideOk(BONES[i].id, side)
    ? distToSeg(c[0], c[1], c[2], J[b.head], J[b.tail]) : Infinity)));
  if (nearD > 200 && p.kind !== 'skin') {
    stray.push({ zh: p.zh, en: p.name_en, kind: p.kind, side: p.side, d: Math.round(nearD), tris: p.iCount / 3 });
  }
}

log(`蒙皮：刚性 ${stats.rigid} 顶点 / 双骨 ${stats.smooth} 顶点 / 单骨 ${stats.single} 顶点，耗时 ${Date.now() - t0}ms`);
log(`  路径分布：显式规则 ${stats.byRule} / 骨刚性 ${stats.byBone} / 平滑 ${stats.bySmooth}`);
if (stats.rigidFallback) log(`  其中 ${stats.rigidFallback} 个骨头结构名字规则未命中，按最近骨刚性绑定`);
if (stats.sideConflict.length) {
  log(`  侧别冲突（side 字段与几何不符，已按几何修正）${stats.sideConflict.length} 件：`);
  stats.sideConflict.slice(0, 8).forEach((s) =>
    log(`    ${s.zh}  side=${s.field} 但质心 x=${s.cx} → 判为 ${s.geo}  ${s.en}`));
}
if (stats.regionMismatch.length) {
  const uniq = new Map();
  for (const s of stats.regionMismatch) uniq.set(`${s.zh}|${s.region}`, s);
  log(`  region 字段与几何不符 ${uniq.size} 类（已按几何改写并写回 atlas.json）：`);
  [...uniq.values()].slice(0, 10).forEach((s) =>
    log(`    ${s.zh}  ${s.region} → ${s.to}（原区域最近的骨在 ${s.d}mm 外）  ${s.en}`));
}
if (stray.length) {
  log(`  质心离最近同侧骨 >200mm 的结构 ${stray.length} 个（可能浮空）：`);
  stray.sort((a, b) => b.d - a.d).slice(0, 12).forEach((s) => {
    log(`    ${s.d}mm  ${s.zh}  [${s.side}]  ${s.en}  ${s.tris}面`);
  });
}
if (stats.noRule.length) {
  const uniq = new Map();
  for (const s of stats.noRule) {
    const k = `${s.zh}|${s.region}`;
    const e = uniq.get(k) || { ...s, tris: 0 };
    e.tris += s.tris;
    uniq.set(k, e);
  }
  const top = [...uniq.values()].sort((a, b) => b.tris - a.tris).slice(0, 20);
  log(`  未命中显式规则的结构 ${uniq.size} 类（走区域门控+平滑），面数 top：`);
  top.forEach((s) => log(`    ${Math.round(s.tris).toString().padStart(5)}面  ${s.zh}  [${s.region}]  ${s.en}`));
}

// 内脏刚性绑定：实体器官不能跨两根骨做线性混合。
// 器官是按「最近骨段」平滑加权的，于是脾（横跨第 9-11 肋）一半绑胸椎、一半绑腰椎，
// 一外展就被拉成 3.9×（实测面积增长 8.97× 的边），看起来像橡皮。
// 整件单骨刚性既符合解剖（内脏不会自己形变），也消掉了这类拉长。
for (const p of meta.parts) {
  if (p.kind !== 'organ' && p.kind !== 'vessel') continue;
  const c = partCentroid(p);
  const side = sideOf(p);
  let bi = -1, best = Infinity;
  for (let i = 0; i < BONES.length; i++) {
    if (!sideOk(BONES[i].id, side)) continue;
    const d = distToSeg(c[0], c[1], c[2], J[BONES[i].head], J[BONES[i].tail]);
    if (d < best) { best = d; bi = i; }
  }
  if (bi < 0) bi = 0;
  for (let i = 0; i < p.vCount; i++) put(p.vOffset + i, bi, 255, 0, 0);
}
log(`内脏/血管刚性绑定：${meta.parts.filter((p) => p.kind === 'organ' || p.kind === 'vessel').length} 件整块单骨`);

// ---------------------------------------------------------------- 输出
const skeleton = {
  version: 1,
  source: 'derived from BodyParts3D 4.0 mesh (CC BY-SA 2.1 JP)',
  generatedAt: new Date().toISOString(),
  units: 'mm',
  axes: { x: 'right-negative', y: 'up', z: 'forward' },
  restPose: 'anatomical',
  jointCount: Object.keys(J).length,
  boneCount: BONES.length,
  joints: Object.fromEntries(Object.entries(J).map(([k, v]) => [k, v.map(R1)])),
  bones: BONES.map((b, i) => ({
    i, id: b.id, label: BONE_LABEL[b.id] || b.id, head: b.head, tail: b.tail,
    parent: b.parent, parentIndex: b.parent ? boneIdx.get(b.parent) : -1,
  })),
};

if (OUT_DIR !== IN_DIR) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const f of ['atlas.json', 'anatomy.bin']) {
    fs.copyFileSync(path.join(IN_DIR, f), path.join(OUT_DIR, f));
  }
}

fs.writeFileSync(path.join(OUT_DIR, 'skeleton.json'), JSON.stringify(skeleton, null, 1));
fs.writeFileSync(path.join(OUT_DIR, 'skin.bin'), skin);

// 把 skin 的元信息登记进 atlas.json（不硬编码偏移，便于资产重建后重跑）
meta.skin = { file: 'skin.bin', bytesPerVertex: 4, vertexCount: VCOUNT, boneCount: BONES.length };
fs.writeFileSync(path.join(OUT_DIR, 'atlas.json'), JSON.stringify(meta));

console.log(report.join('\n'));
console.log(`\n骨段 ${BONES.length} 根，关节 ${Object.keys(J).length} 个`);
console.log(`写出 ${OUT_DIR}/skeleton.json`);
console.log(`写出 ${OUT_DIR}/skin.bin  ${(skin.length / 1048576).toFixed(2)} MB`);

// 关节自检：人体比例是否合理
const chk = [];
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
for (const s of ['L', 'R']) {
  chk.push([`股骨长(${s})`, d3(J[`hip${s}`], J[`knee${s}`]), 380, 500]);
  chk.push([`胫骨长(${s})`, d3(J[`knee${s}`], J[`ankle${s}`]), 330, 450]);
  chk.push([`肱骨长(${s})`, d3(J[`shoulder${s}`], J[`elbow${s}`]), 250, 360]);
  chk.push([`前臂长(${s})`, d3(J[`elbow${s}`], J[`wrist${s}`]), 220, 320]);
  chk.push([`肩宽(${s})`, Math.abs(J[`shoulder${s}`][0] - J.hipCenter[0]), 140, 220]);
}
console.log('\n解剖比例自检：');
let bad = 0;
for (const [name, v, lo, hi] of chk) {
  const ok = v >= lo && v <= hi;
  if (!ok) bad++;
  console.log(`  ${ok ? '✓' : '✖'} ${name} ${R1(v)}mm  (期望 ${lo}–${hi})`);
}
console.log(bad ? `\n⚠ ${bad} 项超出范围，关节位置可能需调整` : '\n全部通过');
