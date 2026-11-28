// 全量覆盖率检查：对 BodyParts3D 映射表里每一个 FJ 网格，按「引用最少 = 最具体」
// 的规则选出它的名字，跑一遍分类器，统计分类结果。
//
// 这一步不读 OBJ，只读 isa_element_parts.txt + anatomy-map.json，
// 所以能在资产下载完成前就把分类缺陷全部挑出来。
//
// 用法：node tools/coverage-check.mjs [--dump <目录>]
import fs from 'node:fs';
import path from 'node:path';
import { createClassifier } from './lib/classify.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'assets', '_raw', 'isa_element_parts.txt');
const MAP = path.join(ROOT, 'tools', 'anatomy-map.json');
const dumpIdx = process.argv.indexOf('--dump');
const dumpDir = dumpIdx > 0 ? process.argv[dumpIdx + 1] : null;

const map = JSON.parse(fs.readFileSync(MAP, 'utf8'));
const classify = createClassifier(map);

const rows = fs
  .readFileSync(SRC, 'utf8')
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
  .map((l) => {
    const [fma, name, fj] = l.split('\t');
    return { fma, name, fj };
  });

// 每个概念被多少个 FJ 引用 —— 越少越具体
const refCount = new Map();
for (const r of rows) refCount.set(r.fma, (refCount.get(r.fma) || 0) + 1);

// 每个 FJ 被哪些概念引用
const byFj = new Map();
for (const r of rows) {
  if (!byFj.has(r.fj)) byFj.set(r.fj, []);
  byFj.get(r.fj).push(r);
}

// 选名字：引用元素最少者胜；同分时取名字更长的（信息更多）
const meshes = [];
for (const [fj, cands] of byFj) {
  cands.sort((a, b) => {
    const d = (refCount.get(a.fma) || 0) - (refCount.get(b.fma) || 0);
    if (d) return d;
    return b.name.length - a.name.length;
  });
  const best = cands[0];
  meshes.push({ fj, name: best.name, fma: best.fma, cands: cands.length });
}

const results = [];
const kindCount = new Map();
const viaCount = new Map();
const dropReasons = new Map();
const noZh = [];
const organish = [];

for (const m of meshes) {
  const c = classify({ fj: m.fj, name: m.name });
  results.push({ ...m, ...c });
  kindCount.set(c.kind, (kindCount.get(c.kind) || 0) + 1);
  viaCount.set(c.matchedBy || '-', (viaCount.get(c.matchedBy || '-') || 0) + 1);
  if (c.kind === 'drop') dropReasons.set(c.reason || '?', (dropReasons.get(c.reason || '?') || 0) + 1);
  if (c.kind !== 'drop' && /^[ -~]+$/.test(c.zh)) noZh.push({ ...m, ...c });
  if (c.kind === 'organ') organish.push({ ...m, ...c });
}

const P = (s) => console.log(s);
P(`映射表 ${(map.entries || []).length} 条`);
P(`网格总数 ${meshes.length}（概念 ${refCount.size} 个）`);
P('');
P('── 分类结果 ──');
const kindOrder = ['skin', 'muscle', 'fascia', 'bone', 'organ', 'nerve', 'drop'];
for (const k of kindOrder) {
  if (!kindCount.has(k)) continue;
  P(`  ${k.padEnd(8)} ${String(kindCount.get(k)).padStart(5)}`);
}
P('');
P('── 命中闸门 ──');
for (const [k, v] of [...viaCount.entries()].sort((a, b) => b[1] - a[1])) P(`  ${k.padEnd(4)} ${String(v).padStart(5)}`);

if (dropReasons.size) {
  P('');
  P('── 丢弃原因 ──');
  for (const [k, v] of [...dropReasons.entries()].sort((a, b) => b[1] - a[1])) P(`  ${k.padEnd(12)} ${String(v).padStart(5)}`);
}

// 肌肉类的覆盖率：有 id 说明落到了表里，没有说明靠兜底（名字不准确）
const mus = results.filter((r) => r.kind === 'muscle');
const withId = mus.filter((r) => r.id);
const distinctId = new Set(withId.map((r) => r.id));
const distinctName = new Set(withId.map((r) => r.zh));
P('');
P(`── 肌肉覆盖 ──`);
P(`  部件 ${mus.length} 个，命中映射表 ${withId.length} 个（${((withId.length / Math.max(1, mus.length)) * 100).toFixed(1)}%）`);
P(`  肌肉类 ${distinctId.size} 个 / 中文名 ${distinctName.size} 个`);

const fellBack = mus.filter((r) => !r.id);
if (fellBack.length) {
  P('');
  P(`  兜底（无 id）${fellBack.length} 个：`);
  const agg = new Map();
  for (const r of fellBack) agg.set(r.name, (agg.get(r.name) || 0) + 1);
  for (const [n, c] of [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) P(`    ×${String(c).padStart(2)} ${n}`);
  if (agg.size > 30) P(`    … 另有 ${agg.size - 30} 种`);
}

if (noZh.length) {
  P('');
  P(`⚠ 无中文名 ${noZh.length} 个：`);
  for (const r of noZh.slice(0, 25)) P(`    ${r.kind.padEnd(7)} ${r.name}`);
  if (noZh.length > 25) P(`    … 另有 ${noZh.length - 25} 个`);
}

if (organish.length) {
  P('');
  P(`未识别（organ）${organish.length} 个：`);
  const agg = new Map();
  for (const r of organish) agg.set(r.name, (agg.get(r.name) || 0) + 1);
  for (const [n, c] of [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) P(`    ×${String(c).padStart(2)} ${n}`);
  if (agg.size > 25) P(`    … 另有 ${agg.size - 25} 种`);
}

// 表里配了 fj 但实际没有对应网格的条目（名字拼错或源数据变了）
const usedIds = new Set(withId.map((r) => r.id));
const unused = (map.entries || []).filter((e) => e.fj && e.fj.length && !usedIds.has(e.id));
if (unused.length) {
  P('');
  P(`⚠ 表里有 fj、但按「最具体」规则没被选中的类 ${unused.length} 个（可能被更具体的子结构盖住）：`);
  for (const e of unused.slice(0, 15)) P(`    ${e.zh} (${e.en}) ${e.fj.length} 个网格`);
  if (unused.length > 15) P(`    … 另有 ${unused.length - 15} 个`);
}

if (dumpDir) {
  fs.mkdirSync(dumpDir, { recursive: true });
  const tsv = ['fj\tname\tfma\tkind\tzh\tid\tvia\treason'];
  for (const r of results.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))) {
    tsv.push([r.fj, r.name, r.fma, r.kind, r.zh, r.id || '', r.matchedBy || '-', r.reason || ''].join('\t'));
  }
  fs.writeFileSync(path.join(dumpDir, 'coverage.tsv'), tsv.join('\n'));
  P(`\n明细：${path.relative(ROOT, path.join(dumpDir, 'coverage.tsv'))}`);
}
