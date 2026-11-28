// 三维解剖视图：分层剖开 + 半透明幽灵 + 拾取 + 三正交切面
// 渲染策略（针对 GTX 960M / 2GB 显存）：
//   1) 全库合并为 **一个** BufferGeometry，仅 2 个 draw call（实体 + 幽灵）
//   2) 颜色/分层全部走顶点属性，切换层次只更新一条 Uint8 属性，不重建几何
//   3) 自定义 ShaderMaterial 取代 MeshStandardMaterial，省掉 PBR 开销与 shader 变体
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SYSTEM_COLOR, DEFAULT_SYSTEMS } from './systems.js';

// 标签与人体轮廓之间留的空隙（CSS px）
const LABEL_GAP = 14;

const ROLE_COLOR = {
  prime: 0xe23c30,
  synergist: 0xe89a3c,
  antagonist: 0x2f7fd0,
  // fixator 故意不配色：固定肌在解剖上是「稳定用」，不该和发力肌群抢视线。
  // 之前给它一档冷灰 #7f8792，屏幕上是深灰近黑，被当成了「黑色高亮」。
  neutral: 0xc98f86,
};

/**
 * 实景识别态下「没命中角色」的肌肉要「让位」这件事，已经改成靠**轮廓光**
 * 把命中角色的肌群提出来，而不是把其余 150 多块肌肉压成黑色 ——
 * 那个做法在深色肌肉上几乎等于涂黑，用户会以为模型坏了。
 */
export const KIND_COLOR = {
  muscle: 0xc98f86,
  bone: 0xe9e3d5,
  // 皮肤壳自己的逐顶点色才是显示色，这里只是「显示」面板里那个色点
  skin: 0xf2ddcf,
  // 骨的象牙白 0xe9e3d5 与原来的米色 0xd8cfc0 明度只差 4%、色相同族，
  // 屏幕上根本分不出哪块是筋膜韧带。换成低饱和青绿：色相与骨拉开一个象限，
  // 又不抢血管（深红）与神经（金黄）的辨识度，也是解剖图谱给筋膜/腱膜的传统色系。
  fascia: 0x8fc0b8,
  vessel: 0xb03a3a,
  nerve: 0xd9b83a,
  organ: 0xb08b8b,
};

/** 骨骼 uniform 数组容量。骨架只有 19 根，留一点余量 */
const BONE_SLOTS = 20;

/** 腱的颜色：比肌腹 0xc98f86 亮一档、偏黄，和骨 0xe9e3d5 也分得开 */
const TENDON_COLOR = 0xe0d6bf;

/**
 * 结构在某个顶点处的颜色（0..1 三分量）。load() 与 setRoles() 共用一份逻辑，
 * 否则改了配色方案只有一半生效。
 *
 * @param pt       parts 里的一条结构
 * @param roleById 角色映射（可空）
 * @param v        该结构内的顶点序号（肌腱按位置渐变时用）
 */
function partColor(pt, roleById, v = 0) {
  // 系统色优先：同一 kind='fascia' 下，韧带/肌腱/筋膜是三种颜色，
  // 用 kind 取色会把它们涂成一样。没有 system 的老数据回落到 KIND_COLOR。
  let base = (pt.tint != null ? pt.tint : null)
    ?? ((pt.system && SYSTEM_COLOR[pt.system]) || KIND_COLOR[pt.kind] || KIND_COLOR.muscle);
  const role = pt.muscle && roleById ? roleById.get(pt.muscle) : null;
  if (role && ROLE_COLOR[role]) {
    base = ROLE_COLOR[role];
  } else {
    // 头部那层「筋膜」其实是眶筋膜与鼻软骨。统一按筋膜青绿上色会在脸上留两块发青
    // 的斑（截图里眼睛位置那两团），改成软骨的米白。
    // 鼻侧/鼻翼/鼻中隔软骨的 region 是 'other'，光判 region 判不中，所以连名字一起看。
    if (pt.kind === 'fascia' && (pt.region === 'head' || /软骨|cartilage/i.test(`${pt.zh || ''} ${pt.name_en || ''}`))) {
      base = 0xe2dcce;
    }
    // 肌腱：两端 16% 收到 42% 截面，颜色同步过渡到腱色，否则细了但还是肉色，
    // 看起来像「被人捏细的肌肉」而不是腱。
    if (pt.td && v >= 0) {
      const ring = pt.ring || 16;
      const seg = pt.seg || 2;
      let t;
      if (pt.shape === 'ring') t = 0;
      else if (v >= seg * ring) t = v === seg * ring ? 0 : 1;
      else t = Math.floor(v / ring) / Math.max(1, seg - 1);
      const span = pt.td[0];
      const sc = pt.td[1];
      const sm = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
      const f = sc + (1 - sc) * Math.min(sm(t / span), sm((1 - t) / span));
      const k = Math.min(1, Math.max(0, (1 - f) / (1 - sc))); // 0=肌腹 1=腱
      if (k > 0.001) {
        const tr = ((TENDON_COLOR >> 16) & 255) / 255;
        const tg = ((TENDON_COLOR >> 8) & 255) / 255;
        const tb = (TENDON_COLOR & 255) / 255;
        const br = ((base >> 16) & 255) / 255;
        const bg = ((base >> 8) & 255) / 255;
        const bb2 = (base & 255) / 255;
        return [br + (tr - br) * k, bg + (tg - bg) * k, bb2 + (tb - bb2) * k];
      }
    }
  }
  return [((base >> 16) & 255) / 255, ((base >> 8) & 255) / 255, (base & 255) / 255];
}

// GLSL ES 3.0：uniform mat4 数组必须能动态索引（骨骼编号是运行时的），
// 而 GLSL ES 1.0 只允许常量索引，所以这里用 GLSL3 + in/out 语法。
const VERT = `
in vec3 aColor;
in float aGhost;
in float aHide;
in float aHi;
in vec2 aBoneIdx;
in vec2 aBoneW;

uniform mat4 uBones[${BONE_SLOTS}];
uniform float uSkinOn;
uniform float uGhostMode;

out vec3 vN;
out vec3 vNW;
out vec3 vC;
out float vG;
out float vH;
out float vHi;
out vec3 vWorld;

void main() {
  vC = aColor;
  vG = aGhost;
  vH = aHide;
  vHi = aHi;

  vec4 localPos = vec4(position, 1.0);
  vec3 localNrm = normal;

  if (uSkinOn > 0.5) {
    int i0 = int(aBoneIdx.x);
    int i1 = int(aBoneIdx.y);
    // 两骨线性混合（LBS）。权重 0..1，二者之和为 1
    mat4 m = uBones[i0] * aBoneW.x + uBones[i1] * aBoneW.y;
    localPos = m * localPos;
    // 骨的矩阵含沿轴伸缩 L(k)，此时 mat3(m) 不是法线矩阵（会把法线的轴向分量乘 k）。
    // 就地取逆转置才是对的；k=1 时退化为 mat3(m)，与旧行为完全一致。
    // 不用额外的 uniform mat3 数组：那会让首帧着色器编译更慢，正好和启动卡顿冲突。
    localNrm = transpose(inverse(mat3(m))) * localNrm;
  }

  vN = normalize(normalMatrix * localNrm);
  // 世界空间法线：片元里算光用的是世界空间的 V/L1/L2，必须同空间才有意义
  vNW = normalize(mat3(modelMatrix) * localNrm);
  vec4 wp = modelMatrix * localPos;
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;

  // 幽灵/隐藏判定必须放在顶点阶段，不能只靠片元的 discard：
  // 实体与幽灵共用同一份 113 万面几何，两套材质各画一遍，非本 pass 的三角形
  // 在片元阶段才 discard，等于让全屏片元着色器白跑一遍（discard 还会关掉
  // 早期深度剔除）。这里把不该画的三角形塌成零面积，光栅化阶段就不产生片元。
  // 结构在索引缓冲里是连续区间，三角形不会跨结构，所以不会出现半塌的斜片。
  float hide = aHide;
  float keep;
  if (uGhostMode < 0.5) keep = (hide > 0.5 || aGhost > 0.5) ? 0.0 : 1.0;
  else keep = (hide > 0.5 || aGhost < 0.5) ? 0.0 : 1.0;
  if (keep < 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}
`;

const FRAG = `
uniform float uOpacity;
uniform float uGhostMode;
uniform vec3 uLightA;
uniform vec3 uLightB;
uniform float uCutEnabled;
uniform vec4 uCutPlane;
in vec3 vN;
in vec3 vNW;
in vec3 vC;
in float vG;
in float vH;
in float vHi;
in vec3 vWorld;
out vec4 fragColor;
void main() {
  if (vH > 0.5) discard;
  if (uGhostMode < 0.5 && vG > 0.5) discard;
  if (uGhostMode > 0.5 && vG < 0.5) discard;
  if (uCutEnabled > 0.5 && dot(vWorld, uCutPlane.xyz) + uCutPlane.w > 0.0) discard;
  // 用法线必须取**世界空间**：下面的 V/L1/L2 都是世界向量。
  // 旧版这里是 normalMatrix 变换后的视空间法线，正面机位视图旋转≈单位矩阵
  // 所以看不出来；切到背面（绕 Y 转 180°）后视空间法线的 z 取反，
  // dot(n,V) 恒为 -1 → 菲涅尔恒等于 1 → 高亮叠加把整块肌肉钳成纯白。
  vec3 n = normalize(vNW);
  if (!gl_FrontFacing) n = -n;
  if (!gl_FrontFacing && uOpacity < 0.9) discard; // 幽灵只画正面，避免自遮挡叠色

  // 背面压暗：薄片（颈部肌、筋膜、面肌）是 DoubleSide 的，正反面法线翻正后
  // 一样亮，叠在一起就成了一片「碎纸」。给背面留 0.62 的亮度差，
  // 层与层的搭接关系立刻读得出来。
  float backK = gl_FrontFacing ? 1.0 : 0.62;

  // 光照改成「视空间」：主光始终从相机左上方来，补光从右下方来。
  // 之前两盏平行光固定在世界坐标里，转到背面就只剩环境光 —— 同一块肌肉
  // 正面看是亮的、背面看是暗的，用户说的「前后颜色/光线不一致」就是这个。
  vec3 V = normalize(cameraPosition - vWorld);
  // 源数据里有 9 件肌肉（腹直肌、多裂肌、腰方肌、腹内/横肌）整体绕序反向：
  // 它们 gl_FrontFacing 恒为真、法线不会被上面那行翻回来，dot(n,V) 恒 ≈ -1 ——
  // 任何视图下只要被选中就整块发白。这里用符号兜底，与绕序无关。
  // （必须放在 V 之后：GLSL 顺序执行，前面那行拿不到未声明的 V。）
  if (dot(n, V) < 0.0) n = -n;
  vec3 upW = vec3(0.0, 1.0, 0.0);
  vec3 Rv = normalize(cross(upW, V));       // 视空间右
  vec3 Uv = normalize(cross(V, Rv));        // 视空间上
  // 注意方向：L 是「指向光源」的向量，所以要 +V（朝相机），
  // 写成 -V 会把主光打到背面，整个人都是暗的。
  vec3 L1 = normalize(V * 0.72 + Uv * 0.52 + Rv * 0.42);    // 主光：相机左上
  vec3 L2 = normalize(V * 0.30 - Uv * 0.62 - Rv * 0.55);    // 补光：相机右下

  float d1 = dot(n, L1);
  float d2 = dot(n, L2);
  // 半兰伯特包一层：背光面不会掉成死黑，肌肉束之间仍靠 d1 的差值读出起伏
  float key = d1 * 0.5 + 0.5;
  float fill = max(d2, 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 c = vC * (0.34 + 0.62 * key * key + 0.20 * fill + 0.10 * hemi) * backK;

  // 菲涅尔只留一点点：原来 0.30 会在每块肌肉边缘糊一圈白，看着像「塑料」
  float fres = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0);
  c += vec3(1.0, 0.97, 0.93) * fres * 0.10;

  // 发力/选中：提亮**自身颜色**，不再往白里加。
  // aHi：prime 1.0 / 协同 0.55 / 拮抗 0.35 / 点击选中 1.6
  // 旧版是 c += vec3(1.0,0.86,0.62)*…，叠加量与本底色无关，亮部直接被推到 1 以上
  // 再被 clamp 成纯白 —— 这就是「背面高亮发白、看不见形状」的另一半原因。
  if (vHi > 0.01) {
    float k = min(vHi, 1.6);
    c = mix(c, c * 1.12 + vec3(0.06, 0.022, 0.01), min(0.45, 0.30 * k));
    c += c * fres * 0.45 * k;                     // ← 乘 c：只放大已有色，不会跳白
    if (vHi > 1.3) c += c * fres * fres * 0.55;   // 选中再加一档，仍按自身色
  }

  // 软上限：0.86 以上逐段压缩，任何光照/高亮组合都不会爆白
  c = c / (1.0 + max(c - 0.86, 0.0) * 2.5);
  // 轻微伽马，抵消线性空间下的灰蒙感
  c = pow(clamp(c, 0.0, 1.0), vec3(0.88));
  fragColor = vec4(c, uOpacity);
}
`;

export class Viewer {
  constructor(canvas, overlayEl) {
    this.canvas = canvas;
    this.overlay = overlayEl;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setClearColor(0xece7dd, 1);
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
    this.camera.position.set(0, 0.05, 3.4);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 0, 0);
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 8;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };

    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.layerMax = 70;
    this.layerThreshold = 70;
    // peelOutward=true 由外而内（保留浅层，剥掉深层）；false 由内而外（保留深层，剥掉浅层）
    this.peelOutward = true;
    // 每层独立显示开关。null 表示不启用逐层开关，退回纯阈值模式。
    this.layerVisible = null;
    // 15 个系统：默认只开骨骼/肌肉/器官/神经（见 systems.js）
    this.systems = { ...DEFAULT_SYSTEMS };
    this.sex = 'male';   // 'male' | 'female'：生殖器官按性别二选一
    this.region = 'all';
    this.isolatedPart = null;
    this.roleById = new Map();
    this.selectedPart = null;

    this.labels = [];
    this.labelSpec = [];
    this.labelEls = new Map();
    this._v1 = new THREE.Vector3();   // 标签投影复用，避免每帧产生垃圾
    this._domBone = new Map();        // 结构 → 主导骨索引（蒙皮时标签跟随用）

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this._resize = this._resize.bind(this);
    window.addEventListener('resize', this._resize);
    // 只监听 window.resize 会漏掉「布局自身变化」：切到实景模式时 #stage 变成两列，
    // canvas 宽度腰斩但绘制缓冲不变，模型被横向压扁。ResizeObserver 覆盖这种情况。
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(this._resize);
      this._ro.observe(canvas.parentElement || canvas);
    }
    this._animate = this._animate.bind(this);
    this.renderer.setAnimationLoop(this._animate);
    this._resize();
  }

  /**
   * 预编译着色器并把首帧渲染完。
   * 这一步是「第一次打开卡很久、关掉重开秒开」的全部原因：着色器首次编译
   * 加上 25MB 几何首次上传到显存发生在遮罩消失后的第一帧，用户看到的是整屏卡死；
   * 编译结果被驱动缓存在 %APPDATA%\...\ShaderCache，所以第二次启动就没有了。
   * 显式前置到加载阶段，并在遮罩里告知耗时。
   */
  async compile() {
    const t0 = performance.now();
    if (this.renderer.compileAsync) {
      await this.renderer.compileAsync(this.scene, this.camera);
    } else {
      this.renderer.compile(this.scene, this.camera);
    }
    const tCompile = performance.now() - t0;
    // 再渲染一帧，把缓冲/纹理的首次上传也算进加载阶段
    this.renderer.render(this.scene, this.camera);
    return { compileMs: Math.round(tCompile), uploadMs: Math.round(performance.now() - t0 - tCompile) };
  }

  // ---------- 资源装载 ----------
  load(atlas) {
    this.atlas = atlas;
    const { pos, nrm, idx, parts, facePart } = atlas;
    this.facePart = facePart;

    const vertexCount = pos.length / 3;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));

    // 顶点颜色（每个结构一段连续区间，改色只动这一段）
    const color = new Float32Array(vertexCount * 3);
    const ghost = new Uint8Array(vertexCount);
    const hide = new Uint8Array(vertexCount);
    // 高亮强度（0=不亮 / 0.35 拮抗 / 0.55 协同 / 1.0 原动 / 1.6 选中白边）
    const hi = new Float32Array(vertexCount);
    const partOfVertex = new Uint32Array(vertexCount);
    for (let p = 0; p < parts.length; p++) {
      const pt = parts[p];
      const v0 = pt.vOffset;
      const vn = pt.vCount;
      for (let v = 0; v < vn; v++) {
        const o = (v0 + v) * 3;
        const c = partColor(pt, null, v);
        color[o] = c[0]; color[o + 1] = c[1]; color[o + 2] = c[2];
        partOfVertex[v0 + v] = p;
      }
    }
    geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    geo.setAttribute('aGhost', new THREE.BufferAttribute(ghost, 1, false));
    geo.setAttribute('aHide', new THREE.BufferAttribute(hide, 1, false));
    geo.setAttribute('aHi', new THREE.BufferAttribute(hi, 1));
    this.colorAttr = geo.attributes.aColor;
    this.ghostAttr = geo.attributes.aGhost;
    this.hideAttr = geo.attributes.aHide;
    this.hiAttr = geo.attributes.aHi;
    this.partOfVertex = partOfVertex;

    // ---- 蒙皮属性（可选）----
    // skin.bin 每顶点 4 字节：[骨索引0, 骨索引1, 权重0, 权重1]
    // 权重归一化到 0..1 交给着色器；没有蒙皮数据时不挂这两条属性，
    // 着色器里 uSkinOn 恒为 0，行为与改造前完全一致。
    if (atlas.skin) {
      const bn = atlas.skin.length / 4;
      const bi = new Float32Array(bn * 2);
      const bw = new Float32Array(bn * 2);
      for (let v = 0; v < bn; v++) {
        bi[v * 2] = atlas.skin[v * 4];
        bi[v * 2 + 1] = atlas.skin[v * 4 + 1];
        bw[v * 2] = atlas.skin[v * 4 + 2] / 255;
        bw[v * 2 + 1] = atlas.skin[v * 4 + 3] / 255;
      }
      geo.setAttribute('aBoneIdx', new THREE.BufferAttribute(bi, 2, false));
      geo.setAttribute('aBoneW', new THREE.BufferAttribute(bw, 2, false));
      this.skinReady = true;
    } else {
      this.skinReady = false;
    }

    const common = {
      // 保持双面：源资产里相当一部分肌肉绕序不统一，改成 FrontSide 会
      // 直接把这些面剔掉（手臂出现空洞），比 z-fighting 更糟。
      side: THREE.DoubleSide,
      glslVersion: THREE.GLSL3,
    };
    const cutUniforms = () => ({
      uCutEnabled: { value: 0 },
      uCutPlane: { value: new THREE.Vector4(0, 0, -1, 0) },
    });
    // 骨骼矩阵在「实体」与「幽灵」两套材质之间共享同一份引用，每帧只更新一次
    this.boneUniform = {
      uBones: { value: Array.from({ length: BONE_SLOTS }, () => new THREE.Matrix4()) },
      uSkinOn: { value: 0 },
    };
    this.matSolid = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uOpacity: { value: 1.0 },
        uGhostMode: { value: 0.0 },
        uLightA: { value: new THREE.Vector3(0.35, 0.75, 0.55) },
        uLightB: { value: new THREE.Vector3(-0.5, 0.15, -0.4) },
        ...cutUniforms(),
        ...this.boneUniform,
      },
      ...common,
    });
    this.matGhost = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uOpacity: { value: 0.13 },
        uGhostMode: { value: 1.0 },
        uLightA: { value: new THREE.Vector3(0.35, 0.75, 0.55) },
        uLightB: { value: new THREE.Vector3(-0.5, 0.15, -0.4) },
        ...cutUniforms(),
        ...this.boneUniform,
      },
      ...common,
      transparent: true,
      depthWrite: false,
    });

    this.meshSolid = new THREE.Mesh(geo, this.matSolid);
    this.meshGhost = new THREE.Mesh(geo, this.matGhost);
    this.meshSolid.renderOrder = 1;
    this.meshGhost.renderOrder = 0;
    this.group.add(this.meshGhost, this.meshSolid);

    // 归一化：缩放至 1.75 单位高、居中
    const box = new THREE.Box3().setFromBufferAttribute(geo.attributes.position);
    const size = new THREE.Vector3();
    box.getSize(size);
    const height = size.y || 1;
    const s = 1.75 / height;
    const center = new THREE.Vector3();
    box.getCenter(center);
    this.group.scale.setScalar(s);
    this.group.position.set(-center.x * s, -center.y * s, -center.z * s);
    this.modelHeight = 1.75;

    this.applyFilter();
    this.fitView();
    return { parts: parts.length, tris: idx.length / 3, verts: vertexCount };
  }

  /**
   * 头部皮肤壳（独立资产）。由 tools/build-skin-shell.mjs 生成，与 atlas.json 解耦。
   * 三段几何 + 逐顶点颜色（皮肤 / 眼白 / 虹膜 / 瞳孔），全部刚性绑 head 骨。
   *
   * 两套材质（实体 / 玻璃）而不是改 transparent 后 needsUpdate：
   * 后者每次拖滑块都会触发一次着色器重编译，拖起来一顿一顿的。
   */
  loadShell(shell) {
    if (!shell) return null;
    const vn = shell.pos.length / 3;
    // 只取「皮肤」那一段索引：文件里后面还跟着旧版的眼球与耳廓（一对悬在头外的
    // 圆环耳朵）。眼球/耳廓统一由 head-organs 提供，这里截断，免得两副耳朵打架。
    const skinIc = shell.meta?.skinIndexCount && shell.meta.skinIndexCount <= shell.idx.length
      ? shell.meta.skinIndexCount
      : shell.idx.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(shell.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(shell.nrm, 3));
    geo.setIndex(new THREE.BufferAttribute(shell.idx.subarray(0, skinIc), 1));

    const color = new Float32Array(vn * 3);
    for (let i = 0; i < vn; i++) {
      if (shell.rgb) {
        color[i * 3] = shell.rgb[i * 3] / 255;
        color[i * 3 + 1] = shell.rgb[i * 3 + 1] / 255;
        color[i * 3 + 2] = shell.rgb[i * 3 + 2] / 255;
      } else {
        color[i * 3] = 0.95; color[i * 3 + 1] = 0.87; color[i * 3 + 2] = 0.81;
      }
    }
    geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    geo.setAttribute('aGhost', new THREE.BufferAttribute(new Uint8Array(vn), 1, false));
    geo.setAttribute('aHide', new THREE.BufferAttribute(new Uint8Array(vn), 1, false));
    geo.setAttribute('aHi', new THREE.BufferAttribute(new Float32Array(vn), 1));

    // 刚性绑 head（skeleton.json 里 index 4）
    const bi = new Float32Array(vn * 2);
    const bw = new Float32Array(vn * 2);
    for (let v = 0; v < vn; v++) {
      bi[v * 2] = 4; bi[v * 2 + 1] = 4;
      bw[v * 2] = 1; bw[v * 2 + 1] = 0;
    }
    geo.setAttribute('aBoneIdx', new THREE.BufferAttribute(bi, 2, false));
    geo.setAttribute('aBoneW', new THREE.BufferAttribute(bw, 2, false));

    const uniforms = (op) => ({
      uOpacity: { value: op },
      uGhostMode: { value: 0.0 },
      uLightA: { value: new THREE.Vector3(0.35, 0.75, 0.55) },
      uLightB: { value: new THREE.Vector3(-0.5, 0.15, -0.4) },
      // 剖切 uniform 必须逐个列：之前这里调了个 cutUniforms()，而那个函数
      // 早就在删皮肤时一起删掉了 → loadShell 抛 ReferenceError，
      // 被 boot 的 try/catch 吞掉，表现为「皮肤勾了没反应」。
      uCutEnabled: { value: 0 },
      uCutPlane: { value: new THREE.Vector4(0, 0, -1, 0) },
      ...this.boneUniform,
    });
    // common 是 load() 里的局部常量，这里不能引用 —— 必须自己写全
    const shellCommon = { side: THREE.DoubleSide, glslVersion: THREE.GLSL3 };
    this.matShellSolid = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: uniforms(1.0), ...shellCommon,
    });
    this.matShellGlass = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: uniforms(0.45), ...shellCommon,
      transparent: true, depthWrite: false,
    });

    this.meshShell = new THREE.Mesh(geo, this.matShellSolid);
    this.meshShell.renderOrder = 2;
    this.group.add(this.meshShell);
    this.shellReady = true;
    this.shellShown = true;
    this.shellOpacity = 1;
    this._applyShell();
    return { tris: skinIc / 3 };
  }

  _applyShell() {
    if (!this.meshShell) return;
    const op = this.shellOpacity ?? 1;
    const vis = this.shellShown !== false && op > 0.001;
    this.meshShell.visible = vis;
    if (op >= 0.99) {
      this.meshShell.material = this.matShellSolid;
      this.matShellSolid.uniforms.uOpacity.value = 1.0;
      this.meshShell.renderOrder = 2;
    } else {
      this.meshShell.material = this.matShellGlass;
      this.matShellGlass.uniforms.uOpacity.value = op;
      this.meshShell.renderOrder = 3;
    }
    // 皮肤壳盖住时，皮下的面肌/软骨要收起来：
    // 它们离骨只有 2~3mm，比皮肤薄的地方会顶穿，看起来是一脸迷彩。
    // 眼球/耳廓（meshOrgan）保持可见 —— 皮肤上的眼裂要露出眼球，耳朵要穿出皮肤。
    if (this._shellHide !== vis) {
      this._shellHide = vis;
      this.applyFilter();
    }
  }

  setShellVisible(on) {
    this.shellShown = !!on;
    this._applyShell();
  }

  setShellOpacity(v) {
    this.shellOpacity = Math.max(0, Math.min(1, v));
    this._applyShell();
  }

  /**
   * 头部器官（眼球 + 耳廓）：逐顶点配色的独立网格，全部刚性绑 head 骨。
   * 复用主网格的 VERT/FRAG 着色器与 boneUniform（共享同一份 uBones），
   * 这样实景模式下眼球/耳廓跟着头一起摆；颜色是文件里的白/虹膜/瞳孔，不参与 role 着色。
   */
  loadHeadOrgans(organs) {
    if (!organs) return null;
    const vn = organs.pos.length / 3;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(organs.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(organs.nrm, 3));
    geo.setIndex(new THREE.BufferAttribute(organs.idx, 1));

    const color = new Float32Array(vn * 3);
    for (let i = 0; i < vn * 3; i++) color[i] = organs.rgb[i] / 255;
    geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    geo.setAttribute('aGhost', new THREE.BufferAttribute(new Uint8Array(vn), 1, false));
    geo.setAttribute('aHide', new THREE.BufferAttribute(new Uint8Array(vn), 1, false));
    // 共用主着色器就必须给全属性，否则 aHi 未绑定（Three 会告警，值不确定）
    geo.setAttribute('aHi', new THREE.BufferAttribute(new Float32Array(vn), 1));

    // 刚性绑 head 骨（index 4）
    const bi = new Float32Array(vn * 2);
    const bw = new Float32Array(vn * 2);
    for (let v = 0; v < vn; v++) {
      bi[v * 2] = 4; bi[v * 2 + 1] = 4;
      bw[v * 2] = 1; bw[v * 2 + 1] = 0;
    }
    geo.setAttribute('aBoneIdx', new THREE.BufferAttribute(bi, 2, false));
    geo.setAttribute('aBoneW', new THREE.BufferAttribute(bw, 2, false));

    this.matOrgan = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uOpacity: { value: 1.0 },
        uGhostMode: { value: 0.0 },
        uLightA: { value: new THREE.Vector3(0.35, 0.75, 0.55) },
        uLightB: { value: new THREE.Vector3(-0.5, 0.15, -0.4) },
        uCutEnabled: { value: 0 },
        uCutPlane: { value: new THREE.Vector4(0, 0, -1, 0) },
        ...this.boneUniform,
      },
      side: THREE.DoubleSide,
      glslVersion: THREE.GLSL3,
    });
    this.meshOrgan = new THREE.Mesh(geo, this.matOrgan);
    this.meshOrgan.renderOrder = 1;
    this.group.add(this.meshOrgan);
    return { tris: organs.idx.length / 3 };
  }

  // ---------- 筛选 ----------
  setLayer(threshold) {
    this.layerThreshold = threshold;
    this.applyFilter();
  }

  /** 剖开方向：true=由外而内（默认），false=由内而外 */
  setPeelDirection(outward) {
    this.peelOutward = !!outward;
    this.applyFilter();
  }

  /** 逐层显示开关：{0:true, 20:false, ...}，缺省的层按可见处理 */
  setLayerVisible(map) {
    this.layerVisible = map || null;
    this.applyFilter();
  }

  setSystems(next) {
    this.systems = { ...this.systems, ...next };
    this.applyFilter();
  }

  /** 性别切换：只影响带 sex 字段的结构（生殖系统） */
  setSex(sex) {
    this.sex = sex === 'female' ? 'female' : 'male';
    this.applyFilter();
  }

  setRegion(region) {
    this.region = region;
    this.applyFilter();
  }

  setIsolate(partIndex) {
    this.isolatedPart = partIndex;
    this.applyFilter();
  }

  /**
   * 角色着色：map<muscleId, 'prime'|'synergist'|'antagonist'|'fixator'>
   * selectedId 是当前点选/搜索选中的肌肉，单独给一档更强的白边。
   */
  setRoles(roleById, selectedId = null) {
    this.roleById = roleById || new Map();
    const color = this.colorAttr.array;
    const hiArr = this.hiAttr.array;
    const HI = { prime: 1.0, synergist: 0.55, antagonist: 0.35 };
    const parts = this.atlas.parts;
    for (let p = 0; p < parts.length; p++) {
      const pt = parts[p];
      const v0 = pt.vOffset;
      const role = pt.muscle ? this.roleById.get(pt.muscle) : null;
      let hv = role ? (HI[role] || 0) : 0;
      if (selectedId && pt.muscle === selectedId) hv = 1.6;
      for (let v = 0; v < pt.vCount; v++) {
        const o = (v0 + v) * 3;
        const c = partColor(pt, this.roleById, v);
        color[o] = c[0]; color[o + 1] = c[1]; color[o + 2] = c[2];
        hiArr[v0 + v] = hv;
      }
    }
    this.colorAttr.needsUpdate = true;
    this.hiAttr.needsUpdate = true;
  }

  applyFilter() {
    if (!this.atlas) return;
    const parts = this.atlas.parts;
    const ghost = this.ghostAttr.array;
    const hide = this.hideAttr.array;
    let hasGhost = 0;
    // 结构在构建期就带了 system 字段（骨骼/肌肉/器官/神经/血管/筋膜/韧带/肌腱/
    // 软骨/牙齿/内分泌/生殖…），这里不再做 kind → 系统的推断：
    // 以前 fascia 与 nerve 都落进 organ，开关拨了没反应。

    for (let p = 0; p < parts.length; p++) {
      const pt = parts[p];
      let isGhost = false;
      let isHidden = false;

      // 1) 系统开关关闭 → 完全隐藏
      const sys = pt.system || 'organ';
      if (!this.systems[sys]) isHidden = true;
      // 1a) 性别不符的生殖器官隐藏（男女各一套，切换即换）
      if (!isHidden && pt.sex && pt.sex !== this.sex) isHidden = true;
      // 1b) 头部皮肤壳打开 → 皮下的面肌/软骨收起来。
      //     它们离骨只有 2~3mm，皮肤薄的地方（额、鼻、眶周）一定会顶穿，
      //     不收起就是一脸迷彩状的 z-fighting。
      const inHead = pt.region === 'head' || (pt.centroid && pt.centroid[1] > 1440);
      if (!isHidden && this._shellHide && pt.kind !== 'bone'
        && (inHead || /软骨|cartilage/i.test(`${pt.zh || ''} ${pt.name_en || ''}`))) {
        isHidden = true;
      }
      // 2) 层次：逐层开关优先，其次按阈值剖开（保留被剥掉部分的幽灵，维持方位感）
      //    两条路径叠加：关掉的层变幽灵，被剖开的部分也变幽灵
      if (!isHidden) {
        if (this.layerVisible && this.layerVisible[pt.layer] === false) isGhost = true;
        else if (this.peelOutward) {
          if (pt.layer > this.layerThreshold) isGhost = true;
        } else if (pt.layer < this.layerThreshold) {
          // 由内而外：从浅往深剥，保留下来的只有深层与骨
          isGhost = true;
        }
      }
      // 3) 区域过滤 → 幽灵
      if (!isHidden && this.region !== 'all' && pt.region !== this.region && pt.kind !== 'bone') isGhost = true;
      // 4) 隔离模式 → 其余结构幽灵
      if (!isHidden && this.isolatedPart != null && p !== this.isolatedPart && pt.kind !== 'bone') isGhost = true;

      const v0 = pt.vOffset;
      const g = isGhost ? 1 : 0;
      const h = isHidden ? 1 : 0;
      if (isGhost) hasGhost++;
      for (let v = 0; v < pt.vCount; v++) { ghost[v0 + v] = g; hide[v0 + v] = h; }
    }
    this.ghostAttr.needsUpdate = true;
    this.hideAttr.needsUpdate = true;
    // 整块都没有幽灵结构时直接跳过整个 pass（例如只看单一层次、或全部隔离）。
    if (this.meshGhost) this.meshGhost.visible = hasGhost > 0;
    this.updateLabels();
  }

  // ---------- 拾取 ----------
  /** 结构质心的屏幕坐标（左上角原点），用于测试与自动标注 */
  screenPosOf(partIndex) {
    const part = this.atlas.parts[partIndex];
    if (!part) return null;
    const v = new THREE.Vector3(part.centroid[0], part.centroid[1], part.centroid[2]);
    this.group.localToWorld(v);
    v.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      inFront: v.z < 1,
    };
  }

  pick(clientX, clientY) {
    if (!this.meshSolid) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([this.meshSolid], false);
    if (!hits.length) return null;
    for (const hit of hits) {
      if (hit.faceIndex == null) continue;
      const p = this.facePart[hit.faceIndex];
      if (!this.partVisible(p)) continue; // 已剖开（幽灵）或被隐藏的结构不响应点击
      return { partIndex: p, part: this.atlas.parts[p], point: hit.point };
    }
    return null;
  }

  partVisible(p) {
    const pt = this.atlas.parts[p];
    return this.ghostAttr.array[pt.vOffset] === 0 && this.hideAttr.array[pt.vOffset] === 0;
  }

  // ---------- 视角 ----------
  fitView() {
    const h = this.modelHeight || 1.75;
    const vfov = (this.camera.fov * Math.PI) / 180;
    const fitH = h / 2 / Math.tan(vfov / 2);
    const fitW = h * 0.62 / 2 / Math.tan(vfov / 2) / Math.max(0.6, this.camera.aspect);
    // 1.12 → 1.22：1.12 时纵向可见半径 0.98 而模型高 1.75，上下各只剩 0.105 的余量，
    // 稍微一个姿势变形就切边。留 22% 后图谱模式也不会显得空旷。
    this.homeDistance = Math.max(fitH, fitW) * 1.22;
    this.camera.position.set(0, h * 0.02, this.homeDistance);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  /**
   * 实景模式取景：用「固定人体包络」而不是 rest 包围盒。
   * rest 只有 1.75 高，一举手/一深蹲必然切头切脚（旧版就是这么切的）。
   * 包络取脚 -0.92 到举手 1.22（世界单位，模型自身是 ±0.875），
   * 若当前关节已经超出包络（跳起、大幅度弓步）再按实际范围扩一次。
   * 只在进入实景模式时调一次，之后完全交给鼠标。
   */
  framePose(joints) {
    let lo = -0.92, hi = 1.22, minX = -0.4, maxX = 0.4;
    const v = new THREE.Vector3();
    if (joints && joints.length) {
      for (const j of joints) {
        v.copy(j);
        this.group.localToWorld(v);
        if (v.y < lo) lo = v.y;
        if (v.y > hi) hi = v.y;
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
      }
    }
    const h = Math.max(hi - lo, 1.2);
    const cy = (hi + lo) / 2;
    // 横向中心夹在 ±0.3：单帧的关键点抖动不该把相机甩到旁边
    const cx = Math.max(-0.3, Math.min(0.3, (minX + maxX) / 2));
    const halfW = Math.max(Math.abs(maxX - cx), Math.abs(minX - cx), 0.4);
    const vfov = (this.camera.fov * Math.PI) / 180;
    const distH = h / 2 / Math.tan(vfov / 2);
    const distW = halfW / Math.tan(vfov / 2) / Math.max(0.35, this.camera.aspect);
    this.homeDistance = Math.max(distH, distW) * 1.08;
    this.controls.target.set(cx, cy, 0);
    this.camera.position.set(cx, cy, this.homeDistance);
    this.controls.update();
  }

  setView(name) {
    const d = this.homeDistance || 3.6;
    const map = {
      front: [0, 0.05, d],
      back: [0, 0.05, -d],
      left: [-d, 0.05, 0],
      right: [d, 0.05, 0],
      top: [0, d, 0.02],
    };
    const v = map[name] || map.front;
    this.camera.position.set(v[0], v[1], v[2]);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  setCut(axis, enabled, offset = 0) {
    const normal =
      axis === 'sagittal' ? [1, 0, 0] :
      axis === 'coronal' ? [0, 0, 1] :
      [0, 1, 0];
    for (const m of [this.matSolid, this.matGhost, this.matOrgan, this.matShellSolid, this.matShellGlass]) {
      if (!m) continue;
      m.uniforms.uCutEnabled.value = enabled ? 1 : 0;
      m.uniforms.uCutPlane.value.set(normal[0], normal[1], normal[2], -offset);
    }
  }

  setGhostOpacity(v) {
    // 材质是 load() 里建的；启动早期灌设置时还没有，静默跳过即可
    if (this.matGhost) this.matGhost.uniforms.uOpacity.value = v;
  }

  // ---------- 蒙皮 ----------
  /** 开关蒙皮。关闭时 uSkinOn=0，顶点走单位矩阵，与改造前完全一致 */
  setSkinEnabled(on) {
    if (!this.boneUniform) return;
    this.boneUniform.uSkinOn.value = on && this.skinReady ? 1 : 0;
  }

  get skinEnabled() {
    return !!this.boneUniform && this.boneUniform.uSkinOn.value > 0.5;
  }

  /** 写入骨骼世界矩阵。接受 Matrix4 数组或扁平 Float32Array（长度 16×N） */
  setBones(mats) {
    if (!mats || !mats.length) return;
    const arr = this.boneUniform.uBones.value;
    // 扁平数组（副屏 IPC 用）：每 16 个 float 一根骨，直接按偏移读
    if (typeof mats[0] === 'number') {
      for (let i = 0; i < arr.length; i++) {
        if ((i + 1) * 16 <= mats.length) arr[i].fromArray(mats, i * 16);
        else arr[i].identity();
      }
      return;
    }
    const n = Math.min(arr.length, mats.length);
    for (let i = 0; i < n; i++) {
      const m = mats[i];
      if (m && m.isMatrix4) arr[i].copy(m);
      else arr[i].fromArray(m, 0);
    }
    for (let i = n; i < arr.length; i++) arr[i].identity();
  }

  setRenderScale(scale) {
    this.renderScale = scale;
    this._resize();
  }

  // ---------- 截图 ----------
  /**
   * 把当前渲染结果抓进一块离屏 2D 画布。
   *
   * 关键：必须「render 完立刻 drawImage」，中间不能有 await —— 绘制缓冲在
   * 合成器接手之前是有效的，所以不需要开 preserveDrawingBuffer
   * （那个选项会让每个 WebGL 帧多一次拷贝，是常驻的性能代价）。
   *
   * 返回 { canvas, dw, dh, ox, oy, cssW, cssH }：后四项是模型在画布上的
   * 实际位置与缩放，标签要按它重绘才对得上。
   *
   * `target` 传入一块可复用的画布时就不再新建 —— 录像是每秒 25 帧连续合成，
   * 每帧新建一张 1600×900 的 canvas 等于每秒扔 140 MB 垃圾，GC 会把帧率压垮。
   * 复用时必须「拿到就立刻 drawImage」，因为下一次 grab 会覆盖它。
   */
  grab(w, h, bg = '#f8f5ef', target = null) {
    this.renderer.render(this.scene, this.camera);
    const cw = Math.max(1, Math.round(w));
    const ch = Math.max(1, Math.round(h));
    const c = target || document.createElement('canvas');
    if (c.width !== cw) c.width = cw;
    if (c.height !== ch) c.height = ch;
    const ctx = c.getContext('2d');
    // 改尺寸本身会清空画布；尺寸没变时要自己清，不然上一帧会残留
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cw, ch);
    } else {
      ctx.clearRect(0, 0, cw, ch);
    }
    const src = this.renderer.domElement;
    let dw = cw, dh = ch, ox = 0, oy = 0;
    if (src.width && src.height) {
      const s = Math.min(cw / src.width, ch / src.height);
      dw = src.width * s;
      dh = src.height * s;
      ox = (cw - dw) / 2;
      oy = (ch - dh) / 2;
      ctx.drawImage(src, ox, oy, dw, dh);
    }
    return { canvas: c, dw, dh, ox, oy, cssW: src.clientWidth || dw, cssH: src.clientHeight || dh };
  }

  // ---------- 标签 ----------
  setLabels(list) {
    this.labelSpec = list || [];
    this.updateLabels();
  }

  updateLabels() {
    if (!this.overlay || !this.labelSpec) return;
    const rect = this.canvas.getBoundingClientRect();
    const seen = new Set();
    for (const spec of this.labelSpec) {
      const part = this.atlas.parts[spec.partIndex];
      if (!part) continue;
      const st = this.ghostAttr.array[part.vOffset] || this.hideAttr.array[part.vOffset];
      if (st !== 0) continue; // 被隐藏的结构不显示标签
      seen.add(spec.partIndex);
      let el = this.labelEls.get(spec.partIndex);
      if (!el) {
        el = document.createElement('div');
        el.className = 'anat-label';
        this.overlay.appendChild(el);
        this.labelEls.set(spec.partIndex, el);
      }
      el.textContent = spec.text;
      el._lw = 0;   // 文案变了，_projectLabels 里缓存的尺寸作废
      el.style.setProperty('--c', spec.color || '#c0392b');
      this._labelPos = this._labelPos || new Map();
      this._labelPos.set(spec.partIndex, part.centroid);
    }
    for (const [k, el] of this.labelEls) {
      if (!seen.has(k)) {
        el.remove();
        this.labelEls.delete(k);
      }
    }
    this._projectLabels();
  }

  _projectLabels() {
    if (!this.overlay || !this.atlas) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    // 包围盒缓存按「相机位置+注视点」失效：相机一转，屏幕坐标全变。
    // 不这么做的话要么每帧重算 6×96 次投影（浪费），要么转到侧面标签还停在旧位置。
    const camKey = this.camera.position.toArray().map((v) => v.toFixed(2)).join(',')
      + '|' + this.controls.target.toArray().map((v) => v.toFixed(2)).join(',');
    if (this._sboxKey !== camKey) {
      this._sbox?.clear();
      this._sboxKey = camKey;
    }
    // 先算出所有锚点的屏幕位置，再统一做一次竖向避让。
    // 三角肌和肱三头肌在三维里前后只差几毫米，投影到副屏（26px 大字）后
    // 两块标签会直接压成一团，读出来是「肱三头肌三角肌」。
    const items = [];
    for (const [pi, el] of this.labelEls) {
      const s = this._labelScreen(pi, w, h);
      if (!s) continue;
      // 尺寸只在文案变化后量一次：每帧读 offsetWidth 会把上面的 transform 写
      // 变成一次强制重排，4 块标签就是每帧 4 次
      if (!el._lw) {
        el._lw = el.offsetWidth || 1;
        el._lh = el.offsetHeight || 1;
      }
      items.push({ pi, el, x: s.x, y: s.y, visible: s.visible, w: el._lw, h: el._lh });
    }
    // 按 y 排、同高时按 partIndex 排 —— 顺序稳定才不会有「两块标签来回跳」
    items.sort((a, b) => a.y - b.y || a.pi - b.pi);
    const placed = [];
    const links = [];
    const placedPos = this._labelPlaced || (this._labelPlaced = new Map());
    placedPos.clear();
    for (const it of items) {
      // 标签要让开人体轮廓，不能压在肌肉上。
      // 旧版只上移 14px（约半个胶囊），下缘仍落在质心上，点击后正好挡住要看的那块；
      // 避让也只在标签之间、且只向下推。现在按「该结构的屏幕包围盒」定位：
      // 放到远离屏幕中线的那一侧、距包围盒外缘 LABEL_GAP，再用一条细引线指回锚点。
      const box = this._partScreenBox(it.pi, w, h);
      const cxBody = box ? (box.x0 + box.x1) / 2 : it.x;
      const outward = cxBody >= w / 2 ? 1 : -1;
      let anchorX, anchorY, x, y;
      if (box) {
        anchorX = outward > 0 ? box.x1 : box.x0;
        anchorY = (box.y0 + box.y1) / 2;
        x = anchorX + outward * (it.w / 2 + LABEL_GAP);
        y = anchorY;
      } else {
        anchorX = it.x;
        anchorY = it.y;
        x = it.x + outward * (it.w / 2 + LABEL_GAP);
        y = it.y - 20;
      }
      // 同侧纵向避让：只跟同一侧的标签比，不跨到对侧去
      for (let guard = 0; guard < 12; guard++) {
        let hit = null;
        for (const p of placed) {
          if (p.side !== outward) continue;
          const dx = Math.abs(p.x - x);
          const dy = Math.abs(p.y - y);
          if (dx < (p.w + it.w) / 2 + 6 && dy < (p.h + it.h) / 2 + 4) { hit = p; break; }
        }
        if (!hit) break;
        // 往下挪到刚好让开，横着不动 —— 横着挪会让标签离开它标的那块肌肉
        y = hit.y + (hit.h + it.h) / 2 + 4;
      }
      // 四边界钳制（旧版只有下边界，标签会从顶部或左右跑出画面）
      x = Math.max(it.w / 2 + 8, Math.min(w - it.w / 2 - 8, x));
      y = Math.max(it.h / 2 + 8, Math.min(h - it.h / 2 - 8, y));
      placed.push({ x, y, w: it.w, h: it.h, side: outward });
      placedPos.set(it.pi, { x, y, ax: anchorX, ay: anchorY });
      it.el.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px)`;
      it.el.style.opacity = it.visible ? '1' : '0';
      if (it.visible) {
        links.push({
          x1: anchorX,
          y1: anchorY,
          // 终止在标签靠近身体的那条边，而不是胶囊中心
          x2: x - outward * (it.w / 2 - 2),
          y2: y,
          color: (it.el.style.getPropertyValue('--c') || '#c0392b').trim(),
        });
      }
    }
    this._drawLabelLines(links, w, h);
  }

  /** 标签与肌肉之间的引线（SVG，插在标签层最底下，不挡文字） */
  _drawLabelLines(links, w, h) {
    if (!this.overlay) return;
    if (!this._lineSvg || this._lineSvg.parentNode !== this.overlay) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'label-lines');
      this.overlay.insertBefore(svg, this.overlay.firstChild);
      this._lineSvg = svg;
    }
    const svg = this._lineSvg;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    let html = '';
    for (const l of links) {
      html += `<line x1="${l.x1.toFixed(1)}" y1="${l.y1.toFixed(1)}" x2="${l.x2.toFixed(1)}" y2="${l.y2.toFixed(1)}"`
        + ` stroke="${l.color}" stroke-width="1.4" stroke-linecap="round" opacity="0.5" />`;
      html += `<circle cx="${l.x1.toFixed(1)}" cy="${l.y1.toFixed(1)}" r="2.4" fill="${l.color}" opacity="0.7" />`;
    }
    svg.innerHTML = html;
  }

  /**
   * 某个结构在屏幕上的包围盒（CSS px）。
   * 标签要「让到轮廓外」就必须知道它占了多大屏幕区域 —— 只有质心做不到。
   * 采样 ≤96 个顶点投影求 min/max；蒙皮打开时先过主导骨矩阵，
   * 否则举胳膊后包围盒还停在 rest 位置。
   */
  _partScreenBox(pi, w, h) {
    const part = this.atlas?.parts?.[pi];
    if (!part || !this.atlas.pos) return null;
    if (!this._sbox) this._sbox = new Map();
    const hit = this._sbox.get(pi);
    // 蒙皮姿势每帧都在变，缓存只在静止（非蒙皮）时可信
    if (!this.skinEnabled && hit && hit.w === w && hit.h === h) return hit;
    const pos = this.atlas.pos;
    const bone = this.skinEnabled ? this._dominantBone(part) : -1;
    const m = bone >= 0 ? this.boneUniform.uBones.value[bone] : null;
    const step = Math.max(1, Math.floor(part.vCount / 96));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const v = this._vBox || (this._vBox = new THREE.Vector3());
    for (let i = 0; i < part.vCount; i += step) {
      const o = (part.vOffset + i) * 3;
      v.set(pos[o], pos[o + 1], pos[o + 2]);
      if (m) v.applyMatrix4(m);
      this.group.localToWorld(v);
      v.project(this.camera);
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      if (sx < x0) x0 = sx;
      if (sx > x1) x1 = sx;
      if (sy < y0) y0 = sy;
      if (sy > y1) y1 = sy;
    }
    const box = { x0, y0, x1, y1, w, h };
    this._sbox.set(pi, box);
    return box;
  }

  /**
   * 标签锚点的模型坐标 → 屏幕 CSS px。
   * 蒙皮打开时必须先过「主导骨」的矩阵：直接用 rest 质心投影，
   * 胳膊一举标签就留在原地，和肌肉差出半个身子。
   */
  _labelScreen(pi, w, h, out = {}) {
    const part = this.atlas.parts[pi];
    if (!part) return null;
    this._v1.fromArray(part.centroid);
    if (this.skinEnabled) {
      const bone = this._dominantBone(part);
      if (bone >= 0) this._v1.applyMatrix4(this.boneUniform.uBones.value[bone]);
    }
    this.group.localToWorld(this._v1);
    this._v1.project(this.camera);
    out.x = (this._v1.x * 0.5 + 0.5) * w;
    out.y = (-this._v1.y * 0.5 + 0.5) * h;
    out.visible = this._v1.z < 1;
    return out;
  }

  /** 该结构权重最大的那根骨。按 vOffset 缓存，全库只算一次 */
  _dominantBone(part) {
    if (!this._domBone) this._domBone = new Map();
    const hit = this._domBone.get(part.vOffset);
    if (hit !== undefined) return hit;
    const sk = this.atlas.skin;
    let best = -1;
    let bestW = 0;
    if (sk) {
      const acc = new Float64Array(BONE_SLOTS);
      const end = part.vOffset + part.vCount;
      for (let v = part.vOffset; v < end; v++) {
        acc[sk[v * 4]] += sk[v * 4 + 2];
        if (sk[v * 4 + 3]) acc[sk[v * 4 + 1]] += sk[v * 4 + 3];
      }
      for (let i = 0; i < acc.length; i++) {
        if (acc[i] > bestW) { bestW = acc[i]; best = i; }
      }
    }
    this._domBone.set(part.vOffset, best);
    return best;
  }

  /**
   * 当前所有标签的屏幕坐标与样式，供截图/录像在 2D 画布上重绘胶囊。
   * 必须用 _projectLabels 算出的**实际**位置（已外推到轮廓外），
   * 不能用质心投影 —— 否则录出来的标签又压回肌肉上，和屏幕不一致。
   */
  labelScreenPoints() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const out = [];
    const placed = this._labelPlaced;
    for (const spec of this.labelSpec || []) {
      if (!this.labelEls.has(spec.partIndex)) continue;
      const p = placed?.get(spec.partIndex);
      if (!p) continue;
      out.push({
        x: p.x, y: p.y, ax: p.ax, ay: p.ay,
        text: spec.text, color: spec.color || '#c0392b',
      });
    }
    return { points: out, width: w, height: h };
  }

  // ---------- 渲染 ----------
  _resize() {
    const canvas = this.canvas;
    const w = canvas.clientWidth || 800;
    const h = canvas.clientHeight || 600;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5) * (this.renderScale || 1));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _animate() {
    this.controls.update();
    this._projectLabels();
    this.renderer.render(this.scene, this.camera);
    if (this.onFrame) this.onFrame();
  }
}
