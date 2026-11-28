/**
 * merge-kb-extra.mjs — 把 kb-extra.mjs 里的补充卡并入 product/data/muscles.json。
 *
 * 中文名 → muscle id 从 atlas.json 反查（同一中文名下若有多个 id，取第一个）。
 * 幂等：已存在的 id 跳过。
 *
 *   node tools/merge-kb-extra.mjs
 */
import fs from 'node:fs';
import { KB_EXTRA } from './lib/kb-extra.mjs';
import { KB_EXTRA2, KB_EXTRA2B } from './lib/kb-extra2.mjs';

// 三个批次合并处理：第一批按中文名，后两批显式给 id
const ALL = [...KB_EXTRA, ...KB_EXTRA2, ...KB_EXTRA2B];

const DATA = 'product/data';
const atlas = JSON.parse(fs.readFileSync(`${DATA}/atlas.json`, 'utf8'));
const kb = JSON.parse(fs.readFileSync(`${DATA}/muscles.json`, 'utf8'));

const zhToId = new Map();
for (const p of atlas.parts) {
  if (p.muscle && p.zh && !zhToId.has(p.zh)) zhToId.set(p.zh, p.muscle);
}
const have = new Set(kb.muscles.map((m) => m.id));

let added = 0;
const skipped = [];
for (const e of ALL) {
  // e.id 优先：手/足有多组同中文名（拇收肌、拇短屈肌、拇短伸肌、小指展肌…），
  // 只按中文反查会把足肌的卡挂到手肌上。
  const id = e.id ? (e.id.startsWith('muscle.') ? e.id : 'muscle.' + e.id) : zhToId.get(e.zh);
  if (!id) { skipped.push(`${e.zh}(无网格)`); continue; }
  if (have.has(id)) { skipped.push(`${e.zh}(已存在)`); continue; }
  kb.muscles.push({
    id,
    zh: e.zh,
    en: e.en,
    la: e.la || '',
    group: e.group,
    layer: e.layer,
    region: e.region,
    origin: e.origin,
    insertion: e.insertion,
    innervation: e.innervation,
    joints: [...new Set((e.actions || []).map((a) => a.joint))],
    actions: e.actions || [],
    momentArms: {},
    synergists: [],
    antagonists: [],
    commonIssues: e.commonIssues || [],
    palpation: e.palpation || '',
    notes: e.notes || '',
    evidence: e.evidence || ['人卫《系统解剖学》第 9 版', "Gray's Anatomy 42e"],
    review: 'draft',
  });
  have.add(id);
  added++;
}

kb.updated = new Date().toISOString().slice(0, 10);
fs.writeFileSync(`${DATA}/muscles.json`, JSON.stringify(kb, null, 1));
console.log(`新增 ${added} 条，库内共 ${kb.muscles.length} 条`);
if (skipped.length) console.log('跳过：', skipped.join('、'));
