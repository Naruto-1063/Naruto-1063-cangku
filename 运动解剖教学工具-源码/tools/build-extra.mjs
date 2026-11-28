/**
 * build-extra.mjs — 把手工定义的结构（缺的肌肉 / 四肢神经）追加进现有资产。
 *
 * 为什么不重跑 build-atlas：那需要 BodyParts3D 的原始 OBJ（几十 GB，不常驻）。
 * 这里的做法是「在已构建好的 anatomy.bin / atlas.json / skin.bin 尾部追加」，
 * 原有顶点位置与索引一个字节都不动 —— 这也让脚本天然幂等：
 * meta.extraV 等于当前版本号时直接跳过。
 *
 * 几何：沿折线扫掠椭圆截面（tube）。肌肉与神经都是这个形状族：
 *   肌肉 = 粗而扁的管（rx 半宽、ry 半厚），扁到 8mm 就读作「腱膜/扁肌」
 *   神经 = 细圆管（rx≈ry≈3mm）
 * 用平行传输建截面坐标系，避免沿弯曲路径走一圈后截面对扭。
 *
 * 权重：每个顶点沿路径的参数 t 是生成时就知道的，所以不交给 build-skeleton
 * 事后猜 —— 这里按声明好的 bind 区间直接算出 (骨A, 骨B, wA, wB) 写进 skin.bin。
 * 面肌全部刚性绑 head，腹肌在 pelvis/spine/chest 之间线性过渡。
 *
 * 用法：
 *   node tools/build-extra.mjs            # 追加/更新
 *   node tools/build-extra.mjs --force    # 忽略版本号强制重建
 *   node tools/build-extra.mjs --dry      # 只统计，不写盘
 */
import fs from 'node:fs';
import path from 'node:path';
import { EXTRA_PARTS, EXTRA_MUSCLES, EXTRA_VERSION } from './extra-geo.mjs';

const DATA = process.argv.find((a) => a.startsWith('--data='))?.slice(7) || 'product/data';
const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry');

// 永远从「原始基线」重建，而不是在已追加过的资产上再追加。
// 否则 --force 会把同一批结构叠第二份（顶点数与面数双倍增长），
// 而且改一次坐标就得把整个资产回滚一次，迭代根本没法做。
const BASE = 'tools/.cache/base';

const readMeta = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const atlasPath = path.join(DATA, 'atlas.json');
const binPath = path.join(DATA, 'anatomy.bin');
const skinPath = path.join(DATA, 'skin.bin');
const skelPath = path.join(DATA, 'skeleton.json');
const musclePath = path.join(DATA, 'muscles.json');

if (!fs.existsSync(path.join(BASE, 'atlas.json'))) {
  // 第一次运行时把当前（必须仍是原始状态的）资产快照成基线
  fs.mkdirSync(BASE, { recursive: true });
  for (const f of ['atlas.json', 'anatomy.bin', 'skin.bin']) {
    fs.copyFileSync(path.join(DATA, f), path.join(BASE, f));
  }
  console.log(`已建立原始基线 → ${BASE}`);
}

const baseMeta = readMeta(path.join(BASE, 'atlas.json'));
const baseBin = fs.readFileSync(path.join(BASE, 'anatomy.bin'));
const baseSkin = fs.readFileSync(path.join(BASE, 'skin.bin'));

const meta = JSON.parse(JSON.stringify(baseMeta));
const skel = readMeta(skelPath);
if (!FORCE && fs.existsSync(atlasPath)) {
  const cur = readMeta(atlasPath);
  if (cur.extraV === EXTRA_VERSION) {
    console.log(`资产已含 extra v${EXTRA_VERSION}，跳过（--force 可强制重建）`);
    process.exit(0);
  }
}

const BONE_ID = new Map(skel.bones.map((b, i) => [b.id, i]));

// ---------------------------------------------------------------- 向量小工具
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Catmull-Rom 采样：把控制点插值成 n 个点，比线性插值圆滑，也不会过冲太多 */
function resample(pts, n) {
  if (pts.length === 1) return new Array(n).fill(pts[0]);
  if (pts.length === 2) {
    return Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      return [pts[0][0] + (pts[1][0] - pts[0][0]) * t, pts[0][1] + (pts[1][1] - pts[0][1]) * t, pts[0][2] + (pts[1][2] - pts[0][2]) * t];
    });
  }
  const out = [];
  const P = [pts[0], ...pts, pts[pts.length - 1]]; // 端点复制一份当虚拟控制点
  const segs = pts.length - 1;
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * segs;
    const k = Math.min(segs - 1, Math.floor(u));
    const t = u - k;
    const p0 = P[k], p1 = P[k + 1], p2 = P[k + 2], p3 = P[k + 3];
    const t2 = t * t, t3 = t2 * t;
    const f = (a, b, c, d) =>
      0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
    out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1]), f(p0[2], p1[2], p2[2], p3[2])]);
  }
  return out;
}

/** 沿路径的参数 t 线性插值一个标量序列（与 path 等长） */
function lerpProfile(profile, t) {
  if (profile.length === 1) return profile[0];
  const u = t * (profile.length - 1);
  const i = Math.min(profile.length - 2, Math.floor(u));
  const f = u - i;
  return profile[i] * (1 - f) + profile[i + 1] * f;
}

/**
 * 沿路径扫掠椭圆截面。
 * @returns {{pos:Float32Array, nrm:Float32Array, idx:Uint32Array, t:Float32Array, centroid:number[]}}
 */
function sweep(def) {
  // 沿路径长度自适应采样：固定 15 段时，一条 300mm 的神经会变成折线。
  // 25mm 一段、最多 30 段，肌肉 16 边形、神经 8 边形。
  let pathLen = 0;
  for (let i = 1; i < def.path.length; i++) pathLen += len(sub(def.path[i], def.path[i - 1]));
  const seg = def.seg || Math.max(8, Math.min(60, Math.round(pathLen / 12) + 2));
  const ring = def.ring || (def.kind === 'nerve' ? 8 : 16);
  const pts = resample(def.path, seg);

  // 初始参考轴：'z' 表示截面 u 轴取「垂直于切线且垂直于前后向」，适合躯干竖行肌肉。
  // 但「ref 挑一个坐标轴再叉乘」这套在面部会翻车：一条竖直向下的面肌，
  // ref='z' 会把 u 落到「左右向」，宽度 rx 于是横着长——颞肌就是这样变成了
  // 覆盖整个颅顶的蓝帽子。所以再给一个 uAxis：直接声明「宽度轴」，只做一次
  // 投影去掉切向分量。面肌一律 uAxis=[1,0,0]（薄片平行于额面），
  // 咬肌/颞肌这种贴在颅侧的一律 [0,0,1]。
  const ref0 = def.uAxis
    ? norm(def.uAxis)
    : def.ref === 'x' ? [1, 0, 0] : def.ref === 'y' ? [0, 1, 0] : [0, 0, 1];

  const pos = [];
  const nrm = [];
  const ts = [];
  const si = [];
  const idx = [];

  let u = null;
  let prevT = null;
  for (let s = 0; s < seg; s++) {
    const p = pts[s];
    // 切线用相邻点差分，端点用单侧
    const a = pts[Math.max(0, s - 1)];
    const b = pts[Math.min(seg - 1, s + 1)];
    let tan = norm(sub(b, a));
    if (!Number.isFinite(tan[0]) || len(sub(b, a)) < 1e-6) tan = prevT || [0, 1, 0];
    prevT = tan;

    // 平行传输：把上一帧的 u 投影到新法平面，避免整段扭转
    if (!u) {
      if (def.uAxis) {
        // 声明式：把宽度轴投到法平面，投不出来（与切线平行）再退回叉乘
        const proj = sub(ref0, mul(tan, dot(ref0, tan)));
        u = len(proj) > 1e-4 ? norm(proj) : norm(cross(tan, [1, 0, 0]));
      } else {
        let cand = cross(tan, ref0);
        if (len(cand) < 1e-4) cand = cross(tan, [1, 0, 0]);
        u = norm(cand);
      }
    } else {
      const proj = sub(u, mul(tan, dot(u, tan)));
      u = len(proj) < 1e-4 ? norm(cross(tan, ref0)) : norm(proj);
    }
    const v = norm(cross(tan, u));

    const t = seg === 1 ? 0 : s / (seg - 1);
    // 两端收细成腱：肌腹中段截面不变，只有接近端点的 16% 逐渐收到 42%，
    // 端盖直径随之变小，看起来才是「肌腹 → 腱」而不是一根等粗的香肠。
    // smoothstep 而不是线性：两段交界处导数为 0，不会出现折角。
    const tf = def.tendon === false || def.kind === 'nerve' ? 1 : tendonFactor(t, def);
    const rx = lerpProfile(def.rx, t) * tf;
    const ry = lerpProfile(def.ry, t) * tf;

    for (let r = 0; r < ring; r++) {
      const ang = (r / ring) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const off = add(mul(u, ca * rx), mul(v, sa * ry));
      pos.push(p[0] + off[0], p[1] + off[1], p[2] + off[2]);
      // 椭圆的外法线：切向分量为 0，径向按 (u*ca*ry + v*sa*rx) 归一
      const nn = norm(add(mul(u, ca * ry), mul(v, sa * rx)));
      nrm.push(nn[0], nn[1], nn[2]);
      ts.push(t);
      si.push(s);
    }
  }

  // 侧壁
  for (let s = 0; s < seg - 1; s++) {
    for (let r = 0; r < ring; r++) {
      const r2 = (r + 1) % ring;
      const a = s * ring + r;
      const b = s * ring + r2;
      const c = (s + 1) * ring + r;
      const d = (s + 1) * ring + r2;
      idx.push(a, c, b, b, c, d);
    }
  }

  // 端盖：各自加一个中心点，扇形收口
  const capStart = pos.length / 3;
  const tan0 = norm(sub(pts[1] || pts[0], pts[0]));
  const p0 = pts[0];
  pos.push(p0[0], p0[1], p0[2]);
  nrm.push(-tan0[0], -tan0[1], -tan0[2]);
  ts.push(0);
  si.push(0);
  for (let r = 0; r < ring; r++) {
    const r2 = (r + 1) % ring;
    idx.push(capStart, r2, r);
  }

  const capEnd = pos.length / 3;
  const pn = pts[seg - 1];
  const tanN = norm(sub(pn, pts[seg - 2] || pts[0]));
  pos.push(pn[0], pn[1], pn[2]);
  nrm.push(tanN[0], tanN[1], tanN[2]);
  ts.push(1);
  si.push(seg - 1);
  const base = (seg - 1) * ring;
  for (let r = 0; r < ring; r++) {
    const r2 = (r + 1) % ring;
    idx.push(capEnd, base + r, base + r2);
  }

  // 质心：只算侧壁，端盖中心点会把它往轴线上拉
  let cx = 0, cy = 0, cz = 0;
  const nSide = seg * ring;
  for (let i = 0; i < nSide; i++) {
    cx += pos[i * 3];
    cy += pos[i * 3 + 1];
    cz += pos[i * 3 + 2];
  }
  return {
    pos: new Float32Array(pos),
    nrm: new Float32Array(nrm),
    idx: new Uint32Array(idx),
    t: new Float32Array(ts),
    si: new Int32Array(si),
    pts,
    ring,
    seg,
    centroid: [cx / nSide, cy / nSide, cz / nSide],
  };
}

/**
 * 闭合环（圆环体）：眼轮匝肌、口轮匝肌这类「绕孔一圈」的结构。
 *
 * 为什么不能拿 sweep 凑：sweep 是开口管，首尾各封一个盖。把首尾点写成同一个
 * 坐标，接缝处会出现两片重叠的端盖，渲染时是一圈黑线；更麻烦的是切线在接缝
 * 处反向，平行传输会把截面拧 180°。这里直接按环面参数化生成，首尾天然闭合。
 *
 *   center  环心    normal 环面法线（指向脸外）
 *   uAxis   环面内的「横向」轴，用来定椭圆长轴方向
 *   rMajor  [横半轴, 竖半轴]   rMinor [环面内半径, 法向半径]（管子的扁圆）
 */
function buildRing(def) {
  const C = def.center;
  const n = norm(def.normal || [0, 0, 1]);
  const uAxis = def.uAxis || [1, 0, 0];
  const a = norm(sub(uAxis, mul(n, dot(uAxis, n))));
  const b = cross(n, a);
  const [rh, rv] = def.rMajor;
  const [pr, pn] = def.rMinor || [4, 4];
  const seg = def.seg || 24;
  const ring = def.ring || 12;

  const pos = [];
  const nrm = [];
  const ts = [];
  const si = [];
  const pts = [];
  const idx = [];
  for (let i = 0; i < seg; i++) {
    const th = (i / seg) * Math.PI * 2;
    const ct = Math.cos(th);
    const st = Math.sin(th);
    // 环心线上的点 + 该点的外法向（椭圆上按半轴缩放后的梯度方向）
    const c0 = add(C, add(mul(a, ct * rh), mul(b, st * rv)));
    const outward = norm(add(mul(a, ct * (rh ? rv / rh : 1)), mul(b, st * (rv ? rh / rv : 1))));
    const t = i / seg;
    pts.push(c0);
    for (let r = 0; r < ring; r++) {
      const ph = (r / ring) * Math.PI * 2;
      const cp = Math.cos(ph);
      const sp = Math.sin(ph);
      const off = add(mul(outward, cp * pr), mul(n, sp * pn));
      pos.push(c0[0] + off[0], c0[1] + off[1], c0[2] + off[2]);
      const nn = norm(add(mul(outward, cp * pn), mul(n, sp * pr)));
      nrm.push(nn[0], nn[1], nn[2]);
      ts.push(t);
      si.push(i);
    }
  }
  for (let i = 0; i < seg; i++) {
    const i2 = (i + 1) % seg;
    for (let r = 0; r < ring; r++) {
      const r2 = (r + 1) % ring;
      const A = i * ring + r;
      const B = i * ring + r2;
      const Cc = i2 * ring + r;
      const D = i2 * ring + r2;
      idx.push(A, Cc, B, B, Cc, D);
    }
  }
  // 质心只取环心线，管壁点会把中心拉偏没有意义；这里直接给环心
  return {
    pos: new Float32Array(pos),
    nrm: new Float32Array(nrm),
    idx: new Uint32Array(idx),
    t: new Float32Array(ts),
    si: new Int32Array(si),
    pts,
    ring,
    seg,
    centroid: [C[0], C[1], C[2]],
  };
}

/**
 * 路径参数 t → (骨A, 骨B, wA, wB)。bind 是按 t 升序的断点表。
 * 现在只剩兜底用途：autoBind 拿不到骨段时（骨骼缺关节）才走这条老路。
 */
function weightsAt(bind, t) {
  if (!bind || !bind.length) throw new Error('缺少 bind');
  if (bind.length === 1) return [BONE_ID.get(bind[0].bone) ?? 0, 0, 255, 0];
  let i = 0;
  while (i < bind.length - 2 && t > bind[i + 1].t) i++;
  const a = bind[i];
  const b = bind[i + 1];
  const span = b.t - a.t || 1;
  let f = Math.max(0, Math.min(1, (t - a.t) / span));
  // 平滑一下，别让关节处出现硬边
  f = f * f * (3 - 2 * f);
  const w0 = Math.round((1 - f) * 255);
  const ia = BONE_ID.get(a.bone);
  const ib = BONE_ID.get(b.bone);
  if (ia == null || ib == null) throw new Error(`未知骨 ${a.bone}/${b.bone}`);
  return w0 >= 255 ? [ia, 0, 255, 0] : [ia, ib, w0, 255 - w0];
}

// ---------------------------------------------------------------- 自动权重
// 为什么不再用「手写 t 断点」：
// 一条神经的 bind 写成 [{0,pelvis},{0.3,thighR},{1,footR}]，t 是按**路径弧长**
// 均分的；但生殖股神经只走到腹股沟就结束了，路径末端那一小段照样按 t 拿到底
// 了小腿/足的权重 —— 屈膝时整条神经被拽出 265mm（A5 实测 10.2×）。
// 手写断点等于要求我提前算准每一段弧长占比，改一次路径就得重算一次，不可维护。
//
// 改成按「顶点到骨段的空间距离」定权重：
//   · 候选骨仍然取 bind 表里出现过的骨（这是解剖意图，不许越界到别的肢体）
//   · 候选集内按距离的三次方反比分配概率，再沿路径做两轮平滑，
//     每个采样点只留前两根骨 —— 关节处自然形成一段 ~40mm 的过渡带
// 这样改路径不用重算断点，跨关节过渡也一定落在关节附近而不是某个弧长比例上。
const BONE_SEG = skel.bones.map((b) => {
  const h = skel.joints[b.head];
  const t = skel.joints[b.tail];
  return h && t ? { id: b.id, h, t } : null;
}).filter(Boolean);
const SEG_BY_ID = new Map(BONE_SEG.map((s) => [s.id, s]));
// 相邻采样点之间允许的最大权重变化（占比）：0.15 × 12mm 步长 → 80mm 过渡带
const SLOPE = 0.12;

/** 点到线段距离 */
function distToSeg(p, a, b) {
  const ab = sub(b, a);
  const ap = sub(p, a);
  const l2 = dot(ab, ab) || 1;
  const u = Math.max(0, Math.min(1, dot(ap, ab) / l2));
  const q = add(a, mul(ab, u));
  return len(sub(p, q));
}

/**
 * 按「骨链弧长」分配权重，每个采样点最多两根、且一定是链上相邻的两根。
 *
 * 为什么不能用「几根骨的概率归一化再取前二」：
 * skin.bin 每顶点只有两个骨骼槽。三根骨的链（比如 胸→锁→上臂）在某个位置
 * 会让主骨从第 1 根换成第 2 根，而「刚离开的那根骨」此刻权重还有 0.9。
 * 一换槽位，它的权重就从 0.9 掉到 0 —— 那是 0.9 × 250mm ≈ 220mm 的撕裂。
 * 概率归一化只能保证「每根骨的权重场连续」，保证不了「两个槽位装得下这个连续场」。
 *
 * 弧长斜坡就没这个问题：每根骨在自己那段的**中段**权重恒为 1，只在距关节 R 内
 * 线性让位给邻骨。于是切换槽位的时刻恰好是「老骨权重 = 0」的那一刻，天然连续。
 * R 取到「相邻两骨较长者的 45%，最多 70mm」，配合 ~12mm 的采样步长，
 * 每步权重变化 ≤0.17，20mm 的边也不会拉开。
 *
 * @param def  结构定义（bind 里出现的骨名即候选链，顺序按声明顺序）
 * @param pts  路径采样点
 * @returns {number[][]} 每个采样点一组 [骨A, 骨B, wA, wB]
 */
function chainBind(def, pts) {
  const names = [...new Set(def.bind.map((b) => b.bone))];
  const cand = names.map((n) => SEG_BY_ID.get(n));
  if (!cand.length || cand.some((c) => !c)) {
    throw new Error(`${def.zh}: bind 里的骨在 skeleton.json 里找不到（${names.join('/')}）`);
  }
  const k = cand.length;
  if (k === 1) return pts.map(() => [BONE_ID.get(cand[0].id), 0, 255, 0]);

  const blen = cand.map((c) => len(sub(c.t, c.h)) || 1);
  const A = [0];
  for (let j = 1; j < k; j++) A.push(A[j - 1] + blen[j - 1]);
  // 每个关节（第 j 根骨的起点）处的过渡半宽
  const Rj = cand.map((_, j) => {
    if (j === 0) return 0;
    return Math.min(0.45 * blen[j - 1], 0.45 * blen[j], 70);
  });

  // 骨段归属必须「单调前进」，不能每个点独立取最近。
  // 背阔肌的链是 棘突(脊柱) → 胸椎(胸) → 肱骨，而胸骨段在正中线、肱骨段在肩上；
  // 逐点取最近会让归属从第 1 根直接跳到第 3 根，中间的胸骨一次都没轮到，
  // 于是相邻两圈顶点一个 100% 绑脊柱、一个 100% 绑肱骨，外展 85° 撕开 16 倍。
  // 改成「只看当前骨与下一根骨，谁近就前进一格」，归属只能是 0,0,1,1,2,2……
  let js = 0;
  {
    let dj = Infinity;
    for (let c = 0; c < k; c++) {
      const d = distToSeg(pts[0], cand[c].h, cand[c].t);
      if (d < dj) { dj = d; js = c; }
    }
  }
  const V = [];
  for (const p of pts) {
    while (js < k - 1) {
      const dCur = distToSeg(p, cand[js].h, cand[js].t);
      const dNext = distToSeg(p, cand[js + 1].h, cand[js + 1].t);
      if (dNext >= dCur) break;
      js++;
    }
    const ab = sub(cand[js].t, cand[js].h);
    const l2 = dot(ab, ab) || 1;
    const uj = Math.max(0, Math.min(1, dot(sub(p, cand[js].h), ab) / l2));
    const j = js;
    const a = A[j] + uj * blen[j];
    const v = new Float64Array(k);
    let i1 = -1;
    let w = 1;
    if (j > 0 && a - A[j] < Rj[j]) {
      w = 0.5 + (0.5 * (a - A[j])) / Rj[j];
      i1 = j - 1;
    } else if (j < k - 1 && A[j + 1] - a < Rj[j + 1]) {
      w = 0.5 + (0.5 * (A[j + 1] - a)) / Rj[j + 1];
      i1 = j + 1;
    }
    v[j] = w;
    if (i1 >= 0) v[i1] = 1 - w;
    V.push(v);
  }
  // 逐分量限速，正向 + 反向各一遍。
  //
  // 为什么弧长斜坡还需要它：几何上「换段」的那一点，投影参数未必是 0。
  // 背阔肌的止点在肱骨头上，投影落到 0.15 而不是 0，换段瞬间它的权重直接就是 1，
  // 上一圈还是胸前 100% —— 又是一次 0→1 的硬切（A5 实测 +241mm）。
  // 限速之后最多 6~7 个采样点走完 0→1，也就是 80mm 的过渡带。
  const n = V.length;
  const clampSeq = () => {
    for (let s = 1; s < n; s++) {
      let sum = 0;
      for (let c = 0; c < k; c++) {
        const d = V[s][c] - V[s - 1][c];
        if (Math.abs(d) > SLOPE) V[s][c] = V[s - 1][c] + Math.sign(d) * SLOPE;
        sum += V[s][c];
      }
      if (sum > 0) for (let c = 0; c < k; c++) V[s][c] /= sum;
    }
  };
  clampSeq();
  V.reverse();
  clampSeq();
  V.reverse();

  // 量化：只留最大的两根（skin.bin 每顶点就两个槽）。
  // 限速后第三根骨最多只剩 SLOPE≈0.15，丢掉它的误差也在 A6 阈值 0.35 以内。
  return V.map((v) => {
    const order = [...v.keys()].sort((a, b) => v[b] - v[a]);
    const b0 = order[0];
    const b1 = order[1];
    const w0 = Math.round(v[b0] * 255);
    const w1 = 255 - w0;
    return w1 >= 4
      ? [BONE_ID.get(cand[b0].id), BONE_ID.get(cand[b1].id), w0, w1]
      : [BONE_ID.get(cand[b0].id), 0, 255, 0];
  });
}

// ---------------------------------------------------------------- 生成
const oldV = meta.vertexCount;
const oldI = meta.indexCount;
const buf = baseBin;
const posOld = Buffer.from(buf.subarray(meta.offsets.position, meta.offsets.position + oldV * 12));
const nrmOld = Buffer.from(buf.subarray(meta.offsets.normal, meta.offsets.normal + oldV * 12));
const idxOld = Buffer.from(buf.subarray(meta.offsets.index, meta.offsets.index + oldI * 4));
const skinOld = baseSkin;

const newPartsMeta = [];
const posNew = [];
const nrmNew = [];
const idxNew = [];
const skinNew = [];
let vCur = oldV;
let iCur = oldI;
const stat = { muscle: 0, nerve: 0, tris: 0 };

/** 路径参数 t → 截面缩放系数：1=肌腹，TSCALE=腱 */
const TSPAN = 0.16; // 两端各 16% 算腱
const TSCALE = 0.42; // 腱端截面收到肌腹的 42%
const smooth01 = (x) => {
  const u = Math.max(0, Math.min(1, x));
  return u * u * (3 - 2 * u);
};
function tendonFactor(t, def) {
  const span = def.tendonSpan ?? TSPAN;
  const sc = def.tendonScale ?? TSCALE;
  return sc + (1 - sc) * Math.min(smooth01(t / span), smooth01((1 - t) / span));
}

// ---------------------------------------------------------------- 颅骨加速结构
// 面肌要贴骨，就必须回答「沿某方向打到骨面上是哪一点」。这里把 region='head'
// 的骨三角（24 件、约 4.6 万面）装进 6mm 均匀网格。
// 牙齿必须排除：它们 bone='teeth'，横在口腔里，射线会卡在牙冠上。
const SKULL = (() => {
  const po = new Float32Array(posOld.buffer, posOld.byteOffset, oldV * 3);
  const no = new Float32Array(nrmOld.buffer, nrmOld.byteOffset, oldV * 3);
  const io = new Uint32Array(idxOld.buffer, idxOld.byteOffset, oldI);
  const CELL = 6;
  const OFF = 64;
  const key = (ix, iy, iz) => ((ix + OFF) << 14) | ((iy + OFF) << 7) | (iz + OFF);
  const cellOf = (x, y, z) => key(Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL));

  const tri = [];          // 每 12 个数：3 顶点 + 单位法线
  const tgrid = new Map(); // 三角形
  const vgrid = new Map(); // 顶点（带法线，做「朝外的最近点」兜底）
  let nTri = 0;

  for (const p of meta.parts) {
    if (p.kind !== 'bone' || p.region !== 'head') continue;
    if (/牙|tooth|teeth/i.test(`${p.zh || ''} ${p.name_en || ''}`)) continue;
    for (let i = 0; i < p.vCount; i++) {
      const b = (p.vOffset + i) * 3;
      const k = cellOf(po[b], po[b + 1], po[b + 2]);
      let a = vgrid.get(k);
      if (!a) { a = []; vgrid.set(k, a); }
      a.push(b);
    }
    for (let t = 0; t < p.iCount; t += 3) {
      const ia = io[p.iOffset + t] * 3, ib = io[p.iOffset + t + 1] * 3, ic = io[p.iOffset + t + 2] * 3;
      const ax = po[ia], ay = po[ia + 1], az = po[ia + 2];
      const bx = po[ib], by = po[ib + 1], bz = po[ib + 2];
      const cx = po[ic], cy = po[ic + 1], cz = po[ic + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      tri.push(ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz);
      const ti = nTri++;
      // 保守插入：按 bbox 覆盖到的格子
      const x0 = Math.floor(Math.min(ax, bx, cx) / CELL), x1 = Math.floor(Math.max(ax, bx, cx) / CELL);
      const y0 = Math.floor(Math.min(ay, by, cy) / CELL), y1 = Math.floor(Math.max(ay, by, cy) / CELL);
      const z0 = Math.floor(Math.min(az, bz, cz) / CELL), z1 = Math.floor(Math.max(az, bz, cz) / CELL);
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const k = key(x, y, z);
        let a = tgrid.get(k);
        if (!a) { a = []; tgrid.set(k, a); }
        a.push(ti);
      }
    }
  }

  /** Möller–Trumbore（双面）。返回命中距离，未命中 −1 */
  function rayTri(ox, oy, oz, dx, dy, dz, o) {
    const ax = tri[o], ay = tri[o + 1], az = tri[o + 2];
    const e1x = tri[o + 3] - ax, e1y = tri[o + 4] - ay, e1z = tri[o + 5] - az;
    const e2x = tri[o + 6] - ax, e2y = tri[o + 7] - ay, e2z = tri[o + 8] - az;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-9) return -1;
    const inv = 1 / det;
    const tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-6 || u > 1 + 1e-6) return -1;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < -1e-6 || u + v > 1 + 1e-6) return -1;
    return (e2x * qx + e2y * qy + e2z * qz) * inv;
  }

  /** 沿射线收集全部命中距离（升序） */
  function rayAll(ox, oy, oz, dx, dy, dz, maxT) {
    const hits = [];
    if (!tgrid.size) return hits;
    const seen = new Set();
    const step = CELL * 0.5;
    let last = 0;
    for (let t = 0; t <= maxT; t += step) {
      const k = cellOf(ox + dx * t, oy + dy * t, oz + dz * t);
      if (k === last) continue;
      last = k;
      const arr = tgrid.get(k);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const ti = arr[i];
        if (seen.has(ti)) continue;
        seen.add(ti);
        const d = rayTri(ox, oy, oz, dx, dy, dz, ti * 12);
        if (d > 0 && d <= maxT) hits.push(d);
      }
    }
    hits.sort((a, b) => a - b);
    return hits;
  }

  /** 只考虑「法线朝 D」的顶点，找最近点。打空时的兜底 */
  function nearestVertex(px, py, pz, D, maxR) {
    const cx = Math.floor(px / CELL), cy = Math.floor(py / CELL), cz = Math.floor(pz / CELL);
    const rMax = Math.ceil(maxR / CELL);
    let best = Infinity, bi = -1;
    for (let r = 0; r <= rMax; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
        const arr = vgrid.get(key(cx + dx, cy + dy, cz + dz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (no[b] * D[0] + no[b + 1] * D[1] + no[b + 2] * D[2] < 0.15) continue;
          const d = Math.hypot(po[b] - px, po[b + 1] - py, po[b + 2] - pz);
          if (d < best) { best = d; bi = b; }
        }
      }
      if (bi >= 0 && best <= r * CELL) break;
    }
    return bi >= 0 ? { d: best, x: po[bi], y: po[bi + 1], z: po[bi + 2] } : null;
  }

  return { rayAll, nearestVertex, triCount: nTri, cellCount: tgrid.size };
})();

/**
 * 贴骨薄片。面肌本该是「距骨面 2mm 的一层薄带」，而不是一根压扁的香肠。
 *
 * 关键：中心线只打**一条**射线，宽度用直纹面推出去。
 * 上一版试过「每站 5 列各打一条射线」，实测相邻 6mm 站的命中点跳 30~48mm
 * （咬肌 47.7、降下唇 40.6），而且颊肌 48%、笑肌 58% 的列射线直接打空 ——
 * 生成出来还是碎片。这里改成：中心射线取「多命中里深度最接近上一站」的那个，
 * 深度再沿路径做中值 + 限速 + 平滑；宽度只做探测，命中不到就自动收窄。
 */
function drape(def) {
  const D = norm(def.D || [0, 0, 1]);
  const C = def.cols || 5;
  const thick = def.thick ?? 1.4;
  const layer = def.layer ?? 30;
  const gap = Math.max(def.gap ?? (layer >= 50 ? 1.2 : layer >= 40 ? 1.8 : 2.6), thick + 0.5);

  let pathLen = 0;
  for (let i = 1; i < def.path.length; i++) pathLen += len(sub(def.path[i], def.path[i - 1]));
  const S = Math.max(6, Math.min(40, Math.round(pathLen / 4) + 1));
  const P = resample(def.path, S);

  // ① 中心线沿 D 打到骨面，深度做「多命中 + 跟踪」
  const h = [];
  let fallback = 0;
  for (let s = 0; s < S; s++) {
    const p = P[s];
    const near = SKULL.nearestVertex(p[0], p[1], p[2], D, 40);
    const hits = SKULL.rayAll(
      p[0] + D[0] * 90, p[1] + D[1] * 90, p[2] + D[2] * 90,
      -D[0], -D[1], -D[2], 220
    );
    let hs = null;
    if (hits.length) {
      const cand = hits.map((t) => 90 - t); // 距 P 的有符号深度（沿 +D 为正）
      const ref = s === 0
        ? (near ? dot(sub([near.x, near.y, near.z], p), D) : cand[0])
        : h[s - 1];
      let bi = 0, bd = Infinity;
      for (let i = 0; i < cand.length; i++) {
        const d = Math.abs(cand[i] - ref);
        if (d < bd) { bd = d; bi = i; }
      }
      const tol = s === 0 ? (near ? near.d + 4 : 14) : 5;
      if (bd <= tol) hs = cand[bi];
    }
    if (hs === null) {
      fallback++;
      hs = near ? dot(sub([near.x, near.y, near.z], p), D) : 0;
    }
    h.push(hs);
  }

  // ② 深度沿路径整形：中值 → 限速 2mm/站 → 1-2-1 平滑
  {
    const med = h.slice();
    for (let s = 1; s < S - 1; s++) {
      const a = h[s - 1], b = h[s], c = h[s + 1];
      med[s] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    }
    for (let s = 1; s < S; s++) {
      const d = med[s] - med[s - 1];
      if (Math.abs(d) > 2) med[s] = med[s - 1] + Math.sign(d) * 2;
    }
    for (let s = S - 2; s >= 0; s--) {
      const d = med[s] - med[s + 1];
      if (Math.abs(d) > 2) med[s] = med[s + 1] + Math.sign(d) * 2;
    }
    for (let it = 0; it < 3; it++) {
      const cp = med.slice();
      for (let s = 1; s < S - 1; s++) cp[s] = (med[s - 1] + 2 * med[s] + med[s + 1]) / 4;
      for (let s = 0; s < S; s++) med[s] = cp[s];
    }
    for (let s = 0; s < S; s++) h[s] = med[s];
  }

  const q = P.map((p, s) => [p[0] + D[0] * h[s], p[1] + D[1] * h[s], p[2] + D[2] * h[s]]);

  // ③ 切线 / 宽度轴。B 用声明法向 × 切线，绝不用骨面法线（实测相邻站法线能转 82°）
  const T = [];
  for (let s = 0; s < S; s++) {
    const a = q[Math.max(0, s - 1)], b = q[Math.min(S - 1, s + 1)];
    let t = norm(sub(b, a));
    if (!Number.isFinite(t[0]) || len(sub(b, a)) < 1e-6) t = [0, 1, 0];
    T.push(t);
  }
  const B = [];
  for (let s = 0; s < S; s++) {
    let bb = cross(D, T[s]);
    if (len(bb) < 0.3) bb = s > 0 ? B[s - 1] : norm(cross(D, [0, 1, 0]));
    bb = norm(bb);
    if (s > 0 && dot(bb, B[s - 1]) < 0) bb = mul(bb, -1);
    B.push(bb);
  }

  // ④ 自适应半宽：两缘探测，骨面不在同一深度就收窄。
  // 阶梯必须细 + 事后沿路径平滑：粗阶梯（1/.75/.5/.35）会让相邻两站一宽一窄，
  // 渲染出来是一圈锯齿边——第一版就是这样，额腹两侧像被撕开。
  const KS = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46, 0.4, 0.34];
  // 判据是**单向**的：只允许骨面落在薄带后面（深度为负 = q 在骨外），
  // 不允许骨面跑到 q 前面（正 = 骨顶穿薄带）。原来用 |d| <= 4.5，等于允许
  // 骨顶穿 1.9mm，渲染出来薄带边缘一圈锯齿（骨面从缝里透出来）。
  const edgeOK = (qs, bs, w) => {
    const ox = qs[0] + bs[0] * w + D[0] * 60;
    const oy = qs[1] + bs[1] * w + D[1] * 60;
    const oz = qs[2] + bs[2] * w + D[2] * 60;
    const hits = SKULL.rayAll(ox, oy, oz, -D[0], -D[1], -D[2], 160);
    if (!hits.length) return false;
    const d = 60 - hits[0]; // >0 = 骨面在 q 前方（会顶穿）
    return d <= 0.6 && d >= -7;
  };
  const hw = [];
  for (let s = 0; s < S; s++) {
    const t = S === 1 ? 0 : s / (S - 1);
    const taper = 0.55 + 0.45 * Math.min(smooth01(t / 0.18), smooth01((1 - t) / 0.18));
    const w0 = lerpProfile(def.rx, t) * taper;
    let w = w0 * KS[KS.length - 1];
    for (const k of KS) {
      if (edgeOK(q[s], B[s], w0 * k) && edgeOK(q[s], B[s], -w0 * k)) { w = w0 * k; break; }
    }
    hw.push(w);
  }
  for (let it = 0; it < 4; it++) {
    const cp = hw.slice();
    for (let s = 1; s < S - 1; s++) cp[s] = (hw[s - 1] + 2 * hw[s] + hw[s + 1]) / 4;
    for (let s = 0; s < S; s++) hw[s] = cp[s];
  }

  // ⑤ 格点（直纹面）
  const g = [];
  for (let s = 0; s < S; s++) {
    const row = [];
    for (let c = 0; c < C; c++) {
      const u = C === 1 ? 0 : (c / (C - 1)) * 2 - 1;
      const w = u * hw[s];
      row.push([q[s][0] + B[s][0] * w, q[s][1] + B[s][1] * w, q[s][2] + B[s][2] * w]);
    }
    g.push(row);
  }

  const nAt = (s, c) => {
    const s0 = g[Math.max(0, s - 1)][c], s1 = g[Math.min(S - 1, s + 1)][c];
    const c0 = g[s][Math.max(0, c - 1)], c1 = g[s][Math.min(C - 1, c + 1)];
    let n = cross(sub(s1, s0), sub(c1, c0));
    if (len(n) < 1e-6) n = D;
    n = norm(n);
    if (dot(n, D) < 0) n = mul(n, -1);
    return n;
  };

  const pos = [];
  const nrm = [];
  const si = [];
  const ts = [];
  const idx = [];

  // 顶点是按「同一站先外后内」交错排布的（外 C 个、内 C 个、下一站…），
  // 所以索引必须按 2C 的步长算。写成 s*C+c 会把外表面连到别的站的内表面，
  // 渲染出来是一条条错位的带子 + 边缘锯齿。
  const vOut = (s, c) => s * 2 * C + c;
  const vIn = (s, c) => s * 2 * C + C + c;
  for (let s = 0; s < S; s++) {
    const t = S === 1 ? 0 : s / (S - 1);
    for (let c = 0; c < C; c++) {
      const p = g[s][c];
      const n = nAt(s, c);
      pos.push(p[0] + D[0] * gap, p[1] + D[1] * gap, p[2] + D[2] * gap);
      nrm.push(n[0], n[1], n[2]);
      si.push(s); ts.push(t);
    }
    for (let c = 0; c < C; c++) {
      const p = g[s][c];
      const n = nAt(s, c);
      pos.push(p[0] + D[0] * (gap - thick), p[1] + D[1] * (gap - thick), p[2] + D[2] * (gap - thick));
      nrm.push(-n[0], -n[1], -n[2]);
      si.push(s); ts.push(t);
    }
  }

  // 外表面（法线朝 +D：(a,c,b)）、内表面反向
  for (let s = 0; s < S - 1; s++) {
    for (let c = 0; c < C - 1; c++) {
      const a = vOut(s, c), b = vOut(s, c + 1), cu = vOut(s + 1, c), d = vOut(s + 1, c + 1);
      idx.push(a, cu, b, b, cu, d);
      const ia = vIn(s, c), ib = vIn(s, c + 1), ic = vIn(s + 1, c), id = vIn(s + 1, c + 1);
      idx.push(ia, ib, ic, ib, id, ic);
    }
  }
  // 两侧壁（法线 ±B）
  for (let s = 0; s < S - 1; s++) {
    // c = 0 边：-B
    let o0 = vOut(s, 0), o1 = vOut(s + 1, 0), i0 = vIn(s, 0), i1 = vIn(s + 1, 0);
    idx.push(o0, i0, o1, o1, i0, i1);
    // c = C-1 边：+B
    o0 = vOut(s, C - 1); o1 = vOut(s + 1, C - 1); i0 = vIn(s, C - 1); i1 = vIn(s + 1, C - 1);
    idx.push(o0, o1, i0, o1, i1, i0);
  }
  // 两端封口（法线 ∓T）
  for (let c = 0; c < C - 1; c++) {
    let o0 = vOut(0, c), o1 = vOut(0, c + 1), i0 = vIn(0, c), i1 = vIn(0, c + 1);
    idx.push(o0, o1, i0, o1, i1, i0);
    const e = S - 1;
    o0 = vOut(e, c); o1 = vOut(e, c + 1); i0 = vIn(e, c); i1 = vIn(e, c + 1);
    idx.push(o0, i0, o1, o1, i0, i1);
  }

  let cx = 0, cy = 0, cz = 0;
  const nv = pos.length / 3;
  for (let i = 0; i < pos.length; i += 3) { cx += pos[i]; cy += pos[i + 1]; cz += pos[i + 2]; }

  return {
    pos: new Float32Array(pos),
    nrm: new Float32Array(nrm),
    idx: new Uint32Array(idx),
    t: new Float32Array(ts),
    si: new Int32Array(si),
    pts: q,
    ring: C,
    seg: S,
    centroid: [cx / nv, cy / nv, cz / nv],
    drapeStat: { S, C, fallback, maxJump: maxJumpOf(h), gap, minHw: Math.min(...hw), maxHw: Math.max(...hw) },
  };
}

function maxJumpOf(h) {
  let m = 0;
  for (let i = 1; i < h.length; i++) m = Math.max(m, Math.abs(h[i] - h[i - 1]));
  return m;
}

const genParts = [];
// Z-Anatomy 的周围神经已经在 build-atlas 里追加（逐条真实建模），
// 这里就不再生成那批手工估路径的管状神经，否则两套会重叠打架。
const HAS_ZAN_NERVES = fs.existsSync('tools/.cache/zanatomy-parts.json')
  && process.env.WITH_ZAN !== '0';

for (const def of EXTRA_PARTS) {
  if (HAS_ZAN_NERVES && def.kind === 'nerve') continue;
  // 头部肌肉已由 Z-Anatomy 提供（额肌/颞肌/咬肌/表情肌/帽状腱膜），
  // 再叠一层程序化薄片就是双份 z-fighting。
  if (HAS_ZAN_NERVES && def.kind === 'muscle' && def.region === 'head') continue;
  const g = def.shape === 'ring' ? buildRing(def) : def.shape === 'drape' ? drape(def) : sweep(def);
  genParts.push({ def, g });
  const vCount = g.pos.length / 3;

  // 权重按采样点算一次，环上的顶点共用 —— 同一个截面上的权重必须一致，
  // 否则管子会沿圆周被撕开（环向边长只有几毫米，一点点权重差就是折痕）。
  // autoBind 里已经保证「只有链上相邻两根骨 + 沿路径限速」，
  // 所以这里不再做网格平滑：平滑会把第三根骨混进来，量化时又被丢掉，
  // 反而制造出新的断层。
  const perSample = chainBind(def, g.pts);
  for (let i = 0; i < vCount; i++) {
    const w = perSample[g.si[i]];
    skinNew.push(w[0], w[1], w[2], w[3]);
  }
  for (let i = 0; i < g.idx.length; i++) idxNew.push(g.idx[i] + vCur);

  posNew.push(Buffer.from(g.pos.buffer, g.pos.byteOffset, g.pos.byteLength));
  nrmNew.push(Buffer.from(g.nrm.buffer, g.nrm.byteOffset, g.nrm.byteLength));

  newPartsMeta.push({
    rep: def.rep || `X${String(newPartsMeta.length + 1).padStart(4, '0')}`,
    fma: null,
    name_en: def.en,
    zh: def.zh,
    kind: def.kind,
    muscle: def.muscle || null,
    group: def.group || null,
    sub: def.sub || null,
    bone: null,
    layer: def.layer,
    region: def.region,
    // 系统归属：补建件没有 build-atlas 的 systemOf，必须在这里补，
    // 否则它们的 system 是 undefined，会被前端当成「器官」——关掉器官时
    // 面肌和四肢神经一起消失，配色也会变成器官色。
    system: def.system || (def.kind === 'muscle' ? 'muscular'
      : def.kind === 'nerve' ? 'nervous'
      : def.kind === 'vessel' ? 'vascular'
      : def.kind === 'fascia' ? 'fascia'
      : 'organ'),
    side: def.side || 'M',
    vOffset: vCur,
    vCount,
    iOffset: iCur,
    iCount: g.idx.length,
    centroid: g.centroid.map((v) => Math.round(v * 10) / 10),
    tris: g.idx.length / 3,
    // 给 viewer 反推「这个顶点在管子上的哪个位置」用：顶点布局是 s*ring+r，
    // 末尾加 2 个端盖中心点，所以 t 完全由序号决定，不需要额外数据通道。
    shape: def.shape || 'tube',
    ring: g.ring,
    seg: g.seg,
    td: def.kind === 'muscle' && def.shape !== 'ring' && def.shape !== 'drape' && def.tendon !== false
      ? [def.tendonSpan ?? TSPAN, def.tendonScale ?? TSCALE]
      : null,
  });

  genParts[genParts.length - 1].meta = newPartsMeta[newPartsMeta.length - 1];

  vCur += vCount;
  iCur += g.idx.length;
  stat[def.kind] = (stat[def.kind] || 0) + 1;
  stat.tris += g.idx.length / 3;
}

console.log(`生成 ${EXTRA_PARTS.length} 件（肌肉 ${stat.muscle || 0} / 神经 ${stat.nerve || 0}），${Math.round(stat.tris)} 面`);
console.log(`顶点 ${oldV} → ${vCur}（+${vCur - oldV}），索引 ${oldI} → ${iCur}`);

// 贴骨薄片的构建期体检：站跳、回退、半宽、NaN。任何一项超限都直接失败，
// 免得把「碎片脸」又悄悄画进资产里。
{
  const dr = genParts.filter((gp) => gp.def.shape === 'drape');
  if (dr.length) {
    let bad = 0;
    console.log(`\n贴骨薄片 ${dr.length} 件（颅骨 ${SKULL.triCount} 面 / ${SKULL.cellCount} 格）：`);
    for (const gp of dr) {
      const s = gp.g.drapeStat;
      const nan = gp.g.pos.some((v) => !Number.isFinite(v));
      const flag = nan || s.maxJump > 2.5 || s.fallback > s.S * 0.5;
      if (flag) bad++;
      console.log(
        `  ${flag ? '✗' : ' '} ${String(gp.def.zh).padEnd(8)} ${gp.def.side} 站${String(s.S).padStart(2)} ` +
        `跳${s.maxJump.toFixed(1)}mm 回退${s.fallback}/${s.S} 半宽${s.minHw.toFixed(1)}~${s.maxHw.toFixed(1)} gap${s.gap}` +
        (nan ? ' NaN!' : '')
      );
    }
    if (bad) {
      console.error(`\n贴骨薄片有 ${bad} 件不达标（站跳>2.5mm / 回退过半 / NaN），终止。`);
      process.exit(1);
    }
  }
}

// ---------------------------------------------------------------- 内收：拉回悬出体表的神经/面肌
// 神经与头部面肌的 path 是按解剖位置估的，模型缺皮下脂肪与部分肌肉，导致它们
// 悬在体表外（探针量出 12~63mm）。这里把距体表 >RETRACT 的顶点沿「最近体表点方向」
// 拉回到距体表 TARGET mm，并重算被改结构的法线。原始结构 + 非目标生成结构 = 体表。
const RETRACT = 8;
const TARGET = 3;
const RCELL = 4;
const isTarget = (def) => def.shape !== 'drape'
  && (def.kind === 'nerve' || (def.kind === 'muscle' && def.id === 'latissimus_dorsi'));
// 四肢神经内收时禁止「向内（朝身体中线）大幅拉」：
// 腋窝/腹股沟这些凹陷里，最近的体表点往往是胸壁或对侧大腿，一拉就把神经
// 焊到肋骨上（图2「神经从肋骨过来」的次因）。内收只允许朝肢体自身的表面走。
// 只有上肢需要这条护栏：腋窝里最近的体表点是胸壁，一拉就把臂丛焊到肋骨上。
// 下肢/足/手的凹陷（腹股沟、踝、指蹼）没有这个问题，套上反而会让末梢神经
// 留在原地悬空（实测第 2 趾背支近端会飘到 38mm）。
const LIMB_REGION = new Set(['arm', 'shoulder', 'forearm']);
const INBOARD_MAX = 8;

const grid = new Map();
const rkey = (cx, cy, cz) => cx + ',' + cy + ',' + cz;
const putGrid = (x, y, z) => {
  const k = rkey(Math.floor(x / RCELL), Math.floor(y / RCELL), Math.floor(z / RCELL));
  let a = grid.get(k);
  if (!a) { a = []; grid.set(k, a); }
  a.push(x, y, z);
};
{
  // 只用「体表类」结构建网格：器官与血管在体腔内部，如果也算进去，
  // 腹部的神经会被吸到胃/肠表面上（最近点判定），等于把神经埋进内脏。
  const po = new Float32Array(posOld.buffer, posOld.byteOffset, posOld.length / 4);
  for (const p of baseMeta.parts) {
    if (p.kind === 'organ' || p.kind === 'vessel') continue;
    for (let i = 0; i < p.vCount; i++) {
      const b = (p.vOffset + i) * 3;
      putGrid(po[b], po[b + 1], po[b + 2]);
    }
  }
}
for (const gp of genParts) {
  if (isTarget(gp.def) || gp.def.shape === 'drape') continue;
  const p = gp.g.pos;
  for (let i = 0; i < p.length; i += 3) putGrid(p[i], p[i + 1], p[i + 2]);
}

function nearestBody(x, y, z) {
  const cx = Math.floor(x / RCELL), cy = Math.floor(y / RCELL), cz = Math.floor(z / RCELL);
  let best = Infinity, bx = x, by = y, bz = z;
  for (let r = 0; r <= 30; r++) {
    for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
      const arr = grid.get(rkey(cx + dx, cy + dy, cz + dz));
      if (!arr) continue;
      for (let j = 0; j < arr.length; j += 3) {
        const dx2 = arr[j] - x, dy2 = arr[j + 1] - y, dz2 = arr[j + 2] - z;
        const d = dx2 * dx2 + dy2 * dy2 + dz2 * dz2;
        if (d < best) { best = d; bx = arr[j]; by = arr[j + 1]; bz = arr[j + 2]; }
      }
    }
    if (best < Infinity && best <= (r * RCELL) * (r * RCELL)) break;
  }
  return { d: Math.sqrt(best), bx, by, bz };
}

function recomputeNormals(pos, idx) {
  const nrm = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    nrm[a] += nx; nrm[a + 1] += ny; nrm[a + 2] += nz;
    nrm[b] += nx; nrm[b + 1] += ny; nrm[b + 2] += nz;
    nrm[c] += nx; nrm[c + 1] += ny; nrm[c + 2] += nz;
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]);
    if (l > 0) { nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l; }
  }
  return nrm;
}

let retracted = 0;
let skippedInboard = 0;
for (const gp of genParts) {
  if (!isTarget(gp.def)) continue;
  const p = gp.g.pos;
  const limb = LIMB_REGION.has(gp.def.region);
  const sign = gp.def.side === 'L' ? -1 : 1; // 右半身：+x 指向中线（内侧）
  let moved = false;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    const nb = nearestBody(x, y, z);
    if (nb.d > RETRACT) {
      // 朝内侧最多走 INBOARD_MAX mm：超过说明最近点不是肢体表面，而是胸壁/对侧
      if (limb && sign * (nb.bx - x) > INBOARD_MAX) { skippedInboard++; continue; }
      const t = TARGET / nb.d;
      p[i] = nb.bx + (x - nb.bx) * t;
      p[i + 1] = nb.by + (y - nb.by) * t;
      p[i + 2] = nb.bz + (z - nb.bz) * t;
      retracted++;
      moved = true;
    }
  }
  if (moved) {
    gp.g.nrm.set(recomputeNormals(p, gp.g.idx));
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < p.length; i += 3) { cx += p[i]; cy += p[i + 1]; cz += p[i + 2]; }
    const n = p.length / 3;
    gp.meta.centroid = [Math.round((cx / n) * 10) / 10, Math.round((cy / n) * 10) / 10, Math.round((cz / n) * 10) / 10];
  }
}
console.log(`内收：${retracted} 个顶点拉回体表（阈值 ${RETRACT}mm → 距表 ${TARGET}mm），四肢跳过向内侧的 ${skippedInboard} 个`);

if (DRY) process.exit(0);

// ---------------------------------------------------------------- 重排二进制
// 布局必须是 [全部位置][全部法线][全部索引]，所以不能简单 append 到尾部，
// 得按新的三段长度重拼一次。24MB 的 Buffer 拼接，耗时在百毫秒量级。
const newPosBytes = vCur * 12;
const newNrmBytes = vCur * 12;
const newIdxBytes = iCur * 4;
const out = Buffer.alloc(newPosBytes + newNrmBytes + newIdxBytes);
posOld.copy(out, 0);
let o = oldV * 12;
for (const b of posNew) {
  b.copy(out, o);
  o += b.byteLength;
}
const nrmStart = newPosBytes;
nrmOld.copy(out, nrmStart);
o = nrmStart + oldV * 12;
for (const b of nrmNew) {
  b.copy(out, o);
  o += b.byteLength;
}
const idxStart = newPosBytes + newNrmBytes;
idxOld.copy(out, idxStart);
// idxNew 是一串 JS number，要连同顶点基址一起打包成 Uint32 才是一次拷贝
Buffer.from(new Uint32Array(idxNew).buffer).copy(out, idxStart + oldI * 4);

meta.vertexCount = vCur;
meta.indexCount = iCur;
meta.offsets = { position: 0, normal: nrmStart, index: idxStart };
meta.parts = meta.parts.concat(newPartsMeta);
meta.extraV = EXTRA_VERSION;
meta.skin = { ...(meta.skin || {}), file: 'skin.bin', bytesPerVertex: 4, vertexCount: vCur, boneCount: skel.bones.length };

fs.writeFileSync(binPath, out);
fs.writeFileSync(atlasPath, JSON.stringify(meta));

const skinOut = Buffer.concat([skinOld, Buffer.from(skinNew)]);
fs.writeFileSync(skinPath, skinOut);

// ---------------------------------------------------------------- 知识库合并
// 几何有了但 muscles.json 没有条目时，面板会显示「暂无三维网格」的反面——
// 有网格却点不出知识卡。两者必须同批写入。
if (EXTRA_MUSCLES.length) {
  const kb = readMeta(musclePath);
  const byId = new Map(kb.muscles.map((m) => [m.id, m]));
  let added = 0;
  const skipped = [];
  for (const m of EXTRA_MUSCLES) {
    // 已有条目一律不动：知识库里原有的写法（拉丁全称、actions 带 joint/role）
    // 比随手补的草稿规范，覆盖等于降级。
    if (byId.has(m.id)) {
      skipped.push(m.zh);
      continue;
    }
    byId.set(m.id, m);
    added++;
  }
  kb.muscles = [...byId.values()];
  fs.writeFileSync(musclePath, JSON.stringify(kb, null, 1));
  console.log(`知识库：新增 ${added} 条，共 ${kb.muscles.length} 条${skipped.length ? `（已存在跳过：${skipped.join('、')}）` : ''}`);
}

console.log(`写出 ${binPath}  ${(out.length / 1048576).toFixed(1)} MB`);
console.log(`写出 ${skinPath}  ${(skinOut.length / 1048576).toFixed(2)} MB`);
console.log(`结构 ${meta.parts.length} 件`);
