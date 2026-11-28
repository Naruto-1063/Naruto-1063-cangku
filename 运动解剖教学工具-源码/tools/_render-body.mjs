// _render-body.mjs — 全身目检（按系统着色），纯 Node 出 PNG。
// 用途：确认「全开」状态与「默认状态」的观感，不依赖 Electron/CDP。
//   node tools/_render-body.mjs
import fs from 'node:fs';
import path from 'node:path';
import { writePNG } from './lib/png.mjs';

const DATA = 'product/data';
const W = 560, H = 900;

const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'atlas.json'), 'utf8'));
const buf = fs.readFileSync(path.join(DATA, 'anatomy.bin'));
const P = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, meta.vertexCount * 3);
const IDX = new Uint32Array(buf.buffer, buf.byteOffset + meta.offsets.index, meta.indexCount);

// 与 product/js/systems.js 保持一致
const SYS = {
  skeleton: [0xe9, 0xe3, 0xd5],
  muscular: [0xb0, 0x5f, 0x55],
  organ: [0xb8, 0x75, 0x6f],
  nervous: [0xd9, 0xb8, 0x3a],
  vascular: [0xa8, 0x35, 0x2f],
  fascia: [0x8f, 0xc0, 0xb8],
  ligament: [0x9f, 0xc4, 0xbb],
  tendon: [0xe8, 0xe2, 0xd2],
  cartilage: [0xd6, 0xdc, 0xcd],
  teeth: [0xf3, 0xef, 0xe4],
  endocrine: [0xc3, 0x9b, 0xb8],
  reproductive: [0xc6, 0x9a, 0x8a],
};

const LIGHTS = [
  { d: [-0.42, 0.55, 0.72], i: 0.62 },
  { d: [0.55, 0.22, 0.42], i: 0.26 },
];

function render({ view = 'front', systems, sex = 'male', ymin, ymax, umin, umax, bg = 248 }) {
  const horiz = (p) => (view === 'front' ? p[0] : -p[2]);
  const depth = (p) => (view === 'front' ? p[2] : p[0]);
  const vert = (p) => p[1];
  const s = Math.min((W - 30) / (umax - umin), (H - 30) / (ymax - ymin));
  const X = (p) => W / 2 + (horiz(p) - (umin + umax) / 2) * s;
  const Y = (p) => H / 2 - (vert(p) - (ymin + ymax) / 2) * s;

  const px = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { px[i * 4] = bg; px[i * 4 + 1] = bg; px[i * 4 + 2] = bg - 4; px[i * 4 + 3] = 255; }
  const zb = new Float32Array(W * H).fill(-Infinity);

  const put = (xv, yv, d, c) => {
    const xi = Math.round(xv), yi = Math.round(yv);
    if (xi < 0 || yi < 0 || xi >= W || yi >= H) return;
    const o = yi * W + xi;
    if (d <= zb[o]) return;
    zb[o] = d;
    px[o * 4] = c[0]; px[o * 4 + 1] = c[1]; px[o * 4 + 2] = c[2];
  };

  const shade = (n, base, back) => {
    let k = 0.30;
    for (const L of LIGHTS) {
      const d = Math.max(0, n[0] * L.d[0] + n[1] * L.d[1] + n[2] * L.d[2]);
      k += d * L.i;
    }
    k *= back ? 0.72 : 1;
    return [Math.min(255, base[0] * k), Math.min(255, base[1] * k), Math.min(255, base[2] * k)];
  };

  const drawPart = (p, base) => {
    for (let t = 0; t < p.iCount; t += 3) {
      const ia = IDX[p.iOffset + t], ib = IDX[p.iOffset + t + 1], ic = IDX[p.iOffset + t + 2];
      const a = ia * 3, b = ib * 3, c = ic * 3;
      const ax = P[a], ay = P[a + 1], az = P[a + 2];
      const bx = P[b], by = P[b + 1], bz = P[b + 2];
      const cx = P[c], cy = P[c + 1], cz = P[c + 2];
      // 面法线
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      let vn = view === 'front' ? [nx, ny, nz] : [-nz, ny, nx];
      let back = false;
      if (vn[2] < 0) { vn = [-vn[0], -vn[1], -vn[2]]; back = true; }
      const col = shade(vn, base, back);

      const x1 = X([ax, ay, az]), y1 = Y([ax, ay, az]), d1 = depth([ax, ay, az]);
      const x2 = X([bx, by, bz]), y2 = Y([bx, by, bz]), d2 = depth([bx, by, bz]);
      const x3 = X([cx, cy, cz]), y3 = Y([cx, cy, cz]), d3 = depth([cx, cy, cz]);
      const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3)));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(x1, x2, x3)));
      const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3)));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(y1, y2, y3)));
      if (maxX < minX || maxY < minY) continue;
      const den = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
      if (Math.abs(den) < 1e-9) continue;
      for (let yy = minY; yy <= maxY; yy++) {
        for (let xx = minX; xx <= maxX; xx++) {
          const w1 = ((y2 - y3) * (xx - x3) + (x3 - x2) * (yy - y3)) / den;
          const w2 = ((y3 - y1) * (xx - x3) + (x1 - x3) * (yy - y3)) / den;
          if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
          put(xx, yy, w1 * d1 + w2 * d2 + (1 - w1 - w2) * d3, col);
        }
      }
    }
  };

  // 由内到外画：器官→血管→骨→神经→肌→筋膜/腱
  const order = ['organ', 'endocrine', 'reproductive', 'vascular', 'skeleton', 'teeth',
    'cartilage', 'nervous', 'muscular', 'tendon', 'ligament', 'fascia'];
  for (const sys of order) {
    if (!systems.includes(sys)) continue;
    const base = SYS[sys] || [200, 200, 200];
    for (const p of meta.parts) {
      if ((p.system || 'organ') !== sys) continue;
      if (p.sex && p.sex !== sex) continue;   // 男女各一套生殖器官
      drawPart(p, base);
    }
  }
  return px;
}

const ALL = Object.keys(SYS);
const DEF = ['skeleton', 'muscular', 'organ', 'nervous'];

// 全身 bbox 实测 y -73..1636、x ±324，取景必须把脚包进来
const BOX = { ymin: -85, ymax: 1650, umin: -340, umax: 340 };

writePNG('tools/out/body-all-front.png', W, H, render({ view: 'front', systems: ALL, ...BOX }));
writePNG('tools/out/body-all-side.png', W, H, render({ view: 'side', systems: ALL, ymin: -85, ymax: 1650, umin: -260, umax: 260 }));
writePNG('tools/out/body-default-front.png', W, H, render({ view: 'front', systems: DEF, ...BOX }));
writePNG('tools/out/body-nerves.png', W, H, render({ view: 'front', systems: ['skeleton', 'nervous'], ...BOX }));
writePNG('tools/out/body-nerves-side.png', W, H, render({ view: 'side', systems: ['skeleton', 'nervous'], ymin: -85, ymax: 1650, umin: -260, umax: 260 }));
writePNG('tools/out/body-female.png', W, H, render({ view: 'front', systems: ['skeleton', 'organ', 'reproductive'], sex: 'female', ...BOX }));
writePNG('tools/out/body-male-organs.png', W, H, render({ view: 'front', systems: ['skeleton', 'organ', 'reproductive'], sex: 'male', ...BOX }));
console.log('写出 body-all-front / body-all-side / body-default-front');
