/**
 * build-head-organs.mjs — 生成头部眼球 + 耳廓（逐顶点配色），写入独立小文件。
 *
 * 皮肤壳已删（用户要求），头部是「颅骨 + 面肌」。这里补两块解剖结构，不改 anatomy.bin：
 *   - 眼球：UV 球 r=11.2，巩膜白 + 球面贴合的虹膜/瞳孔圆帽（不再是「一圈顶点 = 方块瞳孔」）
 *   - 耳廓：椭圆凹面耳甲 + 耳轮环（弧 260°）+ 耳屏 + 耳垂
 * 全部刚性绑 head 骨（bone index 4），随头部一起摆。
 *
 * 输出 product/data/head-organs.{bin,json}，由 viewer.loadHeadOrgans 加载。
 *   node tools/build-head-organs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DATA = process.argv.find((a) => a.startsWith('--data='))?.slice(7) || 'product/data';

// 眼球：成人眼球直径约 24mm。球心放在眶缘（z≈177）之后 20mm，前极 z≈168，
// 略退于眶缘 —— 上一版球心 z=155、前极 167.5 正好顶到眶缘，看着像凸眼。
const EYE = { x: 25.5, y: 1516, z: 153, r: 11.2 };
const SEG_U = 40, SEG_V = 24;
const PUPIL_ANG = 11;   // 瞳孔半角（度）→ 球面半径约 2.1mm
const IRIS_ANG = 33;    // 虹膜半角（度）→ 球面半径约 6.1mm
const SCLERA = [238, 234, 226];
const IRIS = [108, 76, 50];
const PUPIL = [16, 15, 16];

// 耳廓（右侧在 +x，左侧镜像）：外耳道口大致在 (±72, 1495, 96)，
// 耳廓主体在其后下方。真实耳廓约 60mm 高、32mm 宽。
const EAR = { x: 75, y: 1495, z: 86, a: 27, b: 15, depth: 3.0 };
const EAR_COLOR = [228, 192, 174];

const parts = { pos: [], nrm: [], col: [], idx: [] };
let vBase = 0;
const push = (g) => {
  for (let i = 0; i < g.pos.length; i += 3) {
    parts.pos.push(g.pos[i], g.pos[i + 1], g.pos[i + 2]);
    parts.nrm.push(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]);
    parts.col.push(g.col[i], g.col[i + 1], g.col[i + 2]);
  }
  for (const t of g.idx) parts.idx.push(t + vBase);
  vBase += g.pos.length / 3;
};
/** 镜像到左半边：x 取反 */
const mirrorX = (g) => ({
  pos: g.pos.map((v, i) => (i % 3 === 0 ? -v : v)),
  nrm: g.nrm.map((v, i) => (i % 3 === 0 ? -v : v)),
  col: g.col,
  idx: g.idx,
});

// ------------------------------------------------------------------ 眼球
function eyeball(cx, cy, cz) {
  const pos = [], nrm = [], col = [], idx = [];
  const r = EYE.r;
  for (let v = 0; v <= SEG_V; v++) {
    const phi = (v / SEG_V) * Math.PI;
    for (let u = 0; u <= SEG_U; u++) {
      const th = (u / SEG_U) * Math.PI * 2;
      const x = r * Math.sin(phi) * Math.cos(th);
      const y = r * Math.cos(phi);
      const z = r * Math.sin(phi) * Math.sin(th); // 前极在 +z
      pos.push(cx + x, cy + y, cz + z);
      nrm.push(x / r, y / r, z / r);
      col.push(...SCLERA);
    }
  }
  for (let v = 0; v < SEG_V; v++) {
    for (let u = 0; u < SEG_U; u++) {
      const a = v * (SEG_U + 1) + u;
      const b = a + SEG_U + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return { pos, nrm, col, idx };
}

/**
 * 球面圆帽（贴合球面）。虹膜/瞳孔用这个，而不是「按极角整片染色」：
 * 染色只能跟着球的分段走，9° 的瞳孔只覆盖一圈顶点，屏幕上就是方块。
 */
function sphericalCap(cx, cy, cz, R, a0, a1, color, seg = 44, rings = 4) {
  const pos = [], nrm = [], col = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const a = a0 + ((a1 - a0) * i) / rings;
    for (let j = 0; j <= seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      const dx = Math.sin(a) * Math.cos(th);
      const dy = Math.sin(a) * Math.sin(th);
      const dz = Math.cos(a);
      pos.push(cx + R * dx, cy + R * dy, cz + R * dz);
      nrm.push(dx, dy, dz);
      col.push(...color);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      const A = i * (seg + 1) + j, B = A + 1, C = A + seg + 1, D = C + 1;
      idx.push(A, C, B, B, C, D);
    }
  }
  return { pos, nrm, col, idx };
}

// ------------------------------------------------------------------ 耳廓
/** 耳甲：椭圆凹面碗。中心要比边缘深 7~8mm 才像「窝」，原来只深 3mm，看着像一顶圆盘 */
function concha(cx, cy, cz) {
  const pos = [], nrm = [], col = [], idx = [];
  const RS = 28, RR = 7;
  for (let i = 0; i <= RR; i++) {
    const u = i / RR;
    for (let j = 0; j <= RS; j++) {
      const th = (j / RS) * Math.PI * 2;
      const ey = Math.cos(th) * EAR.a * u;
      const ez = Math.sin(th) * EAR.b * u;
      // 边缘略外张（+3.0），碗心向内凹（−4.8）
      const x = cx + (3.0 * u * u - 4.0 * (1 - u * u));
      pos.push(x, cy + ey, cz + ez);
      nrm.push(...norm3(1, -0.10 * Math.cos(th) * u, -0.10 * Math.sin(th) * u));
      col.push(...EAR_COLOR);
    }
  }
  for (let i = 0; i < RR; i++) {
    for (let j = 0; j < RS; j++) {
      const A = i * (RS + 1) + j, B = A + 1, C = A + RS + 1, D = C + 1;
      idx.push(A, B, C, B, D, C);
    }
  }
  return { pos, nrm, col, idx };
}

/**
 * 沿任意折线扫掠圆管（用来做耳轮脚这类「细脊」）。
 * pts 是 [x,y,z] 序列，radii 逐点半径。
 */
function tube(pts, radii, color, RING = 10, closed = false) {
  const pos = [], nrm = [], col = [], idx = [];
  const n = pts.length;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tan = norm(sub(b, a));
    if (!Number.isFinite(tan[0])) tan = [0, 1, 0];
    let e1 = norm(cross(tan, [1, 0, 0]));
    if (!Number.isFinite(e1[0]) || Math.hypot(...e1) < 1e-6) e1 = norm(cross(tan, [0, 0, 1]));
    const e2 = norm(cross(tan, e1));
    const r = radii[i];
    for (let j = 0; j < RING; j++) {
      const th = (j / RING) * Math.PI * 2;
      const cp = Math.cos(th), sp = Math.sin(th);
      const nx = e1[0] * cp + e2[0] * sp;
      const ny = e1[1] * cp + e2[1] * sp;
      const nz = e1[2] * cp + e2[2] * sp;
      pos.push(pts[i][0] + nx * r, pts[i][1] + ny * r, pts[i][2] + nz * r);
      nrm.push(nx, ny, nz);
      col.push(...color);
    }
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const i2 = (i + 1) % n;
    for (let j = 0; j < RING; j++) {
      const j2 = (j + 1) % RING;
      const A = i * RING + j, B = i * RING + j2, C = i2 * RING + j, D = i2 * RING + j2;
      idx.push(A, C, B, B, C, D);
    }
  }
  return { pos, nrm, col, idx };
}

/** 耳轮脚：从耳轮前上端向内横行的那条脊，把耳甲分成「耳甲艇 / 耳甲腔」 */
function crusHelix(cx, cy, cz) {
  const p0y = cy + EAR.a * Math.cos(0.85);   // 约 49°
  const p0z = cz + EAR.b * Math.sin(0.85);
  const P0 = [cx + 2.8, p0y, p0z];
  const P1 = [cx + 2.6, cy + 9, cz + 10];
  const P2 = [cx + 2.0, cy - 3, cz + 4];
  const pts = [], radii = [];
  const N = 16;
  for (let i = 0; i <= N; i++) {
    const t = i / N, mt = 1 - t;
    pts.push([
      mt * mt * P0[0] + 2 * mt * t * P1[0] + t * t * P2[0],
      mt * mt * P0[1] + 2 * mt * t * P1[1] + t * t * P2[1],
      mt * mt * P0[2] + 2 * mt * t * P1[2] + t * t * P2[2],
    ]);
    radii.push(3.6 * (1 - t) + 1.9 * t);
  }
  return tube(pts, radii, EAR_COLOR, 10);
}

/** 耳轮：椭圆环的一段弧（缺口留在前下方，那里是耳屏/外耳道口） */
function helix(cx, cy, cz, t0, t1, tubeA, tubeB, colr) {
  const pos = [], nrm = [], col = [], idx = [];
  const SM = 40, Sm = 12;
  for (let i = 0; i <= SM; i++) {
    const th = t0 + ((t1 - t0) * i) / SM;
    const ct = Math.cos(th), st = Math.sin(th);
    const ry = cy + EAR.a * ct;
    const rz = cz + EAR.b * st;
    // 环切线方向（在 y-z 平面内）
    const ty = -EAR.a * st, tz = EAR.b * ct;
    const tl = Math.hypot(ty, tz) || 1;
    // 环外法向
    const oy = (ct * EAR.b) / EAR.a, oz = (st * EAR.a) / EAR.b;
    const ol = Math.hypot(oy, oz) || 1;
    for (let j = 0; j <= Sm; j++) {
      const ph = (j / Sm) * Math.PI * 2;
      const cp = Math.cos(ph), sp = Math.sin(ph);
      // 截面：一个轴沿 x（厚度），一个轴沿环外法向（宽度）
      const x = cx + tubeB * cp;
      const y = ry + (oy / ol) * tubeA * sp;
      const z = rz + (oz / ol) * tubeA * sp;
      pos.push(x, y, z);
      nrm.push(...norm3(cp, (oy / ol) * sp, (oz / ol) * sp));
      col.push(...colr);
    }
  }
  for (let i = 0; i < SM; i++) {
    for (let j = 0; j < Sm; j++) {
      const A = i * (Sm + 1) + j, B = A + 1, C = A + Sm + 1, D = C + 1;
      idx.push(A, C, B, B, C, D);
    }
  }
  return { pos, nrm, col, idx };
}

function sphere(cx, cy, cz, r, color, sx = 1, sy = 1, sz = 1) {
  const pos = [], nrm = [], col = [], idx = [];
  const SU = 18, SV = 12;
  for (let v = 0; v <= SV; v++) {
    const phi = (v / SV) * Math.PI;
    for (let u = 0; u <= SU; u++) {
      const th = (u / SU) * Math.PI * 2;
      const dx = Math.sin(phi) * Math.cos(th), dy = Math.cos(phi), dz = Math.sin(phi) * Math.sin(th);
      pos.push(cx + dx * r * sx, cy + dy * r * sy, cz + dz * r * sz);
      nrm.push(dx, dy, dz);
      col.push(...color);
    }
  }
  for (let v = 0; v < SV; v++) {
    for (let u = 0; u < SU; u++) {
      const a = v * (SU + 1) + u;
      const b = a + SU + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return { pos, nrm, col, idx };
}

function norm3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** 绕「经过 (cx,cz) 的竖轴」旋转。耳廓平面不能正对矢状面，
 *  否则从正面只看得到一条边（上一版侧面像根天线就是这个原因）。 */
function rotY(g, cx, cz, deg) {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const pos = [], nrm = [];
  for (let i = 0; i < g.pos.length; i += 3) {
    const dx = g.pos[i] - cx, dz = g.pos[i + 2] - cz;
    pos.push(cx + dx * c + dz * s, g.pos[i + 1], cz - dx * s + dz * c);
    const nx = g.nrm[i], nz = g.nrm[i + 2];
    nrm.push(nx * c + nz * s, g.nrm[i + 1], -nx * s + nz * c);
  }
  return { pos, nrm, col: g.col, idx: g.idx };
}

// ------------------------------------------------------------------ 组装
const eye = eyeball(EYE.x, EYE.y, EYE.z);
const iris = sphericalCap(EYE.x, EYE.y, EYE.z, EYE.r + 0.18, 0.002, (IRIS_ANG * Math.PI) / 180, IRIS);
const pupil = sphericalCap(EYE.x, EYE.y, EYE.z, EYE.r + 0.36, 0.002, (PUPIL_ANG * Math.PI) / 180, PUPIL);

const earPlate = rotY(concha(EAR.x, EAR.y, EAR.z), EAR.x, EAR.z, 24);
// 缺口留在前下方（th≈40°..140° 之间）：从 140° 绕过顶部、后方、底部到 400°(＝40°)
const earRim = rotY(helix(EAR.x + 0.8, EAR.y, EAR.z, (140 * Math.PI) / 180, (400 * Math.PI) / 180, 2.7, 1.9, EAR_COLOR), EAR.x, EAR.z, 24);
// 耳轮脚：耳甲艇与耳甲腔之间的那条横行脊
const earCrus = rotY(crusHelix(EAR.x, EAR.y, EAR.z), EAR.x, EAR.z, 24);
const tragus = rotY(sphere(EAR.x + 2.0, EAR.y - 5, EAR.z + EAR.b * 0.80, 3.4, EAR_COLOR, 0.8, 1.1, 0.9), EAR.x, EAR.z, 24);
const lobe = rotY(sphere(EAR.x + 0.2, EAR.y - EAR.a - 1.5, EAR.z + 1.5, 5.0, EAR_COLOR, 0.6, 1.0, 0.9), EAR.x, EAR.z, 24);

const right = [eye, iris, pupil, earPlate, earRim, earCrus, tragus, lobe];
for (const g of right) push(g);
for (const g of right) push(mirrorX(g));

const vc = parts.pos.length / 3;
const ic = parts.idx.length;
const pos = new Float32Array(parts.pos);
const nrm = new Float32Array(parts.nrm);
const col = new Uint8Array(parts.col);
const idx = new Uint32Array(parts.idx);

// 布局 [position][normal][color][index]
// color 每顶点 3 字节，会把 index 段顶到非 4 字节对齐，Uint32Array 读不了，
// 所以 color 段补齐到 4 字节边界（只多 0~3 个填充字节）。
const pBytes = vc * 12, nBytes = vc * 12, cBytes = vc * 3, iBytes = ic * 4;
const cPadded = Math.ceil(cBytes / 4) * 4;
const out = Buffer.alloc(pBytes + nBytes + cPadded + iBytes);
Buffer.from(pos.buffer).copy(out, 0);
Buffer.from(nrm.buffer).copy(out, pBytes);
Buffer.from(col.buffer).copy(out, pBytes + nBytes);
Buffer.from(idx.buffer).copy(out, pBytes + nBytes + cPadded);

const meta = {
  file: 'head-organs.bin',
  vertexCount: vc,
  indexCount: ic,
  offsets: { position: 0, normal: pBytes, color: pBytes + nBytes, index: pBytes + nBytes + cPadded },
};

fs.writeFileSync(path.join(DATA, 'head-organs.bin'), out);
fs.writeFileSync(path.join(DATA, 'head-organs.json'), JSON.stringify(meta, null, 1));
console.log(`写出 head-organs：${vc} 顶点 / ${(ic / 3).toFixed(0)} 面 / ${(out.length / 1024).toFixed(1)} KB`);
