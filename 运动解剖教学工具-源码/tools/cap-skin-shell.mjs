/**
 * cap-skin-shell.mjs — 给头部皮肤壳的颈部切口封一个「断面」，并把文件裁成只剩皮肤。
 *
 * 昨天的壳是 `capped:false`：切在下颌/颈根那一圈是敞开的，渲染出来是一圈锯齿。
 * 这里做两件事：
 *   1) 只保留皮肤那一段（后面旧版的眼球/耳廓圆环丢掉，眼球耳廓统一由 head-organs 提供）
 *   2) 找边界环：只封「平均 y 最低」的那一圈（颈根切口），眼裂/耳道的孔一律不封
 *
 * 断面用暗一档的肌肉色，看起来像解剖标本的胸像切面，而不是"模型被截断了"。
 *
 *   node tools/cap-skin-shell.mjs [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';

const DATA = 'product/data';
const DRY = process.argv.includes('--dry');
const CAP_COLOR = [150, 96, 92];   // 断面：暗一档的肌肉色
const CAP_DEPTH = 2.0;             // 断面向内凹 2mm，避免和边界共面打架

const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'skin-shell.json'), 'utf8'));
const buf = fs.readFileSync(path.join(DATA, meta.file));
const vcAll = meta.vertexCount;
const posAll = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, vcAll * 3);
const nrmAll = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.normal, vcAll * 3);
const rgbAll = new Uint8Array(buf.buffer, buf.byteOffset + meta.offsets.color, vcAll * 3);
const idxAll = new Uint32Array(buf.buffer, buf.byteOffset + meta.offsets.index, meta.indexCount);

const SV = meta.skinVertexCount ?? vcAll;
const SI = meta.skinIndexCount ?? idxAll.length;

// ---- 边界边统计（只看皮肤段）
const edgeCount = new Map();
const ekey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
for (let t = 0; t < SI; t += 3) {
  const a = idxAll[t], b = idxAll[t + 1], c = idxAll[t + 2];
  for (const [x, y] of [[a, b], [b, c], [c, a]]) {
    const k = ekey(x, y);
    edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
  }
}
const boundary = [];
for (const [k, n] of edgeCount) {
  if (n === 1) {
    const [a, b] = k.split(':').map(Number);
    boundary.push([a, b]);
  }
}
console.log(`皮肤段：${SV} 顶点 / ${SI / 3} 面，边界边 ${boundary.length} 条`);

// ---- 把边界边串成环
const adj = new Map();
for (const [a, b] of boundary) {
  if (!adj.has(a)) adj.set(a, []);
  if (!adj.has(b)) adj.set(b, []);
  adj.get(a).push(b);
  adj.get(b).push(a);
}
const seen = new Set();
const loops = [];
for (const [start] of adj) {
  if (seen.has(start)) continue;
  const loop = [start];
  seen.add(start);
  let cur = start;
  let prev = -1;
  for (;;) {
    const nb = (adj.get(cur) || []).filter((v) => v !== prev && !seen.has(v));
    if (!nb.length) break;
    prev = cur;
    cur = nb[0];
    seen.add(cur);
    loop.push(cur);
  }
  if (loop.length >= 8) loops.push(loop);
}
const loopInfo = loops.map((l) => {
  let sy = 0;
  for (const v of l) sy += posAll[v * 3 + 1];
  return { loop: l, y: sy / l.length };
}).sort((a, b) => a.y - b.y);
console.log(`边界环 ${loops.length} 个：` + loopInfo.map((x) => `y≈${x.y.toFixed(0)}（${x.loop.length} 点）`).join('，'));

if (!loopInfo.length) {
  console.log('没有边界环，跳过');
  process.exit(0);
}

// ---- 封所有「低位」边界环：颈根切口可能被切成前后两段（本例 78 + 76 点），
//      眼裂在 y≈1514 必须留孔，所以按高度筛，不按数量。
const CUT_MAX_Y = 1450;
const cuts = loopInfo.filter((x) => x.y < CUT_MAX_Y);
if (!cuts.length) {
  console.log('没有需要封的切口，跳过');
  process.exit(0);
}

const NV = SV + cuts.length;
const newPos = new Float32Array(NV * 3);
const newNrm = new Float32Array(NV * 3);
const newRgb = new Uint8Array(NV * 3);
newPos.set(posAll.subarray(0, SV * 3));
newNrm.set(nrmAll.subarray(0, SV * 3));
newRgb.set(rgbAll.subarray(0, SV * 3));

const newIdx = [];
for (let t = 0; t < SI; t++) newIdx.push(idxAll[t]);

let capV = SV;
let capTris = 0;
for (const { loop } of cuts) {
  // 先把这一圈的顶点压到同一高度：切边界是「按三角形重心删面」删出来的，
  // 本身带 ±5mm 锯齿；不压平的话，封盖也是锯齿，等于没封。
  let yMin = 1e9, yMax = -1e9, ySum = 0;
  for (const v of loop) { const y = posAll[v * 3 + 1]; yMin = Math.min(yMin, y); yMax = Math.max(yMax, y); ySum += y; }
  const yFix = ySum / loop.length;
  if (yMax - yMin <= 14) {
    for (const v of loop) newPos[v * 3 + 1] = yFix;
  }
  let cx = 0, cy = 0, cz = 0;
  for (const v of loop) { cx += posAll[v * 3]; cy += newPos[v * 3 + 1]; cz += posAll[v * 3 + 2]; }
  cx /= loop.length; cy /= loop.length; cz /= loop.length;
  // 断面向头心凹一点，避免和边界共面
  const o = capV * 3;
  newPos[o] = cx; newPos[o + 1] = cy + CAP_DEPTH; newPos[o + 2] = cz;
  newNrm[o] = 0; newNrm[o + 1] = -1; newNrm[o + 2] = 0;
  newRgb[o] = CAP_COLOR[0]; newRgb[o + 1] = CAP_COLOR[1]; newRgb[o + 2] = CAP_COLOR[2];
  // 扇形封盖；绕序让面朝下（-y）
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    newIdx.push(capV, b, a);
    capTris++;
  }
  // 边界顶点也染成断面色，边缘不会留一圈亮线
  for (const v of loop) {
    newRgb[v * 3] = CAP_COLOR[0];
    newRgb[v * 3 + 1] = CAP_COLOR[1];
    newRgb[v * 3 + 2] = CAP_COLOR[2];
  }
  console.log(`  封环 ${loop.length} 点，y ${yMin.toFixed(1)}~${yMax.toFixed(1)} → 压平到 ${yFix.toFixed(1)}，中心 (${cx.toFixed(0)}, ${(cy + CAP_DEPTH).toFixed(1)}, ${cz.toFixed(0)})`);
  capV++;
}
console.log(`封盖：${cuts.length} 个切口，新增 ${capTris} 个三角形`);

if (DRY) {
  console.log('--dry：不写盘');
  process.exit(0);
}

// ---- 重排二进制 [pos][nrm][idx][color]
const pB = NV * 12, nB = NV * 12, iB = newIdx.length * 4, cB = NV * 3;
const out = Buffer.alloc(pB + nB + iB + cB);
Buffer.from(newPos.buffer, newPos.byteOffset, newPos.byteLength).copy(out, 0);
Buffer.from(newNrm.buffer, newNrm.byteOffset, newNrm.byteLength).copy(out, pB);
const ui = new Uint32Array(newIdx);
Buffer.from(ui.buffer, ui.byteOffset, ui.byteLength).copy(out, pB + nB);
Buffer.from(newRgb.buffer, newRgb.byteOffset, newRgb.byteLength).copy(out, pB + nB + iB);

const outMeta = {
  ...meta,
  note: '头部皮肤壳（颈部切口已封断面；眼球/耳廓由 head-organs 提供）',
  capped: true,
  vertexCount: NV,
  indexCount: newIdx.length,
  skinVertexCount: NV,
  skinIndexCount: newIdx.length,
  offsets: { position: 0, normal: pB, index: pB + nB, color: pB + nB + iB },
};
fs.writeFileSync(path.join(DATA, meta.file), out);
fs.writeFileSync(path.join(DATA, 'skin-shell.json'), JSON.stringify(outMeta, null, 1));
console.log(`写出 ${meta.file}：${NV} 顶点 / ${newIdx.length / 3} 面 / ${(out.length / 1024).toFixed(1)} KB`);
