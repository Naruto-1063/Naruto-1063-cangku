// 结构分类器：从英文名判断 kind / 中文名 / 层次 / 区域
//
// 旧实现（tools/build-atlas.mjs 的 classify）用无锚定子串正则，且顺序是
//   EXCLUDE → MUSCLES → BONES → SKIN → FASCIA → organ
// 造成 81 条部件错分：tributary 被 /rib/ 吃成肋骨、iliotibial 被 /tibia/ 吃成胫骨、
// geniohyoid 被 /hyoid/ 吃成舌骨、arteries 因 EXCLUDE 只写了 /artery/ 而漏掉。
//
// 新实现分六道闸门，顺序即优先级：
//   G1 血管/淋巴/眼附属 → 丢弃
//   G2 肌肉表 entry 优先（保护 tensor fasciae latae 这类含 fascia 词根的肌肉）
//   G3 结构后缀（tract/ligament/disk…）→ 筋膜层
//   G4 显式映射表（fj → en → 剥修饰 → aliases）
//   G5 肌肉词干兜底
//   G6 骨表（token 匹配）
import { normalize, tokenize, hasAny, stripQualifiers, dropMuscleSuffix, isHierarchyName } from './names.mjs';

/** G1：这些词出现即说明不是目标结构 */
const DROP_TOKENS = [
  'artery', 'arteriole', 'arteria', 'vein', 'venule', 'venous',
  'lymph', 'lymphatic', 'plexus', 'ganglion',
  'tributary', 'biliary',
  'eyelid', // 睑板（tarsal plate of eyelid）不是跗骨
];

// token 匹配管不到的多词结构（"arch of aorta"、"thyrocervical trunk"），
// 以及只在这类结构里出现的词。用锚定短语，避免 arch/trunk 这类通用词误伤。
const DROP_PATTERNS = [
  /\baort(a|ic)\b/,
  /\bvena cava\b/,
  /\b(celiac|thyrocervical|costocervical|pulmonary arterial|brachiocephalic) trunk\b/,
  /\b(palmar|plantar|dorsal) (arterial )?arch\b/,
  /\bcoronary sinus\b/,
  /\banatomical conduit space\b/,
  /^process of organ$/,
  /^hair of /, // 毛发，体表删除后不再保留
  /papillary muscle/, // 心室内结构，心脏整体不在模型范围内
];

/** G3：这些词作语义头词 → 属于筋膜/韧带/腱/椎间盘 */
const FASCIA_TOKENS = [
  'tract', 'ligament', 'membrane', 'disk', 'disc',
  'tendon', 'aponeurosis', 'retinaculum', 'sheath', 'bursa', 'cartilage', 'raphe',
  'trochlea', // 眼上斜肌腱滑车，是纤维软骨环，不是肌肉
];

// 筋膜/韧带的中文名。不做逐词翻译——这些结构几乎都是固定译名，
// 查表比机翻可靠，且避免出现「intervertebral disk of third lumbar vertebra」
// 这种英文名直接怼到面板上。
const ORDINAL = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12,
};
const SPINE_ZH = { cervical: '颈', thoracic: '胸', lumbar: '腰' };

/** 已知筋膜结构 → 中文名。按顺序匹配，先命中先返回 */
const FASCIA_ZH = [
  [/^intervertebral (disk|disc) of (\w+)\s+(\w+) vertebra$/, (m) => `第${ORDINAL[m[2]] ?? m[2]}${SPINE_ZH[m[3]] ?? ''}椎椎间盘`],
  [/^intervertebral (disk|disc) of axis$/, () => '枢椎椎间盘'],
  [/^intervertebral (disk|disc)$/, () => '椎间盘'],
  [/^(\w+) costal cartilage$/, (m) => `第${ORDINAL[m[1]] ?? m[1]}肋软骨`],
  [/^costal cartilage$/, () => '肋软骨'],
  [/^thyroid cartilage$/, () => '甲状软骨'],
  [/^cricoid cartilage$/, () => '环状软骨'],
  [/^arytenoid cartilage$/, () => '杓状软骨'],
  [/^corniculate cartilage$/, () => '小角软骨'],
  [/^cuneiform cartilage$/, () => '楔状软骨'],
  [/^lateral nasal cartilage$/, () => '鼻侧软骨'],
  [/^major alar cartilage$/, () => '鼻翼大软骨'],
  [/^septal nasal cartilage$/, () => '鼻中隔软骨'],
  [/^articular disk of symphysis$/, () => '耻骨联合关节盘'],
  [/^pharyngeal raphe$/, () => '咽缝'],
  [/^pterygomandibular raphe$/, () => '翼下颌缝'],
  [/^intermediate tendon$/, () => '中间腱'],
  [/^calcaneal tendon$/, () => '跟腱'],
  [/^intrinsic ligament of larynx$/, () => '喉内韧带'],
  [/^extrinsic ligament of larynx$/, () => '喉外韧带'],
  [/^iliotibial tract$/, () => '髂胫束'],
  [/^stylohyoid ligament$/, () => '茎突舌骨韧带'],
  [/^median thyrohyoid ligament$/, () => '甲状舌骨正中韧带'],
  [/^lateral thyrohyoid ligament$/, () => '甲状舌骨外侧韧带'],
  [/^thyrohyoid ligament$/, () => '甲状舌骨韧带'],
  [/^thyrohyoid membrane$/, () => '甲状舌骨膜'],
  [/^long plantar ligament$/, () => '足底长韧带'],
  [/^median cricothyroid ligament$/, () => '环甲正中韧带'],
  [/^cricothyroid ligament$/, () => '环甲韧带'],
  [/^flexor retinaculum of (the )?wrist$/, () => '腕屈肌支持带'],
  [/^vocal ligament$/, () => '声带韧带'],
  [/^suspensory ligament of (the )?lens$/, () => '晶状体悬韧带'],
  [/^check ligament of (the )?medial rectus$/, () => '内直肌限制韧带'],
  [/^check ligament of (the )?lateral rectus$/, () => '外直肌限制韧带'],
  [/^hyo-epiglottic ligament$/, () => '舌骨会厌韧带'],
  [/^thyro-epiglottic ligament$/, () => '甲状会厌韧带'],
  [/^interosseous membrane of (the )?forearm$/, () => '前臂骨间膜'],
  [/^interosseous membrane of (the )?leg$/, () => '小腿骨间膜'],
  [/^interosseous membrane$/, () => '骨间膜'],
  [/^trochlea of (the )?superior oblique$/, () => '上斜肌腱滑车'],
  [/^tendon of (the )?levator palpebrae superioris$/, () => '上睑提肌腱'],
];

function fasciaZh(en) {
  const n = String(en || '').toLowerCase().trim();
  for (const [re, fn] of FASCIA_ZH) {
    const m = n.match(re);
    if (m) return fn(m);
  }
  return null; // 未知结构：调用方保留英文原名
}

/** G5：出现这些词基本可判定为肌肉 */
const MUSCLE_TOKENS = [
  'muscle', 'musculus', 'femoris', 'brachii', 'capitis', 'cervicis', 'thoracis',
  'lumborum', 'dorsi', 'scapulae', 'costalis', 'longissimus', 'spinalis',
  'semitendinosus', 'semimembranosus', 'gastrocnemius', 'soleus', 'sartorius',
  'gracilis', 'piriformis', 'popliteus', 'plantaris', 'masseter', 'temporalis',
];

/** G6：骨表。need 必须全部命中（token 形式，自动单数化） */
const BONES = [
  { need: ['frontal', 'bone'], zh: '额骨', bone: 'head' },
  { need: ['parietal', 'bone'], zh: '顶骨', bone: 'head' },
  { need: ['temporal', 'bone'], zh: '颞骨', bone: 'head' },
  { need: ['occipital', 'bone'], zh: '枕骨', bone: 'head' },
  { need: ['sphenoid', 'bone'], zh: '蝶骨', bone: 'head' },
  { need: ['ethmoid'], zh: '筛骨', bone: 'head' },
  { need: ['zygomatic', 'bone'], zh: '颧骨', bone: 'head' },
  { need: ['nasal', 'bone'], zh: '鼻骨', bone: 'head' },
  { need: ['lacrimal', 'bone'], zh: '泪骨', bone: 'head' },
  { need: ['palatine', 'bone'], zh: '腭骨', bone: 'head' },
  { need: ['inferior', 'nasal', 'concha'], zh: '下鼻甲', bone: 'head' },
  { need: ['vomer'], zh: '犁骨', bone: 'head' },
  { need: ['mandible'], zh: '下颌骨', bone: 'head' },
  { need: ['maxilla'], zh: '上颌骨', bone: 'head' },
  { need: ['hyoid', 'bone'], zh: '舌骨', bone: 'head' },

  { need: ['femur'], zh: '股骨', bone: 'thigh' },
  { need: ['tibia'], zh: '胫骨', bone: 'shin' },
  { need: ['fibula'], zh: '腓骨', bone: 'shin' },
  { need: ['patella'], zh: '髌骨', bone: 'shin' },

  { need: ['hip', 'bone'], zh: '髋骨', bone: 'pelvis' },
  { need: ['sacrum'], zh: '骶骨', bone: 'pelvis' },
  { need: ['coccyx'], zh: '尾骨', bone: 'pelvis' },

  { need: ['lumbar', 'vertebra'], zh: '腰椎', bone: 'spine' },
  { need: ['thoracic', 'vertebra'], zh: '胸椎', bone: 'chest' },
  { need: ['cervical', 'vertebra'], zh: '颈椎', bone: 'neck' },
  { need: ['atlas'], zh: '寰椎', bone: 'neck' },
  { need: ['axis'], zh: '枢椎', bone: 'neck' },

  { need: ['humerus'], zh: '肱骨', bone: 'upperarm' },
  { need: ['radius'], zh: '桡骨', bone: 'forearm' },
  { need: ['ulna'], zh: '尺骨', bone: 'forearm' },

  { need: ['scapula'], zh: '肩胛骨', bone: 'chest' },
  { need: ['clavicle'], zh: '锁骨', bone: 'clav' },
  { need: ['sternum'], zh: '胸骨', bone: 'chest' },
  { need: ['rib'], zh: '肋骨', bone: 'chest' },

  { need: ['calcaneus'], zh: '跟骨', bone: 'foot' },
  { need: ['talus'], zh: '距骨', bone: 'foot' },
  { need: ['metatarsal'], zh: '跖骨', bone: 'foot' },
  { need: ['tarsal'], zh: '跗骨', bone: 'foot' },
  { need: ['metacarpal'], zh: '掌骨', bone: 'hand' },
  { need: ['carpal'], zh: '腕骨', bone: 'hand' },
  { need: ['phalanx', 'toe'], zh: '趾骨', bone: 'foot' },
  { need: ['phalanx', 'finger'], zh: '指骨', bone: 'hand' },
  { need: ['phalanx', 'thumb'], zh: '指骨', bone: 'hand' },
  { need: ['phalanx'], zh: '指（趾）骨', bone: 'hand' },

  // 腕骨 8 块。单 token 匹配，天然不受 trapezius / triquetrum 之类混淆
  { need: ['scaphoid'], zh: '舟骨', bone: 'hand' },
  { need: ['lunate'], zh: '月骨', bone: 'hand' },
  { need: ['triquetral'], zh: '三角骨', bone: 'hand' },
  { need: ['pisiform'], zh: '豌豆骨', bone: 'hand' },
  { need: ['trapezium'], zh: '大多角骨', bone: 'hand' },
  { need: ['trapezoid'], zh: '小多角骨', bone: 'hand' },
  { need: ['capitate'], zh: '头状骨', bone: 'hand' },
  { need: ['hamate'], zh: '钩骨', bone: 'hand' },

  // 跗骨 7 块
  { need: ['cuboid'], zh: '骰骨', bone: 'foot' },
  { need: ['navicular'], zh: '足舟骨', bone: 'foot' },
  { need: ['medial', 'cuneiform'], zh: '内侧楔骨', bone: 'foot' },
  { need: ['intermediate', 'cuneiform'], zh: '中间楔骨', bone: 'foot' },
  { need: ['lateral', 'cuneiform'], zh: '外侧楔骨', bone: 'foot' },
  { need: ['cuneiform'], zh: '楔骨', bone: 'foot' },
  { need: ['sesamoid'], zh: '籽骨', bone: 'foot' },
];

// 牙。26 颗牙如果都叫「牙」会失去位置信息，单独拆出来生成中文名。
const TOOTH_TYPE = { incisor: '切牙', canine: '尖牙', premolar: '前磨牙', molar: '磨牙' };
const TOOTH_ORD = { central: '中', lateral: '侧', first: '第一', second: '第二', third: '第三' };

function toothZh(en) {
  const n = String(en).toLowerCase();
  if (!/\btooth\b/.test(n)) return null;
  const jaw = /\bupper\b/.test(n) ? '上颌' : /\blower\b/.test(n) ? '下颌' : '';
  const type = Object.keys(TOOTH_TYPE).find((k) => n.includes(k));
  if (!type) return jaw ? `${jaw}牙` : '牙';
  const ord = Object.keys(TOOTH_ORD).find((k) => n.includes(k));
  return `${jaw}${ord ? TOOTH_ORD[ord] : ''}${TOOTH_TYPE[type]}`;
}

// 神经。BP3D 里只有眶内与颅内的细小分支，四肢神经干一条都没有（必须程序化）。
// 归成 nerve 而不是 organ，这样「神经系统」开关能单独控制它们。
const NERVE_ZH = [
  [/^optic nerve$/, '视神经'],
  [/^optic chiasm$/, '视交叉'],
  [/^(left|right)? ?optic tract$/, '视束'],
  [/^oculomotor nerve$/, '动眼神经'],
  [/^(superior|inferior) branch of (the )?oculomotor nerve$/, (m) => `动眼神经${m[1] === 'superior' ? '上' : '下'}支`],
  [/^trochlear nerve$/, '滑车神经'],
  [/^(anterior|posterior) ethmoidal nerve$/, (m) => `${m[1] === 'anterior' ? '前' : '后'}筛神经`],
  [/^frontal nerve$/, '额神经'],
  [/^infratrochlear nerve$/, '滑车下神经'],
  [/^lacrimal nerve$/, '泪腺神经'],
  [/^(long|short) ciliary nerve$/, (m) => `${m[1] === 'long' ? '长' : '短'}睫状神经`],
  [/^nasociliary nerve$/, '鼻睫神经'],
  [/^ophthalmic nerve$/, '眼神经'],
  [/^supra-orbital nerve$/, '眶上神经'],
  [/^supratrochlear nerve$/, '滑车上神经'],
];

function nerveZh(en) {
  const n = String(en).toLowerCase().trim();
  if (!/\bnerve(s)?$/.test(n) && !/^optic chiasm$/.test(n) && !/optic tract$/.test(n)) return null;
  for (const [re, fn] of NERVE_ZH) {
    const m = n.match(re);
    if (m) return typeof fn === 'function' ? fn(m) : fn;
  }
  return null; // 未知神经（多为分支小段）：不归入神经，交给 organ 兜底后被构库排除
}

/**
 * 建立分类器。
 * @param {object} map anatomy-map.json 的内容
 * @returns {(meta:{fj?:string,name:string}) => object}
 */
export function createClassifier(map) {
  const byFj = new Map();
  const byName = new Map();   // 规范化后的完整名 → entry
  const byKey = new Map();    // 剥修饰后的名 → entry
  const muscleByKey = new Map(); // 仅肌肉类，用于 G2 提前判定

  for (const e of map.entries || []) {
    if (Array.isArray(e.fj)) for (const fj of e.fj) byFj.set(fj, e);
    const put = (name, target) => {
      const k = dropMuscleSuffix(stripQualifiers(name));
      if (!k || target.has(k)) return;
      target.set(k, e);
      if (e.kind === 'muscle' && !muscleByKey.has(k)) muscleByKey.set(k, e);
    };
    if (e.en) {
      byName.set(normalize(e.en).en, e);
      put(e.en, byKey);
    }
    for (const a of e.aliases || []) put(a, byKey);
  }

  const base = (e) => ({
    kind: e.kind,
    zh: e.zh,
    layer: e.layer,
    region: e.region,
    id: e.id,
    group: e.group || null,
    bone: e.bone || null,
    kb: e.kb || null,
    sub: e.sub || null,
    matchedBy: null,
  });

  return function classify(meta) {
    const raw = meta.name || meta.name_en || '';
    const { en, side } = normalize(raw);
    const tokens = tokenize(en);

    // G1a 血管：改判为 kind='vessel' 交给 build-atlas 决定是否归并导入。
    // 原来这里直接丢弃，于是「血管系统」永远没有内容。
    // 判定要先于 DROP_TOKENS —— 词表里 artery/vein 会命中，但主动脉弓、
    // 上腔静脉这类多词结构只能靠短语匹配。
    const isArtery =
      /\b(artery|arteries|arteriole|arteria)\b/.test(en) ||
      /\baort(a|ic)\b/.test(en) ||
      /\b(pulmonary|brachiocephalic|celiac|thyrocervical|costocervical) trunk\b/.test(en) ||
      /^(right|left) (coronary|pulmonary) artery$/.test(en);
    const isVein =
      /\b(vein|venous|venule)\b/.test(en) ||
      /\bvena cava\b/.test(en) ||
      /\bcoronary sinus\b/.test(en);
    if (isArtery || isVein) {
      return {
        kind: 'vessel', sub: isVein ? 'vein' : 'artery',
        zh: raw, layer: 65, region: 'vessel', id: null, group: null,
        bone: null, kb: null, side, matchedBy: 'G1a',
      };
    }

    // G1 血管/淋巴/眼附属
    if (hasAny(tokens, DROP_TOKENS) || DROP_PATTERNS.some((re) => re.test(en))) {
      return { kind: 'drop', reason: 'vessel/lymph/eye', zh: raw, side, matchedBy: 'G1' };
    }

    // G1.5 体表。皮肤是唯一一个 layer=0 的结构，且必须能被「删除体表」开关单独关掉，
    // 所以不能掉进 organ 兜底。
    if (/^(skin|skin of (the )?\w+|integument|cutis)$/.test(en)) {
      return { kind: 'skin', zh: '体表', layer: 0, region: 'skin', id: 'skin', group: null, bone: null, kb: null, sub: null, side, matchedBy: 'G1' };
    }

    // G2 肌肉表优先：tensor fasciae latae 含 fasciae 词根，不能被 G3 当筋膜
    const mKey = dropMuscleSuffix(stripQualifiers(en));
    const muscleHit = muscleByKey.get(mKey);
    if (muscleHit) return { ...base(muscleHit), side, matchedBy: 'G2' };

    // G2.5 牙与神经。必须排在 G3 之前：optic tract 会被 /tract/ 判成筋膜，
    // 但它是视束（神经纤维束），不是筋膜。
    const tz = toothZh(en);
    if (tz) {
      return { kind: 'bone', zh: tz, layer: 60, region: 'head', id: null, group: '牙', bone: 'teeth', kb: null, sub: null, side, matchedBy: 'G6' };
    }
    const nz = nerveZh(en);
    if (nz) {
      return { kind: 'nerve', zh: nz, layer: 70, region: 'nerve', id: null, group: null, bone: null, kb: null, sub: null, side, matchedBy: 'G7' };
    }

    // G3 结构后缀 → 筋膜层
    if (hasAny(tokens, FASCIA_TOKENS)) {
      return {
        kind: 'fascia',
        zh: fasciaZh(en) || raw,
        layer: 20,
        region: regionOf(raw),
        id: null,
        group: null,
        bone: null,
        kb: null,
        sub: 'fascia',
        side,
        matchedBy: 'G3',
      };
    }

    // G4 显式表：fj → 完整名 → 剥修饰名
    const e = (meta.fj && byFj.get(meta.fj)) || byName.get(en) || byKey.get(mKey);
    if (e) return { ...base(e), side, matchedBy: 'G4' };

    // G4.5 层级概念直接丢弃（muscle of back / set of … 之类是分类节点，不是结构）
    if (isHierarchyName(en)) {
      return { kind: 'drop', reason: 'hierarchy', zh: raw, side, matchedBy: 'G4' };
    }

    // G5 肌肉词干兜底
    if (hasAny(tokens, MUSCLE_TOKENS)) {
      return {
        kind: 'muscle',
        zh: raw,
        layer: 40,
        region: regionOf(raw),
        id: null,
        group: null,
        bone: null,
        kb: null,
        sub: null,
        side,
        matchedBy: 'G5',
      };
    }

    // G6 骨表
    for (const b of BONES) {
      const ok = b.need.every((w) => tokens.includes(singularWord(w)));
      if (!ok) continue;
      return {
        kind: 'bone',
        zh: b.zh,
        layer: 60,
        region: b.bone === 'head' ? 'head' : 'bone',
        id: null,
        group: null,
        bone: b.bone,
        kb: null,
        sub: null,
        side,
        matchedBy: 'G6',
      };
    }

    return { kind: 'organ', zh: raw, layer: 55, region: 'organ', side, matchedBy: '-' };
  };
}

// 与 names.singular 保持一致的最简实现（避免循环依赖，规则只有三条）
function singularWord(w) {
  const s = String(w).toLowerCase();
  if (/ies$/.test(s)) return s.slice(0, -3) + 'y';
  if (/(us|is|ss|ps)$/.test(s)) return s;
  if (/s$/.test(s) && s.length > 3) return s.slice(0, -1);
  return s;
}

/** 区域推断：只用于兜底分类，显式表里都会写明 region */
const REGION_RULES = [
  [/^(muscle of face|orbicularis|zygomaticus|risorius|mentalis|buccinator|frontalis|occipitofrontalis|procerus|corrugator|nasalis|levator labii|depressor anguli|depressor labii|masseter|temporalis|pterygoid)\b/, 'head'],
  [/^(sternocleidomastoid|scalene|splenius|longus capitis|longus colli|digastric|mylohyoid|geniohyoid|stylohyoid|sternohyoid|sternothyroid|thyrohyoid|omohyoid|platysma|levator scapulae)\b/, 'neck'],
  [/\b(forearm|carpi|radialis|ulnaris|brachioradialis|pronator|supinator|palmaris)\b/, 'forearm'],
  [/\b(hand|pollicis|digiti minimi|lumbrical|interosseous)\b/, 'hand'],
  [/\b(thigh|femoris|femoral|vastus|adductor|gracilis|sartorius|pectineus|obturator)\b/, 'thigh'],
  [/\b(leg|tibialis|fibularis|peroneus|gastrocnemius|soleus|popliteus|plantaris|sural)\b/, 'leg'],
  [/\b(foot|hallucis|metatarsal|tarsal|calcaneus|talus|plantar)\b/, 'foot'],
  [/\b(gluteus|gluteal|piriformis|gemellus|quadratus femoris)\b/, 'hip'],
  [/\b(abdominis|oblique|diaphragm|quadratus lumborum|transversus|intercostal|serratus)\b/, 'trunk'],
  [/\b(latissimus|trapezius|rhomboid|erector|iliocostalis|longissimus|spinalis|multifidus|splenius)\b/, 'back'],
  [/\b(pectoralis|subclavius|sternalis)\b/, 'chest'],
  [/\b(deltoid|supraspinatus|infraspinatus|teres|subscapularis)\b/, 'shoulder'],
  [/\b(biceps brachii|triceps brachii|brachialis|coracobrachialis|anconeus)\b/, 'arm'],
];

function regionOf(en) {
  const n = String(en).toLowerCase();
  for (const [re, r] of REGION_RULES) if (re.test(n)) return r;
  return 'other';
}
