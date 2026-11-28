/**
 * zanatomy.mjs — 读取 Z-Anatomy 的 glTF 导出（GLB），输出世界坐标下的三角网格。
 *
 * 为什么自己写：项目里没有 three.js 的 Node 侧加载器（渲染层的 three 是浏览器 bundle），
 * 而 GLB 结构很简单（JSON chunk + BIN chunk + accessor/bufferView），
 * 自己解析比引一个依赖更可控，也方便逐节点取名字。
 *
 * 坐标：glTF 是 Y-up、米制。Z-Anatomy 原始是 Blender 的 Z-up；
 * 导出时若没转，这里按 bbox 自动判断竖直轴（与 build-atlas 的做法一致）。
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Z-Anatomy 的 glTF 用 KHR_draco_mesh_compression 压缩了几何：
// accessor 上没有 bufferView，POSITION 只在扩展里给出「Draco 属性 id」。
// 所以必须先用官方 draco3d 解码器解开，才能读到顶点。
let DRACO = null;
async function getDraco() {
  if (!DRACO) DRACO = await require('../vendor/package/draco3d.js').createDecoderModule({});
  return DRACO;
}

/** 解一个 Draco primitive，返回 { pos:Float32Array, idx:Uint32Array } */
function decodeDraco(mod, g, bin, prim) {
  const ext = prim.extensions.KHR_draco_mesh_compression;
  const bv = g.bufferViews[ext.bufferView];
  const start = bv.byteOffset || 0;
  const data = new Int8Array(bin.buffer, bin.byteOffset + start, bv.byteLength);

  const decoder = new mod.Decoder();
  const dbuf = new mod.DecoderBuffer();
  dbuf.Init(data, data.length);
  const mesh = new mod.Mesh();
  const status = decoder.DecodeBufferToMesh(dbuf, mesh);
  if (!status.ok()) throw new Error('Draco 解码失败: ' + status.error_msg());

  const attId = ext.attributes.POSITION;
  const att = decoder.GetAttributeByUniqueId(mesh, attId);
  const nPoints = mesh.num_points();
  const fa = new mod.DracoFloat32Array();
  decoder.GetAttributeFloatForAllPoints(mesh, att, fa);
  const pos = new Float32Array(nPoints * 3);
  for (let i = 0; i < nPoints; i++) {
    pos[i * 3] = fa.GetValue(i * 3);
    pos[i * 3 + 1] = fa.GetValue(i * 3 + 1);
    pos[i * 3 + 2] = fa.GetValue(i * 3 + 2);
  }
  const nFaces = mesh.num_faces();
  const idx = new Uint32Array(nFaces * 3);
  const ia = new mod.DracoInt32Array();
  for (let i = 0; i < nFaces; i++) {
    decoder.GetFaceFromMesh(mesh, i, ia);
    idx[i * 3] = ia.GetValue(0);
    idx[i * 3 + 1] = ia.GetValue(1);
    idx[i * 3 + 2] = ia.GetValue(2);
  }
  mod.destroy(fa); mod.destroy(ia); mod.destroy(mesh); mod.destroy(dbuf); mod.destroy(decoder);
  return { pos, idx };
}

const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file} 不是 GLB`);
  const total = buf.readUInt32LE(8);
  let off = 12, json = null, bin = null;
  while (off < total) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len + ((4 - (len % 4)) % 4);
  }
  return { g: json, bin };
}

/** accessor → TypedArray（只处理紧密排列，Z-Anatomy 导出都是紧密的） */
function readAccessor(g, bin, i) {
  const a = g.accessors[i];
  const bv = g.bufferViews[a.bufferView];
  const TA = COMP[a.componentType];
  const n = NCOMP[a.type];
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const out = new TA(a.count * n);
  const bytes = a.count * n * TA.BYTES_PER_ELEMENT;
  const src = new Uint8Array(bin.buffer, bin.byteOffset + start, bytes);
  new Uint8Array(out.buffer, out.byteOffset, bytes).set(src);
  return { arr: out, n, count: a.count };
}

function mat4FromNode(n) {
  if (n.matrix) return n.matrix.slice();
  const t = n.translation || [0, 0, 0];
  const r = n.rotation || [0, 0, 0, 1];
  const s = n.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

function mul(a, b) { // a * b，列主序
  const o = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}
const apply = (m, x, y, z) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];

/** 遍历节点，返回 [{ name, pos:Float32Array, idx:Uint32Array }]（世界坐标） */
export async function glbMeshes(file) {
  const mod = await getDraco();
  const { g, bin } = readGlb(file);
  const nodes = g.nodes || [];
  const meshes = g.meshes || [];
  const out = [];
  const walk = (ni, parent) => {
    const n = nodes[ni];
    const m = mul(parent, mat4FromNode(n));
    if (n.mesh != null) {
      const mesh = meshes[n.mesh];
      for (const p of mesh.primitives || []) {
        let pos, idx;
        if (p.extensions?.KHR_draco_mesh_compression) {
          const d = decodeDraco(mod, g, bin, p);
          pos = d.pos; idx = d.idx;
        } else {
          const posA = readAccessor(g, bin, p.attributes.POSITION);
          const idxA = p.indices != null ? readAccessor(g, bin, p.indices) : null;
          pos = new Float32Array(posA.count * 3);
          pos.set(posA.arr.subarray(0, posA.count * 3));
          idx = idxA ? new Uint32Array(idxA.arr) : Uint32Array.from({ length: posA.count }, (_, i) => i);
        }
        // 节点变换（Z-Anatomy 把每个结构放在自己的平移上）
        const vc = pos.length / 3;
        const world = new Float32Array(vc * 3);
        for (let i = 0; i < vc; i++) {
          const [x, y, z] = apply(m, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
          world[i * 3] = x; world[i * 3 + 1] = y; world[i * 3 + 2] = z;
        }
        if (idx.length >= 3) out.push({ name: n.name || mesh.name || `node${ni}`, pos: world, idx });
      }
    }
    for (const c of n.children || []) walk(c, m);
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const s of g.scenes?.[g.scene ?? 0]?.nodes || []) walk(s, I);
  return out;
}

/** 整个 GLB 的世界包围盒 */
export async function glbBBox(file) {
  const ms = await glbMeshes(file);
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const m of ms) {
    for (let i = 0; i < m.pos.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (m.pos[i + k] < mn[k]) mn[k] = m.pos[i + k];
        if (m.pos[i + k] > mx[k]) mx[k] = m.pos[i + k];
      }
    }
  }
  return { mn, mx, meshes: ms.length };
}
