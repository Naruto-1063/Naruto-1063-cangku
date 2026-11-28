/**
 * check-extra.mjs — 补建结构的几何体检（纯数值，不出图）。
 *
 * render-extra 出图靠眼睛看，131 件里哪几十件越界根本看不过来；而且图里
 * 前后遮挡之后，一个「长到皮外 30mm」的肌肉可能只是露出一个小角。
 * 这里换一套自动判决：
 *
 *   1) 把原有结构（肌肉/筋膜/骨）的三角形撒进 18mm 体素，膨胀 1 圈后
 *      从包围盒外面做 flood fill —— 填不到的空腔就是「身体内部」。
 *   2) 每个新顶点查一次体素，落在外面就记一笔，并统计越界方向（x/y/z 哪一侧）。
 *   3) 按结构汇总：越界顶点占比、最大越界深度、越界主方向。
 *
 * 越界深度用「多源 BFS 距离场」近似，单位是体素 × 18mm。
 *
 *   node tools/check-extra.mjs
 *   node tools/check-extra.mjs --data=product/data --tol=25
 */
import fs from 'node:fs';
import path from 'node:path';

const argOf = (k, dflt) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) || dflt;
const DATA = argOf('data', 'product/data');
// 容许越界多少毫米还当「没问题」：面肌本来就贴在皮肤下、皮下脂肪层
// 没有被建模，给 25mm 的宽容度，超过就说明确实长到外面了。
const TOL = Number(argOf('tol', '25'));
const CELL = Number(argOf('cell', '18'));

const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'atlas.json'), 'utf8'));
const buf = fs.readFileSync(path.join(DATA, 'anatomy.bin'));
const pos = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, meta.vertexCount * 3);
const idx = new Uint32Array(buf.buffer, buf.byteOffset + meta.offsets.index, meta.indexCount);

const isX = (p) => /^XA/.test(p.rep || '');
const old = meta.parts.filter((p) => !isX(p));
const extra = meta.parts.filter(isX);

// ------------------------------------------------------------------ 体素化
let minX = Infinity, minY = Infinity, minZ = Infinity;
let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
for (let i = 0; i < pos.length; i += 3) {
  const x = pos[i], y = pos[i + 1], z = pos[i + 2];
  if (x < minX) minX = x; if (x > maxX) maxX = x;
  if (y < minY) minY = y; if (y > maxY) maxY = y;
  if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
}
const PAD = 3; // 每边留 3 个体素，flood fill 才有地方起步
const OX = minX - PAD * CELL, OY = minY - PAD * CELL, OZ = minZ - PAD * CELL;
const NX = Math.ceil((maxX - minX) / CELL) + PAD * 2 + 1;
const NY = Math.ceil((maxY - minY) / CELL) + PAD * 2 + 1;
const NZ = Math.ceil((maxZ - minZ) / CELL) + PAD * 2 + 1;
const N = NX * NY * NZ;
const solid = new Uint8Array(N); // 1 = 表面，2 = 内部

const vidx = (x, y, z) => (z * NY + y) * NX + x;
const cellOf = (px, py, pz) => {
  const cx = Math.round((px - OX) / CELL);
  const cy = Math.round((py - OY) / CELL);
  const cz = Math.round((pz - OZ) / CELL);
  if (cx < 0 || cy < 0 || cz < 0 || cx >= NX || cy >= NY || cz >= NZ) return -1;
  return vidx(cx, cy, cz);
};

// 三角形撒点：三个顶点 + 三条边中点 + 重心。18mm 体素下顶点间距本来就 5mm 上下，
// 这样撒完表面基本是连通的，个别针孔后面膨胀一圈会补掉。
let splat = 0;
for (const p of old) {
  for (let t = 0; t < p.iCount; t += 3) {
    const a = idx[p.iOffset + t] * 3;
    const b = idx[p.iOffset + t + 1] * 3;
    const c = idx[p.iOffset + t + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
    const cx0 = pos[c], cy0 = pos[c + 1], cz0 = pos[c + 2];
    const put = (x, y, z) => {
      const k = cellOf(x, y, z);
      if (k >= 0 && !solid[k]) { solid[k] = 1; splat++; }
    };
    put(ax, ay, az); put(bx, by, bz); put(cx0, cy0, cz0);
    put((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    put((bx + cx0) / 2, (by + cy0) / 2, (bz + cz0) / 2);
    put((cx0 + ax) / 2, (cy0 + ay) / 2, (cz0 + az) / 2);
    put((ax + bx + cx0) / 3, (ay + by + cy0) / 3, (az + bz + cz0) / 3);
  }
}

// 膨胀 1 圈：把三角面之间的针孔补上，否则 flood fill 会从缝里钻进「体内」
const shell = solid.slice();
for (let z = 1; z < NZ - 1; z++) {
  for (let y = 1; y < NY - 1; y++) {
    for (let x = 1; x < NX - 1; x++) {
      const k = vidx(x, y, z);
      if (shell[k]) continue;
      if (solid[k - 1] || solid[k + 1] || solid[k - NX] || solid[k + NX] ||
          solid[k - NX * NY] || solid[k + NX * NY]) shell[k] = 1;
    }
  }
}

// flood fill：从 x=0 那一面起步，6 连通，只走空格
const outside = new Uint8Array(N);
const stack = new Int32Array(N);
let sp = 0;
const push = (k) => { if (!shell[k] && !outside[k]) { outside[k] = 1; stack[sp++] = k; } };
for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) push(vidx(0, y, z));
for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) push(vidx(NX - 1, y, z));
for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) push(vidx(x, 0, z));
for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) push(vidx(x, NY - 1, z));
for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) push(vidx(x, y, 0));
for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) push(vidx(x, y, NZ - 1));
while (sp > 0) {
  const k = stack[--sp];
  const x = k % NX;
  const y = Math.floor(k / NX) % NY;
  const z = Math.floor(k / (NX * NY));
  if (x > 0) push(k - 1);
  if (x < NX - 1) push(k + 1);
  if (y > 0) push(k - NX);
  if (y < NY - 1) push(k + NX);
  if (z > 0) push(k - NX * NY);
  if (z < NZ - 1) push(k + NX * NY);
}

// 内部 = 既不是壳、也没被外界淹到
for (let k = 0; k < N; k++) if (!shell[k] && !outside[k]) solid[k] = 2;

// 距离场：从所有 solid 体素多源 BFS，得到「离体表几个体素」
const dist = new Int16Array(N).fill(-1);
sp = 0;
for (let k = 0; k < N; k++) if (solid[k]) { dist[k] = 0; stack[sp++] = k; }
let head = 0;
while (head < sp) {
  const k = stack[head++];
  const d = dist[k] + 1;
  const x = k % NX;
  const y = Math.floor(k / NX) % NY;
  const z = Math.floor(k / (NX * NY));
  const nb = [x > 0 ? k - 1 : -1, x < NX - 1 ? k + 1 : -1, y > 0 ? k - NX : -1,
    y < NY - 1 ? k + NX : -1, z > 0 ? k - NX * NY : -1, z < NZ - 1 ? k + NX * NY : -1];
  for (const m of nb) {
    if (m < 0 || dist[m] >= 0) continue;
    dist[m] = d;
    stack[sp++] = m;
  }
}

// ------------------------------------------------------------------ 统计
const groups = new Map();
for (const p of extra) {
  const key = p.muscle || p.name_en || p.zh;
  const g = groups.get(key) || {
    zh: p.zh, kind: p.kind, region: p.region, side: p.side,
    n: 0, out: 0, deep: 0, dir: [0, 0, 0], bbox: [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity],
  };
  for (let i = 0; i < p.vCount; i++) {
    const b = (p.vOffset + i) * 3;
    const x = pos[b], y = pos[b + 1], z = pos[b + 2];
    const bb = g.bbox;
    if (x < bb[0]) bb[0] = x; if (x > bb[1]) bb[1] = x;
    if (y < bb[2]) bb[2] = y; if (y > bb[3]) bb[3] = y;
    if (z < bb[4]) bb[4] = z; if (z > bb[5]) bb[5] = z;
    g.n++;
    const k = cellOf(x, y, z);
    const solidHere = k >= 0 && solid[k] !== 0;
    const d = k >= 0 ? dist[k] : 99;
    if (!solidHere && d * CELL > TOL) {
      g.out++;
      if (d * CELL > g.deep) g.deep = d * CELL;
      if (g.out < 4000) {
        // 粗略方向：离最近体表点的方向（用周围 26 邻域找最近的 solid 中心）
        let best = null, bd = 1e9;
        const cx = Math.round((x - OX) / CELL), cy = Math.round((y - OY) / CELL), cz = Math.round((z - OZ) / CELL);
        for (let dz = -3; dz <= 3; dz++) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const X = cx + dx, Y = cy + dy, Z = cz + dz;
          if (X < 0 || Y < 0 || Z < 0 || X >= NX || Y >= NY || Z >= NZ) continue;
          if (!solid[vidx(X, Y, Z)]) continue;
          const dd = dx * dx + dy * dy + dz * dz;
          if (dd < bd) { bd = dd; best = [dx, dy, dz]; }
        }
        if (best) { g.dir[0] += best[0]; g.dir[1] += best[1]; g.dir[2] += best[2]; }
      }
    }
  }
  groups.set(key, g);
}

const AXIS = (d) => {
  const [dx, dy, dz] = d;
  const arr = [['−X(左)', -dx], ['+X(右)', dx], ['−Y(下)', -dy], ['+Y(上)', dy], ['−Z(后)', -dz], ['+Z(前)', dz]];
  arr.sort((a, b) => b[1] - a[1]);
  return arr[0][0];
};

const rows = [...groups.values()].filter((g) => g.out > 0);
rows.sort((a, b) => b.out / b.n - a.out / a.n);

console.log(`体素 ${NX}×${NY}×${NZ}（${CELL}mm，共 ${(N / 1000).toFixed(0)}k），实心 ${(solid.filter((v) => v).length / 1000).toFixed(0)}k，表面撒点 ${splat}`);
console.log(`补建 ${extra.length} 件 / ${groups.size} 类；越界阈值 ${TOL}mm\n`);

if (!rows.length) {
  console.log('全部结构都在体内。');
} else {
  console.log('按越界占比排序（>0 才列出）：');
  console.log(' 占比    越界/总   最深   主方向     区域     名称');
  for (const g of rows) {
    const pct = ((g.out / g.n) * 100).toFixed(0).padStart(3);
    console.log(
      ` ${pct}%  ${String(g.out).padStart(5)}/${String(g.n).padEnd(5)} ${String(Math.round(g.deep)).padStart(4)}mm  ${AXIS(g.dir).padEnd(8)} ${String(g.region).padEnd(8)} ${g.zh}`,
    );
  }
}

// 对称性：左右各一半的结构，包围盒的 |x| 范围应基本一致
const byName = new Map();
for (const p of extra) {
  const k = p.muscle || p.name_en || p.zh;
  const e = byName.get(k) || [];
  e.push(p);
  byName.set(k, e);
}
const asym = [];
for (const [k, ps] of byName) {
  if (ps.length !== 2) continue;
  const bb = ps.map((p) => {
    let a = Infinity, b = -Infinity;
    for (let i = 0; i < p.vCount; i++) {
      const x = pos[(p.vOffset + i) * 3];
      if (x < a) a = x; if (x > b) b = x;
    }
    return [a, b];
  });
  // 镜像之后两个区间应该重合
  const d = Math.max(Math.abs(bb[0][0] + bb[1][1]), Math.abs(bb[0][1] + bb[1][0]));
  if (d > 8) asym.push([k, ps[0].zh, d]);
}
if (asym.length) {
  console.log('\n左右不对称 >8mm：');
  for (const [k, zh, d] of asym.sort((a, b) => b[2] - a[2])) console.log(`  ${String(zh).padEnd(10)} ${d.toFixed(1)}mm  (${k})`);
} else {
  console.log('\n左右对称性：全部 ≤8mm。');
}

// 深度分布：新结构埋得太浅（贴皮）还是太深（穿到骨头里），也该看一眼
const depthStat = { near: 0, mid: 0, deep: 0 };
for (const p of extra) {
  for (let i = 0; i < p.vCount; i++) {
    const k = cellOf(pos[(p.vOffset + i) * 3], pos[(p.vOffset + i) * 3 + 1], pos[(p.vOffset + i) * 3 + 2]);
    const d = k >= 0 ? dist[k] : 99;
    if (d <= 1) depthStat.near++;
    else if (d <= 4) depthStat.mid++;
    else depthStat.deep++;
  }
}
const totV = depthStat.near + depthStat.mid + depthStat.deep;
console.log(`\n埋深分布（占 ${totV} 顶点）：贴皮 ≤18mm ${((depthStat.near / totV) * 100).toFixed(0)}% · 中层 ${((depthStat.mid / totV) * 100).toFixed(0)}% · 深部 >72mm ${((depthStat.deep / totV) * 100).toFixed(0)}%`);

// ---------------------------------------------------------------- 区域一致性
// 上面那套体素只判「在体内 / 体外」，对「位置荒谬但贴着骨头」完全无感：
// 臂丛 7 条神经的近端曾被摆在 T4 椎体旁 → 腋中线的肋间隙里，却因为贴着肋面
// 全被判为合格（图2 的错位就是这么漏掉的）。这里补一条解剖归属断言。
//
// 判据：上肢神经的顶点若同时满足 y < 1285 且 x > -130，就落在胸廓 footprint 里
// （y<1285 是肩关节以下；x>-130 是上臂内缘再往内 5mm，留出「贴臂表面」的余量）。
// 合法的腋窝段在 y≈1300 以上、贴臂段在 x≈-135 附近，都不会被误伤。
{
  const ARMISH = new Set(['arm', 'shoulder', 'forearm', 'hand']);
  let bad = 0;
  const badByPart = [];
  for (const p of extra) {
    if (p.kind !== 'nerve' || !ARMISH.has(p.region) || p.side !== 'R') continue;
    let n = 0;
    for (let i = 0; i < p.vCount; i++) {
      const b = (p.vOffset + i) * 3;
      if (pos[b + 1] < 1285 && pos[b] > -130) n++;
    }
    if (n) badByPart.push([p.zh, n]);
    bad += n;
  }
  console.log(`\n[区域一致性] 上肢神经落进胸廓的顶点 ${bad} 个（应为 0）`);
  for (const [zh, n] of badByPart.sort((a, b) => b[1] - a[1])) console.log(`  ${String(zh).padEnd(12)} ${n} 顶点在胸廓内`);
}
