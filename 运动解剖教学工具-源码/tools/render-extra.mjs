/**
 * render-extra.mjs — 只画「手工补建的结构」+ 骨段轮廓，纯 Node 出 PNG。
 *
 * 目的是目检位置：把新增的肌肉/神经按结构分类着色，叠上骨架连线，
 * 一眼就能看出某块肌肉有没有长到肋骨上、神经有没有穿出皮肤。
 *
 *   node tools/render-extra.mjs                  # 前视 + 侧视
 *   node tools/render-extra.mjs --data=... --out=...
 */
import fs from 'node:fs';
import path from 'node:path';
import { writePNG } from './lib/png.mjs';

const argOf = (k, dflt) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) || dflt;
const DATA = argOf('data', 'product/data');
const OUT = argOf('out', 'tools/out');
const W = 520;
const H = 900;
// --y=800,1450 只看这一段高度；--x=-200,200 只看到这一段宽度。
// 全身图里躯干只占三分之一，肌肉之间的相对位置根本看不清。
const yWin = argOf('y', '')
  .split(',')
  .map(Number)
  .filter((v) => Number.isFinite(v));
const xWin = argOf('x', '')
  .split(',')
  .map(Number)
  .filter((v) => Number.isFinite(v));
const TAG = argOf('tag', '');
// --only=眼轮匝肌,颧大肌 只给这几件上色，其余补建结构压成浅灰。
// 131 件同时上色时，靠哈希出来的颜色根本对不上名字；单独高亮一件才能确认位置。
const ONLY = argOf('only', '').split(',').map((s) => s.trim()).filter(Boolean);

const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'atlas.json'), 'utf8'));
const skel = JSON.parse(fs.readFileSync(path.join(DATA, 'skeleton.json'), 'utf8'));
const buf = fs.readFileSync(path.join(DATA, 'anatomy.bin'));
const pos = new Float32Array(buf.buffer, buf.byteOffset + meta.offsets.position, meta.vertexCount * 3);
const idx = new Uint32Array(buf.buffer, buf.byteOffset + meta.offsets.index, meta.indexCount);

const extra = meta.parts.filter((p) => /^XA/.test(p.rep || ''));
if (!extra.length) {
  console.error('没有找到补建结构（rep 以 XA 开头）。先跑 node tools/build-extra.mjs');
  process.exit(1);
}

// 调色：按结构名哈希到一组可区分的颜色，同一块肌肉左右同色
const PALETTE = [
  [192, 57, 43], [230, 126, 34], [241, 196, 15], [39, 174, 96],
  [26, 188, 156], [41, 128, 185], [142, 68, 173], [211, 84, 0],
  [52, 73, 94], [22, 160, 133], [155, 89, 182], [44, 62, 80],
];
const colorOf = (() => {
  const cache = new Map();
  return (id) => {
    if (!cache.has(id)) {
      let h = 0;
      for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
      cache.set(id, PALETTE[h % PALETTE.length]);
    }
    return cache.get(id);
  };
})();

const bones = new Set(skel.bones.map((b) => b.id));

function render(view, opts = {}) {
  // view: 'front' 时把 x 映射到水平轴；'side' 时把 z 映射到水平轴；'left' 从另一侧看
  const horiz = (p) => (view === 'front' ? p[0] : view === 'left' ? p[2] : -p[2]);
  const depth = (p) => (view === 'front' ? p[2] : view === 'left' ? -p[0] : p[0]);

  // 缩放按全部顶点的实际包围盒定（抽样即可）。
  // 只按关节算会漏掉鼻子/脚尖/手掌，且关节的 z 全在身体前侧，
  // 会让侧视图的取景中心整体前移，看着像「肌肉长到身体后面去了」。
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < pos.length; i += 3 * 37) {
    const u = horiz([pos[i], pos[i + 1], pos[i + 2]]);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, pos[i + 1]);
    maxV = Math.max(maxV, pos[i + 1]);
  }
  if (!Number.isFinite(minU)) { minU = -300; maxU = 300; minV = 0; maxV = 1700; }
  if (xWin.length === 2) {
    minU = xWin[0];
    maxU = xWin[1];
  }
  if (yWin.length === 2) {
    minV = yWin[0];
    maxV = yWin[1];
  }
  // 侧视时把人往前的一侧留给鼻子/脚尖之外的一点余量
  const pad = 34;
  let s = Math.min((W - pad * 2) / Math.max(1, maxU - minU), (H - pad * 2) / Math.max(1, maxV - minV));
  if (yWin.length === 2 || xWin.length === 2) {
    // 放大时不要把比例撑爆：取两轴里更紧的那个，另一轴自然留白
    s = Math.min(s, 3.2);
  }
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  const X = (u) => W / 2 + (u - cu) * s;
  const Y = (v) => H / 2 - (v - cv) * s;

  const px = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    px[i * 4] = 250; px[i * 4 + 1] = 248; px[i * 4 + 2] = 243; px[i * 4 + 3] = 255;
  }
  const zbuf = new Float32Array(W * H).fill(-Infinity);

  const put = (x, y, d, col) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= W || yi >= H) return;
    const o = yi * W + xi;
    if (d <= zbuf[o]) return;
    zbuf[o] = d;
    px[o * 4] = col[0]; px[o * 4 + 1] = col[1]; px[o * 4 + 2] = col[2]; px[o * 4 + 3] = 255;
  };

  /** 逐三角栅格化。noDepth=true 时只画颜色、不写深度缓冲 */
  const raster = (p, col, noDepth = false) => {
    for (let t = 0; t < p.iCount; t += 3) {
      const a = idx[p.iOffset + t] * 3;
      const b = idx[p.iOffset + t + 1] * 3;
      const cc = idx[p.iOffset + t + 2] * 3;
      const A = [pos[a], pos[a + 1], pos[a + 2]];
      const B = [pos[b], pos[b + 1], pos[b + 2]];
      const C = [pos[cc], pos[cc + 1], pos[cc + 2]];
      const x1 = X(horiz(A)), y1 = Y(A[1]), d1 = depth(A);
      const x2 = X(horiz(B)), y2 = Y(B[1]), d2 = depth(B);
      const x3 = X(horiz(C)), y3 = Y(C[1]), d3 = depth(C);
      const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3)));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(x1, x2, x3)));
      const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3)));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(y1, y2, y3)));
      if (maxX < minX || maxY < minY) continue;
      const den = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
      if (Math.abs(den) < 1e-9) continue;
      for (let yy = minY; yy <= maxY; yy++) {
        for (let xx = minX; xx <= maxX; xx++) {
          const l1 = ((y2 - y3) * (xx - x3) + (x3 - x2) * (yy - y3)) / den;
          const l2 = ((y3 - y1) * (xx - x3) + (x1 - x3) * (yy - y3)) / den;
          const l3 = 1 - l1 - l2;
          if (l1 < -0.002 || l2 < -0.002 || l3 < -0.002) continue;
          if (noDepth) {
            const xi = Math.round(xx);
            const yi = Math.round(yy);
            if (xi < 0 || yi < 0 || xi >= W || yi >= H) continue;
            const o = (yi * W + xi) * 4;
            px[o] = col[0];
            px[o + 1] = col[1];
            px[o + 2] = col[2];
            px[o + 3] = 255;
          } else {
            put(xx, yy, l1 * d1 + l2 * d2 + l3 * d3, col);
          }
        }
      }
    }
  };

  // 1) 原有身体当底图：淡灰、不写深度。
  //    写了深度就会把「藏在浅层肌下面」的新结构整块挡掉 —— 而这恰恰是要检查的对象。
  const GRAY = [220, 214, 204];
  if (!opts.onlyExtra) {
    for (const p of meta.parts) {
      if (/^XA/.test(p.rep || '')) continue;
      if (p.kind !== 'muscle') continue;
      raster(p, GRAY, true);
    }
  }

  // 2) 新结构按种类着色。神经压暗，避免和肌肉混在一起
  const DIM = [216, 210, 200];
  const hit = (p) => !ONLY.length || ONLY.includes(p.zh) || ONLY.includes(p.muscle || '') || ONLY.includes(p.name_en || '');
  for (const p of extra) {
    if (!hit(p)) { raster(p, DIM); continue; }
    const col = colorOf(p.muscle || p.name_en);
    const c = p.kind === 'nerve'
      ? [Math.round(col[0] * 0.55), Math.round(col[1] * 0.55), Math.round(col[2] * 0.55)]
      : col;
    raster(p, c);
  }

  // 3) 骨架连线：白色描边压在最上层，便于判断相对位置
  const J = skel.joints;
  for (const b of skel.bones) {
    const h = J[b.head];
    const t = J[b.tail];
    if (!h || !t) continue;
    const steps = Math.ceil(Math.hypot(X(horiz(h)) - X(horiz(t)), Y(h[1]) - Y(t[1])));
    for (let i = 0; i <= steps; i++) {
      const f = i / Math.max(1, steps);
      const x = X(horiz(h)) + (X(horiz(t)) - X(horiz(h))) * f;
      const y = Y(h[1]) + (Y(t[1]) - Y(h[1])) * f;
      const xi = Math.round(x);
      const yi = Math.round(y);
      if (xi < 0 || yi < 0 || xi >= W || yi >= H) continue;
      // 只覆盖前景：z 设成 +Infinity 会让骨线永远浮在最上层，但也挡住了肌肉
      // 与肌肉的前后关系，所以改成「只画在已有像素上」，留出空白区
      const o = (yi * W + xi) * 4;
      px[o] = 255; px[o + 1] = 255; px[o + 2] = 255; px[o + 3] = 255;
    }
  }

  return { px };
}

for (const view of ['front', 'side', 'left']) {
  const { px } = render(view);
  const sfx = [TAG, ONLY.length ? 'only' + ONLY[0] : ''].filter(Boolean).join('-');
  const f = path.join(OUT, `extra-${view}${sfx ? '-' + sfx : ''}.png`);
  writePNG(f, W, H, px);
  console.log('写出', f);
}

// 结构清单，方便对着图找名字
const byId = new Map();
for (const p of extra) {
  const k = p.muscle || p.name_en;
  const e = byId.get(k) || { zh: p.zh, kind: p.kind, parts: 0, tris: 0 };
  e.parts++;
  e.tris += p.tris;
  byId.set(k, e);
}
console.log(`\n补建结构 ${extra.length} 件 / ${byId.size} 类：`);
for (const [id, e] of [...byId].sort((a, b) => b[1].tris - a[1].tris)) {
  console.log(`  ${e.kind === 'nerve' ? '神经' : '肌肉'}  ${String(e.zh).padEnd(8)} ${String(e.parts).padStart(2)} 件 ${String(Math.round(e.tris)).padStart(6)} 面`);
}
