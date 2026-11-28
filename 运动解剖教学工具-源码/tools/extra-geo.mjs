/**
 * extra-geo.mjs — 手工补建的结构定义（几何 + 教学知识）。
 *
 * 坐标系与资产一致：X 左右（右为负）、Y 向上、Z 向前，单位 mm。
 * 全部数值都是对着 skeleton.json 的关节位置与现有零件的实测包围盒摆的：
 *   背侧皮肤 z ≈ -5      腹侧皮肤 z ≈ +218      躯干前后中心 z ≈ +100
 *   下颌骨 y 1422..1506 z 90..174 x ±54
 *   上颌骨 y 1464..1533 z 129..184
 *   颞骨   y 1476..1551 z 35..134
 *   眼眶肌 z 119..165 x ±43  → 眼睑表面 z ≈ 170
 * （一开始按「z=0 是身体中心」摆，结果全部结构跑到背后 100mm，侧视图一眼可辨）
 *
 * 每件结构：
 *   path    中心线控制点（起 → 止）
 *   rx/ry   沿路径的椭圆半轴（与 path 等长；rx=截面 u 轴，ry=截面 v 轴）
 *   ref     截面朝向参考轴。'z' 时 u≈左右、v≈前后，适合躯干竖行肌与横行的腹横肌；
 *           'y' 时 u≈左右、v≈上下，适合贴在额面的扁肌
 *   bind    按路径参数 t 升序的骨绑定断点表，中间线性过渡（自动 smoothstep）
 *   side    'R' 会自动镜像出 L；'M' 为正中结构，不镜像
 *
 * 调形状：
 *   node tools/build-extra.mjs --force
 *   node tools/render-extra.mjs --y=780,1450 --x=-330,330 --tag=trunk
 * 看 tools/out/extra-*-trunk.png。
 */
export const EXTRA_VERSION = 11;

/** 右半边镜像成左半边：x 取反，骨名尾部 R→L */
function mirror(d) {
  const flip = (p) => [-p[0], p[1], p[2]];
  const flipBone = (id) => (/R$/.test(id) ? id.slice(0, -1) + 'L' : id);
  const out = {
    ...d,
    side: 'L',
    // 之前写的是 name_en: … ，而 mk() 只读 en —— 于是 63 件左侧结构一直标着
    // "right …"。知识卡标题、搜索、导出都跟着错，改这一个字段全好。
    en: d.en.replace(/\bright\b/, 'left'),
    bind: d.bind.map((b) => ({ ...b, bone: flipBone(b.bone) })),
  };
  // 环形体（轮匝肌）没有 path，镜像的是环心与环面法线
  if (d.shape === 'ring') {
    out.center = flip(d.center);
    if (d.normal) out.normal = flip(d.normal);
  } else {
    out.path = d.path.map(flip);
  }
  // 贴骨薄片的投射方向也必须翻：只翻 path 会让左脸整片朝骨里压
  if (d.D) out.D = flip(d.D);
  return out;
}

const RAW = [
  // ================================================================ 运动核心 5
  // 背阔肌：起自下胸椎/腰椎棘突、胸腰筋膜、髂嵴后部，止于肱骨小结节嵴。
  // 贴在背侧浅层往后外侧绕，rx 是左右向的宽度、ry 是前后向的厚度。
  {
    id: 'latissimus_dorsi',
    zh: '背阔肌',
    en: 'right latissimus dorsi',
    group: '背部',
    layer: 30,
    region: 'back',
    side: 'R',
    ref: 'z',
    path: [
      [-30, 890, 8],
      [-56, 1000, 20],
      [-88, 1120, 40],
      [-118, 1225, 60],
      [-152, 1280, 74],
    ],
    rx: [46, 46, 35, 20, 8],
    ry: [9, 10, 9, 8, 6],
    bind: [
      { t: 0, bone: 'spine' },
      { t: 0.45, bone: 'chest' },
      { t: 0.82, bone: 'chest' },
      { t: 1, bone: 'upperarmR' },
    ],
  },
  // 腹直肌：耻骨联合 → 第 5~7 肋软骨与剑突，紧贴腹前壁、在腹直肌鞘深面。
  {
    id: 'rectus_abdominis',
    zh: '腹直肌',
    en: 'rectus abdominis',
    group: '腹部',
    layer: 30,
    region: 'trunk',
    // 单块正中结构，不做左右镜像。
    // 原来做成左右两半，两片内壁在 x=0 处完全重合 —— 实机上就是一整条竖亮的缝；
    // 而且它前表面 z 到 204，与原有「腹外斜肌」的前表面（z 217、内壁约 205）只差 1mm，
    // 两层面在腹部整片打架，远看是密密麻麻的麻点。现在整块压在 z 150~182。
    side: 'M',
    ref: 'z',
    path: [
      [0, 838, 146],
      [0, 930, 162],
      [0, 1040, 174],
      [0, 1145, 170],
      [0, 1206, 158],
    ],
    rx: [46, 44, 45, 43, 40],
    ry: [9, 10, 10, 9, 8],
    bind: [
      { t: 0, bone: 'pelvis' },
      { t: 0.4, bone: 'spine' },
      { t: 1, bone: 'chest' },
    ],
  },
  // 腹内斜肌：胸腰筋膜/髂嵴中间线 → 下三位肋与腹白线（经腹直肌鞘）
  {
    id: 'internal_oblique',
    zh: '腹内斜肌',
    en: 'right internal oblique',
    group: '腹部',
    layer: 40,
    region: 'trunk',
    side: 'R',
    ref: 'z',
    path: [
      [-104, 898, 34],
      [-92, 952, 68],
      [-72, 1010, 118],
      [-50, 1058, 156],
      [-32, 1088, 174],
    ],
    rx: [34, 36, 32, 24, 15],
    ry: [8, 8, 7, 6, 5],
    bind: [
      { t: 0, bone: 'pelvis' },
      { t: 0.5, bone: 'spine' },
      { t: 1, bone: 'chest' },
    ],
  },
  // 腹横肌：最深一层，纤维横行。路径近水平，ref='z' 让 u 落到竖直方向，
  // rx 于是就是「腹壁高度」，ry 是壁厚。
  {
    id: 'transversus_abdominis',
    zh: '腹横肌',
    en: 'right transversus abdominis',
    group: '腹部',
    layer: 50,
    region: 'trunk',
    side: 'R',
    ref: 'z',
    path: [
      [-100, 1000, 42],
      [-82, 995, 92],
      [-58, 990, 142],
      [-32, 986, 168],
      [-10, 982, 182],
    ],
    rx: [26, 27, 25, 19, 11],
    ry: [6, 6, 5, 5, 4],
    bind: [
      { t: 0, bone: 'spine' },
      { t: 0.55, bone: 'spine' },
      { t: 1, bone: 'chest' },
    ],
  },
  // 多裂肌：骶骨 → 颈椎，贴在棘突两侧的沟里，位于竖脊肌深面（竖脊肌 z -9..81）
  {
    id: 'multifidus',
    zh: '多裂肌',
    en: 'right multifidus',
    group: '背部深层',
    layer: 50,
    region: 'back',
    side: 'R',
    ref: 'z',
    path: [
      [-14, 862, 42],
      [-19, 980, 46],
      [-22, 1104, 50],
      [-20, 1238, 54],
      [-13, 1398, 62],
    ],
    rx: [16, 20, 21, 18, 11],
    ry: [20, 25, 26, 21, 13],
    bind: [
      { t: 0, bone: 'pelvis' },
      { t: 0.3, bone: 'spine' },
      { t: 0.72, bone: 'chest' },
      { t: 1, bone: 'neck' },
    ],
  },
  // 腰方肌：髂嵴 → 第 12 肋，位于腹后壁、竖脊肌前方、腰大肌外侧
  {
    id: 'quadratus_lumborum',
    zh: '腰方肌',
    en: 'right quadratus lumborum',
    group: '腰腹深层',
    layer: 50,
    region: 'trunk',
    side: 'R',
    ref: 'z',
    path: [
      [-66, 900, 46],
      [-60, 976, 56],
      [-54, 1050, 64],
      [-48, 1120, 72],
    ],
    rx: [22, 26, 24, 19],
    ry: [12, 14, 13, 10],
    bind: [
      { t: 0, bone: 'pelvis' },
      { t: 0.55, bone: 'spine' },
      { t: 1, bone: 'chest' },
    ],
  },
  // 腹白线：腹前壁正中那条腱膜带，从剑突到耻骨联合。
  // 归到 fascia 而不是 muscle —— 它不是肌，颜色走筋膜那套青灰，不与肌腹抢眼。
  // 位置贴着腹直肌的深面（z 178~186），正好补上原有腹壁正中那道缝。
  {
    id: 'linea_alba',
    zh: '腹白线',
    en: 'linea alba',
    kind: 'fascia',
    // 归到肌肉系统：默认只开骨/肌/器官/神经，若留在筋膜层，腹前壁正中会
    // 露出那条竖直的缝（能直接看到脊柱）。解剖上它是腱膜，但这里是「补壁」。
    system: 'muscular',
    group: '腹部',
    layer: 30,
    region: 'trunk',
    side: 'M',
    uAxis: [1, 0, 0],
    path: [
      [0, 848, 150],
      [0, 940, 166],
      [0, 1040, 176],
      [0, 1140, 172],
      [0, 1200, 160],
    ],
    rx: [6, 6, 7, 6, 5],
    ry: [4, 4, 4, 4, 4],
    bind: [
      { t: 0, bone: 'pelvis' },
      { t: 0.5, bone: 'spine' },
      { t: 1, bone: 'chest' },
    ],
  },

  // 腹横筋膜（壁层腹膜）——腹壁最内一层。补它是为了封住正中那道通到底的走廊：
  // 腹白线只补了 x±7 的缝，但缝后面 z 37~137 整段是空的，正面能直接看到椎骨。
  // 椎体前面 z≤116、腹直肌背面 z≥136，所以这块板放在 z 130~140 正好卡在
  // 12mm 与 3mm 的空隙里：既不与椎骨共面，也不与腹直肌背面打架。
  // 宽度 ±48~54 比腹直肌（rx 40~46）更宽，从正面把缝完全盖住。
  {
    id: 'transversalis_fascia',
    zh: '腹横筋膜',
    en: 'transversalis fascia',
    kind: 'fascia',
    group: '腹部',
    layer: 20,
    region: 'trunk',
    side: 'M',
    uAxis: [1, 0, 0],
    path: [
      [0, 838, 132],
      [0, 930, 134],
      [0, 1040, 136],
      [0, 1150, 134],
      [0, 1206, 130],
    ],
    rx: [48, 54, 54, 50, 40],
    ry: [4, 4, 4, 4, 4],
    bind: [
      { t: 0, bone: 'pelvis' },
      { t: 0.42, bone: 'spine' },
      { t: 1, bone: 'chest' },
    ],
  },

  // ================================================================ 咀嚼 4
  // 全部刚性绑 head（颅骨是单根骨，咀嚼肌不需要跨关节过渡）。
  //
  // 颅面肌的位置一律按骨骼实测值定，不靠估：
  //   额骨 z 107..177（额面）· 顶骨 x ±76（颅最宽）· 颞骨 y 1476..1551 z 35..134
  //   颧弓 x ±33..65 / y 1481..1537 / z 122..161 · 颞窝 x ≈ ±64
  //   下颌骨 y 1422..1506 z 90..174 · 下颌角 ≈(±52,1437,108) · 冠突 ≈(±44,1471,118)
  //   鼻骨 z 169..191 · 上切牙 y 1452..1479 / 下切牙 y 1428..1454 → 口裂 y≈1452
  //
  // 方向约定：uAxis 是「薄片的宽度轴」，ry 才是厚度（2~4mm），rx 是宽度（10~30mm）。
  //   贴在颅侧的（咬肌/颞肌/翼肌/颊肌）→ uAxis [0,0,1]，宽度走前后向
  //   贴在额面的（表情肌）→        uAxis [1,0,0]，宽度走左右向
  // 上一版全靠 ref='z' 反推，竖直下行的面肌会把宽度轴落到左右向，
  // 颞肌因此长成一顶盖住整个颅顶的蓝帽子，咬肌变成横向 30mm 的粗管。
  {
    id: 'masseter',
    zh: '咬肌',
    en: 'right masseter',
    group: '咀嚼肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [0, 0, 1],
    path: [
      [-56, 1508, 142],
      [-55, 1474, 126],
      [-53, 1440, 110],
    ],
    rx: [13, 14, 12],
    ry: [7, 7, 6],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'temporalis',
    zh: '颞肌',
    en: 'right temporalis',
    group: '咀嚼肌',
    layer: 40,
    region: 'head',
    side: 'R',
    uAxis: [0, 0, 1],
    path: [
      [-63, 1594, 84],
      [-65, 1556, 86],
      [-61, 1518, 94],
      [-50, 1478, 112],
    ],
    rx: [24, 24, 17, 7],
    ry: [3.5, 3.5, 3.5, 2.6],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'pterygoideus_medialis',
    zh: '翼内肌',
    en: 'right medial pterygoid',
    group: '咀嚼肌',
    layer: 50,
    region: 'head',
    side: 'R',
    uAxis: [0, 1, 0],
    path: [
      [-16, 1496, 116],
      [-30, 1468, 110],
      [-43, 1440, 104],
    ],
    rx: [10, 11, 9],
    ry: [8, 8, 7],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'pterygoideus_lateralis',
    zh: '翼外肌',
    en: 'right lateral pterygoid',
    group: '咀嚼肌',
    layer: 50,
    region: 'head',
    side: 'R',
    uAxis: [0, 1, 0],
    path: [
      [-24, 1502, 130],
      [-36, 1500, 122],
      [-47, 1498, 114],
    ],
    rx: [8, 8, 7],
    ry: [7, 7, 6],
    bind: [{ t: 0, bone: 'head' }],
  },

  // ================================================================ 表情 16
  // 面肌都是「皮下的薄片」，厚度普遍 2~3mm，宽度 12~40mm。
  // 全部贴在面部表面：额面 z≈177、颊面 z≈184、口周 z≈181、颏 z≈174。
  // 比皮肤略深 2~4mm，这样透镜看的时候不会浮在脸外面。
  {
    id: 'occipitofrontalis_frontal',
    zh: '枕额肌额腹',
    en: 'right frontal belly of occipitofrontalis',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-28, 1548, 175],
      [-30, 1582, 174],
      [-32, 1614, 169],
    ],
    rx: [16, 16, 12],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'occipitofrontalis_occipital',
    zh: '枕额肌枕腹',
    en: 'right occipital belly of occipitofrontalis',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-28, 1546, -8],
      [-30, 1580, -12],
      [-32, 1610, -14],
    ],
    rx: [22, 22, 16],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  // 眼轮匝肌：绕眶一圈的闭合环。眶口 x 12..45 / y 1490..1540 → 环心 (±26, 1515)
  {
    id: 'orbicularis_oculi',
    zh: '眼轮匝肌',
    en: 'right orbicularis oculi',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    shape: 'ring',
    center: [-26, 1515, 160],
    normal: [-0.28, 0, 1],
    uAxis: [1, 0, 0],
    rMajor: [17, 14],
    // 括约肌是「环形的肌束」，有真实体积，不能压成薄带（沿法线打到眶腔深处
    // 会到 −55.8mm，drape 会在眶口压出一个坑）。只把管径调细：
    // 原来 9×7mm 比睑板厚一倍多，看起来是个橡皮圈。
    rMinor: [3.0, 2.2],
    seg: 28,
    ring: 10,
    bind: [{ t: 0, bone: 'head' }],
  },
  // 口轮匝肌：口裂 y≈1452，口角 x±23 → 正中一个整环，不做左右镜像
  {
    id: 'orbicularis_oris',
    zh: '口轮匝肌',
    en: 'orbicularis oris',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'M',
    shape: 'ring',
    center: [0, 1451, 182],
    normal: [0, 0, 1],
    uAxis: [1, 0, 0],
    rMajor: [23, 12],
    // 24 站里有 11 条的射线直接穿过口裂打空，其余落在 −31..−10mm（唇在骨前
    // 10~31mm）——drape 会把嘴唇压到牙槽骨上，所以这里也只调细。
    rMinor: [3.4, 2.4],
    seg: 32,
    ring: 10,
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'levator_labii_superioris',
    zh: '提上唇肌',
    en: 'right levator labii superioris',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-30, 1498, 172],
      [-27, 1480, 177],
      [-24, 1462, 181],
    ],
    rx: [8, 8, 7],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'levator_anguli_oris',
    zh: '提口角肌',
    en: 'right levator anguli oris',
    group: '表情肌',
    layer: 40,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-36, 1494, 166],
      [-31, 1472, 171],
      [-27, 1452, 176],
    ],
    rx: [7, 6, 5],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'zygomaticus_major',
    zh: '颧大肌',
    en: 'right zygomaticus major',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-50, 1509, 152],
      [-38, 1482, 166],
      [-27, 1452, 177],
    ],
    rx: [7, 6, 5],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'zygomaticus_minor',
    zh: '颧小肌',
    en: 'right zygomaticus minor',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-46, 1516, 160],
      [-36, 1492, 171],
      [-26, 1462, 180],
    ],
    rx: [6, 5, 5],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'risorius',
    zh: '笑肌',
    en: 'right risorius',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-54, 1490, 140],
      [-42, 1470, 158],
      [-28, 1452, 174],
    ],
    rx: [5, 5, 4],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'depressor_anguli_oris',
    zh: '降口角肌',
    en: 'right depressor anguli oris',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-32, 1432, 152],
      [-29, 1442, 166],
      [-25, 1451, 176],
    ],
    rx: [7, 6, 5],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'depressor_labii_inferioris',
    zh: '降下唇肌',
    en: 'right depressor labii inferioris',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-20, 1432, 166],
      [-17, 1438, 175],
      [-14, 1444, 181],
    ],
    rx: [7, 7, 6],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'mentalis',
    zh: '颏肌',
    en: 'right mentalis',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [1, 0, 0],
    path: [
      [-10, 1429, 174],
      [-9, 1438, 179],
      [-8, 1447, 183],
    ],
    rx: [7, 7, 6],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  // 颊肌：颊壁的薄片，从翼下颌缝往前走到口角，宽度是上下向
  {
    id: 'buccinator',
    zh: '颊肌',
    en: 'right buccinator',
    group: '表情肌',
    layer: 40,
    region: 'head',
    side: 'R',
    uAxis: [0, 1, 0],
    path: [
      [-40, 1464, 120],
      [-34, 1466, 146],
      [-26, 1454, 172],
    ],
    rx: [13, 14, 10],
    ry: [4, 4, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  {
    id: 'nasalis',
    zh: '鼻肌',
    en: 'right nasalis',
    group: '表情肌',
    layer: 30,
    region: 'head',
    side: 'R',
    uAxis: [0, 1, 0],
    path: [
      [-18, 1490, 186],
      [-11, 1487, 192],
      [-4, 1485, 194],
    ],
    rx: [5, 5, 4],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  // 皱眉肌：眉弓内侧，从鼻根斜向外上走到眉头
  {
    id: 'corrugator_supercilii',
    zh: '皱眉肌',
    en: 'right corrugator supercilii',
    group: '表情肌',
    layer: 40,
    region: 'head',
    side: 'R',
    uAxis: [0, 1, 0],
    path: [
      [-6, 1542, 180],
      [-16, 1547, 176],
      [-26, 1550, 172],
    ],
    rx: [5, 5, 4],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
  // 正中结构，不镜像
  {
    id: 'procerus',
    zh: '降眉间肌',
    en: 'procerus',
    group: '表情肌',
    layer: 40,
    region: 'head',
    side: 'M',
    uAxis: [1, 0, 0],
    path: [
      [0, 1526, 185],
      [0, 1542, 180],
      [0, 1558, 174],
    ],
    rx: [6, 6, 5],
    ry: [3, 3, 3],
    bind: [{ t: 0, bone: 'head' }],
  },
];

// ================================================================ 四肢与躯干神经
// 目前资产里的 36 件神经全是眶内分支，肢体上一条都看不到 —— 这正是要补的原因。
// 形态统一是细圆管，ring 由 build-extra 按 kind='nerve' 取 8。
const N = (id, zh, en, group, path, bind, rx = 3) => ({
  id,
  zh,
  en,
  group,
  kind: 'nerve',
  layer: 70,
  region: group,
  side: 'R',
  ref: 'z',
  path,
  rx: path.map(() => rx),
  ry: path.map(() => rx),
  bind,
});

const ARM_BIND = () => [
  // 起点直接给锁骨：臂丛根虽然贴着颈椎横突，但几何上邻域是锁骨中段；
  // 挂到 chest 会被跨区检查判为「手臂绑躯干」（A7）。
  //
  // 注意：build-extra 的 chainBind 只读 bind 里的**骨名序列**（去重后逐段
  // 按距离推进），t 值不参与计算 —— 所以神经控制点加减几个都不必改这张表，
  // 只要骨名顺序仍是 锁骨 → 上臂 → 前臂 → 手 即可。
  { t: 0, bone: 'clavR' },
  { t: 0.34, bone: 'upperarmR' },
  { t: 0.62, bone: 'forearmR' },
  { t: 0.86, bone: 'handR' },
  { t: 1, bone: 'handR' },
];
const LEG_BIND = [
  { t: 0, bone: 'pelvis' },
  { t: 0.18, bone: 'pelvis' },
  { t: 0.36, bone: 'thighR' },
  { t: 0.66, bone: 'shinR' },
  { t: 0.88, bone: 'footR' },
  { t: 1, bone: 'footR' },
];
const SPINE_BIND = [
  { t: 0, bone: 'chest' },
  { t: 0.5, bone: 'chest' },
  { t: 1, bone: 'spine' },
];
const HEAD_BIND = [{ t: 0, bone: 'head' }];
// 指/趾末梢：骨架只有 hand/foot 各一根（没有指骨、趾骨），远端只能刚性绑它们。
// 起点那 30% 仍挂在前臂/小腿上，让 chainBind 做一段过渡 —— 否则腕/踝处
// 会因为「一端绑前臂、一端绑手」直接撕开 1~2mm，而那里正是最显眼的关节。
const HAND_BIND = [
  { t: 0, bone: 'forearmR' },
  { t: 0.3, bone: 'handR' },
  { t: 1, bone: 'handR' },
];
const FOOT_BIND = [
  { t: 0, bone: 'shinR' },
  { t: 0.3, bone: 'footR' },
  { t: 1, bone: 'footR' },
];
const NECK_BIND = [
  { t: 0, bone: 'head' },
  { t: 0.4, bone: 'neck' },
  { t: 1, bone: 'chest' },
];

const NERVES = [
  // ---------------- 颈丛 5
  N('lesser_occipital', '枕小神经', 'right lesser occipital nerve', 'neck', [
    [-10, 1430, 44],
    [-16, 1470, 42],
    [-24, 1508, 38],
  ], NECK_BIND, 2.5),
  N('great_auricular', '耳大神经', 'right great auricular nerve', 'neck', [
    [-14, 1428, 48],
    [-30, 1452, 56],
    [-42, 1478, 62],
  ], NECK_BIND, 2.5),
  N('transverse_cervical', '颈横神经', 'right transverse cervical nerve', 'neck', [
    [-14, 1420, 48],
    [-32, 1436, 66],
    [-48, 1446, 78],
  ], NECK_BIND, 2.2),
  N('supraclavicular', '锁骨上神经', 'right supraclavicular nerve', 'neck', [
    [-16, 1398, 66],
    [-46, 1360, 84],
    [-72, 1322, 96],
  ], NECK_BIND, 2.3),
  N('phrenic', '膈神经', 'right phrenic nerve', 'neck', [
    [-16, 1400, 44],
    [-22, 1330, 50],
    [-24, 1250, 56],
    [-16, 1180, 68],
    [0, 1120, 88],
  ], [
    { t: 0, bone: 'neck' },
    { t: 0.35, bone: 'chest' },
    { t: 1, bone: 'chest' },
  ], 2.6),

  // ---------------- 臂丛 9
  // 近端必须走「C5-C7 横突外侧 → 前中斜角肌间隙 → 第 1 肋上缘/锁骨下 → 腋窝」。
  // 上一版第 1~3 点写在 [-22,1302] / [-92,1272] / [-118,1150]，那是 T4 椎体旁
  // 到腋中线的肋间隙，等于让神经从肋骨上长出来（图2 的错位就是这个）。
  N('median', '正中神经', 'right median nerve', 'arm', [
    [-32, 1404, 80],
    [-40, 1386, 88],
    [-58, 1360, 98],
    [-88, 1334, 96],
    [-120, 1306, 92],
    [-146, 1272, 88],
    [-166, 1180, 88],
    [-176, 1042, 92],
    [-212, 930, 100],
    [-252, 822, 112],
    [-268, 782, 120],
  ], ARM_BIND(), 3.4),
  N('ulnar', '尺神经', 'right ulnar nerve', 'arm', [
    [-32, 1402, 74],
    [-42, 1382, 82],
    [-60, 1358, 92],
    [-90, 1332, 90],
    [-122, 1302, 86],
    [-144, 1266, 76],
    [-164, 1170, 58],
    [-192, 1030, 56],
    [-226, 928, 78],
    [-266, 820, 100],
    [-278, 788, 104],
  ], ARM_BIND(), 3.2),
  N('radial', '桡神经', 'right radial nerve', 'arm', [
    [-32, 1400, 72],
    [-42, 1378, 78],
    [-60, 1354, 88],
    [-90, 1330, 88],
    [-122, 1304, 78],
    [-140, 1262, 62],
    [-158, 1200, 44],
    [-186, 1100, 40],
    [-190, 1046, 52],
    [-224, 936, 86],
    [-264, 822, 108],
  ], ARM_BIND(), 3.2),
  N('musculocutaneous', '肌皮神经', 'right musculocutaneous nerve', 'arm', [
    [-32, 1404, 82],
    [-42, 1388, 90],
    [-60, 1362, 100],
    [-90, 1336, 98],
    [-124, 1306, 96],
    [-140, 1270, 92],
    [-168, 1160, 96],
    [-186, 1030, 100],
    [-232, 920, 110],
  ], ARM_BIND(), 3),
  N('axillary', '腋神经', 'right axillary nerve', 'shoulder', [
    [-32, 1402, 76],
    [-42, 1384, 86],
    [-62, 1358, 94],
    [-92, 1332, 90],
    [-124, 1304, 86],
    [-152, 1282, 64],
    [-176, 1268, 72],
  ], [
    { t: 0, bone: 'chest' },
    { t: 0.5, bone: 'clavR' },
    { t: 1, bone: 'upperarmR' },
  ], 3),
  N('medial_brachial_cutaneous', '臂内侧皮神经', 'right medial brachial cutaneous nerve', 'arm', [
    [-32, 1402, 70],
    [-44, 1380, 78],
    [-64, 1356, 84],
    [-96, 1328, 80],
    [-124, 1302, 74],
    [-142, 1250, 68],
    [-142, 1180, 58],
  ], ARM_BIND(), 2.4),
  N('medial_antebrachial_cutaneous', '前臂内侧皮神经', 'right medial antebrachial cutaneous nerve', 'arm', [
    [-32, 1402, 72],
    [-44, 1380, 80],
    [-64, 1356, 86],
    [-96, 1328, 82],
    [-126, 1304, 76],
    [-140, 1250, 70],
    [-160, 1140, 66],
    [-176, 1030, 72],
    [-206, 900, 86],
  ], ARM_BIND(), 2.4),
  N('dorsal_scapular', '肩胛背神经', 'right dorsal scapular nerve', 'neck', [
    [-30, 1406, 64],
    [-40, 1388, 58],
    [-62, 1352, 44],
    [-88, 1300, 34],
    [-108, 1250, 30],
  ], [
    { t: 0, bone: 'neck' },
    { t: 0.35, bone: 'chest' },
    { t: 1, bone: 'chest' },
  ], 2.4),
  N('thoracodorsal', '胸背神经', 'right thoracodorsal nerve', 'chest', [
    [-104, 1298, 40],
    [-116, 1250, 34],
    [-124, 1180, 32],
    [-130, 1120, 36],
  ], [
    { t: 0, bone: 'chest' },
    { t: 1, bone: 'chest' },
  ], 2.4),

  // ---------------- 腰丛 6
  N('femoral', '股神经', 'right femoral nerve', 'thigh', [
    [-30, 952, 56],
    [-50, 900, 62],
    [-68, 800, 80],
    [-70, 650, 86],
    [-70, 480, 88],
  ], LEG_BIND, 3.4),
  N('obturator', '闭孔神经', 'right obturator nerve', 'thigh', [
    [-30, 950, 50],
    [-54, 880, 50],
    [-66, 770, 58],
    [-70, 640, 70],
  ], LEG_BIND, 2.8),
  N('iliohypogastric', '髂腹下神经', 'right iliohypogastric nerve', 'trunk', [
    [-30, 962, 38],
    [-70, 930, 48],
    [-96, 894, 80],
    [-108, 878, 108],
  ], SPINE_BIND, 2.4),
  N('ilioinguinal', '髂腹股沟神经', 'right ilioinguinal nerve', 'trunk', [
    [-30, 956, 40],
    [-66, 914, 50],
    [-86, 878, 84],
    [-92, 862, 112],
  ], SPINE_BIND, 2.3),
  N('genitofemoral', '生殖股神经', 'right genitofemoral nerve', 'thigh', [
    [-30, 952, 54],
    [-46, 884, 60],
    [-52, 812, 86],
    [-54, 780, 110],
  ], LEG_BIND, 2.2),
  N('lateral_femoral_cutaneous', '股外侧皮神经', 'right lateral femoral cutaneous nerve', 'thigh', [
    [-30, 958, 50],
    [-76, 894, 48],
    [-98, 812, 56],
    [-108, 740, 62],
  ], LEG_BIND, 2.4),

  // ---------------- 骶丛 10
  N('sciatic', '坐骨神经', 'right sciatic nerve', 'thigh', [
    [-30, 852, 30],
    [-58, 762, 40],
    [-70, 640, 46],
    [-72, 520, 50],
    [-74, 442, 52],
  ], LEG_BIND, 4.2),
  N('tibial', '胫神经', 'right tibial nerve', 'leg', [
    [-74, 440, 52],
    [-73, 330, 56],
    [-71, 190, 60],
    [-70, 60, 56],
    [-70, 10, 66],
  ], [
    { t: 0, bone: 'thighR' },
    { t: 0.2, bone: 'shinR' },
    { t: 1, bone: 'footR' },
  ], 3.6),
  N('common_fibular', '腓总神经', 'right common fibular nerve', 'leg', [
    [-74, 448, 52],
    [-84, 430, 40],
    [-88, 404, 30],
    [-90, 340, 34],
  ], [
    { t: 0, bone: 'thighR' },
    { t: 0.4, bone: 'shinR' },
    { t: 1, bone: 'shinR' },
  ], 3.2),
  N('superficial_fibular', '腓浅神经', 'right superficial fibular nerve', 'leg', [
    [-90, 340, 34],
    [-92, 250, 44],
    [-88, 160, 62],
    [-80, 96, 82],
  ], [
    { t: 0, bone: 'shinR' },
    { t: 0.75, bone: 'shinR' },
    { t: 1, bone: 'footR' },
  ], 2.6),
  N('deep_fibular', '腓深神经', 'right deep fibular nerve', 'leg', [
    [-90, 338, 30],
    [-84, 250, 52],
    [-78, 160, 84],
    [-74, 100, 112],
    [-72, 88, 132],
  ], [
    { t: 0, bone: 'shinR' },
    { t: 0.7, bone: 'shinR' },
    { t: 1, bone: 'footR' },
  ], 2.5),
  N('sural', '腓肠神经', 'right sural nerve', 'leg', [
    [-76, 330, 46],
    [-82, 240, 54],
    [-84, 150, 62],
    [-82, 100, 66],
  ], [
    { t: 0, bone: 'shinR' },
    { t: 1, bone: 'shinR' },
  ], 2.4),
  N('superior_gluteal', '臀上神经', 'right superior gluteal nerve', 'hip', [
    [-30, 864, 22],
    [-58, 836, 16],
    [-86, 806, 26],
  ], [
    { t: 0, bone: 'pelvis' },
    { t: 1, bone: 'pelvis' },
  ], 2.6),
  N('inferior_gluteal', '臀下神经', 'right inferior gluteal nerve', 'hip', [
    [-30, 852, 18],
    [-58, 796, 22],
    [-80, 748, 32],
  ], [
    { t: 0, bone: 'pelvis' },
    { t: 0.7, bone: 'pelvis' },
    { t: 1, bone: 'thighR' },
  ], 2.6),
  N('posterior_femoral_cutaneous', '股后皮神经', 'right posterior femoral cutaneous nerve', 'thigh', [
    [-30, 848, 26],
    [-52, 762, 36],
    [-64, 610, 46],
    [-70, 480, 50],
  ], LEG_BIND, 2.4),
  N('pudendal', '阴部神经', 'right pudendal nerve', 'pelvis', [
    [-30, 850, 24],
    [-46, 806, 16],
    [-56, 766, 26],
    [-60, 736, 44],
  ], [
    { t: 0, bone: 'pelvis' },
    { t: 1, bone: 'pelvis' },
  ], 2.6),

  // ---------------- 肋间 3
  N('intercostal_6', '第 6 肋间神经', 'right sixth intercostal nerve', 'trunk', [
    [-14, 1200, 60],
    [-56, 1216, 96],
    [-100, 1224, 112],
    [-134, 1222, 130],
  ], SPINE_BIND, 2.3),
  N('intercostal_8', '第 8 肋间神经', 'right eighth intercostal nerve', 'trunk', [
    [-14, 1120, 60],
    [-56, 1136, 96],
    [-100, 1144, 116],
    [-132, 1142, 140],
  ], SPINE_BIND, 2.3),
  N('intercostal_11', '第 11 肋间神经', 'right eleventh intercostal nerve', 'trunk', [
    [-14, 1010, 62],
    [-54, 1024, 94],
    [-96, 1030, 110],
    [-124, 1028, 120],
  ], SPINE_BIND, 2.3),

  // ---------------- 脑神经补 5
  N('trigeminal_branch', '三叉神经分支', 'right trigeminal nerve branch', 'head', [
    [-10, 1502, 108],
    [-30, 1492, 134],
    [-46, 1482, 152],
    [-56, 1476, 160],
  ], HEAD_BIND, 2.4),
  N('facial_nerve', '面神经', 'right facial nerve', 'head', [
    [-14, 1494, 92],
    [-38, 1478, 104],
    [-52, 1462, 118],
    [-56, 1452, 132],
  ], HEAD_BIND, 2.3),
  N('vagus', '迷走神经', 'right vagus nerve', 'neck', [
    [-6, 1424, 84],
    [-8, 1370, 88],
    [-8, 1300, 92],
    [-6, 1240, 96],
  ], [
    { t: 0, bone: 'neck' },
    { t: 0.45, bone: 'neck' },
    { t: 1, bone: 'chest' },
  ], 2.8),
  N('accessory', '副神经', 'right accessory nerve', 'neck', [
    [-4, 1440, 46],
    [-34, 1390, 42],
    [-66, 1340, 46],
    [-92, 1300, 54],
  ], [
    { t: 0, bone: 'head' },
    { t: 0.25, bone: 'neck' },
    { t: 0.6, bone: 'chest' },
    { t: 1, bone: 'chest' },
  ], 2.4),
  N('hypoglossal', '舌下神经', 'right hypoglossal nerve', 'head', [
    [-6, 1442, 112],
    [-18, 1438, 126],
    [-28, 1434, 140],
  ], HEAD_BIND, 2.2),

  // ---------------- 颈袢 / 交感干
  N('ansa_cervicalis', '颈袢', 'right ansa cervicalis', 'neck', [
    [-4, 1392, 112],
    [-4, 1350, 118],
    [-2, 1312, 122],
  ], [
    { t: 0, bone: 'neck' },
    { t: 1, bone: 'neck' },
  ], 1.8),
  N('sympathetic_trunk', '交感干', 'right sympathetic trunk', 'trunk', [
    [-4, 1330, 34],
    [-5, 1230, 34],
    [-5, 1120, 34],
    [-5, 1000, 34],
    [-4, 890, 36],
  ], [
    { t: 0, bone: 'neck' },
    { t: 0.2, bone: 'chest' },
    { t: 0.7, bone: 'spine' },
    { t: 1, bone: 'pelvis' },
  ], 2.2),

  // ================================================================ 指/趾末梢
  // 之前正中神经到腕、胫神经到踝就断了，近看是「断在半路」。这里补 12 条：
  // 手 5 指（正中→拇/食/中，尺→环/小）+ 手背皮支，足 5 趾（胫→足底内/外，
  // 腓深→2/3/4 趾）+ 足背皮支。末端坐标取自资产里真实的指骨/趾骨尖。
  N('median_digital_i', '正中神经指掌侧固有神经（拇指）',
    'right proper palmar digital nerve of median nerve (thumb)', 'hand', [
    [-268, 782, 120],
    [-292, 752, 150],
    [-312, 730, 166],
    [-322, 719, 170],
  ], HAND_BIND, 2.2),
  N('median_digital_ii', '正中神经指掌侧固有神经（食指）',
    'right proper palmar digital nerve of median nerve (index)', 'hand', [
    [-268, 782, 122],
    [-288, 730, 160],
    [-300, 695, 176],
    [-308, 662, 184],
  ], HAND_BIND, 2.0),
  N('median_digital_iii', '正中神经指掌侧固有神经（中指）',
    'right proper palmar digital nerve of median nerve (middle)', 'hand', [
    [-268, 782, 124],
    [-280, 730, 172],
    [-280, 690, 188],
    [-278, 653, 194],
  ], HAND_BIND, 2.0),
  N('ulnar_digital_iv', '尺神经指掌侧固有神经（环指）',
    'right proper palmar digital nerve of ulnar nerve (ring)', 'hand', [
    [-278, 788, 104],
    [-268, 740, 150],
    [-258, 700, 178],
    [-251, 665, 193],
  ], HAND_BIND, 1.8),
  N('ulnar_digital_v', '尺神经指掌侧固有神经（小指）',
    'right proper palmar digital nerve of ulnar nerve (little)', 'hand', [
    [-278, 788, 100],
    [-256, 748, 148],
    [-236, 706, 168],
    [-222, 677, 180],
  ], HAND_BIND, 1.8),
  N('radial_superficial', '桡神经浅支（手背桡侧）',
    'right superficial branch of radial nerve', 'hand', [
    [-264, 822, 108],
    [-278, 790, 112],
    [-292, 760, 124],
    [-302, 728, 138],
  ], HAND_BIND, 2.2),
  N('plantar_medial', '足底内侧神经（→第 1 趾）',
    'right medial plantar nerve (to great toe)', 'foot', [
    [-70, 10, 66],
    [-82, -20, 112],
    [-102, -48, 172],
    [-119, -66, 236],
  ], FOOT_BIND, 2.2),
  N('plantar_lateral', '足底外侧神经（→第 5 趾）',
    'right lateral plantar nerve (to little toe)', 'foot', [
    [-70, 10, 68],
    [-92, -26, 118],
    [-130, -54, 150],
    [-166, -68, 187],
  ], FOOT_BIND, 2.0),
  N('digital_dorsal_ii', '腓深神经趾背支（第 2 趾）',
    'right dorsal digital branch of deep fibular nerve (toe 2)', 'foot', [
    [-72, 88, 132],
    [-100, 26, 164],
    [-126, -42, 202],
    [-138, -68, 234],
  ], FOOT_BIND, 1.9),
  N('digital_dorsal_iii', '腓深神经趾背支（第 3 趾）',
    'right dorsal digital branch of deep fibular nerve (toe 3)', 'foot', [
    [-72, 88, 134],
    [-98, 22, 166],
    [-132, -40, 196],
    [-152, -68, 224],
  ], FOOT_BIND, 1.9),
  N('digital_dorsal_iv', '腓深神经趾背支（第 4 趾）',
    'right dorsal digital branch of deep fibular nerve (toe 4)', 'foot', [
    [-72, 88, 136],
    [-94, 18, 160],
    [-136, -44, 184],
    [-161, -68, 207],
  ], FOOT_BIND, 1.8),
  N('fibular_dorsal', '腓浅神经足背支',
    'right dorsal branch of superficial fibular nerve', 'foot', [
    [-80, 96, 82],
    [-88, 40, 110],
    [-98, -10, 140],
    [-112, -44, 158],
  ], FOOT_BIND, 2.0),
];

// ================================================================ 面肌改「贴骨薄片」
// 表情肌在解剖上是「距骨面 1~3mm 的一层薄片」，不是一根 16mm 宽、3mm 厚的椭圆管。
// 旧做法（椭圆管 + 事后逐顶点往体表拉）会把它们揉成碎片——同一圈 16 个顶点各拉
// 各的，一块肌肉一半贴死一半悬空。
//
// 这里给每条表情肌声明一个**固定的外法向 D**（投射方向），由 build-extra 的
// drape() 沿 D 打到颅骨、再生成等距薄带。D 必须逐肌肉写死，不能用命中的骨面法线：
// 实测下颌支外板、颧弓外侧面这些地方，命中面法线与解剖外法向夹角能到 65~86°，
// 拿它做宽度轴会让薄带沿路径扭成麻花。
//
// gap 按层分档，浅层浮在深层外面，避免多块肌肉在同一片骨面上共面打架：
//   layer 30（浅层表情肌）2.6mm · layer 40（中层）1.8mm · layer 50（深层）1.2mm
// 鼻肌例外：鼻在骨前 16mm，硬贴会把鼻子压塌，给 6mm。
const FACE_DRAPE = {
  occipitofrontalis_frontal: { D: [0, 0.15, 0.99] },
  occipitofrontalis_occipital: { D: [0, 0, -1] },
  corrugator_supercilii: { D: [-0.2, 0.15, 0.97] },
  procerus: { D: [0, 0, 1] },
  levator_labii_superioris: { D: [0, 0.25, 0.97] },
  levator_anguli_oris: { D: [-0.25, 0.1, 0.96] },
  zygomaticus_major: { D: [-0.5, 0.05, 0.86] },
  zygomaticus_minor: { D: [-0.35, 0.1, 0.93] },
  depressor_anguli_oris: { D: [-0.15, -0.15, 0.98] },
  depressor_labii_inferioris: { D: [0, -0.2, 0.98] },
  mentalis: { D: [0, -0.4, 0.92] },
  // 颊肌/笑肌/鼻肌 保留管状：
  //   颊肌有 48% 的射线穿到下颌骨外侧（它在骨内 −4.6mm），贴骨会跑到颊外表面；
  //   笑肌在颧弓外缘，58% 打空；
  //   鼻肌外面是鼻软骨（fascia，不在颅骨网格里），贴骨会被压到软骨里面看不见。
};
for (const d of RAW) {
  const f = FACE_DRAPE[d.id];
  if (!f) continue;
  d.shape = 'drape';
  d.D = f.D;
  if (f.gap) d.gap = f.gap;
}

/** 展开成 R + L 两份完整定义 */
const mk = (d, side) => ({
  ...d,
  side,
  kind: d.kind || 'muscle',
  muscle: d.kind === 'nerve' ? null : `muscle.${d.id}`,
  // rep 只用于日志/排查，但必须唯一：原来取 id 前 3 字母，
  // 于是额腹/枕腹同叫 XAROCC、4 条神经同叫 XARMED、3 条肋间同叫 XARINT。
  rep: `XA${side}${d.id.toUpperCase()}`,
});

export const EXTRA_PARTS = [
  ...RAW.flatMap((d) => (d.side === 'R' ? [mk(d, 'R'), mk(mirror(d), 'L')] : [mk(d, d.side || 'M')])),
  ...NERVES.flatMap((d) => [mk(d, 'R'), mk(mirror(d), 'L')]),
];

// ================================================================ 教学知识
// 字段结构必须与现有 muscles.json 一致（拉丁全称、actions 带 joint/role），
// 否则知识卡与教学卡片的渲染会出现「功能：undefined」这类空洞。
// 已存在的条目由 build-extra 自动跳过，不会覆盖。
const T = (zh, en, la, group, origin, insertion, innervation, actions, palpation, notes, issues, evidence) => ({
  id: `muscle.${la.replace(/^Musculus\s+/, '').replace(/\s+/g, '_').toLowerCase()}`,
  zh,
  en,
  la,
  group,
  origin,
  insertion,
  innervation,
  actions,
  palpation,
  notes,
  commonIssues: issues,
  evidence,
  review: 'draft',
});

export const EXTRA_MUSCLES = [
  T(
    '腰方肌',
    'Quadratus Lumborum',
    'Musculus quadratus lumborum',
    '腰腹深层',
    '髂嵴后部、髂腰韧带',
    '第 12 肋下缘内侧、L1–L4 腰椎横突',
    '腰丛直接分支（T12–L3）',
    [
      { joint: 'spine', motion: '同侧侧屈', role: 'primary' },
      { joint: 'spine', motion: '双侧伸', role: 'synergist' },
      { joint: 'rib12', motion: '固定第 12 肋以助吸气', role: 'fixator' },
    ],
    '侧卧，沿第 12 肋与髂嵴之间、竖脊肌外侧缘向深部触诊；单侧收缩可让骨盆上提',
    '临床「侧腰紧」的高频来源。单侧短缩造成骨盆上提与功能性长短腿，与臀中肌无力常并存。',
    ['久坐单侧承重导致一侧短缩', '与臀中肌无力并存，行走时骨盆掉胯', '呼吸模式异常时被当作膈肌的替代肌'],
    ['人卫《运动解剖学》', 'Neumann 4e Ch.9']
  ),
  T('咬肌', 'Masseter', 'Musculus masseter', '咀嚼肌',
    '颧弓下缘及内面', '下颌支外侧面、下颌角', '三叉神经下颌支的咬肌神经',
    [
      { joint: 'tmj', motion: '上提下颌（闭口）', role: 'primary' },
      { joint: 'tmj', motion: '轻度前伸', role: 'synergist' },
    ],
    '咬牙时在下颌角上方、颧弓下方可扪及明显隆起的肌块',
    '全身单位截面积力量最大的肌之一。夜磨牙者常双侧肥大，面部轮廓变方。',
    ['单侧咀嚼导致两侧不对称', '紧咬与颞下颌关节紊乱互为因果'],
    ['人卫《运动解剖学》', 'Neumann 4e Ch.11']),
  T('颞肌', 'Temporalis', 'Musculus temporalis', '咀嚼肌',
    '颞窝（额、顶、颞、蝶骨颞面）及颞筋膜深面', '下颌骨冠突及下颌支前缘',
    '三叉神经下颌支的颞深神经',
    [
      { joint: 'tmj', motion: '上提下颌（闭口）', role: 'primary' },
      { joint: 'tmj', motion: '后缩下颌', role: 'primary' },
    ],
    '咬牙时颞部（太阳穴）可扪及扇形收缩',
    '扇形辐射状纤维，前部纤维近乎垂直（提颌），后部纤维近乎水平（后退）。',
    ['紧张性头痛常牵涉颞肌', '长期紧咬造成颞部压痛'],
    ['人卫《运动解剖学》']),
  T('翼内肌', 'Medial Pterygoid', 'Musculus pterygoideus medialis', '咀嚼肌',
    '翼突窝（蝶骨翼突外侧板内面）', '下颌角内侧面、下颌孔后方',
    '三叉神经下颌支的翼内肌神经',
    [
      { joint: 'tmj', motion: '上提下颌', role: 'primary' },
      { joint: 'tmj', motion: '前伸下颌', role: 'synergist' },
    ],
    '口内触诊：沿下颌支内侧缘向后上可及，体表无法直接触及',
    '与咬肌分别位于下颌支内外侧，形成「下颌吊索」，共同承担咬合力。',
    ['与咬肌共同痉挛造成张口受限'],
    ['人卫《运动解剖学》']),
  T('翼外肌', 'Lateral Pterygoid', 'Musculus pterygoideus lateralis', '咀嚼肌',
    '蝶骨大翼颞下面、翼突外侧板外面', '下颌颈、颞下颌关节囊及关节盘',
    '三叉神经下颌支的翼外肌神经',
    [
      { joint: 'tmj', motion: '前伸下颌', role: 'primary' },
      { joint: 'tmj', motion: '张口（下降下颌）', role: 'primary' },
      { joint: 'tmj', motion: '单侧收缩使下颌向对侧移动', role: 'primary' },
    ],
    '口内触诊：上颌结节后方可及，是唯一能主动拉开关节盘的肌',
    '上下两头分别起自蝶骨大翼与翼突外侧板，止点包含关节盘，因此参与盘-髁复合体的运动控制。',
    ['翼外肌痉挛是颞下颌关节弹响与开口偏斜的常见原因'],
    ['人卫《运动解剖学》', 'Neumann 4e Ch.11']),
  T('枕额肌额腹', 'Frontal Belly of Occipitofrontalis', 'Musculus occipitofrontalis, venter frontalis', '表情肌',
    '帽状腱膜前缘', '眉部皮肤与眼轮匝肌', '面神经颞支',
    [{ joint: 'face', motion: '上提眉毛、形成额纹', role: 'primary' }],
    '嘱其惊讶抬眉，额部出现横纹', '与枕腹通过帽状腱膜相连，共同牵拉头皮。',
    ['单侧额肌无力是面神经麻痹的早期体征'], ['人卫《运动解剖学》']),
  T('枕额肌枕腹', 'Occipital Belly of Occipitofrontalis', 'Musculus occipitofrontalis, venter occipitalis', '表情肌',
    '枕骨上项线', '帽状腱膜后缘', '面神经耳后支',
    [{ joint: 'face', motion: '后拉帽状腱膜', role: 'primary' }],
    '体表不易单独触及', '与额腹成对牵拉帽状腱膜，形成「头皮滑动」机制。',
    [], ['人卫《运动解剖学》']),
  T('眼轮匝肌', 'Orbicularis Oculi', 'Musculus orbicularis oculi', '表情肌',
    '眶内侧缘、睑内侧韧带及邻近骨面', '环绕眶与睑裂的皮肤', '面神经颞支与颧支',
    [
      { joint: 'face', motion: '闭眼（睑部）', role: 'primary' },
      { joint: 'face', motion: '用力闭眼并牵拉眉部（眶部）', role: 'primary' },
      { joint: 'face', motion: '泪液引流', role: 'synergist' },
    ],
    '嘱其用力闭眼，眶周可见放射状皱褶', '睑部纤维负责瞬目，眶部纤维负责用力闭眼；两部可独立激活。',
    ['面神经麻痹时闭眼不全、角膜暴露'], ['人卫《运动解剖学》']),
  T('口轮匝肌', 'Orbicularis Oris', 'Musculus orbicularis oris', '表情肌',
    '上、下颌骨切牙附近及邻近面肌的纤维交织', '口唇皮肤与黏膜', '面神经颊支与下颌缘支',
    [
      { joint: 'face', motion: '闭唇、噘嘴', role: 'primary' },
      { joint: 'face', motion: '维持口内压（吹奏、吸吮）', role: 'primary' },
    ],
    '嘱其噘嘴，唇周可见放射状收缩', '并非单一括约肌，而是多块面肌纤维在唇部交织成的肌环。',
    ['面神经麻痹时漏气、流涎'], ['人卫《运动解剖学》']),
  T('提上唇肌', 'Levator Labii Superioris', 'Musculus levator labii superioris', '表情肌',
    '眶下缘及上颌骨额突', '上唇皮肤与口轮匝肌', '面神经颧支与颊支',
    [{ joint: 'face', motion: '上提上唇（轻蔑表情）', role: 'primary' }],
    '嘱其只抬上唇不露齿', '与提上唇鼻翼肌、颧小肌共同构成上唇提肌群。',
    [], ['人卫《运动解剖学》']),
  T('提口角肌', 'Levator Anguli Oris', 'Musculus levator anguli oris', '表情肌',
    '上颌骨犬齿窝', '口角皮肤与口轮匝肌', '面神经颊支',
    [{ joint: 'face', motion: '上提口角', role: 'primary' }],
    '体表深在，需在口角外上方向深部触诊', '起点在犬齿窝，位置深于颧大肌与提上唇肌。',
    [], ['人卫《运动解剖学》']),
  T('颧大肌', 'Zygomaticus Major', 'Musculus zygomaticus major', '表情肌',
    '颧骨颞面', '口角皮肤与口轮匝肌', '面神经颧支与颊支',
    [{ joint: 'face', motion: '上提并外拉口角（笑）', role: 'primary' }],
    '嘱其微笑，口角外上方可扪及条索', '「笑肌」的主力，走向决定笑时口角的斜率。',
    ['面神经损伤后笑时口角偏向健侧'], ['人卫《运动解剖学》']),
  T('颧小肌', 'Zygomaticus Minor', 'Musculus zygomaticus minor', '表情肌',
    '颧骨颞面（颧大肌起点内侧）', '上唇皮肤与口轮匝肌', '面神经颧支与颊支',
    [{ joint: 'face', motion: '上提上唇', role: 'primary' }],
    '体表较细，常在颧大肌内侧触到', '与颧大肌平行但止于上唇而非口角。',
    [], ['人卫《运动解剖学》']),
  T('笑肌', 'Risorius', 'Musculus risorius', '表情肌',
    '腮腺筋膜与咬肌筋膜', '口角皮肤', '面神经颊支',
    [{ joint: 'face', motion: '外拉口角（假笑）', role: 'primary' }],
    '体表薄而变异大，部分人缺如', '个体差异大，是「职业性假笑」的主要执行肌。',
    [], ['人卫《运动解剖学》']),
  T('降口角肌', 'Depressor Anguli Oris', 'Musculus depressor anguli oris', '表情肌',
    '下颌骨斜线', '口角皮肤与口轮匝肌', '面神经下颌缘支',
    [{ joint: 'face', motion: '下降口角（悲伤表情）', role: 'primary' }],
    '嘱其做悲伤表情，口角外下方可及收缩', '与提口角肌互为拮抗，共同决定静息口角位置。',
    ['老年性口角下垂与其张力相对增高有关'], ['人卫《运动解剖学》']),
  T('降下唇肌', 'Depressor Labii Inferioris', 'Musculus depressor labii inferioris', '表情肌',
    '下颌骨斜线（颏孔与正中线之间）', '下唇皮肤与口轮匝肌', '面神经下颌缘支',
    [{ joint: 'face', motion: '下降下唇', role: 'primary' }],
    '嘱其只降下唇露出下牙', '与颏肌、降口角肌共同构成下唇降肌群。',
    [], ['人卫《运动解剖学》']),
  T('颏肌', 'Mentalis', 'Musculus mentalis', '表情肌',
    '下颌骨切牙窝', '颏部皮肤', '面神经下颌缘支',
    [{ joint: 'face', motion: '上提颏部皮肤（噘嘴、皱眉）', role: 'primary' }],
    '嘱其用力抿嘴，颏部出现「橘皮样」凹陷', '是唯一止于颏部皮肤的肌，收缩时产生颏部皱褶。',
    [], ['人卫《运动解剖学》']),
  T('颊肌', 'Buccinator', 'Musculus buccinator', '表情肌',
    '翼突下颌缝、上颌骨牙槽突与下颌骨牙槽突', '口角与口轮匝肌', '面神经颊支',
    [
      { joint: 'face', motion: '将颊部贴向牙列（咀嚼时固定食物）', role: 'primary' },
      { joint: 'face', motion: '吹气时对抗口内压', role: 'primary' },
    ],
    '口内触诊：手指在颊黏膜内、另手在面颊外对捏', '被颊咽筋膜覆盖，是口内手术与颊脂垫的重要标志。',
    ['面神经麻痹时食物堆积于患侧颊沟'], ['人卫《运动解剖学》']),
  T('鼻肌', 'Nasalis', 'Musculus nasalis', '表情肌',
    '上颌骨鼻切迹附近', '鼻翼软骨与鼻背皮肤', '面神经颊支',
    [
      { joint: 'face', motion: '扩大鼻孔（翼部）', role: 'primary' },
      { joint: 'face', motion: '缩小鼻孔（横部）', role: 'antagonist' },
    ],
    '嘱其深吸气，鼻翼可见张开', '横部与翼部作用相反，是少见的同名肌内拮抗结构。',
    [], ['人卫《运动解剖学》']),
  T('皱眉肌', 'Corrugator Supercilii', 'Musculus corrugator supercilii', '表情肌',
    '额骨鼻部（眉内侧端深面）', '眉中部的皮肤', '面神经颞支与颊支',
    [{ joint: 'face', motion: '内下拉眉（皱眉、形成眉间竖纹）', role: 'primary' }],
    '嘱其皱眉，眉间出现「川」字纹', '与降眉间肌共同形成眉间纵纹，是肉毒注射的常见靶点。',
    [], ['人卫《运动解剖学》']),
  T('降眉间肌', 'Procerus', 'Musculus procerus', '表情肌',
    '鼻骨与鼻侧软骨上部', '眉间皮肤', '面神经颞支与颊支',
    [{ joint: 'face', motion: '下降眉内侧端、形成鼻根横纹', role: 'primary' }],
    '嘱其皱鼻，鼻根出现横纹', '正中单块肌，与两侧皱眉肌共同构成眉间表情。',
    [], ['人卫《运动解剖学》']),
];
