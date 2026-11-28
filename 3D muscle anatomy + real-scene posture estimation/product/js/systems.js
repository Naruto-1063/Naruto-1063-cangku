/**
 * 15 个系统的唯一定义。前端面板、默认状态、3D 着色都从这里取。
 *
 * 每个结构在构建期就带了 system 字段（tools/build-atlas.mjs 的 systemOf），
 * 所以这里不需要再做「kind → 系统」的推断，直接按 id 开关即可。
 *
 * 默认开启：骨骼 / 肌肉 / 器官 / 神经 / 软骨。
 * 软骨必须开：鼻中隔、鼻侧、鼻翼大软骨是鼻子的体积来源，关掉之后
 * 面部正中就是一个空洞（用户看到的「鼻子是个洞」）。
 * empty=true 表示本套资产里没有对应网格（脂肪、淋巴），面板上置灰并注明，
 * 不做「拨了没反应」的假开关。
 */
export const SYSTEMS = [
  { id: 'skeleton', zh: '骨骼', color: 0xe6dcc4, on: true },
  { id: 'muscular', zh: '肌肉', color: 0xc07067, on: true },
  { id: 'organ', zh: '器官', color: 0xb8756f, on: true },
  { id: 'nervous', zh: '神经', color: 0xe4c33f, on: true },
  { id: 'vascular', zh: '血管', color: 0xa8352f, on: false },
  { id: 'fascia', zh: '筋膜', color: 0x8fc0b8, on: false },
  { id: 'ligament', zh: '韧带', color: 0xa9c8a2, on: false },
  { id: 'tendon', zh: '肌腱腱膜', color: 0xf7f1e2, on: false },
  { id: 'cartilage', zh: '软骨', color: 0x9fc0de, on: true },
  { id: 'teeth', zh: '牙齿', color: 0xf3efe4, on: true },
  { id: 'skin', zh: '皮肤（头部）', color: 0xf2ddcf, on: false },
  { id: 'endocrine', zh: '内分泌', color: 0xc39bb8, on: false },
  { id: 'reproductive', zh: '生殖', color: 0xc69a8a, on: false },
  { id: 'lymphatic', zh: '淋巴', color: 0x9fb98f, on: false, empty: true },
  { id: 'fat', zh: '脂肪', color: 0xe8dcc4, on: false, empty: true },
];

export const SYSTEM_COLOR = Object.fromEntries(SYSTEMS.map((s) => [s.id, s.color]));

/** 默认开关表：{ skeleton: true, ... } */
export const DEFAULT_SYSTEMS = Object.fromEntries(SYSTEMS.map((s) => [s.id, !!s.on]));

/** 皮肤壳是独立网格（不在 atlas.parts 里），用它判断是否显示 */
export const SKIN_SYSTEM = 'skin';
