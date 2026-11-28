/**
 * 器官层与血管层的「归并表」。
 *
 * 为什么要归并：BodyParts3D 的器官不是一个网格，而是把同一器官切成几十个
 * 「segment / region / zone」网格（肝被切成 6 个扇区，小肠 54 段，心脏 3+ 件）。
 * 直接逐网格导入会得到 200 多个碎片，点选时告诉用户「肝右前扇区」毫无意义。
 * 这里按器官把源网格并成**一件**，名称取整器官名。
 *
 * 字段：
 *   id     内部标识
 *   zh     中文名（用户要求：新件必须中文，未在表内的一律不导入）
 *   system 归属系统（决定「系统」面板哪个开关管它）
 *   inc    概念名匹配（小写英文）
 *   exc    排除（血管/导管/系膜/神经等相邻结构）
 *   cap    该器官的面数上限（控制预算）
 */

// ---------------------------------------------------------------- 器官
export const ORGAN_GROUPS = [
  {
    id: 'heart', zh: '心脏', system: 'organ', cap: 34000, mergeSides: true,
    inc: [/^region of wall of heart$/, /^wall of (right|left) (atrium|ventricle)$/,
      /^wall of (atrium|ventricle)$/, /^(cusp|leaf) of cardiac valve$/, /^wall of cardiac chamber$/, /^heart$/],
    exc: [/artery|vein|nerve|lymph/],
  },
  {
    id: 'liver', zh: '肝', system: 'organ', cap: 26000,
    inc: [/liver$/, /lobe of liver$/, /segment of liver$/],
    exc: [/duct|artery|vein|lymph|nerve/],
  },
  { id: 'gallbladder', zh: '胆囊', system: 'organ', cap: 4000, inc: [/^gallbladder$/], exc: [] },
  {
    id: 'stomach', zh: '胃', system: 'organ', cap: 9000,
    inc: [/^stomach$/], exc: [/artery|vein|nerve/],
  },
  { id: 'duodenum', zh: '十二指肠', system: 'organ', cap: 6000, inc: [/^duodenum$/], exc: [] },
  {
    id: 'small_intestine', zh: '小肠', system: 'organ', cap: 26000,
    inc: [/^(zone|segment) of small intestine$/], exc: [/mesentery|artery|vein|nerve/],
  },
  {
    id: 'large_intestine', zh: '大肠', system: 'organ', cap: 26000,
    inc: [/^segment of large intestine$/, /^(ascending|transverse|descending|sigmoid) colon$/,
      /^cecum$/, /^rectum$/, /^appendix$/],
    exc: [/mesentery|artery|vein|nerve/],
  },
  {
    id: 'pancreas', zh: '胰', system: 'organ', cap: 10000,
    inc: [/^pancreas$/, /^pancreatic duct$/], exc: [/artery|vein|tree/],
  },
  {
    id: 'spleen', zh: '脾', system: 'organ', cap: 5000,
    inc: [/^spleen$/], exc: [/artery|vein/],
  },
  { id: 'esophagus', zh: '食管', system: 'organ', cap: 4000, inc: [/^esophagus$/], exc: [/artery|vein/] },
  {
    id: 'trachea', zh: '气管与支气管', system: 'organ', cap: 14000, mergeSides: true,
    inc: [/^trachea$/, /^bronchus$/, /^main bronchus$/, /^(left|right) main bronchus$/],
    exc: [/artery|vein|nerve/],
  },
  {
    id: 'kidney', zh: '肾', system: 'organ', cap: 14000,
    inc: [/^kidney$/, /^(right|left) kidney$/], exc: [/artery|vein|ureter/],
  },
  { id: 'ureter', zh: '输尿管', system: 'organ', cap: 6000, inc: [/^ureter$/, /^(right|left) ureter$/], exc: [] },
  { id: 'bladder', zh: '膀胱', system: 'organ', cap: 3000, inc: [/^urinary bladder$/], exc: [] },
  { id: 'urethra', zh: '尿道', system: 'organ', cap: 2000, inc: [/^urethra$/], exc: [] },
  {
    id: 'brain', zh: '脑', system: 'organ', cap: 24000, mergeSides: true,
    inc: [/^segment of (cerebral hemisphere|brain|telencephalon)$/, /^cerebellum$/,
      /^brainstem$/, /^diencephalon$/, /^white matter of (right|left) cerebral hemisphere$/,
      /^midbrain$/, /^pons$/, /^medulla oblongata$/],
    exc: [/artery|vein|nerve|ventricle of brain|ventricular system/],
  },
  { id: 'tongue', zh: '舌', system: 'organ', cap: 3000, inc: [/^tongue$/], exc: [/muscle/] },

  // —— 单列的内分泌 / 生殖器官：系统面板里各有独立开关 ——
  {
    id: 'adrenal', zh: '肾上腺', system: 'endocrine', cap: 5000,
    inc: [/^adrenal gland$/, /^(right|left) adrenal gland$/], exc: [/artery|vein/],
  },
  { id: 'pituitary', zh: '垂体', system: 'endocrine', cap: 3000, inc: [/^pituitary gland$/], exc: [] },
  { id: 'pineal', zh: '松果体', system: 'endocrine', cap: 2000, inc: [/^pineal body$/], exc: [] },
  {
    id: 'testis', zh: '睾丸', system: 'reproductive', cap: 3000, sex: 'male',
    inc: [/^testis$/, /^(right|left) testis$/], exc: [/artery|vein|duct/],
  },
  { id: 'prostate', zh: '前列腺', system: 'reproductive', cap: 2000, sex: 'male', inc: [/^prostate$/], exc: [] },
];

/** 器官层总预算（面） */
export const ORGAN_BUDGET = 230000;

// ---------------------------------------------------------------- 血管
// 只收主干。BP3D 有 3551 段动脉、1880 段静脉，全收既装不下也没法读。
// 这里的每一条都是能在投影上认出来的「有名主干」。
export const VESSEL_GROUPS = [
  // 动脉
  { zh: '主动脉', sub: 'artery', inc: [/^aorta$/, /^(ascending|descending|thoracic|abdominal) aorta$/, /^aortic arch$/] },
  { zh: '肺动脉干', sub: 'artery', inc: [/^pulmonary trunk$/] },
  { zh: '肺动脉', sub: 'artery', inc: [/^pulmonary artery$/, /^(right|left) pulmonary artery$/] },
  { zh: '冠状动脉', sub: 'artery', inc: [/^coronary artery$/, /^(right|left) coronary artery$/] },
  { zh: '头臂干', sub: 'artery', inc: [/^brachiocephalic artery$/, /^brachiocephalic trunk$/] },
  { zh: '颈总动脉', sub: 'artery', inc: [/^common carotid artery$/, /^(right|left) common carotid artery$/] },
  { zh: '颈内动脉', sub: 'artery', inc: [/^internal carotid artery$/, /^(right|left) internal carotid artery$/] },
  { zh: '颈外动脉', sub: 'artery', inc: [/^external carotid artery$/, /^(right|left) external carotid artery$/] },
  { zh: '椎动脉', sub: 'artery', inc: [/^vertebral artery$/, /^(right|left) vertebral artery$/] },
  { zh: '锁骨下动脉', sub: 'artery', inc: [/^subclavian artery$/, /^(right|left) subclavian artery$/] },
  { zh: '腋动脉', sub: 'artery', inc: [/^axillary artery$/, /^(right|left) axillary artery$/] },
  { zh: '肱动脉', sub: 'artery', inc: [/^brachial artery$/, /^(right|left) brachial artery$/] },
  { zh: '桡动脉', sub: 'artery', inc: [/^radial artery$/, /^(right|left) radial artery$/] },
  { zh: '尺动脉', sub: 'artery', inc: [/^ulnar artery$/, /^(right|left) ulnar artery$/] },
  { zh: '腹腔干', sub: 'artery', inc: [/^celiac trunk$/, /^celiac artery$/] },
  { zh: '肝动脉', sub: 'artery', inc: [/^hepatic artery$/, /^(common|proper) hepatic artery$/] },
  { zh: '脾动脉', sub: 'artery', inc: [/^splenic artery$/] },
  { zh: '肠系膜上动脉', sub: 'artery', inc: [/^superior mesenteric artery$/] },
  { zh: '肠系膜下动脉', sub: 'artery', inc: [/^inferior mesenteric artery$/] },
  { zh: '肾动脉', sub: 'artery', inc: [/^renal artery$/, /^(right|left) renal artery$/] },
  { zh: '髂总动脉', sub: 'artery', inc: [/^common iliac artery$/, /^(right|left) common iliac artery$/] },
  { zh: '髂外动脉', sub: 'artery', inc: [/^external iliac artery$/, /^(right|left) external iliac artery$/] },
  { zh: '髂内动脉', sub: 'artery', inc: [/^internal iliac artery$/, /^(right|left) internal iliac artery$/] },
  { zh: '股动脉', sub: 'artery', inc: [/^femoral artery$/, /^(right|left) femoral artery$/] },
  { zh: '股深动脉', sub: 'artery', inc: [/^deep femoral artery$/, /^profunda femoris artery$/] },
  { zh: '腘动脉', sub: 'artery', inc: [/^popliteal artery$/, /^(right|left) popliteal artery$/] },
  { zh: '胫前动脉', sub: 'artery', inc: [/^anterior tibial artery$/, /^(right|left) anterior tibial artery$/] },
  { zh: '胫后动脉', sub: 'artery', inc: [/^posterior tibial artery$/, /^(right|left) posterior tibial artery$/] },
  { zh: '腓动脉', sub: 'artery', inc: [/^fibular artery$/, /^peroneal artery$/] },
  // 静脉
  { zh: '上腔静脉', sub: 'vein', inc: [/^superior vena cava$/] },
  { zh: '下腔静脉', sub: 'vein', inc: [/^inferior vena cava$/] },
  { zh: '头臂静脉', sub: 'vein', inc: [/^brachiocephalic vein$/, /^(right|left) brachiocephalic vein$/] },
  { zh: '颈内静脉', sub: 'vein', inc: [/^internal jugular vein$/, /^(right|left) internal jugular vein$/] },
  { zh: '颈外静脉', sub: 'vein', inc: [/^external jugular vein$/, /^(right|left) external jugular vein$/] },
  { zh: '锁骨下静脉', sub: 'vein', inc: [/^subclavian vein$/, /^(right|left) subclavian vein$/] },
  { zh: '腋静脉', sub: 'vein', inc: [/^axillary vein$/, /^(right|left) axillary vein$/] },
  { zh: '肱静脉', sub: 'vein', inc: [/^brachial vein$/, /^(right|left) brachial vein$/] },
  { zh: '头静脉', sub: 'vein', inc: [/^cephalic vein$/, /^(right|left) cephalic vein$/] },
  { zh: '贵要静脉', sub: 'vein', inc: [/^basilic vein$/, /^(right|left) basilic vein$/] },
  { zh: '肝门静脉', sub: 'vein', inc: [/^portal vein$/, /^hepatic portal vein$/] },
  { zh: '肝静脉', sub: 'vein', inc: [/^hepatic vein$/, /^(right|left|middle) hepatic vein$/] },
  { zh: '肾静脉', sub: 'vein', inc: [/^renal vein$/, /^(right|left) renal vein$/] },
  { zh: '脾静脉', sub: 'vein', inc: [/^splenic vein$/] },
  { zh: '髂总静脉', sub: 'vein', inc: [/^common iliac vein$/, /^(right|left) common iliac vein$/] },
  { zh: '髂外静脉', sub: 'vein', inc: [/^external iliac vein$/, /^(right|left) external iliac vein$/] },
  { zh: '股静脉', sub: 'vein', inc: [/^femoral vein$/, /^(right|left) femoral vein$/] },
  { zh: '大隐静脉', sub: 'vein', inc: [/^great saphenous vein$/, /^(right|left) great saphenous vein$/] },
  { zh: '腘静脉', sub: 'vein', inc: [/^popliteal vein$/, /^(right|left) popliteal vein$/] },
  { zh: '肺静脉', sub: 'vein', inc: [/^pulmonary vein$/, /^(right|left) pulmonary vein$/] },
  { zh: '心静脉', sub: 'vein', inc: [/^cardiac vein$/, /^(great|middle|small) cardiac vein$/] },
];

/** 血管层总预算（面） */
export const VESSEL_BUDGET = 300000;

/** 按中文名查器官组（用于 build 时按 zh 反查 system / cap） */
export const ORGAN_BY_ZH = new Map(ORGAN_GROUPS.map((g) => [g.zh, g]));

/**
 * 筋膜层细分：同一 kind='fascia' 下，韧带 / 肌腱腱膜 / 筋膜 是三类不同组织，
 * 投影上要能分别开关（肌腱是白色亮条，韧带是灰白束，筋膜是半透膜）。
 */
export function fasciaSub(nameEn) {
  const n = String(nameEn || '').toLowerCase();
  if (/ligament|retinaculum|frenulum/.test(n)) return 'ligament';
  if (/tendon|aponeurosis|tendinous|tract$|sheath/.test(n)) return 'tendon';
  return 'fascia';
}

/** 软骨：现在混在 bone / fascia 里，按名字提出来 */
export function isCartilage(nameEn) {
  return /cartilage|cartilaginous|septal cartilage|meniscus/.test(String(nameEn || '').toLowerCase());
}
