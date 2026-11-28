// 解剖资产构建：BodyParts3D OBJ 集 → atlas.json + anatomy.bin
// 用法：node tools/build-atlas.mjs <obj目录> <parts列表.txt> <输出目录>
import fs from 'node:fs';
import path from 'node:path';

const [, , srcDir, listFile, outDir] = process.argv;
if (!srcDir || !listFile || !outDir) {
  console.error('用法: node tools/build-atlas.mjs <obj目录> <isa_parts_list_e.txt> <输出目录>');
  process.exit(1);
}

// ---------- 名称映射 ----------
// 分类逻辑搬到 tools/lib/classify.mjs（七道闸门 + token 匹配），
// 名字与中文名来自 tools/anatomy-map.json。旧版用无锚定子串正则，
// 把 iliotibial 判成胫骨、geniohyoid 判成舌骨、椎间盘判成椎骨，81 条部件错位。
import { createClassifier } from './lib/classify.mjs';
import {
  ORGAN_GROUPS, ORGAN_BUDGET, VESSEL_GROUPS, VESSEL_BUDGET,
  fasciaSub, isCartilage,
} from './lib/organs.mjs';

const mapPath = path.resolve(import.meta.dirname, 'anatomy-map.json');
if (!fs.existsSync(mapPath)) {
  console.error(`缺少映射表 ${mapPath}\n请先运行：node tools/gen-anatomy-map.mjs`);
  process.exit(1);
}
const anatomyMap = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
const classify = createClassifier(anatomyMap);
console.log(`映射表 ${anatomyMap.entries.length} 条`);

// SKIP_SKIN：体表整块剔除（用户确认「直接删除」）。设 SKIP_SKIN=0 可临时看回来。
const SKIP_SKIN = process.env.SKIP_SKIN !== '0';

// 器官层 / 血管层：默认开启。设 WITH_ORGANS=0 / WITH_VESSELS=0 可排除（用于对照构建）。
const WITH_ORGANS = process.env.WITH_ORGANS !== '0';
const WITH_VESSELS = process.env.WITH_VESSELS !== '0';
// Z-Anatomy 周围神经（替代程序化神经）。设 WITH_ZAN=0 可退回旧管状神经。
const WITH_ZAN = process.env.WITH_ZAN !== '0';

// ---------- 顶点聚类简化 ----------
// 目标机型只有 2GB 显存，5M 面跑不动。用网格量化合并顶点，
// 保留外形轮廓，把总面数压到 90 万以内（实测 80 万面可稳定 60FPS）。
function clusterDecimate(pos, idx, cell) {
  const keyOf = (x, y, z) =>
    `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const map = new Map();
  const np = [];
  const remap = new Int32Array(pos.length / 3);
  for (let i = 0; i < pos.length / 3; i++) {
    const k = keyOf(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    let ni = map.get(k);
    if (ni === undefined) {
      ni = np.length / 3;
      map.set(k, ni);
      np.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    } else {
      // 取平均，减少台阶感
      np[ni * 3] = (np[ni * 3] * 2 + pos[i * 3]) / 3;
      np[ni * 3 + 1] = (np[ni * 3 + 1] * 2 + pos[i * 3 + 1]) / 3;
      np[ni * 3 + 2] = (np[ni * 3 + 2] * 2 + pos[i * 3 + 2]) / 3;
    }
    remap[i] = ni;
  }
  const ni = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    ni.push(a, b, c);
  }
  return { pos: new Float32Array(np), idx: new Uint32Array(ni) };
}

// 按目标面数寻找量化尺寸
//
// 原来的实现按 1.6 倍步进找第一个达标尺寸就返回，结果是「过量削减」：
// 一块 3000 面的肌肉目标 1500，可能一刀砍到 600 就收工，白白浪费一半预算。
// 这里先指数扫描定位区间，再二分 8 次逼近，能把预算真正吃满。
function simplifyTo(pos, idx, targetTris) {
  const tris = idx.length / 3;
  if (tris <= targetTris) return { pos, idx };

  // 起始量化尺寸按包围盒尺度自适应，避免小结构一上来就被量化成一团
  let minx = Infinity, miny = Infinity, minz = Infinity;
  let maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i] < minx) minx = pos[i];
    if (pos[i] > maxx) maxx = pos[i];
    if (pos[i + 1] < miny) miny = pos[i + 1];
    if (pos[i + 1] > maxy) maxy = pos[i + 1];
    if (pos[i + 2] < minz) minz = pos[i + 2];
    if (pos[i + 2] > maxz) maxz = pos[i + 2];
  }
  const diag = Math.hypot(maxx - minx, maxy - miny, maxz - minz) || 1;
  let cell = Math.max(diag * 0.004, 0.05);

  let lastFail = 0;
  let okCell = 0;
  let okRes = null;
  for (let k = 0; k < 18; k++) {
    const r = clusterDecimate(pos, idx, cell);
    if (r.idx.length / 3 <= targetTris) { okCell = cell; okRes = r; break; }
    lastFail = cell;
    cell *= 1.5;
  }
  if (!okRes) return clusterDecimate(pos, idx, cell);

  // 二分：在 (lastFail, okCell) 之间找最小的达标尺寸 —— 尺寸越小越精细
  let a = lastFail;
  let b = okCell;
  for (let k = 0; k < 8; k++) {
    const mid = (a + b) / 2;
    const r = clusterDecimate(pos, idx, mid);
    if (r.idx.length / 3 <= targetTris) { b = mid; okRes = r; } else a = mid;
  }
  return okRes;
}

// ---------- 读取元素映射表（FMA → FJ 网格文件） ----------
// isa_element_parts.txt：concept id \t name \t element file id
// 关键点：同一个网格文件会被多个概念引用（既属于「臀大肌」，也属于「organ」）。
// 因此为每个网格挑选「最具体」的概念——即引用元素数最少的那个。
const listTxt = fs.readFileSync(listFile, 'utf8').split('\n');
const byConcept = new Map(); // conceptId -> {name, fjs:Set}
for (const line of listTxt.slice(1)) {
  const cols = line.split('\t');
  if (cols.length < 3) continue;
  const [fma, en, fj] = cols;
  if (!fj || !en) continue;
  const key = fma.trim() || en.trim();
  if (!byConcept.has(key)) byConcept.set(key, { name: en.trim(), fjs: new Set() });
  byConcept.get(key).fjs.add(fj.trim());
}
const byFj = new Map();
for (const c of byConcept.values()) {
  for (const fj of c.fjs) {
    const prev = byFj.get(fj);
    if (!prev || c.fjs.size < prev.size || (c.fjs.size === prev.size && c.name.length < prev.name.length)) {
      byFj.set(fj, { name: c.name, size: c.fjs.size });
    }
  }
}
// 每个网格的全部别名。器官必须靠这个匹配：同一个肝网格同时挂着
// "organ component"（占位名）、"region of anterior sector of right liver (in-vivo)"
// 等 10 个概念名，byFj 只会留下「引用最少」的那个 —— 往往是占位名。
const namesByFj = new Map();
for (const line of listTxt.slice(1)) {
  const c = line.split('\t');
  if (c.length < 3) continue;
  const [, en, fj] = c;
  if (!fj || !en) continue;
  const k = fj.trim();
  if (!namesByFj.has(k)) namesByFj.set(k, []);
  namesByFj.get(k).push(en.trim());
}
const named = new Map();
for (const [fj, v] of byFj) named.set(fj, { en: v.name });
console.log('概念数:', byConcept.size, '网格数:', named.size);

// ---------- 遍历 OBJ ----------
function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name.toLowerCase().endsWith('.obj')) acc.push(p);
  }
  return acc;
}
const files = walk(srcDir);
console.log('OBJ 文件数:', files.length);

function parseObj(txt) {
  const pos = [];
  let idx = [];
  const lines = txt.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.length < 2) continue;
    const c = l.charCodeAt(0);
    if (c === 118 && l[1] === ' ') { // v
      const p = l.split(/\s+/);
      pos.push(+p[1], +p[2], +p[3]);
    } else if (c === 102 && l[1] === ' ') { // f
      const p = l.split(/\s+/);
      const vs = [];
      for (let k = 1; k < p.length; k++) {
        const s = p[k];
        if (!s) continue;
        const vi = parseInt(s.split('/')[0], 10);
        if (!Number.isNaN(vi)) vs.push(vi - 1);
      }
      for (let k = 2; k < vs.length; k++) idx.push(vs[0], vs[k - 1], vs[k]);
    }
  }
  return { pos, idx };
}

// 顶点去重 + 法线平均
function buildMesh(pos, idx) {
  const n = pos.length / 3;
  const norm = new Float32Array(n * 3);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { norm[o] += nx; norm[o + 1] += ny; norm[o + 2] += nz; }
  }
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const l = Math.hypot(norm[o], norm[o + 1], norm[o + 2]) || 1;
    norm[o] /= l; norm[o + 1] /= l; norm[o + 2] /= l;
  }
  return norm;
}

// ---------- 第一遍：解析全部 OBJ，按分类结果归档 ----------
// 分两遍是为了「每块肌肉至少留一个网格」：源数据里有 200~600 面的小肌
// （掌长肌、跖肌、鱼际各肌），如果统一按下限一刀切会被砍掉，
// 于是模型上就是「小臂到手没有肌肉」。先收集，再补回。
const all = [];
const dropped = new Map(); // kind/reason -> 面数
const organTris = new Map();

// ---------- 器官 / 血管归并 ----------
// BP3D 把每个器官切成几十个 segment/region 网格（肝 6 扇区、小肠 54 段）。
// 逐网格导入会得到 200 多个碎片，点选时告诉用户「肝右前扇区」没有意义。
// 这里按器官归并成一件，名称取整器官名。
const organBucket = new Map(); // zh -> { def, meshes:[{pos,idx}], fjs:Set }
const vesselBucket = new Map(); // zh -> { def, meshes, fjs:Set }

const normName = (s) => String(s).toLowerCase().replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();

/** 用该网格的「全部别名」去匹配器官表：任意一个别名命中即算，命中后仍尊重该别名的排除词 */
function groupOfFj(fj, groups) {
  const names = namesByFj.get(fj) || [];
  for (const g of groups) {
    for (const raw of names) {
      const n = normName(raw);
      if (g.exc && g.exc.some((re) => re.test(n))) continue;
      if (g.inc.some((re) => re.test(n))) return g;
    }
  }
  return null;
}

/** 把多块网格并成一块：位置拼接、索引加偏移 */
function mergeMeshes(meshes) {
  let nv = 0, ni = 0;
  for (const m of meshes) { nv += m.pos.length; ni += m.idx.length; }
  const pos = new Float32Array(nv);
  const idx = new Uint32Array(ni);
  let vo = 0, io = 0, base = 0;
  for (const m of meshes) {
    pos.set(m.pos, vo);
    for (let i = 0; i < m.idx.length; i++) idx[io + i] = m.idx[i] + base;
    base += m.pos.length / 3;
    vo += m.pos.length;
    io += m.idx.length;
  }
  return { pos, idx };
}


for (const f of files) {
  const rep = path.basename(f, '.obj');
  const meta = named.get(rep) || { fma: '', en: rep };
  // 新分类器签名是 classify({fj, name})：fj 用于显式表直查，name 用于规则匹配
  const cls = classify({ fj: rep, name: meta.en });

  if (cls.kind === 'drop') {
    const k = cls.reason || 'drop';
    dropped.set(k, (dropped.get(k) || 0) + 1);
    continue;
  }
  // 器官 / 血管：不能只看 cls，因为器官网格常被分到 organ，也可能被 G1 判成 drop
  // （胆道、淋巴）。这里以「别名是否命中器官表」为准。
  const organHit = WITH_ORGANS && (cls.kind === 'organ' || cls.kind === 'drop')
    ? groupOfFj(rep, ORGAN_GROUPS) : null;
  const vesselHit = WITH_VESSELS && (cls.kind === 'vessel' || cls.kind === 'drop')
    ? groupOfFj(rep, VESSEL_GROUPS) : null;

  if (organHit || vesselHit) {
    const isOrgan = !!organHit;
    const g = organHit || vesselHit;
    const txt = fs.readFileSync(f, 'utf8');
    const { pos, idx } = parseObj(txt);
    if (!idx.length || pos.length < 9) continue;
    const bucket = isOrgan ? organBucket : vesselBucket;
    // 键里带上侧别：左右肾、左右肾上腺必须各自成件，否则点选只能叫「肾」，
    // 而且合并后包围盒从左肋跨到右肋，剖切时挡视线。
    // 心脏/脑这种「整体器官」用 mergeSides 强制并成一件 —— 心房、脑室的
    // 名字里带 right/left，按侧拆会得到「左心脏」「右心脏」这种怪东西。
    const side = g.mergeSides ? 'C' : cls.side;
    const key = `${g.zh}\u0001${side}`;
    let b = bucket.get(key);
    if (!b) { b = { def: g, side, meshes: [], fjs: new Set() }; bucket.set(key, b); }
    b.meshes.push({ pos, idx });
    b.fjs.add(rep);
    continue;
  }
  if (cls.kind === 'organ' || cls.kind === 'vessel') {
    // 在表里但被开关关掉（或表没覆盖）
    const k = meta.en.replace(/^(right|left) /, '');
    organTris.set(k, (organTris.get(k) || 0) + 1);
    const why = cls.kind === 'vessel' && !WITH_VESSELS ? 'vessel(开关关闭)' : `${cls.kind}(不在中文名表)`;
    dropped.set(why, (dropped.get(why) || 0) + 1);
    continue;
  }
  // 体表按确认结论整块删除：整层皮肤 7.8 万面，去掉后省下的预算全给肌肉。
  // 需要临时看回来时设 SKIP_SKIN=0。
  if (cls.kind === 'skin' && SKIP_SKIN) {
    dropped.set('skin', (dropped.get('skin') || 0) + 1);
    continue;
  }

  const txt = fs.readFileSync(f, 'utf8');
  const { pos, idx } = parseObj(txt);
  if (!idx.length || pos.length < 9) continue;

  const norm = buildMesh(pos, idx);
  const vn = pos.length / 3;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < vn; i++) { cx += pos[i * 3]; cy += pos[i * 3 + 1]; cz += pos[i * 3 + 2]; }
  cx /= vn; cy /= vn; cz /= vn;

  all.push({
    rep,
    fma: meta.fma,
    name_en: meta.en,
    zh: cls.zh,
    kind: cls.kind,
    muscle: cls.id || null,
    group: cls.group || null,
    sub: cls.sub || null,
    bone: cls.bone || null,
    layer: cls.layer,
    region: cls.region,
    side: cls.side,
    pos, norm, idx,
    centroid: [cx, cy, cz],
    tris: idx.length / 3,
  });
}

// ---------- 器官 / 血管：归并成整件 ----------
// 先按各自 cap 简化，再进 parts —— 它们不参与后面「全身按权重分配预算」，
// 否则心脏会被 24000 面的单件上限削平（心脏原网格 8.8 万面）。
function pushMerged(bucket, kind, layer, region, systemOf, capOf) {
  const entries = [...bucket.values()];
  // 同一器官出现左右两件时，名称加「左 / 右」前缀
  const sidesOf = new Map();
  for (const b of entries) {
    if (!sidesOf.has(b.def.zh)) sidesOf.set(b.def.zh, new Set());
    sidesOf.get(b.def.zh).add(b.side);
  }
  const paired = new Set([...sidesOf].filter(([, s]) => s.size > 1).map(([zh]) => zh));

  for (const b of entries) {
    const base = b.def.zh;
    const zh = paired.has(base) ? `${b.side === 'L' ? '左' : b.side === 'R' ? '右' : ''}${base}` : base;
    const m = mergeMeshes(b.meshes);
    const cap = capOf(b.def);
    const r = simplifyTo(m.pos, m.idx, cap);
    const norm = buildMesh(r.pos, r.idx);
    let cx = 0, cy = 0, cz = 0;
    const vn = r.pos.length / 3;
    for (let i = 0; i < vn; i++) { cx += r.pos[i * 3]; cy += r.pos[i * 3 + 1]; cz += r.pos[i * 3 + 2]; }
    all.push({
      rep: `MERGE_${zh}`,
      fma: '',
      name_en: zh,
      zh,
      kind,
      muscle: null,
      group: null,
      sub: b.def.sub || null,
      bone: null,
      layer,
      region,
      side: b.side,
      system: systemOf(b.def),
      sex: b.def.sex || null,
      pos: r.pos,
      norm,
      idx: r.idx,
      centroid: [cx / vn, cy / vn, cz / vn],
      tris: r.idx.length / 3,
      fixed: true, // 已按自身 cap 定稿，不再参与全身预算再分配
      srcCount: b.meshes.length,
    });
  }
}
if (WITH_ORGANS) {
  pushMerged(organBucket, 'organ', 55, 'organ', (d) => d.system || 'organ', (d) => d.cap || 6000);
}
if (WITH_VESSELS) {
  pushMerged(vesselBucket, 'vessel', 65, 'vessel', () => 'vascular', () => 12000);
}

// ---------- 第二遍：碎块过滤 + 每块肌肉保底一件 ----------

// FRAG_TRIS：独立碎块的下限。低于它的通常是表面拉丝或极小的籽骨边缘。
// 但「每块肌肉至少留一件」优先于这个下限。
const FRAG_TRIS = Number(process.env.FRAG_TRIS || 12);
const keep = all.filter((p) => p.tris >= FRAG_TRIS);

const keptMuscles = new Set(keep.filter((p) => p.kind === 'muscle' && p.muscle).map((p) => p.muscle));
const rescued = [];
for (const p of all) {
  if (!p.muscle || p.tris >= FRAG_TRIS) continue;
  if (keptMuscles.has(p.muscle)) continue;
  // 该肌一块都没留下 → 补回它最大的一件
  const best = all
    .filter((q) => q.muscle === p.muscle)
    .sort((a, b) => b.tris - a.tris)[0];
  if (best && !keep.includes(best)) {
    keep.push(best);
    keptMuscles.add(p.muscle);
    rescued.push(`${best.zh}(${Math.round(best.tris)} 面)`);
  }
}

// 去重：源数据里同一个结构常被导两遍（会阴浅层肌、尾骨肌、髂尾肌…实测 163 对
// 质心距 <12mm 的「同名同侧」件）。两层完全重合 → 光栅化后就是一片深色噪点。
// 判据：同名 + 同侧 + 质心距 <2mm + 面数相近（<35%），保留面数多的那一件。
const keepUnique = [];
let dupDropped = 0;
for (const p of keep) {
  const dup = keepUnique.find((q) => q.zh === p.zh && q.side === p.side
    && Math.hypot(q.centroid[0] - p.centroid[0], q.centroid[1] - p.centroid[1], q.centroid[2] - p.centroid[2]) < 2.0
    && Math.abs(q.tris - p.tris) / Math.max(q.tris, p.tris, 1) < 0.35);
  if (dup) {
    dupDropped++;
    if (p.tris > dup.tris) { keepUnique[keepUnique.indexOf(dup)] = p; }
    continue;
  }
  keepUnique.push(p);
}
console.log(`同名重复网格去重：丢弃 ${dupDropped} 件`);

// 头部整体替换：Z-Anatomy 的颅骨/牙/鼻软骨已经在 ZAN 包里，这里把
// BodyParts3D 的同名件整批去掉。两套混用时，面肌按 Z-Anatomy 的骨形建模、
// 贴在 BodyParts3D 的骨上，缝隙与悬空无法消除（这就是「骷髅 + 红条」的根）。
const ZAN_HEAD_JSON = 'tools/.cache/zanatomy-parts.json';
const REPLACED_BY_ZAN = new Set([
  '额骨', '顶骨', '枕骨', '颞骨', '蝶骨', '筛骨', '颧骨', '上颌骨', '下颌骨',
  '鼻骨', '泪骨', '腭骨', '犁骨', '下鼻甲', '舌骨', '额窦', '蝶窦',
  '鼻中隔软骨', '鼻侧软骨', '鼻翼大软骨',
  // BodyParts3D 把尖牙叫「第二尖牙」，Z-Anatomy 叫 canine，名字对不上会留下两排
  '上颌第二尖牙', '下颌第二尖牙',
]);
let parts = keepUnique;
if (WITH_ZAN && fs.existsSync(ZAN_HEAD_JSON)) {
  // ZAN 包里所有「头部结构」的中文名：颅骨、牙、鼻软骨、面肌。
  // BodyParts3D 里同名的一律让位，否则两套几何完全重叠（牙齿尤其明显：
  // BodyParts3D 的牙 kind 是 bone，只按 kind 判会漏掉，嘴里出现两排牙）。
  const zanZh = new Set();
  try {
    const zj = JSON.parse(fs.readFileSync(ZAN_HEAD_JSON, 'utf8'));
    for (const zp of zj.parts) {
      if (zp.region === 'head' && ['bone', 'teeth', 'cartilage', 'muscle'].includes(zp.kind)) {
        // 归并后的名字可能带「左/右」前缀，两种都登记
        zanZh.add(zp.zh);
        zanZh.add(zp.zh.replace(/^[左右]/, ''));
      }
    }
  } catch (e) { /* 包损坏时退化为只按名单替换 */ }

  const before = parts.length;
  const dropped = new Map();
  parts = parts.filter((p) => {
    const naked = String(p.zh || '').replace(/^[左右]/, '');
    const hit = REPLACED_BY_ZAN.has(p.zh) || REPLACED_BY_ZAN.has(naked)
      || p.system === 'teeth' || p.kind === 'teeth'
      || ((p.kind === 'muscle' || p.kind === 'bone' || p.kind === 'cartilage')
        && (zanZh.has(p.zh) || zanZh.has(naked)));
    if (hit) dropped.set(p.zh, (dropped.get(p.zh) || 0) + 1);
    return !hit;
  });
  console.log(`头部改用 Z-Anatomy：移除 BodyParts3D ${before - parts.length} 件`
    + `（${[...dropped.keys()].slice(0, 10).join('、')}${dropped.size > 10 ? '…' : ''}）`);
}
let totalV = 0, totalI = 0;
for (const p of parts) { totalV += p.pos.length / 3; totalI += p.idx.length; }

const kindStat = new Map();
for (const p of parts) {
  const s = kindStat.get(p.kind) || { n: 0, t: 0 };
  s.n++; s.t += p.tris;
  kindStat.set(p.kind, s);
}
console.log('剔除碎块:', all.length - keep.length, '件（阈值 ' + FRAG_TRIS + ' 面）');
if (rescued.length) console.log('保底补回:', rescued.join('、'));
console.log('分类统计:', [...kindStat.entries()].map(([k, v]) => `${k} ${v.n}件/${Math.round(v.t)}面`).join(' | '));
const muscleIds = new Set(parts.filter((p) => p.kind === 'muscle' && p.muscle).map((p) => p.muscle));
console.log('肌肉类数:', muscleIds.size);

console.log('纳入结构数:', parts.length, '顶点:', totalV, '三角面:', totalI);

// ---------- 坐标系归一 ----------
// 1) 判断竖直轴：包围盒最长方向
let bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
for (const p of parts) {
  for (let i = 0; i < p.pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = p.pos[i + k];
      if (v < bb[k]) bb[k] = v;
      if (v > bb[k + 3]) bb[k + 3] = v;
    }
  }
}
const ext = [bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]];
console.log('包围盒尺寸:', ext.map((v) => v.toFixed(1)).join(' × '));

let verticalAxis = ext.indexOf(Math.max(...ext));
const axisName = ['X', 'Y', 'Z'][verticalAxis];
console.log('推断竖直轴:', axisName);

// 2) 判断前后：髌骨 vs 股骨（股骨在髌骨后方）
function centroidOf(re) {
  const list = parts.filter((p) => re.test(p.name_en.toLowerCase()));
  if (!list.length) return null;
  const c = [0, 0, 0];
  let n = 0;
  for (const p of list) {
    const vn = p.pos.length / 3;
    for (let i = 0; i < vn; i++) { c[0] += p.pos[i * 3]; c[1] += p.pos[i * 3 + 1]; c[2] += p.pos[i * 3 + 2]; }
    n += vn;
  }
  return c.map((v) => v / n);
}
const patella = centroidOf(/patella/);
const femur = centroidOf(/^femur/);
const restAxes = [0, 1, 2].filter((a) => a !== verticalAxis);
let frontAxis = restAxes[1] ?? 2;
let flipFront = false;
if (patella && femur) {
  // 髌骨位于股骨前方：在两个水平轴中，取两骨差异更大的那个轴判前后
  const d0 = Math.abs(patella[restAxes[0]] - femur[restAxes[0]]);
  const d1 = Math.abs(patella[restAxes[1]] - femur[restAxes[1]]);
  frontAxis = d0 >= d1 ? restAxes[0] : restAxes[1];
  flipFront = patella[frontAxis] < femur[frontAxis];
}
const lrAxis = restAxes.find((a) => a !== frontAxis) ?? restAxes[0];
// 保持右手系，否则左右会镜像
const perm = [lrAxis, verticalAxis, frontAxis];
const inv = (perm[0] > perm[1] ? 1 : 0) + (perm[0] > perm[2] ? 1 : 0) + (perm[1] > perm[2] ? 1 : 0);
const flipLR = inv % 2 === 1;
// BodyParts3D 的模型朝向与教学惯例相反：绕竖直轴旋转 180°（X、Z 同时取反）
const flipX = !flipLR;
const flipZ = !flipFront;
console.log(
  '轴向映射: X←' + ['X', 'Y', 'Z'][lrAxis] + ' Y←' + ['X', 'Y', 'Z'][verticalAxis] +
  ' Z←' + (flipFront ? '-' : '') + ['X', 'Y', 'Z'][frontAxis] +
  (flipLR ? ' (X 取反以保持右手系)' : '')
);

// 3) 重排坐标：保证 Y 竖直、Z 向前
function remap(p) {
  const n = p.pos.length / 3;
  const out = new Float32Array(p.pos.length);
  const nout = new Float32Array(p.pos.length);
  const xs = flipX ? -1 : 1;
  const zs = flipZ ? -1 : 1;
  for (let i = 0; i < n; i++) {
    const s = i * 3;
    out[s] = p.pos[s + lrAxis] * xs;
    out[s + 1] = p.pos[s + verticalAxis];
    out[s + 2] = p.pos[s + frontAxis] * zs;
    nout[s] = p.norm[s + lrAxis] * xs;
    nout[s + 1] = p.norm[s + verticalAxis];
    nout[s + 2] = p.norm[s + frontAxis] * zs;
  }
  const c = [0, 0, 0];
  for (let i = 0; i < n; i++) { c[0] += out[i * 3]; c[1] += out[i * 3 + 1]; c[2] += out[i * 3 + 2]; }
  return { pos: out, norm: nout, centroid: c.map((v) => v / n) };
}

// ---------- 肺：源数据缺失，程序化补 ----------
// BodyParts3D 这套包里没有肺实质（只有支气管树与肺血管），而肺是"全开"状态下
// 胸腔里最大的一对器官，缺了会显得整个胸部是空的。这里按胸腔实测尺寸生成：
//   y 1088（膈面）→ 1362（肺尖），纵隔面压平，左肺加心切迹。
// 生成在「最终坐标」里，再反解回 OBJ 原始轴序，这样后面的 remap 会把它摆正。
function makeLung(sign) {
  const NY = 34, NU = 36;
  const yBase = 1086, yApex = 1362;
  const CX = sign * 64, CZ = 112;
  const RX = 54, RZ = 60;
  const pos = [], idx = [];
  const ringAt = (t) => {
    const u = (t - 0.42) / 0.58;
    let r = Math.sqrt(Math.max(0, 1 - u * u));
    // 基底略外扩、肺尖收细
    r *= 0.78 + 0.22 * (1 - t);
    const y = yBase + (yApex - yBase) * t;
    return { r, y };
  };
  for (let i = 0; i <= NY; i++) {
    const t = i / NY;
    const { r, y } = ringAt(t);
    for (let j = 0; j < NU; j++) {
      const th = (j / NU) * Math.PI * 2;
      let lat = RX * r * Math.cos(th);
      const zz = CZ + RZ * r * 0.92 * Math.sin(th);
      // 纵隔面压平：靠近中线的一段不做圆弧，做成近乎竖直的面
      const flat = 13;
      if (lat < flat) lat = flat - (flat - lat) * 0.35;
      // 左肺心切迹：前内侧在心脏高度向内让位
      if (sign > 0 && y > 1162 && y < 1252 && zz > 118) lat += 9 * Math.sin(((y - 1162) / 90) * Math.PI);
      pos.push(CX + sign * lat, y, zz);
    }
  }
  for (let i = 0; i < NY; i++) {
    for (let j = 0; j < NU; j++) {
      const a = i * NU + j;
      const b = i * NU + ((j + 1) % NU);
      const c = (i + 1) * NU + j;
      const d = (i + 1) * NU + ((j + 1) % NU);
      idx.push(a, c, b, b, c, d);
    }
  }
  // 两端封口
  const capTop = pos.length / 3;
  pos.push(CX, yApex + 1, CZ);
  const capBot = pos.length / 3;
  pos.push(CX, yBase - 1, CZ);
  for (let j = 0; j < NU; j++) {
    idx.push(capTop, NY * NU + ((j + 1) % NU), NY * NU + j);
    idx.push(capBot, j, (j + 1) % NU);
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

// ---------- 女性内生殖器：源数据只有男性（睾丸/前列腺），女性整套缺失 ----------
// 用户要求「男/女可随意切换」，所以这里按盆腔实测位置生成子宫/卵巢/阴道。
// 形状用旋转体近似：子宫=梨形（宫颈细、宫底圆）、卵巢=扁椭球、阴道=锥形管。
// 尺寸取自盆腔：膀胱 y790-830、前列腺 y772-792、骨盆 y752-958。
function pushProcPart({ zh, side, system, sex, posF, idxF }) {
  const n = posF.length / 3;
  const raw = new Float32Array(posF.length);
  for (let i = 0; i < n; i++) {
    const x = posF[i * 3], y = posF[i * 3 + 1], z = posF[i * 3 + 2];
    raw[i * 3 + lrAxis] = x * (flipX ? -1 : 1);
    raw[i * 3 + verticalAxis] = y;
    raw[i * 3 + frontAxis] = z * (flipZ ? -1 : 1);
  }
  const norm = buildMesh(raw, idxF);
  parts.push({
    rep: `PROC_${zh}_${side}`, fma: '', name_en: zh, zh,
    kind: 'organ', muscle: null, group: null, sub: null, bone: null,
    layer: 55, region: 'organ', side, system, sex,
    pos: raw, norm, idx: idxF, centroid: [0, 0, 0],
    tris: idxF.length / 3, fixed: true, proc: true,
  });
}

/** 旋转体：y 从 y0→y1，逐环给 (rx, rz, zc)；两端封口 */
function latheY(y0, y1, N, M, prof) {
  const pos = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const y = y0 + (y1 - y0) * t;
    const [rx, rz, zc] = prof(t);
    for (let j = 0; j < M; j++) {
      const th = (j / M) * Math.PI * 2;
      pos.push(rx * Math.cos(th), y, zc + rz * Math.sin(th));
    }
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      const a = i * M + j, b = i * M + ((j + 1) % M);
      const c = (i + 1) * M + j, d = (i + 1) * M + ((j + 1) % M);
      idx.push(a, c, b, b, c, d);
    }
  }
  const top = pos.length / 3;
  const [, , zcT] = prof(1);
  pos.push(0, y1, zcT);
  const bot = pos.length / 3;
  const [, , zcB] = prof(0);
  pos.push(0, y0, zcB);
  for (let j = 0; j < M; j++) {
    idx.push(top, N * M + ((j + 1) % M), N * M + j);
    idx.push(bot, j, (j + 1) % M);
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

/** 扁椭球 */
function ellipsoid(cx, cy, cz, rx, ry, rz, NU = 20, NV = 14) {
  const pos = [], idx = [];
  for (let i = 0; i <= NV; i++) {
    const v = (i / NV) * Math.PI;
    for (let j = 0; j < NU; j++) {
      const u = (j / NU) * Math.PI * 2;
      pos.push(
        cx + rx * Math.sin(v) * Math.cos(u),
        cy + ry * Math.cos(v),
        cz + rz * Math.sin(v) * Math.sin(u),
      );
    }
  }
  for (let i = 0; i < NV; i++) {
    for (let j = 0; j < NU; j++) {
      const a = i * NU + j, b = i * NU + ((j + 1) % NU);
      const c = (i + 1) * NU + j, d = (i + 1) * NU + ((j + 1) % NU);
      idx.push(a, c, b, b, c, d);
    }
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

if (WITH_ORGANS && process.env.WITH_FEMALE !== '0') {
  // 子宫：宫颈 y≈800 → 宫底 y≈872，位于膀胱（y790-830, z57-128）后方、
  // 直肠前方，宫底略前倾。第一次摆在 y818-908 时整块跑到腹腔里，
  // 被大肠完全盖住（渲染图上什么也看不到）。
  const uterus = latheY(798, 874, 16, 28, (t) => {
    const rx = 4.5 + 15 * Math.sin(Math.PI * Math.min(1, t * 0.9));
    const rz = 3.5 + 10 * Math.sin(Math.PI * Math.min(1, t * 0.9));
    return [rx, rz, 116 + 9 * t * t];
  });
  pushProcPart({ zh: '子宫', side: 'C', system: 'reproductive', sex: 'female', posF: uterus.pos, idxF: uterus.idx });

  // 双侧卵巢：贴在盆腔侧壁（子宫两侧、髂内动脉内侧）
  for (const [sign, side] of [[-1, 'R'], [1, 'L']]) {
    const ov = ellipsoid(sign * 40, 848, 104, 13, 9, 8);
    pushProcPart({ zh: '卵巢', side, system: 'reproductive', sex: 'female', posF: ov.pos, idxF: ov.idx });
  }
  console.log('女性内生殖器：子宫 / 左右卵巢（程序化）');
}

if (WITH_ORGANS && process.env.WITH_LUNGS !== '0') {
  for (const [sign, zh] of [[-1, '右肺'], [1, '左肺']]) {
    const g = makeLung(sign);
    // 反解回原始轴序（remap 会用正向映射再算一遍）
    const n = g.pos.length / 3;
    const raw = new Float32Array(g.pos.length);
    for (let i = 0; i < n; i++) {
      const x = g.pos[i * 3], y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2];
      raw[i * 3 + lrAxis] = x * (flipX ? -1 : 1);
      raw[i * 3 + verticalAxis] = y;
      raw[i * 3 + frontAxis] = z * (flipZ ? -1 : 1);
    }
    const norm = buildMesh(raw, g.idx);
    parts.push({
      rep: `PROC_LUNG_${sign < 0 ? 'R' : 'L'}`,
      fma: '', name_en: zh, zh, kind: 'organ', muscle: null, group: null,
      sub: null, bone: null, layer: 55, region: 'organ',
      side: sign < 0 ? 'R' : 'L', system: 'organ',
      pos: raw, norm, idx: g.idx,
      centroid: [0, 0, 0], tris: g.idx.length / 3, fixed: true, proc: true,
    });
  }
}

// ---------- Z-Anatomy 周围神经 ----------
// 由 tools/import-zanatomy.mjs 生成（Z-Anatomy 官方 glTF，CC BY-SA 4.0）。
// 这里的神经是按解剖逐条建模的，替代原来在 extra-geo.mjs 里手工估路径的管状神经
// （那批的起点一度落在 T4 椎体旁的肋间隙里，看起来像「从肋骨长出来」）。
// 坐标已在导入时变换到本资产空间（tools/_fit-zanatomy.mjs 用同名骨拟合，RMS 8mm）。
const ZAN_JSON = 'tools/.cache/zanatomy-parts.json';
const ZAN_BIN = 'tools/.cache/zanatomy-parts.bin';
if (WITH_ZAN && fs.existsSync(ZAN_JSON) && fs.existsSync(ZAN_BIN)) {
  const zj = JSON.parse(fs.readFileSync(ZAN_JSON, 'utf8'));
  const zb = fs.readFileSync(ZAN_BIN);
  const zpos = new Float32Array(zb.buffer, zb.byteOffset, zj.vertexCount * 3);
  const znrm = new Float32Array(zb.buffer, zb.byteOffset + zj.vertexCount * 12, zj.vertexCount * 3);
  const zidx = new Uint32Array(zb.buffer, zb.byteOffset + zj.vertexCount * 24, zj.indexCount);
  for (const zp of zj.parts) {
    const n = zp.vCount;
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    const idx = new Uint32Array(zp.iCount);
    for (let i = 0; i < n * 3; i++) { pos[i] = zpos[zp.vOffset * 3 + i]; nrm[i] = znrm[zp.vOffset * 3 + i]; }
    // 包里的索引是「整包全局」，这里必须减掉本件起始顶点，否则三角形会跨整个人体
    for (let i = 0; i < zp.iCount; i++) idx[i] = zidx[zp.iOffset / 4 + i] - zp.vOffset;
    // 反解回原始轴序：这批已经是最终坐标（拟合时就是对着最终空间解的）
    const raw = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      raw[i * 3 + lrAxis] = x * (flipX ? -1 : 1);
      raw[i * 3 + verticalAxis] = y;
      raw[i * 3 + frontAxis] = z * (flipZ ? -1 : 1);
    }
    parts.push({
      rep: `ZAN_${zp.zh}`, fma: null, name_en: zp.base, zh: zp.zh,
      kind: zp.kind || 'nerve', muscle: null, group: null, sub: null, bone: null,
      layer: zp.layer || 70, region: zp.region || 'nerve', side: zp.side,
      system: zp.system || 'nervous',
      tint: zp.tint || null,
      pos: raw, norm: buildMesh(raw, idx), idx,
      centroid: [0, 0, 0], tris: idx.length / 3, fixed: true, zan: true,
    });
  }
  console.log(`Z-Anatomy 神经：${zj.parts.length} 件 / ${Math.round(zj.parts.reduce((a, p) => a + p.tris, 0))} 面`);
}

// ---------- 目标面数控制 ----------
// 旧做法是「全局等比缩放」：所有结构乘同一个系数。结果是 16,304 面的髂胫束
// 抢走大量预算，而 600 面的手内在肌被压到 24 面，看起来就是「小臂到手没有肌肉」。
//
// 新做法三层：
//   FLOOR  每个结构的最低面数——再小就看不出形状了
//   CAP    单个结构的上限——防止大块结构垄断预算
//   SHARE  剩余预算按 tris^0.6 分配（幂次压缩动态范围，小结构拿到相对更多）
// 上限提到 268 万：头部肌肉从 3.3 万面提到 20 万面（原来颞肌被削到 344 面，
// 满脸是缝）。桌面上这个量级仍在 GPU 舒适区。
const MAX_TRIS = Number(process.env.MAX_TRIS || 2680000);
const CAP = Number(process.env.CAP_TRIS || 26000);
const FLOOR = Number(process.env.FLOOR_TRIS || 220);
const pct = (v) => Math.round(v * 100) / 100;

// 器官/血管已按自身 cap 定稿（fixed=true），不参与这次再分配：
// 心脏原网格 8.8 万面，若走「单件上限 2.7 万」会被削成一块饼。
const fixedTris = parts.filter((p) => p.fixed).reduce((a, p) => a + p.idx.length / 3, 0);
const BODY_BUDGET = Math.max(150000, MAX_TRIS - fixedTris);
const body = parts.filter((p) => !p.fixed);

const rawTris = parts.reduce((a, p) => a + p.idx.length / 3, 0);
const bodyRaw = body.reduce((a, p) => a + p.idx.length / 3, 0);
if (bodyRaw > BODY_BUDGET) {
  // 权重用 tris^0.6 压缩：1,600 面的结构权重是 200 面结构的 2.4 倍，
  // 而不是 8 倍，小肌肉才分得到能看清形状的面数。
  const w = body.map((p) => Math.pow(p.idx.length / 3, 0.6));
  const sumW = w.reduce((a, b) => a + b, 0) || 1;
  let targets = body.map((p, i) => {
    const raw = p.idx.length / 3;
    const share = (BODY_BUDGET * w[i]) / sumW;
    return Math.min(raw, Math.min(CAP, Math.max(FLOOR, Math.round(share))));
  });

  // 迭代收敛：权重分配是近似值，收敛几轮把总量压到预算内
  for (let iter = 0; iter < 8; iter++) {
    const total = targets.reduce((a, b) => a + b, 0);
    if (total <= BODY_BUDGET) break;
    const k = BODY_BUDGET / total;
    targets = targets.map((t, i) => {
      const raw = body[i].idx.length / 3;
      return Math.min(raw, Math.max(FLOOR, Math.min(CAP, Math.floor(t * k))));
    });
  }

  let touched = 0;
  for (let i = 0; i < body.length; i++) {
    const p = body[i];
    const want = targets[i];
    const before = p.idx.length / 3;
    if (want + 2 < before) {
      const r = simplifyTo(new Float32Array(p.pos), p.idx, want);
      p.pos = r.pos;
      p.idx = r.idx;
      p.norm = buildMesh(p.pos, p.idx);
      touched++;
    }
    p.tris = p.idx.length / 3;
  }
  console.log(
    `简化：身体 ${Math.round(bodyRaw)} → ${Math.round(body.reduce((a, p) => a + p.idx.length / 3, 0))} 面` +
    `（预算 ${BODY_BUDGET}，器官/血管已定稿 ${Math.round(fixedTris)} 面，改动 ${touched}/${body.length} 件）`
  );

  // 分配合理性抽查：最大的三件与最小的三件
  const byTris = [...parts].sort((a, b) => b.tris - a.tris);
  const top = byTris.slice(0, 3).map((p) => `${p.zh} ${Math.round(p.tris)}`);
  const bot = byTris.slice(-3).map((p) => `${p.zh} ${Math.round(p.tris)}`);
  console.log(`  面数最多: ${top.join('、')}`);
  console.log(`  面数最少: ${bot.join('、')}`);
} else {
  console.log(`身体面数 ${Math.round(bodyRaw)} 未超预算 ${BODY_BUDGET}，不简化`);
  for (const p of parts) p.tris = p.idx.length / 3;
}
console.log(`总面数 ${Math.round(parts.reduce((a, p) => a + p.tris, 0))}（上限 ${MAX_TRIS}）`);

parts.sort((a, b) => a.layer - b.layer || b.tris - a.tris);

// ---------- 系统归属 ----------
// 渲染层的「系统」面板每个开关直接对应这里的一个 system 值。
// 放在构建期算，是因为它依赖大量名称规则；放到运行时会让 bundle 变重，
// 而且改了规则还得重新打包前端。
function systemOf(p) {
  if (p.system) return p.system; // 器官在归并时已按器官表指定
  if (p.kind === 'bone') return p.bone === 'teeth' ? 'teeth' : 'skeleton';
  if (p.kind === 'muscle') return 'muscular';
  if (p.kind === 'nerve') return 'nervous';
  if (p.kind === 'vessel') return 'vascular';
  if (p.kind === 'organ') return 'organ';
  if (p.kind === 'fascia') return isCartilage(p.name_en) ? 'cartilage' : fasciaSub(p.name_en);
  if (p.kind === 'skin') return 'skin';
  return 'other';
}

// 共面肌肉层的深度错位：腹直肌与腹直肌鞘、肋间内/最内肌这些层在源数据里
// 间距小于 0.1mm，光栅化后就是一片「深色噪点」（z-fighting）。
// 每件按名字哈希沿自身法线推 0~0.9mm —— 肉眼不可见，但足以分出前后。
function partHash(str) {
  let h = 2166136261;
  for (let i = 0; i < String(str).length; i++) { h ^= String(str).charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 9;
}

let vOffset = 0, iOffset = 0;
const outParts = [];
for (const p of parts) {
  const r = remap(p);
  p.pos = r.pos; p.norm = r.norm; p.centroid = r.centroid;
  if (p.kind === 'muscle' || p.kind === 'fascia') {
    // 注意：左右成对的结构**必须**用不同的错位量。曾试过按「去掉左右前缀」
    // 取同一个 eps，结果两片在正中完全共面 → z-fighting，整张脸出现左暗右亮的
    // 分界。0.18 的幅度给出 0~1.4mm 的深度差：足以分胜负，又看不出台阶。
    const eps = partHash(p.rep) * 0.18;
    if (eps > 0.001) {
      const n = p.pos.length / 3;
      for (let i = 0; i < n; i++) {
        p.pos[i * 3] += p.norm[i * 3] * eps;
        p.pos[i * 3 + 1] += p.norm[i * 3 + 1] * eps;
        p.pos[i * 3 + 2] += p.norm[i * 3 + 2] * eps;
      }
    }
  }
  const vCount = p.pos.length / 3;
  outParts.push({
    rep: p.rep,
    fma: p.fma,
    name_en: p.name_en,
    zh: p.zh,
    kind: p.kind,
    muscle: p.muscle,
    group: p.group || null,
    sub: p.sub || null,
    bone: p.bone || null,
    layer: p.layer,
    region: p.region,
    system: systemOf(p),
    sex: p.sex || null,
    tint: p.tint || null,
    side: p.side,
    vOffset,
    vCount,
    iOffset,
    iCount: p.idx.length,
    centroid: p.centroid.map((v) => Math.round(v * 10) / 10),
    tris: p.tris,
  });
  vOffset += vCount;
  iOffset += p.idx.length;
}

// ---------- 写二进制 ----------
// 布局：positions | normals | indices（各自 4 字节对齐）
const posBytes = vOffset * 3 * 4;
const nrmBytes = vOffset * 3 * 4;
const idxBytes = iOffset * 4;
const buf = Buffer.alloc(posBytes + nrmBytes + idxBytes);

let o = 0;
for (const p of parts) {
  Buffer.from(p.pos.buffer, p.pos.byteOffset, p.pos.byteLength).copy(buf, o);
  o += p.pos.byteLength;
}
const nrmStart = o;
for (const p of parts) {
  Buffer.from(p.norm.buffer, p.norm.byteOffset, p.norm.byteLength).copy(buf, o);
  o += p.norm.byteLength;
}
const idxStart = o;
for (let pi = 0; pi < parts.length; pi++) {
  const p = parts[pi];
  const base = outParts[pi].vOffset;
  const arr = new Uint32Array(p.idx.length);
  for (let i = 0; i < p.idx.length; i++) arr[i] = p.idx[i] + base;
  Buffer.from(arr.buffer).copy(buf, o);
  o += arr.byteLength;
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'anatomy.bin'), buf);

const meta = {
  version: 1,
  // 署名：周围神经来自 Z-Anatomy（CC BY-SA 4.0），其余为 BodyParts3D 4.0
  source: WITH_ZAN
    ? 'BodyParts3D 4.0 (CC BY-SA 2.1 JP, DBCLS) + Z-Anatomy (CC BY-SA 4.0)'
    : 'BodyParts3D 4.0 (CC BY-SA 2.1 JP, DBCLS)',
  generatedAt: new Date().toISOString(),
  vertexCount: vOffset,
  indexCount: iOffset,
  offsets: { position: 0, normal: nrmStart, index: idxStart },
  parts: outParts,
};
fs.writeFileSync(path.join(outDir, 'atlas.json'), JSON.stringify(meta));

console.log('写出:', path.join(outDir, 'anatomy.bin'), (buf.length / 1048576).toFixed(1) + ' MB');
console.log('写出:', path.join(outDir, 'atlas.json'), outParts.length, '个结构');

// ---------- 报告 ----------
// 报告写进输出目录的 _report 子目录：原版写到 assets/_raw/，
// 结果每次构建都覆盖源目录里的文件，且换输出目录时报告与产物对不上。
const repDir = path.join(outDir, '_report');
fs.mkdirSync(repDir, { recursive: true });

const organRep = [...organTris.entries()].sort((a, b) => b[1] - a[1]);
fs.writeFileSync(
  path.join(repDir, 'excluded-organs.txt'),
  organRep.map(([k, v]) => `${v}\t${k}`).join('\n')
);
fs.writeFileSync(
  path.join(repDir, 'excluded-drop.txt'),
  [...dropped.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v}\t${k}`).join('\n')
);

// 每类肌肉的实际面数，用来判断「小肌肉是不是被压得看不清」
const byMuscle = new Map();
for (const p of parts) {
  if (p.kind !== 'muscle' || !p.muscle) continue;
  const e = byMuscle.get(p.muscle) || { zh: p.zh, parts: 0, tris: 0, minTris: Infinity };
  e.parts++; e.tris += p.tris; e.minTris = Math.min(e.minTris, p.tris);
  byMuscle.set(p.muscle, e);
}
const muscleLines = [...byMuscle.entries()]
  .sort((a, b) => b[1].tris - a[1].tris)
  .map(([id, e]) => `${id}\t${e.zh}\t${e.parts}\t${Math.round(e.tris)}\t${Math.round(e.minTris)}`);
fs.writeFileSync(
  path.join(repDir, 'muscles.tsv'),
  ['id\tzh\tparts\ttris\tmin_tris', ...muscleLines].join('\n')
);

console.log('未纳入内脏:', organRep.length, '类');
console.log('剔除结构:', [...dropped.values()].reduce((a, b) => a + b, 0), '件');
console.log('报告目录:', repDir);
