// 名字清点：把 BodyParts3D 的 2234 个网格与它们的全部候选概念名对照列出，
// 用于人工核对 anatomy-map.json 要写哪些条目，以及确认「某结构到底有没有」。
//
// 用法：node tools/inventory-names.mjs [obj目录] [映射表] [输出目录]
// 默认：assets/_raw/obj/isa_BP3D_4.0_obj_99 + assets/_raw/isa_element_parts.txt + tools/out/atlas-report
//
// 输出：
//   inventory.tsv      —— fj | chosen_en | alt_names | tris | bbox
//   dropped-muscles.txt —— 属于 muscle organ 但会被现有管线丢弃的零件，按具体名聚合
//   missing-groups.txt  —— 重点结构（颅骨/手内在肌/面部肌/神经干等）的有无清单
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const objDir = process.argv[2] || path.join(ROOT, 'assets', '_raw', 'obj', 'isa_BP3D_4.0_obj_99');
const listFile = process.argv[3] || path.join(ROOT, 'assets', '_raw', 'isa_element_parts.txt');
const outDir = process.argv[4] || path.join(ROOT, 'tools', 'out', 'atlas-report');

fs.mkdirSync(outDir, { recursive: true });

if (!fs.existsSync(listFile)) {
  console.error(`缺少映射表：${listFile}`);
  process.exit(1);
}
if (!fs.existsSync(objDir)) {
  console.error(`缺少 OBJ 目录：${objDir}`);
  console.error('先跑 npm run fetch && node tools/prepare-assets.mjs');
  process.exit(1);
}

// ---------------------------------------------------------------- 读映射表
// 同一网格会被多个概念引用（既属于「臀大肌」也属于「organ」）。
// 现有管线挑「引用元素最少」的概念作为名字，这里复刻同一规则，
// 但额外保留全部候选名，便于发现「其实有更具体的名字但被聚合概念盖住了」。
const byConcept = new Map();
const fjConcepts = new Map();

for (const line of fs.readFileSync(listFile, 'utf8').split('\n').slice(1)) {
  const cols = line.split('\t');
  if (cols.length < 3) continue;
  const [fma, en, fj] = cols;
  if (!fj || !en) continue;
  const key = fma.trim() || en.trim();
  if (!byConcept.has(key)) byConcept.set(key, { fma: key, name: en.trim(), fjs: new Set() });
  byConcept.get(key).fjs.add(fj.trim());
  if (!fjConcepts.has(fj.trim())) fjConcepts.set(fj.trim(), new Set());
  fjConcepts.get(fj.trim()).add(en.trim());
}

const chosen = new Map();
for (const c of byConcept.values()) {
  for (const fj of c.fjs) {
    const prev = chosen.get(fj);
    if (!prev || c.fjs.size < prev.size || (c.fjs.size === prev.size && c.name.length < prev.name.length)) {
      chosen.set(fj, { name: c.name, size: c.fjs.size });
    }
  }
}

console.log(`概念 ${byConcept.size} 个 / 网格 ${chosen.size} 个`);

// ---------------------------------------------------------------- 遍历 OBJ
// 只统计 v / f 行与包围盒，不做三角化（2234 个文件要快）
function scanObj(file) {
  const txt = fs.readFileSync(file, 'utf8');
  let v = 0, f = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const line of txt.split('\n')) {
    const c = line.charCodeAt(0);
    if (c === 118 && line[1] === ' ') { // v
      const p = line.split(/\s+/);
      const x = +p[1], y = +p[2], z = +p[3];
      v++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    } else if (c === 102 && line[1] === ' ') { // f
      f++;
    }
  }
  return { v, f, bbox: [minX, minY, minZ, maxX, maxY, maxZ].map((x) => Math.round(x)) };
}

const files = fs.readdirSync(objDir).filter((f) => f.toLowerCase().endsWith('.obj'));
console.log(`扫描 ${files.length} 个 OBJ…`);

const rows = [];
let noName = 0;
for (const fname of files) {
  const fj = fname.replace(/\.obj$/i, '');
  const s = scanObj(path.join(objDir, fname));
  const ch = chosen.get(fj);
  if (!ch) noName++;
  const alts = [...(fjConcepts.get(fj) || [])];
  rows.push({
    fj, fname,
    chosen: ch ? ch.name : '(无概念名)',
    alts,
    tris: s.f,
    bbox: s.bbox,
  });
}

rows.sort((a, b) => b.tris - a.tris);

// ---------------------------------------------------------------- inventory.tsv
const tsv = ['fj\tchosen_en\ttris\tvx_min\tvy_min\tvz_min\tvx_max\tvy_max\tvz_max\talt_names'];
for (const r of rows) {
  const b = r.bbox;
  tsv.push([r.fj, r.chosen, r.tris, b[0], b[1], b[2], b[3], b[4], b[5], r.alts.join('|')].join('\t'));
}
fs.writeFileSync(path.join(outDir, 'inventory.tsv'), tsv.join('\n'));
console.log(`→ inventory.tsv（${rows.length} 行）`);

// ---------------------------------------------------------------- 被丢弃的肌肉
// 这些零件属于 muscle organ，但现有 59 条 MUSCLES 正则打不中 → 落 organ 兜底被丢弃
const LEGACY_MUSCLES = /gluteus maximus|gluteus medius|gluteus minimus|tensor fasciae latae|psoas major|iliacus|iliopsoas|piriformis|obturator internus|obturator externus|rectus femoris|vastus lateralis|vastus medialis|vastus intermedius|biceps femoris|semitendinosus|semimembranosus|adductor magnus|adductor longus|adductor brevis|gracilis|pectineus|sartorius|gastrocnemius|soleus|tibialis anterior|tibialis posterior|fibularis longus|peroneus longus|fibularis brevis|peroneus brevis|extensor digitorum longus|extensor hallucis longus|flexor digitorum longus|flexor hallucis longus|popliteus|erector spinae|iliocostalis|longissimus|spinalis|multifidus|rectus abdominis|external oblique|obliquus externus|internal oblique|obliquus internus|transversus abdominis|transverse abdominal|diaphragm|quadratus lumborum|latissimus dorsi|trapezius|rhomboid|levator scapulae|serratus anterior|pectoralis major|pectoralis minor|deltoid|supraspinatus|infraspinatus|teres minor|teres major|subscapularis|biceps brachii|brachialis|coracobrachialis|triceps brachii|anconeus|brachioradialis|pronator teres/i;
const VESSEL = /artery|arteries|vein|venous|nerve|lymph|plexus|ganglion|trunk of|branch of|bifurcation|tributar/i;

/** 从候选名里挑最具体的一个（词数最少、其次最短），并排除纯层级概念 */
const GENERIC = /^(muscle organ|musculature|nonparenchymatous organ|solid organ|physical anatomical entity|anatomical entity|anatomical structure|material anatomical entity|organ|muscle of [a-z ]+|skeletal muscle|zone of .+|head of .+|body of .+|set of .+)$/;
function mostSpecific(alts) {
  const cands = alts
    .map((x) => x.toLowerCase().trim())
    .filter((x) => !VESSEL.test(x));
  const nonGeneric = cands.filter((x) => !GENERIC.test(x));
  const pool = nonGeneric.length ? nonGeneric : cands;
  pool.sort((a, b) => a.split(' ').length - b.split(' ').length || a.length - b.length);
  return pool[0] || '(仅层级概念)';
}

const muscleOrgan = byConcept.get('FMA5022') || [...byConcept.values()].find((c) => c.name === 'muscle organ');
if (muscleOrgan) {
  const dropped = [];
  for (const fj of muscleOrgan.fjs) {
    const ch = chosen.get(fj);
    if (!ch) continue;
    if (VESSEL.test(ch.name.toLowerCase())) continue;
    if (LEGACY_MUSCLES.test(ch.name.toLowerCase())) continue;
    const spec = mostSpecific([...(fjConcepts.get(fj) || [])]);
    const row = rows.find((r) => r.fj === fj);
    dropped.push({ fj, spec, tris: row ? row.tris : 0 });
  }
  const agg = new Map();
  for (const d of dropped) {
    const a = agg.get(d.spec) || { n: 0, tris: 0, fjs: [] };
    a.n++; a.tris += d.tris; a.fjs.push(`${d.fj}(${d.tris})`);
    agg.set(d.spec, a);
  }
  const lines = [
    `属于 muscle organ 但会被现有 59 条 MUSCLES 正则丢弃的零件：${dropped.length} 个 / ${agg.size} 种`,
    '',
    '件数\t面数\t最具体名\tFJ 列表',
  ];
  [...agg.entries()].sort((a, b) => b[1].tris - a[1].tris).forEach(([name, a]) => {
    lines.push(`${a.n}\t${a.tris}\t${name}\t${a.fjs.join(' ')}`);
  });
  fs.writeFileSync(path.join(outDir, 'dropped-muscles.txt'), lines.join('\n'));
  console.log(`→ dropped-muscles.txt（${dropped.length} 零件 / ${agg.size} 种被丢弃的肌肉）`);
}

// ---------------------------------------------------------------- 重点结构有无清单
const GROUPS = [
  ['颅骨·脑颅', /frontal bone|parietal bone|temporal bone|occipital bone|sphenoid|ethmoid/i],
  ['颅骨·面颅', /zygomatic bone|nasal bone|lacrimal bone|palatine bone|vomer|inferior nasal concha|maxilla|mandible/i],
  ['手内在肌·鱼际', /abductor pollicis brevis|flexor pollicis brevis|opponens pollicis|adductor pollicis/i],
  ['手内在肌·小鱼际', /abductor digiti minimi|flexor digiti minimi|opponens digiti minimi|palmaris brevis/i],
  ['手内在肌·中群', /lumbrical|interosseous muscle|palmar interosseous|dorsal interosseous/i],
  ['前臂肌', /muscle of forearm|flexor carpi|extensor carpi|palmaris longus|pronator|supinator|brachioradialis/i],
  ['面部表情肌', /orbicularis oculi|orbicularis oris|levator labii|zygomaticus|risorius|depressor anguli|mentalis|buccinator|procerus|corrugator|nasalis|frontalis|occipitofrontalis/i],
  ['躯干大肌（缺失项）', /latissimus dorsi|rectus abdominis|transversus abdominis|internal oblique|quadratus lumborum|multifidus/i],
  ['咀嚼肌', /masseter|temporalis|pterygoid/i],
  ['四肢神经干', /median nerve|ulnar nerve|radial nerve|sciatic nerve|tibial nerve|fibular nerve|femoral nerve|obturator nerve|brachial plexus|lumbosacral plexus/i],
  ['眼外肌', /extra-ocular|rectus|oblique|levator palpebrae/i],
];
const gLines = ['重点结构清点（按映射表中的概念名统计）', ''];
for (const [label, re] of GROUPS) {
  const hits = [...byConcept.values()].filter((c) => re.test(c.name));
  // 只保留"最像具体名"的：排除动脉/神经分支造成的噪声（但神经系统组本身要留着）
  const meaningful = hits.filter((c) => {
    if (label.includes('神经')) return !/artery|vein|branch of .*artery/i.test(c.name);
    return !/artery|vein|venous|arterial|lymph/i.test(c.name);
  });
  gLines.push(`## ${label}：${meaningful.length ? meaningful.length + ' 个概念' : '零命中'}`);
  if (meaningful.length) {
    for (const c of meaningful.slice(0, 12)) gLines.push(`   [${c.fma}] ${c.name}  (${c.fjs.size} 件)`);
    if (meaningful.length > 12) gLines.push(`   …共 ${meaningful.length} 个`);
  }
  gLines.push('');
}
fs.writeFileSync(path.join(outDir, 'missing-groups.txt'), gLines.join('\n'));

// ---------------------------------------------------------------- 终端摘要
console.log('');
console.log(gLines.join('\n'));

const tiny = rows.filter((r) => r.tris < 40 && r.tris > 0);
console.log(`无概念名的网格：${noName} 个`);
console.log(`面数 <40 的碎片：${tiny.length} 个`);
console.log(`报告目录：${path.relative(ROOT, outDir)}`);
