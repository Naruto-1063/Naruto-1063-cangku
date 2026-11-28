// 生成 tools/anatomy-map.json —— 结构分类器的显式映射表
//
// 为什么要有这张表：BodyParts3D 的英文名是「解剖学全名」，五花八门
//   straight part of right cricothyroid
//   set of interspinales cervicis
//   humeral head of left flexor carpi ulnaris
// 光靠正则兜底会把 214 块肌肉丢进 organ 甚至直接扔掉。表里给每一类肌肉
// 一个稳定 id、中文名、层次、区域，并把它在映射表里所有写法收成 aliases。
//
// 数据来源：assets/_raw/isa_element_parts.txt（三列 TSV：FMA概念id / 概念名 / FJ网格id）
// 本脚本读它、按名字匹配出每一类的全部 FJ 网格 id，再写出 anatomy-map.json。
//
// 用法：
//   node tools/gen-anatomy-map.mjs            # 写 tools/anatomy-map.json
//   node tools/gen-anatomy-map.mjs --report   # 只打印报告：哪些类没匹配到网格
import fs from 'node:fs';
import path from 'node:path';
import { keyOf, normalize } from './lib/names.mjs';

const SRC = 'assets/_raw/isa_element_parts.txt';
const OUT = 'tools/anatomy-map.json';
const REPORT_ONLY = process.argv.includes('--report');

// ─────────────────────────────────────────────────────────────────────────────
// 肌肉表
// 列：[en, zh, layer, region, group, kb, aliases]
//   layer  30 浅层 / 40 中层 / 50 深层（与 product/data/muscles.json 的 layers 一致）
//   group  肌群，用于「隔离整组」与统计
//   kb     product/data/muscles.json 里的 id；有则角色着色能直接命中知识库
// ─────────────────────────────────────────────────────────────────────────────
const MUSCLES = [
  // ═══ 头面部 ═══
  // 眼外肌：BP3D 里 "muscle of face" 那 14 件其实是眼外肌，不是表情肌
  ['levator palpebrae superioris', '上睑提肌', 30, 'head', '眼外肌'],
  ['superior rectus', '上直肌', 40, 'head', '眼外肌'],
  ['inferior rectus', '下直肌', 40, 'head', '眼外肌'],
  ['medial rectus', '内直肌', 40, 'head', '眼外肌'],
  ['lateral rectus', '外直肌', 40, 'head', '眼外肌'],
  ['superior oblique', '上斜肌', 40, 'head', '眼外肌'],
  ['inferior oblique', '下斜肌', 40, 'head', '眼外肌'],

  // 咀嚼肌：BP3D 完全没有，全部靠程序化生成
  ['masseter', '咬肌', 30, 'head', '咀嚼肌'],
  ['temporalis', '颞肌', 30, 'head', '咀嚼肌'],
  ['lateral pterygoid', '翼外肌', 50, 'head', '咀嚼肌'],
  ['medial pterygoid', '翼内肌', 50, 'head', '咀嚼肌'],

  // 表情肌：BP3D 只有颈阔肌，其余全部程序化
  ['platysma', '颈阔肌', 30, 'neck', '表情肌'],
  ['occipitofrontalis', '枕额肌', 30, 'head', '表情肌'],
  ['orbicularis oculi', '眼轮匝肌', 30, 'head', '表情肌'],
  ['corrugator supercilii', '皱眉肌', 50, 'head', '表情肌'],
  ['procerus', '降眉间肌', 50, 'head', '表情肌'],
  ['nasalis', '鼻肌', 30, 'head', '表情肌'],
  ['levator labii superioris', '提上唇肌', 30, 'head', '表情肌'],
  ['levator labii superioris alaeque nasi', '提上唇鼻翼肌', 30, 'head', '表情肌'],
  ['zygomaticus major', '颧大肌', 30, 'head', '表情肌'],
  ['zygomaticus minor', '颧小肌', 40, 'head', '表情肌'],
  ['risorius', '笑肌', 30, 'head', '表情肌'],
  ['levator anguli oris', '提口角肌', 40, 'head', '表情肌'],
  ['depressor anguli oris', '降口角肌', 30, 'head', '表情肌'],
  ['depressor labii inferioris', '降下唇肌', 30, 'head', '表情肌'],
  ['mentalis', '颏肌', 40, 'head', '表情肌'],
  ['buccinator', '颊肌', 40, 'head', '表情肌'],
  ['orbicularis oris', '口轮匝肌', 30, 'head', '表情肌'],

  // 舌与腭
  ['genioglossus', '颏舌肌', 40, 'head', '舌肌'],
  ['hyoglossus', '舌骨舌肌', 40, 'head', '舌肌'],
  ['styloglossus', '茎突舌肌', 40, 'head', '舌肌'],
  ['palatoglossus', '腭舌肌', 40, 'head', '舌肌'],
  ['tensor veli palatini', '腭帆张肌', 50, 'head', '腭肌'],
  ['levator veli palatini', '腭帆提肌', 50, 'head', '腭肌'],

  // 咽与喉
  ['constrictor muscle of pharynx', '咽缩肌', 50, 'neck', '咽肌'],
  ['stylopharyngeus', '茎突咽肌', 50, 'neck', '咽肌'],
  ['salpingopharyngeus', '咽鼓管咽肌', 50, 'neck', '咽肌'],
  ['palatopharyngeus', '腭咽肌', 50, 'neck', '咽肌'],
  ['cricothyroid', '环甲肌', 40, 'neck', '喉肌'],
  ['thyro-arytenoid', '甲杓肌', 50, 'neck', '喉肌'],
  ['vocalis', '声带肌', 50, 'neck', '喉肌'],
  ['lateral crico-arytenoid', '环杓侧肌', 50, 'neck', '喉肌'],
  ['posterior crico-arytenoid', '环杓后肌', 50, 'neck', '喉肌'],
  ['oblique arytenoid', '杓斜肌', 50, 'neck', '喉肌'],
  ['transverse arytenoid', '杓横肌', 50, 'neck', '喉肌'],
  ['aryepiglotticus', '杓会厌肌', 50, 'neck', '喉肌', null, ['aryepiglottic']],

  // ═══ 颈部 ═══
  ['sternocleidomastoid', '胸锁乳突肌', 30, 'neck', '颈浅层'],
  ['digastric', '二腹肌', 30, 'neck', '舌骨上肌群'],
  ['mylohyoid', '下颌舌骨肌', 40, 'neck', '舌骨上肌群'],
  ['geniohyoid', '颏舌骨肌', 50, 'neck', '舌骨上肌群'],
  ['stylohyoid', '茎突舌骨肌', 40, 'neck', '舌骨上肌群'],
  ['sternohyoid', '胸骨舌骨肌', 30, 'neck', '舌骨下肌群'],
  ['sternothyroid', '胸骨甲状肌', 40, 'neck', '舌骨下肌群'],
  ['thyrohyoid', '甲状舌骨肌', 40, 'neck', '舌骨下肌群'],
  ['omohyoid', '肩胛舌骨肌', 30, 'neck', '舌骨下肌群'],
  ['scalenus anterior', '前斜角肌', 40, 'neck', '斜角肌群'],
  ['scalenus medius', '中斜角肌', 40, 'neck', '斜角肌群'],
  ['scalenus posterior', '后斜角肌', 50, 'neck', '斜角肌群'],
  ['longus capitis', '头长肌', 50, 'neck', '椎前肌群'],
  ['longus colli', '颈长肌', 50, 'neck', '椎前肌群'],
  ['rectus capitis anterior', '头前直肌', 50, 'neck', '椎前肌群'],
  ['rectus capitis lateralis', '头外侧直肌', 50, 'neck', '椎前肌群'],
  ['rectus capitis posterior major', '头后大直肌', 50, 'neck', '枕下肌群'],
  ['rectus capitis posterior minor', '头后小直肌', 50, 'neck', '枕下肌群'],
  ['obliquus capitis superior', '头上斜肌', 50, 'neck', '枕下肌群'],
  ['obliquus capitis inferior', '头下斜肌', 50, 'neck', '枕下肌群'],
  ['splenius capitis', '头夹肌', 40, 'neck', '夹肌群'],
  ['splenius cervicis', '颈夹肌', 40, 'neck', '夹肌群'],

  // ═══ 背部 ═══
  ['trapezius', '斜方肌', 30, 'back', '背浅层', 'muscle.trapezius'],
  ['latissimus dorsi', '背阔肌', 30, 'back', '背浅层', 'muscle.latissimus_dorsi'],
  ['rhomboid major', '大菱形肌', 40, 'back', '背浅层', 'muscle.rhomboid'],
  ['rhomboid minor', '小菱形肌', 50, 'back', '背浅层', 'muscle.rhomboid'],
  ['levator scapulae', '肩胛提肌', 40, 'back', '背浅层'],
  ['serratus posterior superior', '上后锯肌', 50, 'back', '后锯肌'],
  ['serratus posterior inferior', '下后锯肌', 50, 'back', '后锯肌'],
  // 竖脊肌 24 束，共用 muscle.erector_spinae 一个 id
  ['iliocostalis lumborum', '腰髂肋肌', 40, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['iliocostalis thoracis', '胸髂肋肌', 40, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['iliocostalis cervicis', '颈髂肋肌', 50, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['longissimus thoracis', '胸最长肌', 40, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['longissimus cervicis', '颈最长肌', 50, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['longissimus capitis', '头最长肌', 50, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['spinalis thoracis', '胸棘肌', 50, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['spinalis', '棘肌', 50, 'back', '竖脊肌', 'muscle.erector_spinae'],
  ['semispinalis thoracis', '胸半棘肌', 50, 'back', '横突棘肌', 'muscle.erector_spinae'],
  ['semispinalis cervicis', '颈半棘肌', 50, 'back', '横突棘肌', 'muscle.erector_spinae'],
  ['semispinalis capitis', '头半棘肌', 50, 'back', '横突棘肌', 'muscle.erector_spinae'],
  ['multifidus', '多裂肌', 50, 'back', '横突棘肌', 'muscle.multifidus'],
  ['cervical rotator', '颈回旋肌', 50, 'back', '横突棘肌', 'muscle.erector_spinae', ['rotator']],
  ['thoracic rotator', '胸回旋肌', 50, 'back', '横突棘肌', 'muscle.erector_spinae', ['rotator']],
  ['lumbar rotator', '腰回旋肌', 50, 'back', '横突棘肌', 'muscle.erector_spinae', ['rotator']],
  ['interspinalis', '棘间肌', 50, 'back', '棘间肌', 'muscle.erector_spinae'],
  ['interspinalis thoracis', '胸棘间肌', 50, 'back', '棘间肌', 'muscle.erector_spinae'],
  ['lumbar intertransversarius', '腰横突间肌', 50, 'back', '横突间肌', 'muscle.erector_spinae', ['intertransversarius']],
  ['medial lumbar intertransversarius', '腰内侧横突间肌', 50, 'back', '横突间肌', 'muscle.erector_spinae'],
  ['lateral lumbar intertransversarius', '腰外侧横突间肌', 50, 'back', '横突间肌', 'muscle.erector_spinae'],
  ['levatores costarum breves', '提肋短肌', 50, 'back', '提肋肌'],
  ['levatores costarum longi', '提肋长肌', 50, 'back', '提肋肌'],

  // ═══ 胸腹 ═══
  ['pectoralis major', '胸大肌', 30, 'chest', '胸上肢肌', 'muscle.pectoralis_major'],
  ['pectoralis minor', '胸小肌', 40, 'chest', '胸上肢肌'],
  ['subclavius', '锁骨下肌', 50, 'chest', '胸上肢肌'],
  ['serratus anterior', '前锯肌', 30, 'chest', '胸上肢肌', 'muscle.serratus_anterior'],
  ['external intercostal', '肋间外肌', 40, 'trunk', '肋间肌'],
  ['internal intercostal', '肋间内肌', 50, 'trunk', '肋间肌'],
  ['innermost intercostal', '肋间最内肌', 50, 'trunk', '肋间肌'],
  ['subcostalis', '肋下肌', 50, 'trunk', '肋间肌'],
  ['transversus thoracis', '胸横肌', 50, 'trunk', '胸壁深层'],
  ['diaphragm', '膈肌', 50, 'trunk', '呼吸肌', 'muscle.diaphragm'],
  ['rectus abdominis', '腹直肌', 30, 'trunk', '腹前外侧群', 'muscle.rectus_abdominis'],
  ['external oblique', '腹外斜肌', 30, 'trunk', '腹前外侧群', 'muscle.external_oblique'],
  ['internal oblique', '腹内斜肌', 40, 'trunk', '腹前外侧群', 'muscle.internal_oblique'],
  ['transversus abdominis', '腹横肌', 50, 'trunk', '腹前外侧群', 'muscle.transversus_abdominis'],
  ['quadratus lumborum', '腰方肌', 50, 'trunk', '腹后壁'],

  // ═══ 肩带与肩 ═══
  ['deltoid', '三角肌', 30, 'shoulder', '肩带肌', 'muscle.deltoid'],
  ['supraspinatus', '冈上肌', 40, 'shoulder', '肩袖', 'muscle.infraspinatus'],
  ['infraspinatus', '冈下肌', 40, 'shoulder', '肩袖', 'muscle.infraspinatus'],
  ['teres minor', '小圆肌', 50, 'shoulder', '肩袖'],
  ['subscapularis', '肩胛下肌', 50, 'shoulder', '肩袖', 'muscle.subscapularis'],
  ['teres major', '大圆肌', 40, 'shoulder', '肩胛下肌群', 'muscle.teres_major'],

  // ═══ 上臂 ═══
  ['biceps brachii', '肱二头肌', 30, 'arm', '臂前群', 'muscle.biceps_brachii'],
  ['brachialis', '肱肌', 40, 'arm', '臂前群', 'muscle.brachialis'],
  ['coracobrachialis', '喙肱肌', 40, 'arm', '臂前群', 'muscle.brachialis'],
  ['triceps brachii', '肱三头肌', 30, 'arm', '臂后群', 'muscle.triceps_brachii'],
  ['anconeus', '肘肌', 40, 'arm', '臂后群'],

  // ═══ 前臂 ═══
  ['brachioradialis', '肱桡肌', 30, 'forearm', '前臂前群·浅层'],
  ['pronator teres', '旋前圆肌', 30, 'forearm', '前臂前群·浅层'],
  ['flexor carpi radialis', '桡侧腕屈肌', 30, 'forearm', '前臂前群·浅层'],
  ['palmaris longus', '掌长肌', 30, 'forearm', '前臂前群·浅层'],
  ['flexor carpi ulnaris', '尺侧腕屈肌', 30, 'forearm', '前臂前群·浅层'],
  ['flexor digitorum superficialis', '指浅屈肌', 40, 'forearm', '前臂前群·浅层'],
  ['flexor digitorum profundus', '指深屈肌', 50, 'forearm', '前臂前群·深层'],
  ['flexor pollicis longus', '拇长屈肌', 50, 'forearm', '前臂前群·深层'],
  ['pronator quadratus', '旋前方肌', 50, 'forearm', '前臂前群·深层'],
  ['extensor carpi radialis longus', '桡侧腕长伸肌', 30, 'forearm', '前臂后群·浅层'],
  ['extensor carpi radialis brevis', '桡侧腕短伸肌', 30, 'forearm', '前臂后群·浅层'],
  ['extensor digitorum', '指伸肌', 30, 'forearm', '前臂后群·浅层'],
  ['extensor digiti minimi', '小指伸肌', 30, 'forearm', '前臂后群·浅层'],
  ['extensor carpi ulnaris', '尺侧腕伸肌', 30, 'forearm', '前臂后群·浅层'],
  ['supinator', '旋后肌', 50, 'forearm', '前臂后群·深层'],
  ['abductor pollicis longus', '拇长展肌', 40, 'forearm', '前臂后群·深层'],
  ['extensor pollicis longus', '拇长伸肌', 40, 'forearm', '前臂后群·深层'],
  ['extensor pollicis brevis', '拇短伸肌', 50, 'forearm', '前臂后群·深层'],
  ['extensor indicis', '示指伸肌', 50, 'forearm', '前臂后群·深层'],

  // ═══ 手 ═══
  ['abductor pollicis brevis', '拇短展肌', 30, 'hand', '鱼际'],
  ['flexor pollicis brevis', '拇短屈肌', 30, 'hand', '鱼际'],
  ['opponens pollicis', '拇对掌肌', 40, 'hand', '鱼际'],
  ['adductor pollicis', '拇收肌', 50, 'hand', '鱼际'],
  ['abductor digiti minimi of hand', '小指展肌', 30, 'hand', '小鱼际'],
  ['flexor digiti minimi brevis of hand', '小指短屈肌', 30, 'hand', '小鱼际'],
  ['opponens digiti minimi of hand', '小指对掌肌', 40, 'hand', '小鱼际'],
  ['lumbrical of hand', '手蚓状肌', 50, 'hand', '中肌群', null, ['lumbricals of hand', 'lumbrical']],
  ['dorsal interosseous of hand', '骨间背侧肌', 50, 'hand', '中肌群'],
  ['palmar interosseous of hand', '骨间掌侧肌', 50, 'hand', '中肌群'],

  // ═══ 髋臀 ═══
  ['gluteus maximus', '臀大肌', 30, 'hip', '臀肌群·浅层', 'muscle.gluteus_maximus'],
  ['gluteus medius', '臀中肌', 40, 'hip', '臀肌群·中层', 'muscle.gluteus_medius'],
  ['gluteus minimus', '臀小肌', 50, 'hip', '臀肌群·深层'],
  ['tensor fasciae latae', '阔筋膜张肌', 30, 'hip', '髋外侧群', 'muscle.tensor_fasciae_latae'],
  ['piriformis', '梨状肌', 50, 'hip', '髋短旋肌群'],
  ['obturator internus', '闭孔内肌', 50, 'hip', '髋短旋肌群'],
  ['obturator externus', '闭孔外肌', 50, 'hip', '髋短旋肌群'],
  ['gemellus superior', '上孖肌', 50, 'hip', '髋短旋肌群'],
  ['gemellus inferior', '下孖肌', 50, 'hip', '髋短旋肌群'],
  ['quadratus femoris', '股方肌', 50, 'hip', '髋短旋肌群'],
  ['psoas major', '腰大肌', 50, 'hip', '髂腰肌', 'muscle.iliopsoas'],
  ['iliacus', '髂肌', 50, 'hip', '髂腰肌', 'muscle.iliopsoas'],

  // ═══ 大腿 ═══
  ['sartorius', '缝匠肌', 30, 'thigh', '股前群'],
  ['rectus femoris', '股直肌', 30, 'thigh', '股四头肌', 'muscle.rectus_femoris'],
  ['vastus lateralis', '股外侧肌', 30, 'thigh', '股四头肌', 'muscle.vastus_lateralis'],
  ['vastus medialis', '股内侧肌', 30, 'thigh', '股四头肌', 'muscle.vastus_medialis'],
  ['vastus intermedius', '股中间肌', 50, 'thigh', '股四头肌', 'muscle.vastus_intermedius'],
  ['pectineus', '耻骨肌', 40, 'thigh', '股内侧群'],
  ['adductor longus', '长收肌', 40, 'thigh', '股内侧群'],
  ['adductor brevis', '短收肌', 50, 'thigh', '股内侧群'],
  ['adductor magnus', '大收肌', 40, 'thigh', '股内侧群', 'muscle.adductor_magnus'],
  ['adductor minimus', '小收肌', 50, 'thigh', '股内侧群'],
  ['gracilis', '股薄肌', 30, 'thigh', '股内侧群'],
  ['biceps femoris', '股二头肌', 30, 'thigh', '腘绳肌', 'muscle.hamstrings.biceps_femoris'],
  ['semitendinosus', '半腱肌', 30, 'thigh', '腘绳肌', 'muscle.hamstrings.semitendinosus'],
  ['semimembranosus', '半膜肌', 40, 'thigh', '腘绳肌', 'muscle.hamstrings.semimembranosus'],

  // ═══ 小腿 ═══
  ['tibialis anterior', '胫骨前肌', 30, 'leg', '小腿前群', 'muscle.tibialis_anterior'],
  ['extensor digitorum longus', '趾长伸肌', 30, 'leg', '小腿前群'],
  ['extensor hallucis longus', '拇长伸肌', 40, 'leg', '小腿前群'],
  ['fibularis tertius', '腓骨第三肌', 50, 'leg', '小腿前群'],
  ['fibularis longus', '腓骨长肌', 30, 'leg', '小腿外侧群'],
  ['fibularis brevis', '腓骨短肌', 40, 'leg', '小腿外侧群'],
  ['gastrocnemius', '腓肠肌', 30, 'leg', '小腿三头肌', 'muscle.gastrocnemius'],
  ['soleus', '比目鱼肌', 40, 'leg', '小腿三头肌', 'muscle.soleus'],
  ['plantaris', '跖肌', 40, 'leg', '小腿后群·浅层'],
  ['popliteus', '腘肌', 50, 'leg', '小腿后群·深层'],
  ['tibialis posterior', '胫骨后肌', 50, 'leg', '小腿后群·深层'],
  ['flexor digitorum longus', '趾长屈肌', 50, 'leg', '小腿后群·深层'],
  ['flexor hallucis longus', '拇长屈肌', 50, 'leg', '小腿后群·深层'],

  // ═══ 足 ═══
  ['abductor hallucis', '拇展肌', 30, 'foot', '足底内侧'],
  ['flexor digitorum brevis', '趾短屈肌', 30, 'foot', '足底内侧'],
  ['flexor hallucis brevis', '拇短屈肌', 40, 'foot', '足底内侧'],
  ['abductor digiti minimi of foot', '小趾展肌', 30, 'foot', '足底外侧'],
  ['flexor digiti minimi brevis of foot', '小趾短屈肌', 40, 'foot', '足底外侧'],
  ['adductor hallucis', '拇收肌', 50, 'foot', '足底中间'],
  ['flexor accessorius', '足底方肌', 50, 'foot', '足底中间', null, ['quadratus plantae']],
  ['opponens digiti minimi of foot', '小趾对掌肌（足）', 40, 'foot', '足底外侧'],
  ['lumbrical of foot', '足蚓状肌', 50, 'foot', '足底中间'],
  ['plantar interosseous of foot', '骨间足底侧肌', 50, 'foot', '足底中间'],
  ['dorsal interosseous of foot', '骨间背侧肌（足）', 50, 'foot', '足背'],
  ['extensor digitorum brevis', '趾短伸肌', 40, 'foot', '足背'],
  ['extensor hallucis brevis', '拇短伸肌', 40, 'foot', '足背'],

  // ═══ 盆底 ═══
  ['pubococcygeus', '耻尾肌', 50, 'pelvis', '盆底肌'],
  ['puborectalis', '耻骨直肠肌', 50, 'pelvis', '盆底肌'],
  ['superficial perineal muscle', '会阴浅层肌', 40, 'pelvis', '会阴肌'],
  ['uvular muscle', '悬雍垂肌', 50, 'head', '腭肌'],
  ['iliococcygeus', '髂尾肌', 50, 'pelvis', '盆底肌'],
  ['coccygeus', '尾骨肌', 50, 'pelvis', '盆底肌'],
];

// ─────────────────────────────────────────────────────────────────────────────
// 读映射表，建立 key → FJ 列表
// ─────────────────────────────────────────────────────────────────────────────
const raw = fs.readFileSync(SRC, 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
const rows = raw.map((l) => {
  const [fma, name, fj] = l.split('\t');
  return { fma, name, fj };
});

/** key → [{fj, name}] */
const byKey = new Map();
for (const r of rows) {
  const k = keyOf(r.name);
  if (!k) continue;
  if (!byKey.has(k)) byKey.set(k, []);
  byKey.get(k).push(r);
}

const snake = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

const entries = [];
const unmatched = [];

for (const [en, zh, layer, region, group, kb, extraAliases] of MUSCLES) {
  const keys = [keyOf(en)];
  for (const a of extraAliases || []) keys.push(keyOf(a));

  const fjSet = new Set();
  const seenNames = new Set();
  for (const k of keys) {
    const hits = byKey.get(k);
    if (!hits) continue;
    for (const h of hits) {
      fjSet.add(h.fj);
      seenNames.add(h.name);
    }
  }

  const id = kb || `muscle.${snake(en)}`;
  const entry = {
    id,
    en,
    zh,
    kind: 'muscle',
    layer,
    region,
    group,
    kb: kb || null,
    sub: null,
    aliases: (extraAliases || []).slice(),
    fj: [...fjSet].sort(),
  };
  if (!fjSet.size) {
    entry.proc = true; // 无网格 → 需要程序化生成
    unmatched.push({ en, zh, group });
  }
  entries.push(entry);
}

// ─────────────────────────────────────────────────────────────────────────────
// 报告
// ─────────────────────────────────────────────────────────────────────────────
const withMesh = entries.filter((e) => !e.proc);
const noMesh = entries.filter((e) => e.proc);
const totalFj = new Set(entries.flatMap((e) => e.fj)).size;

console.log(`肌肉类 ${entries.length}：有网格 ${withMesh.length}，需程序化 ${noMesh.length}`);
console.log(`覆盖 FJ 网格 ${totalFj} 个`);
const byGroup = new Map();
for (const e of entries) byGroup.set(e.group, (byGroup.get(e.group) || 0) + 1);
console.log(`肌群 ${byGroup.size} 个`);

if (noMesh.length) {
  console.log('\n── 无网格（待程序化生成）──');
  const g = new Map();
  for (const e of noMesh) {
    if (!g.has(e.group)) g.set(e.group, []);
    g.get(e.group).push(e.zh);
  }
  for (const [grp, list] of g) console.log(`  ${grp}(${list.length})：${list.join('、')}`);
}

// 别名与已有条目撞车检查（同 key 两个条目 → 后者永远匹配不到）
const keyOwner = new Map();
const clashes = [];
for (const e of entries) {
  const ks = [keyOf(e.en), ...(e.aliases || []).map(keyOf)];
  for (const k of ks) {
    if (keyOwner.has(k) && keyOwner.get(k).id !== e.id) {
      clashes.push(`${k} → ${keyOwner.get(k).zh} / ${e.zh}`);
    } else keyOwner.set(k, e);
  }
}
if (clashes.length) {
  console.log('\n⚠ 名字键冲突（前者会胜出，后者匹配不到）：');
  for (const c of [...new Set(clashes)]) console.log('  ' + c);
}

if (REPORT_ONLY) process.exit(0);

// ─────────────────────────────────────────────────────────────────────────────
// 写文件
// ─────────────────────────────────────────────────────────────────────────────
const out = {
  version: 1,
  updated: new Date().toISOString().slice(0, 19).replace('T', ' '),
  source: 'BodyParts3D 4.0 isa_BP3D_4.0_obj_99 / isa_element_parts.txt',
  note:
    '结构分类器的显式映射表。fj 为 BodyParts3D 的 FJ 网格 id，proc:true 表示该肌在源数据里没有网格、需程序化生成。' +
    'layer 与 product/data/muscles.json 的 layers 对齐：30 浅层 / 40 中层 / 50 深层。',
  layers: { skin: 0, hypodermis: 10, fascia: 20, muscle_superficial: 30, muscle_mid: 40, muscle_deep: 50, organ: 55, bone: 60, nerve: 70 },
  entries,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n', 'utf8');
console.log(`\n已写出 ${OUT}（${(fs.statSync(OUT).size / 1024).toFixed(1)} KB）`);
