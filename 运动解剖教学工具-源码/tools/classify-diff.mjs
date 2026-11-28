// 分类器离线比对：用现有 atlas.json 的 name_en 跑新分类器，与旧结果逐条对比。
// 不读 OBJ、不依赖下载，可在资产重建前就验证分类逻辑。
//
// 用法：node tools/classify-diff.mjs [_next/atlas.json] [输出目录]
// 输出：tools/out/atlas-report/classify-diff.tsv + 终端摘要
import fs from 'node:fs';
import path from 'node:path';
import { createClassifier } from './lib/classify.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const atlasPath = process.argv[2] || path.join(ROOT, 'product', 'data', 'atlas.json');
const outDir = process.argv[3] || path.join(ROOT, 'tools', 'out', 'atlas-report');
fs.mkdirSync(outDir, { recursive: true });

const mapPath = path.join(ROOT, 'tools', 'anatomy-map.json');
const map = fs.existsSync(mapPath)
  ? JSON.parse(fs.readFileSync(mapPath, 'utf8'))
  : { schema: 'anatomy-map/1', entries: [] };
console.log(`映射表：${fs.existsSync(mapPath) ? path.relative(ROOT, mapPath) + `（${(map.entries || []).length} 条）` : '尚未创建，全部走正则兜底'}`);

const classify = createClassifier(map);
const meta = JSON.parse(fs.readFileSync(atlasPath, 'utf8'));

const rows = [];
const tally = { same: 0, changed: 0 };
const byOldZh = new Map();

for (const p of meta.parts) {
  const name = p.name_en || '';
  const next = classify({ fj: p.rep, name });
  const oldZh = p.zh;
  const oldKind = p.kind;
  const newKind = next.kind;
  const newZh = next.zh;
  const changed = oldKind !== newKind || oldZh !== newZh;
  if (changed) tally.changed++; else tally.same++;

  if (changed) {
    const key = `${oldZh}(${oldKind})`;
    const arr = byOldZh.get(key) || { n: 0, tris: 0, to: new Map(), ex: [] };
    arr.n++;
    arr.tris += p.iCount / 3;
    const toKey = `${newZh}(${newKind})`;
    arr.to.set(toKey, (arr.to.get(toKey) || 0) + 1);
    if (arr.ex.length < 2) arr.ex.push(name);
    byOldZh.set(key, arr);
  }

  rows.push({
    fj: p.rep || '',
    name,
    tris: p.iCount / 3,
    oldKind, oldZh,
    newKind, newZh,
    via: next.matchedBy || '-',
    changed,
  });
}

rows.sort((a, b) => b.tris - a.tris);
const tsv = ['fj\tname\ttris\told_kind\told_zh\tnew_kind\tnew_zh\tvia\tchanged'];
for (const r of rows) {
  tsv.push([r.fj, r.name, r.tris, r.oldKind, r.oldZh, r.newKind, r.newZh, r.via, r.changed ? 'Y' : ''].join('\t'));
}
fs.writeFileSync(path.join(outDir, 'classify-diff.tsv'), tsv.join('\n'));

console.log(`\n结构 ${rows.length} 个：不变 ${tally.same}，改变 ${tally.changed}`);
console.log('\n=== 按「旧分类」汇总的变化（面数降序）===');
const sorted = [...byOldZh.entries()].sort((a, b) => b[1].tris - a[1].tris);
for (const [from, v] of sorted) {
  const to = [...v.to.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(', ');
  console.log(`  ${String(Math.round(v.tris)).padStart(6)} 面  ${String(v.n).padStart(2)} 件  ${from.padEnd(22)} → ${to}`);
  if (v.ex[0]) console.log(`            例: ${v.ex[0]}`);
}

// 重点断言：旧管线的已知错位必须全部消失
const MUST_NOT = [
  ['胫骨', /iliotibial/i, '髂胫束不该是胫骨'],
  ['尺骨', /ulnaris|carpi/i, '腕屈伸肌不该是尺骨'],
  // 真舌骨的名字就是 "hyoid bone"，必须排除；只有 hyoid 出现在别的结构里才算错位
  ['舌骨', /hyoid/i, '舌骨肌/韧带不该是舌骨（真舌骨名为 hyoid bone）', /^hyoid bone$/],
  ['肋骨', /tributary|biliary|venous|arter/i, '胆管支/静脉支不该是肋骨'],
  ['跗骨', /eyelid|plate/i, '睑板不该是跗骨'],
  ['掌骨', /arter/i, '掌背动脉不该是掌骨'],
];
console.log('\n=== 错位回归断言 ===');
let bad = 0;
for (const [zh, re, desc, allowRe] of MUST_NOT) {
  const hit = rows.filter((r) => r.newZh === zh && re.test(r.name) && !(allowRe && allowRe.test(r.name.trim().toLowerCase())));
  if (hit.length) {
    bad++;
    console.log(`  ✗ ${desc}：仍有 ${hit.length} 条`);
    for (const h of hit.slice(0, 3)) console.log(`      ${h.name} → ${h.newZh}(${h.newKind}) via ${h.via}`);
  } else {
    console.log(`  ✓ ${desc}`);
  }
}

// 中文名不能漏成英文：除被丢弃的血管/淋巴外，面板上不该出现纯 ASCII 名
const noZh = rows.filter((r) => r.newKind !== 'drop' && /^[ -~]+$/.test(r.newZh));
if (noZh.length) {
  bad++;
  console.log(`  ✗ 有 ${noZh.length} 个部件没有中文名`);
  for (const h of noZh.slice(0, 6)) console.log(`      ${h.name} → ${h.newZh}(${h.newKind}) via ${h.via}`);
} else {
  console.log('  ✓ 所有保留结构都有中文名');
}

// 肌肉覆盖率：能落到具体肌肉 id 的比例（映射表的直接效果）
const muscleRows = rows.filter((r) => r.newKind === 'muscle');
if (muscleRows.length) {
  console.log(`\n肌肉部件 ${muscleRows.length} 个，覆盖 ${new Set(muscleRows.map((r) => r.newZh)).size} 个不同名称`);
}

const drops = rows.filter((r) => r.newKind === 'drop');
console.log(`\n丢弃 ${drops.length} 个（血管/淋巴/眼附属/层级概念），合计 ${Math.round(drops.reduce((s, r) => s + r.tris, 0))} 面`);

console.log(`\n报告：${path.relative(ROOT, path.join(outDir, 'classify-diff.tsv'))}`);
process.exit(bad ? 1 : 0);
