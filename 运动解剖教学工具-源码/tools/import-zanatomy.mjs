/**
 * import-zanatomy.mjs — 把 Z-Anatomy 的 glTF 神经/肺导入成项目可用的结构包。
 *
 * 产出 tools/.cache/zanatomy-parts.json + zanatomy-parts.bin，
 * 由 build-atlas.mjs 在器官之后追加（fixed，不参与全身预算再分配）。
 *
 * 为什么不用官方 Blender 包：那要装 Blender、跑 headless 导出；
 * 这里用的是 Z-Anatomy 官方数据的 glTF 导出（CC BY-SA 4.0），
 * 名称就是 Terminologia Anatomica，反而更好做中文映射。
 *
 *   node tools/import-zanatomy.mjs            # 生成
 *   node tools/import-zanatomy.mjs --dry      # 只报告，不写盘
 */
import fs from 'node:fs';
import path from 'node:path';
import { glbMeshes } from './lib/zanatomy.mjs';

const RAW = 'assets/_raw/z-anatomy';
const OUT_JSON = 'tools/.cache/zanatomy-parts.json';
const OUT_BIN = 'tools/.cache/zanatomy-parts.bin';
const DRY = process.argv.includes('--dry');

const xform = JSON.parse(fs.readFileSync('tools/.cache/zanatomy-xform.json', 'utf8'));
const { s: SC, sx, sz, t } = xform;
// 注意单位：glTF 是米，拟合脚本把 Z 侧坐标乘了 1000 才解出 s/t，所以这里也要 ×1000。
// 少这一下会把整条神经压成「一个点」（全都落在平移量上）。
// 头部局部配准（tools/_fit-head.mjs）：全局拟合在头部残差 14mm，
// 面肌会整片悬空。这里再套一层只用头部 8 对骨解出来的非均匀变换
// （残差降到 y 3.0mm / z 1.9mm）。文件不存在时自动跳过。
let HEAD_FIT = null;
try {
  const hf = JSON.parse(fs.readFileSync('tools/.cache/zanatomy-xform-head.json', 'utf8'));
  HEAD_FIT = hf;
  console.log(`头部局部配准：y×${hf.y.s} ${hf.y.t >= 0 ? '+' : ''}${hf.y.t} / z×${hf.z.s} ${hf.z.t >= 0 ? '+' : ''}${hf.z.t}（RMS y${hf.rms_y} z${hf.rms_z}）`);
} catch (e) { /* 没拟合就用全局 */ }

const MM = 1000;
const toOur = (p) => [
  SC * MM * p[0] * sx + t[0],
  SC * MM * p[1] + t[1],
  SC * MM * p[2] * sz + t[2],
];

// ---------------------------------------------------------------- 中文名
// 名称来自 Terminologia Anatomica。这里按「从具体到泛化」的顺序匹配，
// 先命中者优先；没命中的一律不导入（用户要求：必须中文，翻不出来就不上）。
const ZH = [
  // 颅神经
  [/^olfactory nerve/i, '嗅神经'],
  [/^optic nerve/i, '视神经'],
  [/^oculomotor nerve/i, '动眼神经'],
  [/^trochlear nerve/i, '滑车神经'],
  [/^trigeminal nerve/i, '三叉神经'],
  [/^ophthalmic nerve/i, '眼神经'],
  [/^maxillary nerve/i, '上颌神经'],
  [/^mandibular nerve/i, '下颌神经'],
  [/^inferior alveolar nerve/i, '下牙槽神经'],
  [/^lingual nerve/i, '舌神经'],
  [/^abducens nerve/i, '展神经'],
  [/^facial nerve/i, '面神经'],
  [/^vestibulocochlear nerve/i, '前庭蜗神经'],
  [/^glossopharyngeal nerve/i, '舌咽神经'],
  [/^vagus nerve/i, '迷走神经'],
  [/^accessory nerve/i, '副神经'],
  [/^hypoglossal nerve/i, '舌下神经'],
  [/^meningeal branch of maxillary nerve/i, '上颌神经脑膜支'],

  // 颈部与臂丛
  [/^cervical plexus/i, '颈丛'],
  [/^brachial plexus/i, '臂丛'],
  [/^phrenic nerve/i, '膈神经'],
  [/^suprascapular nerve/i, '肩胛上神经'],
  [/^dorsal scapular nerve/i, '肩胛背神经'],
  [/^long thoracic nerve/i, '胸长神经'],
  [/^thoracodorsal nerve/i, '胸背神经'],
  [/^lateral pectoral nerve/i, '胸外侧神经'],
  [/^medial pectoral nerve/i, '胸内侧神经'],
  [/^axillary nerve/i, '腋神经'],
  [/^musculocutaneous nerve/i, '肌皮神经'],
  [/^median nerve/i, '正中神经'],
  [/^ulnar nerve/i, '尺神经'],
  [/^radial nerve/i, '桡神经'],
  [/^medial cutaneous nerve of (the )?(arm|forearm)/i, '臂内侧皮神经'],
  [/^medial antebrachial cutaneous nerve/i, '前臂内侧皮神经'],
  [/^lateral antebrachial cutaneous nerve/i, '前臂外侧皮神经'],
  [/^posterior cutaneous nerve of (the )?(arm|forearm)/i, '臂后皮神经'],
  [/^superficial branch of (the )?radial nerve/i, '桡神经浅支'],
  [/^deep branch of (the )?radial nerve/i, '桡神经深支'],
  [/^posterior interosseous nerve/i, '骨间后神经'],
  [/^anterior interosseous nerve/i, '骨间前神经'],

  // 手指
  [/^proper palmar digital branches of median nerve/i, '正中神经指掌侧固有神经'],
  [/^proper palmar digital branches of ulnar nerve/i, '尺神经指掌侧固有神经'],
  [/^dorsal digital branches of radial nerve/i, '桡神经指背神经'],
  [/^dorsal digital branches of ulnar nerve/i, '尺神经指背神经'],
  [/^common palmar digital branches of median nerve/i, '正中神经指掌侧总神经'],
  [/^common palmar digital branches of ulnar nerve/i, '尺神经指掌侧总神经'],
  [/digital branches of median nerve/i, '正中神经指神经'],

  // 躯干
  [/^intercostal nerves?/i, '肋间神经'],
  [/^subcostal nerve/i, '肋下神经'],
  [/^sympathetic trunk/i, '交感干'],
  [/^ganglia of sympathetic trunk/i, '交感干神经节'],
  [/^sympathetic nerves/i, '交感神经'],
  [/^anterior root of spinal nerve/i, '脊神经前根'],
  [/^posterior root of spinal nerve/i, '脊神经后根'],
  [/^spinal dura/i, '硬脊膜'],
  [/^cauda equina/i, '马尾'],

  // 腰骶丛与下肢
  [/^lumbar plexus/i, '腰丛'],
  [/^sacral plexus/i, '骶丛'],
  [/^obturator nerve/i, '闭孔神经'],
  [/^femoral nerve/i, '股神经'],
  [/^saphenous nerve/i, '隐神经'],
  [/^sciatic nerve/i, '坐骨神经'],
  [/^tibial nerve/i, '胫神经'],
  [/^common fibular nerve/i, '腓总神经'],
  [/^superficial fibular nerve/i, '腓浅神经'],
  [/^deep fibular nerve/i, '腓深神经'],
  [/^pudendal nerve/i, '阴部神经'],
  [/^gluteal nerve/i, '臀神经'],
  [/^lateral femoral cutaneous nerve/i, '股外侧皮神经'],
  [/^iliohypogastric nerve/i, '髂腹下神经'],
  [/^ilioinguinal nerve/i, '髂腹股沟神经'],
  [/^genitofemoral nerve/i, '生殖股神经'],

  // 趾
  [/^proper plantar digital branches of medial plantar nerve/i, '足底内侧神经趾底固有神经'],
  [/^proper plantar digital branches of lateral plantar nerve/i, '足底外侧神经趾底固有神经'],
  [/^dorsal digital branches of (the )?superficial fibular nerve/i, '腓浅神经趾背神经'],
  [/^dorsal digital branches of deep fibular nerve/i, '腓深神经趾背神经'],
];

function zhOf(name) {
  for (const [re, zh] of ZH) if (re.test(name)) return zh;
  return null;
}

// 只要周围神经/颅神经；排除混在这份导出里的中枢白质、肌肉、眼内结构
const IS_NERVE = /nerve|plexus|ganglion|sympathetic trunk|cauda equina|spinal dura/i;
const NOT_NERVE = /muscle|aponeurosis|white matter|grey matter|gray matter|tract\b|fasciculus|lobule|peduncle|chamber|vestibule|cochlea|semicircular|ganglion of|trigeminal ganglion|epicranial|temporoparietalis|zonular|eyeball|iris|retina|lens/i;


// ---------------------------------------------------------------- 头部肌肉
// 用户对照的是 Z-Anatomy 官网的「肌肉头」：额肌+颞肌+表情肌+帽状腱膜把颅骨包住，
// 只留骨性的轮廓在里面。我们自己那 20 条程序化薄片做不到这个观感，改为直接导入。
// 头部肌肉中文表。全部用「包含匹配」——源数据的名字常带部位前缀
// （Orbital part of orbicularis oculi）、深层后缀（Temporalis muscle.el），
// 而且有拼写错误（Bucinator 只有一个 c）。按起始锚定会漏掉整整一层。
const HEAD_ZH = [
  // 腱膜色：比骨暖、比肌肉浅。原来的 0xe8dfcb 接近纯白，
  // 夹在左右额肌之间像额头裂开一道缝。
  [/epicranial aponeurosis/i, '帽状腱膜', 0xdcb9a4],
  [/temporoparietalis/i, '颞顶肌'],
  [/temporal fascia/i, '颞筋膜'],
  [/masseteric fascia/i, '咬肌筋膜'],
  [/frontalis/i, '额肌'],
  [/occipitalis/i, '枕肌'],
  [/temporalis/i, '颞肌'],
  [/masseter/i, '咬肌'],
  [/medial pterygoid/i, '翼内肌'],
  [/lateral pterygoid/i, '翼外肌'],
  [/orbicularis oculi/i, '眼轮匝肌'],
  [/levator palpebrae superioris/i, '上睑提肌'],
  [/^superior tarsus/i, '上睑板'],
  [/^inferior tarsus/i, '下睑板'],
  [/orbicularis oris/i, '口轮匝肌'],
  [/zygomaticus major/i, '颧大肌'],
  [/zygomaticus minor/i, '颧小肌'],
  [/levator labii superioris/i, '提上唇肌'],
  [/levator nasolabialis/i, '提上唇鼻翼肌'],
  [/levator anguli oris/i, '提口角肌'],
  [/depressor anguli oris/i, '降口角肌'],
  [/depressor labii inferioris/i, '降下唇肌'],
  [/depressor septi nasi/i, '降鼻中隔肌'],
  [/mentalis/i, '颏肌'],
  [/buc?cinator/i, '颊肌'],
  [/risorius/i, '笑肌'],
  [/^platysma/i, '颈阔肌'],
  [/nasalis/i, '鼻肌'],
  [/procerus/i, '降眉间肌'],
  [/corrugator supercilii/i, '皱眉肌'],
  [/anterior belly of (the )?occipitofrontalis/i, '额肌'],
];

// ---------------------------------------------------------------- 颅骨
// 头部整体换成 Z-Anatomy 自己的一套：面肌、鼻软骨、牙、颅骨都出自同一份
// skeletal_male / muscular_male，彼此自洽。混用 BodyParts3D 的颅骨时，
// 面肌是按另一套骨形建模的，只能贴个大概（缝隙、悬空、鼻腔空腔都对不上）。
const SKULL_ZH = [
  [/^frontal bone/i, '额骨'],
  [/^parietal bone/i, '顶骨'],
  [/^occipital bone/i, '枕骨'],
  [/^temporal bone/i, '颞骨'],
  [/^sphenoid bone/i, '蝶骨'],
  [/^ethmoid bone/i, '筛骨'],
  [/^zygomatic bone/i, '颧骨'],
  [/^maxilla/i, '上颌骨'],
  [/^mandible/i, '下颌骨'],
  [/^nasal bone/i, '鼻骨'],
  [/^lacrimal bone/i, '泪骨'],
  [/^palatine bone/i, '腭骨'],
  [/^vomer/i, '犁骨'],
  [/^inferior nasal concha/i, '下鼻甲'],
  [/^hyoid bone/i, '舌骨'],
  [/^sinus of frontal bone/i, '额窦'],
  [/^sinus of sphenoid bone/i, '蝶窦'],
  [/^nasal septal cartilage/i, '鼻中隔软骨'],
  [/^lateral process of nasal septal cartilage/i, '鼻侧软骨'],
  [/^major alar cartilage/i, '鼻翼大软骨'],
];

// 牙：Upper/Lower + medial/lateral incisor / canine / first/second premolar / first/second molar
const TOOTH_ZH = [
  [/^(upper|lower) medial incisor/i, (m) => (m[1].toLowerCase() === 'upper' ? '上颌' : '下颌') + '中切牙'],
  [/^(upper|lower) lateral incisor/i, (m) => (m[1].toLowerCase() === 'upper' ? '上颌' : '下颌') + '侧切牙'],
  [/^(upper|lower) canine/i, (m) => (m[1].toLowerCase() === 'upper' ? '上颌' : '下颌') + '尖牙'],
  [/^(upper|lower) first premolar/i, (m) => (m[1].toLowerCase() === 'upper' ? '上颌' : '下颌') + '第一前磨牙'],
  [/^(upper|lower) second premolar/i, (m) => (m[1].toLowerCase() === 'upper' ? '上颌' : '下颌') + '第二前磨牙'],
  [/^(upper|lower) first molar/i, (m) => (m[1].toLowerCase() === 'upper' ? '上颌' : '下颌') + '第一磨牙'],
  [/^(upper|lower) second molar/i, (m) => (m[1].toLowerCase() === 'upper' ? '上颌' : '下颌') + '第二磨牙'],
];

function skullZhOf(name) {
  for (const [re, zh] of SKULL_ZH) if (re.test(name)) return { zh, kind: /cartilage/i.test(name) ? 'cartilage' : 'bone' };
  for (const [re, fn] of TOOTH_ZH) {
    const m = name.match(re);
    if (m) return { zh: fn(m), kind: 'teeth' };
  }
  return null;
}

// 颈部/肩部/咽部/喉部：这些在 BodyParts3D 里已经有网格，
// 再导一份会双份重叠（z-fighting），所以头部导入时明确排除。
const NOT_HEAD = /scapulae|deltoid|trapezius|supra-?spinatus|infra-?spinatus|subscapularis|pectoralis|serratus|scalenus|longus colli|longus capitis|splenius|semispinalis|spinalis|iliocostalis|longissimus|omohyoid|sternohyoid|sternothyroid|thyrohyoid|pharynge|palato|arytenoid|cricothyroid|thyro-?arytenoid|geniohyoid|stylohyoid|stylopharyngeus|levatores|coracobrachialis|teres |subclavius|clavicular|acromial|investing cervical|atlas|axis|intertransvers|interspinales|rotatores|multifidus|levator scapulae|rectus capitis posterior|obliquus capitis|rectus anterior capitis|rectus lateralis capitis/i;

function headZhOf(name) {
  for (const [re, zh, tint] of HEAD_ZH) if (re.test(name)) return [re, zh, tint];
  return null;
}

// ---------------------------------------------------------------- 几何
function decimate(pos, idx, cell) {
  const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const map = new Map();
  const np = [];
  const remap = new Int32Array(pos.length / 3);
  for (let i = 0; i < pos.length / 3; i++) {
    const k = key(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    let ni = map.get(k);
    if (ni === undefined) {
      ni = np.length / 3;
      map.set(k, ni);
      np.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    }
    remap[i] = ni;
  }
  const ni = [];
  for (let t2 = 0; t2 < idx.length; t2 += 3) {
    const a = remap[idx[t2]], b = remap[idx[t2 + 1]], c = remap[idx[t2 + 2]];
    if (a === b || b === c || a === c) continue;
    ni.push(a, b, c);
  }
  return { pos: new Float32Array(np), idx: new Uint32Array(ni) };
}

function simplify(pos, idx, target) {
  const tris = idx.length / 3;
  if (tris <= target) return { pos, idx };
  // 上界必须「渐近」找到：神经只有 2~4mm 粗，一步给 12mm 的格子会把它整条并成
  // 0 个三角形（退化面全被剔除），二分就会一路收敛到空网格。
  let lo = 0.02, hi = 0.05;
  let r = decimate(pos, idx, hi);
  while (r.idx.length / 3 > target && hi < 16) {
    lo = hi;
    hi *= 1.6;
    r = decimate(pos, idx, hi);
  }
  let best = r;
  for (let it = 0; it < 10; it++) {
    const mid = (lo + hi) / 2;
    const q = decimate(pos, idx, mid);
    if (q.idx.length / 3 <= target) { best = q; hi = mid; } else lo = mid;
  }
  // 全部格子都退化（比神经还细的结构）：退回原始几何，宁可多面也别丢
  return best.idx.length >= 3 ? best : { pos, idx };
}

function normals(pos, idx) {
  const n = pos.length / 3;
  const out = new Float32Array(n * 3);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { out[o] += nx; out[o + 1] += ny; out[o + 2] += nz; }
  }
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const l = Math.hypot(out[o], out[o + 1], out[o + 2]) || 1;
    out[o] /= l; out[o + 1] /= l; out[o + 2] /= l;
  }
  return out;
}

// ---------------------------------------------------------------- 主流程
const NERVE_BUDGET = Number(process.env.NERVE_BUDGET || 360000);
// 头部肌肉是「脸」的唯一观感来源：源数据 71 万面 / 408 网格。
// 之前和神经共用一个 90k 预算，实际只分到 3.3 万面 → 颞肌 47512 面被削到 344 面，
// 肌肉变成稀疏碎三角，缝里全是颅骨（用户看到的「骷髅 + 红条」就是这个）。
// 现在头部单独按自身比例分 33 万面。
const HEAD_BUDGET = Number(process.env.HEAD_BUDGET || 330000);

const zms = await glbMeshes(path.join(RAW, 'nervous_male.glb'));
const picked = [];
const unmapped = new Map();
for (const m of zms) {
  if (!IS_NERVE.test(m.name) || NOT_NERVE.test(m.name)) continue;
  const zh = zhOf(m.name);
  if (!zh) { unmapped.set(m.name, (unmapped.get(m.name) || 0) + 1); continue; }
  picked.push({ name: m.name, zh, pos: m.pos, idx: m.idx });
}

// 头部肌肉：全部来自 muscular_male（帽状腱膜也在这里，之前去 nervous 里找是错的）
const headPicked = [];
{
  const list = await glbMeshes(path.join(RAW, 'muscular_male.glb'));
  for (const m of list) {
    if (NOT_HEAD.test(m.name)) continue;
    const hit = headZhOf(m.name);
    if (!hit) continue;
    let y = 0;
    const n = m.pos.length / 3;
    for (let i = 1; i < m.pos.length; i += 3) y += m.pos[i];
    y = (y / n) * 1000;
    if (y < 1380) continue;   // 颈部以下不算
    headPicked.push({ name: m.name, zh: hit[1], tint: hit[2] || null, pos: m.pos, idx: m.idx, head: true });
  }
}
// 颅骨 + 牙 + 鼻软骨（同一份 skeletal_male，和面肌共用头部局部配准）
{
  const list = await glbMeshes(path.join(RAW, 'skeletal_male.glb'));
  let n = 0;
  for (const m of list) {
    const hit = skullZhOf(m.name);
    if (!hit) continue;
    let y = 0;
    const vn = m.pos.length / 3;
    for (let i = 1; i < m.pos.length; i += 3) y += m.pos[i];
    if ((y / vn) * 1000 < 1420) continue;   // 颈椎/喉软骨不算
    headPicked.push({
      name: m.name, zh: hit.zh, tint: null, pos: m.pos, idx: m.idx,
      head: true, kind: hit.kind,
      system: hit.kind === 'teeth' ? 'teeth' : hit.kind === 'cartilage' ? 'cartilage' : 'skeleton',
      layer: hit.kind === 'teeth' ? 60 : hit.kind === 'cartilage' ? 40 : 60,
      region: 'head',
    });
    n++;
  }
  console.log(`颅骨/牙/鼻软骨：${n} 个网格`);
}

// 预算只覆盖「面肌」：颅骨/牙/鼻软骨是刚体，抽稀会把牙冠削成块状
const headRawTris = headPicked
  .filter((p) => !p.kind || p.kind === 'muscle')
  .reduce((a, p) => a + p.idx.length / 3, 0);
console.log(`头部肌肉：${headPicked.length} 个网格 / ${Math.round(headRawTris)} 面（预算 ${HEAD_BUDGET}）`);
picked.push(...headPicked);

const rawTris = picked.reduce((s, p) => s + p.idx.length / 3, 0);
console.log(`神经网格：选中 ${picked.length} 个 / 原始 ${Math.round(rawTris)} 面；未映射 ${unmapped.size} 类`);
if (unmapped.size) {
  const top = [...unmapped.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  console.log('  未映射示例：', top.map(([n]) => n.slice(0, 46)).join(' | '));
}

// 按中文名归并（左右合并成「左/右 XX」，与器官层一致）
const byZh = new Map();
for (const p of picked) {
  const side = /\.r$/i.test(p.name) ? 'R' : /\.l$/i.test(p.name) ? 'L' : 'C';
  const g = byZh.get(p.zh) || { zh: p.zh, sides: new Map() };
  const arr = g.sides.get(side) || [];
  arr.push(p);
  g.sides.set(side, arr);
  byZh.set(p.zh, g);
}

console.log(`  归并前分组 ${byZh.size} 类`);
const parts = [];
let total = 0;
for (const [zh, g] of byZh) {
  const paired = g.sides.size > 1 || (g.sides.size === 1 && !g.sides.has('C'));
  for (const [side, list] of g.sides) {
    let nv = 0, ni = 0;
    for (const p of list) { nv += p.pos.length; ni += p.idx.length; }
    const pos = new Float32Array(nv);
    const idx = new Uint32Array(ni);
    const isHeadGroup = list.some((p) => p.head);
    let vo = 0, io = 0, base = 0;
    for (const p of list) {
      for (let i = 0; i < p.pos.length; i += 3) {
        const [x, y, z] = toOur([p.pos[i], p.pos[i + 1], p.pos[i + 2]]);
        pos[vo++] = x;
        // 头部件再叠一层局部配准，贴回我们的头骨表面
        pos[vo++] = isHeadGroup && HEAD_FIT ? y * HEAD_FIT.y.s + HEAD_FIT.y.t : y;
        pos[vo++] = isHeadGroup && HEAD_FIT ? z * HEAD_FIT.z.s + HEAD_FIT.z.t : z;
      }
      for (let i = 0; i < p.idx.length; i++) idx[io + i] = p.idx[i] + base;
      base += p.pos.length / 3;
      io += p.idx.length;
    }
    // 预算：按原始面数占比分配
    const isHeadPart = list.some((p) => p.head);
    // 头部肌肉是「脸」的观感来源，别按神经那套紧预算削
    // 头部与神经各自按「本类原始面数」分预算，绝不能让头部去和 124 万面的神经抢
    const rigidHead = list.some((p) => p.kind && p.kind !== 'muscle');
    let share;
    if (rigidHead) {
      share = ni / 3;                    // 颅骨/牙/软骨：原样保留
    } else if (isHeadPart) {
      share = Math.max(6000, Math.round((HEAD_BUDGET * (ni / 3)) / Math.max(1, headRawTris)));
    } else {
      share = Math.max(1200, Math.round((NERVE_BUDGET * (ni / 3)) / Math.max(1, rawTris)));
    }
    let r = simplify(pos, idx, share);
    // 边长上限：抽稀过度会在跨关节处留下 20mm+ 的长边，两端落在不同骨上，
    // 一屈膝整条神经就被拉开（实测 2.1×）。这里逐轮收紧预算直到最长边 ≤14mm。
    const maxEdge = (g) => {
      let mx = 0;
      for (let t = 0; t < g.idx.length; t += 3) {
        for (let e = 0; e < 3; e++) {
          const a = g.idx[t + e] * 3, b = g.idx[t + ((e + 1) % 3)] * 3;
          const d = Math.hypot(g.pos[a] - g.pos[b], g.pos[a + 1] - g.pos[b + 1], g.pos[a + 2] - g.pos[b + 2]);
          if (d > mx) mx = d;
        }
      }
      return mx;
    };
    // 边长上限只对神经有意义（跨关节的长边会被拉开）。
    // 头部肌肉是成片的薄壳：帽状腱膜一整片盖住颅顶，原始边长就有 40mm+，
    // 套 22mm 上限会把它从 20118 面削到 1856 面 —— 颅顶直接露骨头。
    // 头的面数已经由 HEAD_BUDGET 控住，这里不再二次收紧。
    if (!isHeadPart) {
      for (let k = 0; k < 8 && maxEdge(r) > 12 && share > 500; k++) {
        share = Math.round(share * 0.7);
        r = simplify(pos, idx, share);
      }
    }
    if (r.idx.length < 30) { console.log(`    丢弃 ${zh}(${side}) 原始 ${Math.round(ni/3)} → ${r.idx.length/3}`); continue; }
    const display = paired && side !== 'C' ? `${side === 'L' ? '左' : '右'}${zh}` : zh;
    const isHead = list.some((p) => p.head);
    const tint = list.find((p) => p.tint)?.tint || null;
    // 头部这一组混了三种 kind：面肌(muscle) / 颅骨·牙·鼻软骨(bone|teeth|cartilage)
    const kindOf = list.find((p) => p.kind)?.kind || (isHead ? 'muscle' : 'nerve');
    const sysOf = list.find((p) => p.system)?.system
      || (kindOf === 'muscle' ? 'muscular' : kindOf === 'teeth' ? 'teeth'
        : kindOf === 'cartilage' ? 'cartilage' : kindOf === 'bone' ? 'skeleton' : 'nervous');
    parts.push({
      zh: display, base: zh, side,
      kind: kindOf,
      system: sysOf,
      region: list.find((p) => p.region)?.region || (isHead ? 'head' : 'nerve'),
      layer: list.find((p) => p.layer)?.layer || (isHead ? 30 : 70),
      tint,
      pos: r.pos, idx: r.idx, nrm: normals(r.pos, r.idx),
      tris: r.idx.length / 3,
    });
    total += r.idx.length / 3;
  }
}
console.log(`归并后 ${parts.length} 件，抽稀到 ${Math.round(total)} 面`);
for (const p of parts.sort((a, b) => b.tris - a.tris).slice(0, 14)) {
  console.log(`  ${String(Math.round(p.tris)).padStart(6)}  ${p.zh}`);
}

if (DRY) process.exit(0);

// 写盘：布局 [position][normal][index] + json 元数据（与 atlas 同构，便于直接追加）
let vc = 0, ic = 0;
for (const p of parts) { vc += p.pos.length / 3; ic += p.idx.length; }
const posBytes = vc * 12, nrmBytes = vc * 12, idxBytes = ic * 4;
const out = Buffer.alloc(posBytes + nrmBytes + idxBytes);
let o = 0, vo = 0, io = 0;
const meta = [];
for (const p of parts) {
  Buffer.from(p.pos.buffer, p.pos.byteOffset, p.pos.byteLength).copy(out, o); o += p.pos.byteLength;
  meta.push({
    zh: p.zh, base: p.base, side: p.side, kind: p.kind, system: p.system,
    region: p.region, layer: p.layer, tint: p.tint || null,
    vOffset: vo, vCount: p.pos.length / 3, iOffset: io * 4, iCount: p.idx.length, tris: p.tris,
  });
  vo += p.pos.length / 3; io += p.idx.length;
}
for (const p of parts) { Buffer.from(p.nrm.buffer, p.nrm.byteOffset, p.nrm.byteLength).copy(out, o); o += p.nrm.byteLength; }
for (const p of parts) {
  const arr = new Uint32Array(p.idx.length);
  for (let i = 0; i < p.idx.length; i++) arr[i] = p.idx[i] + meta[parts.indexOf(p)].vOffset;
  Buffer.from(arr.buffer).copy(out, o); o += arr.byteLength;
}
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_BIN, out);
fs.writeFileSync(OUT_JSON, JSON.stringify({ vertexCount: vc, indexCount: ic, parts: meta }, null, 1));
console.log(`写出 ${OUT_BIN} ${(out.length / 1048576).toFixed(1)}MB / ${OUT_JSON}`);
