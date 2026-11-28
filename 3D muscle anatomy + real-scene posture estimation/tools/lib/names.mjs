// 解剖名规范化与匹配工具
//
// 为什么需要这一层：BodyParts3D 的英文名形如
//   "sternocostal part of right pectoralis major"
//   "set of dorsal metacarpal arteries"
//   "iliotibial tract"
// 旧管线用无锚定子串正则匹配，导致 /rib/ 命中 tributary、/tibia/ 命中 iliotibial、
// /ulna/ 命中 ulnaris —— 81 条部件被错误归类。改成「分词 + 完整词匹配」后，
// 每个词必须作为独立 token 出现，短干词再也吃不到长单词。

/** 侧别提取 + 去掉左右前缀。返回 { en, side }，side ∈ 'L' | 'R' | 'C' */
export function normalize(raw) {
  let n = String(raw || '').trim().toLowerCase();
  let side = 'C';
  if (/^right /.test(n)) { side = 'R'; n = n.replace(/^right /, ''); }
  else if (/^left /.test(n)) { side = 'L'; n = n.replace(/^left /, ''); }
  // 「transverse part of right trapezius」→「transverse part of trapezius」
  const mid = n.match(/\bof (right|left) /);
  if (mid) {
    if (side === 'C') side = mid[1] === 'right' ? 'R' : 'L';
    n = n.replace(/\bof (right|left) /g, 'of ');
  }
  if (side === 'C') {
    const m2 = n.match(/\b(right|left) /);
    if (m2) side = m2[1] === 'right' ? 'R' : 'L';
  }
  return { en: collapse(n), side };
}

/** 压缩多余空白、统一连字符写法 */
function collapse(s) {
  return s.replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-').trim();
}

/**
 * 单数化。只为一个目的：让规则里的 artery 能匹配 arteries、muscle 匹配 muscles。
 * 不做完整词形还原（那是 12MB 的词典的活），够用即可。
 */
export function singular(w) {
  if (w.length <= 3) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(ses|xes|zes|ches|shes)$/.test(w)) return w.slice(0, -2);
  // 拉丁词尾 -us / -is / -ss / -ps 不是复数（trapezius、pectoralis、biceps、triceps 都不能削），
  // 削了会变成 trapeziu 这种非词，虽然两边对称仍能匹配，但可读性和调试都变差。
  if (/(us|is|ss|ps)$/.test(w)) return w;
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

/** 分词：只保留字母与连字符，逐词单数化 */
export function tokenize(en) {
  return String(en || '')
    .toLowerCase()
    .split(/[^a-z-]+/)
    .filter(Boolean)
    .map(singular);
}

/** token 集合包含全部规则词 */
export function hasAll(tokens, need) {
  const set = new Set(tokens);
  return need.every((w) => set.has(singular(String(w).toLowerCase())));
}

/** token 集合命中任意规则词 */
export function hasAny(tokens, list) {
  const set = new Set(tokens);
  return list.some((w) => set.has(singular(String(w).toLowerCase())));
}

// 修饰词：剥掉之后剩下的才是这块肌肉的「名字本体」
const QUALIFIER = new Set([
  'superficial', 'deep', 'intermediate', 'transverse', 'ascending', 'descending',
  'abdominal', 'sternal', 'sternocostal', 'clavicular', 'humeral', 'ulnar', 'radial',
  'medial', 'lateral', 'anterior', 'posterior', 'superior', 'inferior',
  'long', 'short', 'oblique', 'calcaneal', 'tibial', 'fibular', 'femoral',
  'sciatic', 'sacral', 'iliac', 'pubic', 'ischial', 'spinal', 'costal',
  'scapular', 'axillary', 'brachial', 'antebrachial', 'palmar', 'plantar',
  'dorsal', 'ventral', 'upper', 'lower', 'left', 'right', 'external', 'internal',
]);

const PART_NOUN = new Set(['part', 'head', 'belly', 'layer', 'portion', 'slip', 'division', 'component']);

// 集合名词前缀：`set of interspinales cervicis`、`zone of deltoid` 指的都是
// 后面那块结构本身（一组同名肌束 / 肌的一个分区），剥掉才拿得到名字本体。
const SET_NOUN = new Set(['set', 'zone', 'group', 'region', 'area']);

/**
 * 剥掉「修饰词 + (part|head|belly|layer|portion|slip) of」前缀，得到名字本体。
 *   sternocostal part of right pectoralis major → pectoralis major
 *   medial head of left gastrocnemius          → gastrocnemius
 *   ascending part of left trapezius           → trapezius
 * 不含 "of" 的名字原样返回（tensor fasciae latae 不会被误伤）。
 */
export function stripQualifiers(en) {
  const n = collapse(String(en || '').toLowerCase());
  const m = n.match(/^(.*?)\s*\bof\s+(.+)$/);
  if (!m) return n;
  const left = m[1].trim().split(' ');
  if (!left.length) return n;
  // 左侧词全部是修饰词 / 部位名词 / 集合名词时，才认为它是前缀
  const allModifier = left.every((w) => QUALIFIER.has(w) || PART_NOUN.has(w) || SET_NOUN.has(w));
  if (!allModifier) return n;
  return collapse(m[2]);
}

/** 去掉结尾的 muscle / musculus，便于与表里的名字对齐 */
export function dropMuscleSuffix(en) {
  return collapse(en).replace(/\s+(muscle|musculus)$/, '');
}

/** 生成一个用于查表的稳定键：剥修饰 + 去 muscle 尾巴 */
export function keyOf(en) {
  const { en: base } = normalize(en);
  return dropMuscleSuffix(stripQualifiers(base));
}

/**
 * 判定「这个词组是不是纯层级概念」。
 * 这类名字不能当结构名用（muscle organ / muscle of back 之类是分类节点，不是具体肌肉）。
 */
const HIERARCHY = [
  /^(muscle|musculature|skeletal muscle|muscle organ|bone|bone organ|organ|cartilage|fascia)$/,
  /^(muscle of|musculature of|set of|zone of|head of|body of|segment of|portion of|part of|structure of|surface of)\b/,
  /^(subdivision|division|component) of\b/,
  /^(nonparenchymatous|parenchymatous|solid|hollow) organ$/,
  /^(physical anatomical entity|anatomical entity|anatomical structure|material anatomical entity)$/,
  /^(long|short|flat|irregular|pneumatized|sesamoid|membranous) bone$/,
  /^(proximal|distal|intermediate|medial|lateral) (carpal|tarsal) bone$/,
];
export function isHierarchyName(en) {
  const n = collapse(String(en || '').toLowerCase());
  return HIERARCHY.some((re) => re.test(n));
}
