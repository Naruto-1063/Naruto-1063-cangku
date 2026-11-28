import { loadAtlas, loadShell } from './atlas.js';
import { Viewer, KIND_COLOR } from './viewer.js';
import { KB } from './kb.js';
import { PoseEngine } from './pose.js';
import { computeJoints, classifyAction, classifyActionDetailed, pickPhase, inferRoles, mergeRoles, confidenceOf, OneEuro } from './rules.js';
import { JointCalibrator } from './calibrate.js';
import { SkeletonDriver } from './skeleton-pose.js';
import { loadSettings, getSettings, patchSettings, DEFAULTS, HOTKEY_LABELS, matchHotkey } from './settings.js';
import { Compositor, Recorder, buildNoteMarkdown, buildMuscleMarkdown, videoNote, probeVideoTypes } from './capture.js';
import { SYSTEMS, DEFAULT_SYSTEMS, SYSTEM_COLOR } from './systems.js';
import { needsRemux, remuxMp4 } from './mp4-remux.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

// boot() 一旦抛出，加载遮罩会永久停在半路，用户只看到「正在载入解剖模型」不动。
// 这里把错误留下来，既能就地显示，也方便 tools/smoke-record.mjs 读出来定位。
window.addEventListener('error', (e) => {
  window.__BOOT_ERR__ = `${e.message} @ ${e.filename || ''}:${e.lineno || 0}`;
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  window.__BOOT_ERR__ = 'rejection: ' + (r?.stack || r?.message || String(r));
});

const isProjection = new URLSearchParams(location.search).get('view') === 'projection';

const state = {
  mode: 'atlas',
  layer: 70,
  // 每层独立显示开关。刨开时最常要做的是「把浅层关掉看深层」，
  // 只给一个阈值滑杆做不到，所以每层都可单独开关。
  layerVisible: { 0: false, 10: false, 20: true, 30: true, 40: true, 50: true, 55: true, 60: true, 65: true, 70: true },
  peelOutward: true,
  systems: { ...DEFAULT_SYSTEMS },
  region: 'all',
  sex: 'male',
  cut: '',
  selected: null,
  roles: new Map(), // muscleId -> role
  fps: 0,
  actionId: 'standing',
  phase: 'isometric',
  confidence: 0,
  joints: {},
  parts: 0,
  tris: 0,
  // 三维跟随是否真正生效（有蒙皮数据 + 开关打开），供冒烟与诊断读取
  skinFollow: false,
  skinOn: false,
};

let viewer = null;
let atlas = null;
let kb = null;
let poseEngine = null;
let skeletonDriver = null;      // 三维模型跟随人体摆姿势
let skinFollow = true;          // 面板开关「三维跟随」

// 记录 / 录像
let compositor = null;
const recorder = new Recorder();
let lastLandmarks = null;       // 最新一帧 2D 关键点，截图时重画骨架用
let recordRoot = '';            // 记录根目录（来自设置或主进程默认值）
let countdownTimer = null;
let countdownLeft = 0;
let recSession = null;          // 正在进行的录像会话：{ root, rel, t, ext, tracks, ... }
let recordsCache = [];          // 记录夹列表的完整数据（含 note，供「复制卡片」用）
let toastTimer = null;
const REC_FPS = 25;             // 教学画面的合成/录制帧率
let recLoopOn = false;
let recRaf = 0;
let recLastDraw = 0;
const filters = new Map();
const muscleParts = new Map(); // muscleId -> [partIndex...]
let lastAngles = {};
let jointVel = {};             // 每个基础关节的当帧角速度（度/秒）
let motionEma = 0;             // 全关节角速度的平滑最大值，供 motion 门控使用
let lastT = 0;
// 站立基线标定：MediaPipe 的 z 噪声会把「屈曲」系统性高估 20~30°，
// 站直时膝只有 152°。标定后站直 ≈ 180°，阈值才能按解剖学写。
const calib = new JointCalibrator({ frames: 18 });

const JOINT_KEYS = ['knee_flexion', 'hip_flexion', 'elbow_flexion', 'shoulder_flexion', 'ankle_dorsiflexion'];
const JOINT_ZH = {
  knee_flexion: '膝', hip_flexion: '髋', elbow_flexion: '肘', shoulder_flexion: '肩',
  trunk_inclination: '躯干', ankle_dorsiflexion: '踝', shoulder_abduction: '肩外展',
};
const OP_ZH = { '<': '＜', '<=': '≤', '>': '＞', '>=': '≥' };

// 动作稳定器：连续 N 帧命中同一动作才真正切换。
// 没有它时角度在阈值附近抖动会让面板每帧改名，看起来「一直闪」。
const STABLE_FRAMES = 3;
// 切换迟滞：近似匹配（差一点点就命中）要多几帧才肯切；刚切完的短窗口内回退也要更难，
// 否则两个相邻动作在边界处会 A→B→A→B 来回抖。
const APPROX_PENALTY = 2;
const RECENT_WINDOW = 6;   // 切换后这帧数内回退惩罚生效
const RECENT_PENALTY = 2;
// 相位稳定器：相位（离心/向心/等长）同样用「连续 N 帧」稳定，速度在阈值附近时不再抖。
const PHASE_STABLE_FRAMES = 4;
const stab = { id: null, n: 0 };
const phaseStab = { id: null, n: 0 };
let recentFrames = 0;   // 自上次动作切换以来的帧数（回退惩罚用）
let lastSide = null;    // 左右侧选择的迟滞状态
// 上一次渲染的面板内容指纹，用于跳过无变化的 DOM 重建
const panelCache = { angles: '', roles: '', actionId: '', phaseId: '' };

// ---------------- 启动 ----------------
/** 加载遮罩进度。以前 boot() 里只在出错时写 #stageHint，
 *  正常路径全程无提示 —— 首次启动要编译着色器 + 首传 25MB 几何，看起来就是「卡死」。 */
function bootStage(pct, note) {
  const bar = document.getElementById('bootBar');
  const n = document.getElementById('bootNote');
  if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
  if (n && note != null) n.innerHTML = note;
}
function bootDone() {
  const m = document.getElementById('bootMask');
  if (!m) return;
  m.classList.add('done');
  setTimeout(() => m.remove(), 340);
}

async function boot() {
  if (isProjection) {
    document.getElementById('app').dataset.view = 'projection';
    $('#stageHint')?.remove();
  }

  // 设置必须早于 new Viewer()：渲染缩放、幽灵透明度都是构造后首帧就要生效的量，
  // 晚一步读会出现「先按 100% 渲染一帧再跳成 50%」的闪动。
  bootStage(4, '读取设置…');
  try {
    await loadSettings();
  } catch {
    /* 读不到就用默认值，不阻塞启动 */
  }

  bootStage(8, '读取知识库…');
  try {
    kb = await KB.load('data/');
  } catch (e) {
    bootStage(8, '知识库加载失败');
    setStatus('知识库加载失败：' + e.message);
    bootDone();
    return;
  }

  bootStage(18, '初始化渲染器…');
  viewer = new Viewer($('#gl'), $('#labels'));
  viewer.onFrame = onFrame;

  bootStage(28, '读取解剖模型（25 MB）…');
  try {
    atlas = await loadAtlas('data/');
  } catch (e) {
    $('#stageHint').textContent = '解剖模型尚未生成：' + e.message;
    setStatus('缺少 data/atlas.json —— 请先运行资产构建脚本');
    bootStage(100, '缺少解剖模型数据');
    bootDone();
    return;
  }

  bootStage(52, '装配 76 万面几何…');
  // 让浏览器先把进度条画出来，否则同步的几何装配会把这一帧吞掉
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const stats = viewer.load(atlas);
  state.parts = stats.parts;
  state.tris = stats.tris;

  // 眼球与耳廓已移除：程序化 UV 球和椭圆贴片在 Z-Anatomy 的头部肌肉旁边
  // 显得像两块塑料（用户明确要求删掉）。眼眶由眼轮匝肌自然围成，解剖上
  // 就是空的；耳廓交给「皮肤（头部）」那层壳，开皮肤就有真耳朵。
  // loadHeadOrgans 仍保留在 atlas.js 里，将来换成真实网格可以一键恢复。

  // 头部皮肤壳（可选资产）：头部可信度全靠它。缺文件就回到「骨 + 面肌」。
  bootStage(58, '装配头部皮肤…');
  try {
    const shell = await loadShell('data/');
    if (shell) {
      const sh = viewer.loadShell(shell);
      if (sh) {
        state.parts += 1;
        state.tris += sh.tris;
      }
    }
  } catch (e) {
    console.warn('皮肤壳装载失败：', e.message);
  }

  // 材质与骨骼 uniform 都是 load() 里才建出来的，设置必须等到这里再灌
  applySettings();

  // 蒙皮驱动：资产里带 skeleton.json + skin.bin 才启用
  if (viewer.skinReady && atlas.skeleton) {
    skeletonDriver = new SkeletonDriver(atlas.skeleton);
    skeletonDriver.reset();
    // 平滑时间常数在这里才存在，所以再灌一次
    applySettings();
  }
  for (let i = 0; i < atlas.parts.length; i++) {
    const m = atlas.parts[i].muscle;
    if (!m) continue;
    if (!muscleParts.has(m)) muscleParts.set(m, []);
    muscleParts.get(m).push(i);
  }

  bootStage(78, '编译着色器 / 上传显存…');
  await new Promise((r) => requestAnimationFrame(r));
  const perf = await viewer.compile();
  // 首次启动慢的真实原因就在这里。把耗时说出来，用户才不会以为是程序坏了。
  const slow = perf.compileMs + perf.uploadMs > 1200;
  bootStage(92, slow
    ? `着色器编译 ${(perf.compileMs / 1000).toFixed(1)}s（<b>仅首次需要</b>，之后启动约 1 秒）`
    : '就绪');

  setHint('左键旋转 · 右键平移 · 滚轮缩放 · 点击肌肉查看知识卡');
  wireUI();
  if (!isProjection) wireProjection();
  applyAll();
  setStatus(`已加载 ${stats.parts} 个结构 · ${(stats.tris / 1000).toFixed(0)}k 三角面`);
  bootStage(100, '');
  bootDone();

  if (isProjection) {
    wireProjectionReceiver();
    if (window.host) window.host.projReady();
  }

  window.__ANATOMY_STATE__ = state;
  window.__ANATOMY_VIEWER__ = viewer;
  window.__ANATOMY_SELECT__ = selectMuscle;
  window.__ANATOMY_DRIVER__ = skeletonDriver;
  window.__ANATOMY_PERF__ = perf;
  // 冒烟脚本（tools/smoke-record.mjs）靠这个入口驱动记录/设置，不用去点 DOM
  window.__ANATOMY_DIAG__ = {
    takeRecord,
    scheduleRecord,
    toggleRecord,
    openSettings,
    openRecords,
    renderRecords,
    ensureRecordRoot,
    getSettings,
    patchSettings,
    probeVideoTypes,
    // 截图脚本要能凑近看局部（头部、手、足），否则 1440×900 全身图里
    // 一个 3mm 的腱部收细根本看不出来
    viewer,
    focusOn(y, dist = 0.55, x = 0) {
      const c = viewer.camera;
      const t = viewer.controls.target;
      t.set(x, y, 0);
      c.position.set(x, y, dist);
      viewer.controls.update();
    },
    // 无摄像头时验证「动作 → 发力肌群」面板：直接按动作 id 铺一遍状态。
    // 只走「角色表 → 3D 着色 → 面板渲染」，不经过视频推理，用来排查
    // 「明明识别到动作却没有高亮/没有列表」这类接线问题。
    // 图谱模式的调试入口：选一块肌肉 + 切视角，用于验证标签外推与高亮
    selectMuscle: (id) => selectMuscle(id),
    setView: (v) => viewer?.setView?.(v),
    previewAction(actionId, phaseId) {
      const act = kb.actions.find((a) => a.id === actionId);
      if (!act) return 'no-action';
      const ph = (act.phases || []).find((p) => p.id === phaseId) || act.phases[0];
      const roles = act.roles?.[ph.id] || act.roles?.isometric || {};
      const next = new Map();
      for (const k of ['fixator', 'antagonist', 'synergist', 'prime']) {
        for (const id of roles[k] || []) next.set(id, k);
      }
      state.actionId = act.id;
      state.phase = ph.id;
      state.roles = next;
      applyRoles();
      renderActionPanel(act, ph, {}, 0.92, [], { approx: false, fails: [], candidates: [act] });
      return `${act.id}/${ph.id} → ${next.size} 条角色`;
    },
    recordState: () => ({
      recording: recorder.active,
      ext: recorder.ext || '',
      session: recSession ? { rel: recSession.rel } : null,
    }),
  };
  window.__ANATOMY_READY__ = true;
}

function setHint(t) {
  const el = $('#stageHint');
  if (el) el.textContent = t;
}

function setStatus(t) {
  const el = $('#statusLeft');
  if (el) el.textContent = t;
}

// ---------------- 层次 ----------------
const LAYER_NAMES = {
  0: '皮肤', 10: '皮下组织 / 浅筋膜', 20: '深筋膜', 30: '肌肉·浅层',
  40: '肌肉·中层', 50: '肌肉·深层', 60: '骨与关节', 70: '血管神经',
};

function buildLayerLabels() {}

function applyLayer(v) {
  state.layer = Number(v);
  viewer.setLayer(state.layer);
  const nameEl = $('#layerName');
  if (nameEl) {
    if (state.peelOutward && state.layer >= 70) nameEl.textContent = '未剖开';
    else if (!state.peelOutward && state.layer <= 0) nameEl.textContent = '未剖开';
    else nameEl.textContent = state.peelOutward
      ? `剖至 ${LAYER_NAMES[state.layer] || '—'}`
      : `剥掉 ${LAYER_NAMES[state.layer] || '—'} 及更浅层`;
  }
  updateDepthNote();
  const slider = $('#layer');
  if (slider && Number(slider.value) !== state.layer) slider.value = state.layer;
}

/** 逐层开关：某层关掉 → 该层全部结构变幽灵 */
function applyLayerVisible() {
  viewer.setLayerVisible(state.layerVisible);
  updateDepthNote();
  $$('#layerChips button').forEach((b) => {
    const L = Number(b.dataset.layer);
    // 「皮肤」不在 parts 里（它是独立的壳），高亮跟着系统开关走
    const on = L === 0 ? !!state.systems.skin : state.layerVisible[L] !== false;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function updateDepthNote() {
  const el = $('#layerDepth');
  if (!el || !atlas) return;
  const shown = atlas.parts.filter((p) => state.layerVisible[p.layer] !== false);
  const hidden = atlas.parts.length - shown.length;
  el.textContent = hidden ? `已隐去 ${hidden} 个结构` : '全部结构';
}

function applyAll() {
  viewer.setLayer(state.layer);
  viewer.setSystems({ ...state.systems });
  viewer.setRegion(state.region);
  viewer.setSex(state.sex);
  viewer.setPeelDirection(state.peelOutward);
  applyRoles();
  if (state.cut) viewer.setCut(state.cut, true, 0);
  else viewer.setCut('sagittal', false, 0);
  applyLayerVisible();
  applyLayer(state.layer);
}

// ---------------- 角色着色 ----------------
function applyRoles() {
  // 传 selected：点选/搜索到的那块肌肉单独给一档白边，否则用户看不出「选中了哪块」
  viewer.setRoles(state.roles, state.selected);
  updateLabels();
}

function updateLabels() {
  const list = [];
  const show = getSettings().showLabels !== false;
  if (show && state.mode === 'pose') {
    // 发力肌群标签：只标原动肌，最多 6 个（原来 4 个，投影上想多看两块的名称）
    const primes = [...state.roles.entries()].filter(([, r]) => r === 'prime').slice(0, 6);
    for (const [id] of primes) {
      const m = kb.get(id);
      const parts = muscleParts.get(id);
      if (!m || !parts) continue;
      list.push({ partIndex: biggest(parts), text: m.zh, color: '#e23c30' });
    }
  } else if (show && state.selected) {
    const parts = muscleParts.get(state.selected);
    const m = kb.get(state.selected);
    if (parts && m) list.push({ partIndex: biggest(parts), text: m.zh, color: '#8c5a3c' });
  }
  viewer.setLabels(list);
}

function biggest(parts) {
  let best = parts[0], n = -1;
  for (const p of parts) {
    const c = atlas.parts[p].vCount;
    if (c > n) { n = c; best = p; }
  }
  return best;
}

// ---------------- 选择与知识卡 ----------------
function selectMuscle(id) {
  state.selected = id;
  state.roles = new Map();
  if (id) state.roles.set(id, 'prime');
  applyRoles();
  renderCard(id);
  if (id && !isProjection) pushStage();
}

function renderCard(id) {
  const el = $('#card');
  if (!el) return;
  if (!id) {
    el.className = 'card empty';
    el.textContent = '点击模型上的肌肉，或从上方搜索。';
    return;
  }
  const m = kb.get(id);
  if (!m) {
    el.className = 'card empty';
    el.textContent = '该结构在知识库中暂无条目（可能是骨骼或未收录肌肉）。';
    return;
  }
  const roleZh = { prime: '原动肌', synergist: '协同肌', antagonist: '拮抗肌', fixator: '固定肌' };
  const role = state.roles.get(id);
  el.className = 'card';
  el.innerHTML = `
    <div class="card-title">
      <span class="zh">${m.zh}</span>
      <span class="en">${m.en}</span>
    </div>
    <div class="card-sub">${m.group || ''}${role ? ' · <b>' + roleZh[role] + '（' + role + '）</b>' : ''}</div>
    <dl class="kv">
      <dt>起点</dt><dd>${m.origin || '—'}</dd>
      <dt>止点</dt><dd>${m.insertion || '—'}</dd>
      <dt>神经</dt><dd>${m.innervation || '—'}</dd>
      <dt>功能</dt><dd>${(m.actions || []).map((a) => a.motion).join('；') || '—'}</dd>
      <dt>体表定位</dt><dd>${m.palpation || '—'}</dd>
    </dl>
    ${m.commonIssues?.length ? `<h3>常见问题与代偿</h3><ul>${m.commonIssues.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
    ${m.notes ? `<div class="note">${m.notes}</div>` : ''}
    <div class="src">依据：${(m.evidence || []).join('；') || '—'}<br/>
      <span class="review-flag">${m.review === 'draft' ? '待专家审核（草稿）' : '已审核'}</span>
    </div>
  `;
}

// ---------------- UI 绑定 ----------------
/** 显示分组里的色点：颜色直接取三维用的 KIND_COLOR，避免两处各写一份 */
function paintSystemDots() {
  for (const el of $$('.sw .dot')) {
    const c = SYSTEM_COLOR[el.dataset.sys] ?? KIND_COLOR[el.dataset.kind];
    if (c == null) continue;
    el.style.background = '#' + c.toString(16).padStart(6, '0');
  }
}

// 系统 id → 所在层（打开系统时顺手把被单独关掉的层打开，
// 否则「勾了神经但神经层是关的」会让人以为开关坏了）
const LAYER_OF_SYSTEM = {
  nervous: 70, vascular: 65, organ: 55,
  fascia: 20, ligament: 20, tendon: 20, cartilage: 20,
  endocrine: 55, reproductive: 55, lymphatic: 55,
};

/** 开关一个系统：更新状态 → 应用到渲染 → 同步层高亮 → 通知副屏 */
function applySystem(id, on) {
  state.systems[id] = on;
  // 皮肤壳是独立网格，不走 setSystems
  if (id === 'skin') viewer?.setShellVisible(on);
  else viewer?.setSystems({ [id]: on });
  const L = LAYER_OF_SYSTEM[id];
  if (on && L != null && state.layerVisible[L] === false) state.layerVisible[L] = true;
  applyLayerVisible();
  if (!isProjection) pushStage();
}

/** 由 systems.js 生成 15 行系统开关（面板与默认状态只有一个来源） */
function buildSystemPanel() {
  const grid = $('#sysGrid');
  if (!grid) return;
  grid.innerHTML = '';
  for (const sys of SYSTEMS) {
    const label = document.createElement('label');
    label.className = 'sw' + (sys.empty ? ' is-empty' : '');
    if (sys.empty) label.title = '当前资产里没有这一类结构';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'sw_' + sys.id;
    cb.checked = !!state.systems[sys.id];
    cb.disabled = !!sys.empty;
    const dot = document.createElement('i');
    dot.className = 'dot';
    dot.dataset.sys = sys.id;
    dot.style.background = '#' + sys.color.toString(16).padStart(6, '0');
    const span = document.createElement('span');
    span.textContent = sys.zh;
    label.append(cb, dot, span);
    cb.addEventListener('change', () => applySystem(sys.id, cb.checked));
    grid.append(label);
  }
}

function wireUI() {
  paintSystemDots();
  $('#layer')?.addEventListener('input', (e) => applyLayer(e.target.value));

  // 层名按钮 = 该层的显示开关（不是跳到该层）
  $$('#layerChips button').forEach((b) =>
    b.addEventListener('click', () => {
      const L = Number(b.dataset.layer);
      // 皮肤是独立的壳，不走 layerVisible。这一格直接开关皮肤，省得去面板里找。
      if (L === 0) {
        applySystem('skin', !state.systems.skin);
        return;
      }
      state.layerVisible[L] = state.layerVisible[L] === false;
      applyLayerVisible();
      pushStage();
    })
  );

  // 剖开方向：由外而内刨 / 由内而外刨
  $$('#peelDir button').forEach((b) =>
    b.addEventListener('click', () => {
      $$('#peelDir button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.peelOutward = b.dataset.dir === 'out';
      viewer.setPeelDirection(state.peelOutward);
      // 切方向时把滑杆挪到对应端，否则会一上来就整层被剥离
      applyLayer(state.peelOutward ? 70 : 0);
      pushStage();
    })
  );

  buildSystemPanel();

  // 三维跟随：仅在实景模式生效；关闭时松开蒙皮，模型回到 rest pose
  $('#swFollow')?.addEventListener('change', (e) => {
    skinFollow = e.target.checked;
    viewer.setSkinEnabled(skinFollow && state.mode === 'pose');
    if (!skinFollow) skeletonDriver?.reset();
    pushStage();   // 副屏也要松掉蒙皮，否则会停在最后一帧姿势
  });

  // 性别切换
  $$('#sexChips button').forEach((b) =>
    b.addEventListener('click', () => {
      $$('#sexChips button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.sex = b.dataset.sex === 'female' ? 'female' : 'male';
      viewer.setSex(state.sex);
      patchSettings({ sex: state.sex });
      if (!isProjection) pushStage();
    })
  );

  $$('#viewChips button').forEach((b) =>
    b.addEventListener('click', () => {
      $$('#viewChips button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      viewer.setView(b.dataset.view);
      if (!isProjection) pushStage();
    })
  );

  $$('#cutChips button').forEach((b) =>
    b.addEventListener('click', () => {
      $$('#cutChips button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.cut = b.dataset.cut;
      if (state.cut) viewer.setCut(state.cut, true, 0);
      else viewer.setCut('sagittal', false, 0);
    })
  );

  // 拾取
  const stage = $('#stage');
  let downAt = null;
  stage.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; });
  stage.addEventListener('pointerup', (e) => {
    if (!downAt) return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    if (moved > 5) return; // 拖动旋转不算点击
    if (isProjection) return;
    if (state.mode !== 'atlas') {
      // 实景模式下模型已被骨骼变形，射线拾取读到的是未变形顶点，会点歪。
      // 引导用户改走右侧肌群列表（那里的按钮走同一个 selectMuscle）。
      if (viewer.skinEnabled) {
        setStatus('三维模型正在跟随人体，请在右侧「当前发力肌群」中点选查看知识卡');
      }
      return;
    }
    const hit = viewer.pick(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.part.muscle) {
      selectMuscle(hit.part.muscle);
      renderParts();
    } else {
      setStatus(`已选结构：${hit.part.zh || hit.part.name_en}（${hit.part.kind}）`);
    }
  });

  // 搜索
  const search = $('#search');
  const list = $('#searchList');
  if (search) {
    search.addEventListener('input', () => {
      const items = kb.search(search.value);
      if (!items.length) { list.classList.remove('show'); return; }
      list.innerHTML = items
        .map((i) => `<button data-id="${i.id}"><span class="s-zh">${i.zh}</span><span class="s-en">${i.en}</span></button>`)
        .join('');
      list.classList.add('show');
      list.querySelectorAll('button').forEach((b) =>
        b.addEventListener('click', () => {
          list.classList.remove('show');
          search.value = '';
          selectMuscle(b.dataset.id);
        })
      );
    });
    search.addEventListener('blur', () => setTimeout(() => list.classList.remove('show'), 150));
  }

  // 模式切换
  $$('.mode-btn').forEach((b) =>
    b.addEventListener('click', () => switchMode(b.dataset.mode))
  );

  // 设置
  $('#btnSettings')?.addEventListener('click', openSettings);
  $('#btnCloseSettings')?.addEventListener('click', () => $('#settings').classList.add('hidden'));
  wireSettings();

  // 记录 / 录像
  $('#btnRecord')?.addEventListener('click', () => takeRecord());
  // 右键 = 延迟记录。顶栏放不下第二个按钮，用标题提示即可发现。
  $('#btnRecord')?.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    scheduleRecord(getSettings().delaySeconds);
  });
  $('#btnRecords')?.addEventListener('click', openRecords);
  $('#btnCloseRecords')?.addEventListener('click', () => $('#records').classList.add('hidden'));
  $('#btnOpenRecordRoot')?.addEventListener('click', async () => window.host?.openPath?.(await ensureRecordRoot()));
  $('#recordList')?.addEventListener('click', onRecordListClick);

  // 摄像头引导
  $('#btnOpenCamSettings')?.addEventListener('click', () => window.host?.openCameraSettings());
  $('#btnRetryCam')?.addEventListener('click', () => startPose());

  // 快捷键：全部走设置里的映射，用户可以自己改
  window.addEventListener('keydown', (e) => {
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.key === 'Escape') {
      cancelCountdown();
      $('#settings')?.classList.add('hidden');
      if (state.selected) {
        state.selected = null;
        state.roles = new Map();
        applyRoles();
        renderCard(null);
      }
      return;
    }
    const act = matchHotkey(e);
    if (act) {
      e.preventDefault();
      runHotkey(act);
      return;
    }
    const map = { '1': 0, '2': 10, '3': 30, '4': 40, '5': 50, '6': 60 };
    if (map[e.key] !== undefined) applyLayer(map[e.key]);
  });
}

function renderParts() {}

// ---------------- 模式切换 ----------------
async function switchMode(mode) {
  state.mode = mode;
  $$('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  document.getElementById('app').classList.toggle('mode-pose', mode === 'pose');
  document.getElementById('app').classList.toggle('mode-atlas', mode === 'atlas');

  $('#poseLayer').classList.toggle('hidden', mode !== 'pose');
  $('#blockAction').classList.toggle('hidden', mode !== 'pose');
  $('#blockRoles').classList.toggle('hidden', mode !== 'pose');
  $('#legend').classList.toggle('hidden', mode !== 'pose');
  setHint(
    mode === 'pose'
      ? '站到镜头前，全身入镜效果最好（建议距 2–3 米）'
      : '左键旋转 · 右键平移 · 滚轮缩放 · 点击肌肉查看知识卡'
  );

  if (mode === 'pose') {
    if (skeletonDriver) viewer.setSkinEnabled(skinFollow);
    await startPose();
    // 每次进实景都重新标定：换人、换机位后旧基线会让所有角度系统性偏掉
    calib.reset();
    filters.clear();
    lastAngles = {};
    jointVel = {};
    motionEma = 0;
    state.motionVel = 0;
    // 实景取景：用固定人体包络（脚 -0.92 ~ 举手 1.22），不能用 rest 包围盒 ——
    // 那个只有 1.75 高，一举手就切头。只在进入模式时调一次，之后交给鼠标。
    viewer.framePose(skeletonDriver?.jointList());
  } else {
    await poseEngine?.stop();
    // 退出实景时解除蒙皮，图谱模式保持与改造前完全一致
    viewer.setSkinEnabled(false);
    // 顺手清掉上一次的姿势矩阵：否则再次进入实景会先闪一下上次的姿势
    if (skeletonDriver) viewer.setBones(skeletonDriver.reset());
    state.roles = new Map();
    applyRoles();
    // 图谱模式复位取景，否则会带着实景时拉远/偏移的相机回来
    viewer.fitView();
  }
  // 切模式必须广播：副屏不知道该松蒙皮、该换取景，原来只能等下一次角色/图层
  // 变化顺手带上 mode，退出实景后就冻在最后一帧姿势上。
  pushStage();
}

// ---------------- 实景推断 ----------------
async function startPose() {
  if (!poseEngine) {
    poseEngine = new PoseEngine({
      video: $('#cam'),
      canvas: $('#poseCanvas'),
      onResult: onPoseResult,
      onError: (e) => showCamError(e.message),
    });
  }
  $('#camEmpty').classList.add('hidden');
  try {
    const r = await poseEngine.start();
    setStatus('摄像头已开启：' + (r.label || '默认设备'));
  } catch (e) {
    showCamError(e.message);
  }
}

function showCamError(msg) {
  $('#camEmpty').classList.remove('hidden');
  $('#camReason').textContent = msg;
  setStatus('摄像头不可用');
}

function onPoseResult({ landmarks, world }) {
  const t = performance.now();
  const dt = lastT ? t - lastT : 16;
  lastT = t;

  // 记录 / 录像要重画骨架：截图那一下拿不到「当帧」的关键点，
  // 于是缓存最近一帧。2D 归一化坐标很小，一帧的引用不会有负担。
  lastLandmarks = landmarks;

  // 三维模型跟随人体：直接由关键点驱动骨骼矩阵，与动作识别互不依赖
  if (skeletonDriver && viewer.skinEnabled) {
    const mats = skeletonDriver.update(world, dt);
    viewer.setBones(mats);
    // 副屏跟随时姿势必须连帧。stage:update 有 120ms 防抖，用它传姿势就是 8fps，
    // 所以骨骼矩阵走 stage:pose 独立通道，30Hz 上限（摄像头本身也就 30fps）。
    if (t - poseSentT >= 33) {
      poseSentT = t;
      pushPose(mats);
    }
  }

  const { joints, visibility, side } = computeJoints(world, landmarks, lastSide);
  lastSide = side;

  // 站立基线标定：进实景后先攒 1.8 秒自然站立，把「站直」归一化成 180°/
  // 0°，之后所有阈值都按教材语义生效，面板上的数字也变得能读。
  if (!calib.ready) calib.feed(joints, visibility);
  calib.apply(joints);

  // 逐关节滤波 + 角速度。
  // 旧版只对「上一帧动作的 phaseDriver」算速度，而 standing/plank 的 driver 是 null，
  // 于是速度恒为 0 → motion:'dynamic' 的俯卧撑被永久排除，平板与俯卧撑还会互串。
  // 现在五个基础关节都算，取最大值做 motion 门控，各关节自己的速度给相位用。
  motionEma = 0;
  const localVel = {};
  for (const k of JOINT_KEYS) {
    const v = joints[k];
    if (v == null || Number.isNaN(v)) continue;
    if (!filters.has(k)) filters.set(k, new OneEuro({ minCutoff: 2.0, beta: 0.12 }));
    const smooth = filters.get(k).filter(v, t);
    const prev = lastAngles[k];
    const vel = prev == null ? 0 : ((smooth - prev) / dt) * 1000;
    lastAngles[k] = smooth;
    joints[k] = smooth;
    localVel[k] = vel;
    if (Math.abs(vel) > motionEma) motionEma = Math.abs(vel);
  }
  jointVel = localVel;
  // 单帧抖动不该被当成「在动」。0.15 的 EMA 约等于 6~7 帧的窗宽。
  motionEma = motionEma * 0.15 + (state.motionVel || 0) * 0.85;
  state.motionVel = motionEma;

  const detail = classifyActionDetailed(kb.actions, joints, { velocity: motionEma });

  // 稳定器：连续 STABLE_FRAMES 帧都是同一个新动作才允许切换，否则维持当前动作。
  // 少了它，角度在阈值附近抖动会让面板每帧改名，就是用户说的「一直在闪」。
  // 再加两档迟滞：近似匹配要多几帧；刚切完的短窗口内回退也要更难，抑制 A↔B 抖动。
  if (detail.action.id === state.actionId) {
    stab.id = state.actionId;
    stab.n = STABLE_FRAMES;
  } else if (detail.action.id === stab.id) {
    stab.n++;
  } else {
    stab.id = detail.action.id;
    stab.n = 1;
  }
  const needFrames =
    STABLE_FRAMES +
    (detail.approx ? APPROX_PENALTY : 0) +
    (recentFrames < RECENT_WINDOW ? RECENT_PENALTY : 0);
  const canSwitch = detail.action.id !== state.actionId && stab.n >= needFrames;
  const prevAction = kb.actions.find((a) => a.id === state.actionId);
  const action = canSwitch ? detail.action : prevAction || detail.action;
  const matched = action === detail.action;
  if (canSwitch) recentFrames = 0;
  else recentFrames = Math.min(recentFrames + 1, RECENT_WINDOW + 1);

  // 相位用「当前动作自己的驱动关节」的速度：各关节速度都算好了，
  // 不再依赖上一帧动作，也就没有那个「速度依赖环」。
  const driverVel = action.phaseDriver ? (jointVel[action.phaseDriver] || 0) : 0;
  const targetPhase = pickPhase(action, driverVel);
  // 相位稳定器：速度在离心/向心阈值（±6°/s）附近会来回抖，同样用「连续 N 帧」稳住。
  // 动作刚切换时相位立即跟随新动作，不做迟滞。
  let phase;
  if (canSwitch) {
    phase = targetPhase;
    phaseStab.id = targetPhase.id;
    phaseStab.n = PHASE_STABLE_FRAMES;
  } else {
    if (targetPhase.id === state.phase) {
      phaseStab.id = state.phase;
      phaseStab.n = PHASE_STABLE_FRAMES;
    } else if (targetPhase.id === phaseStab.id) {
      phaseStab.n++;
    } else {
      phaseStab.id = targetPhase.id;
      phaseStab.n = 1;
    }
    const canPhaseSwitch = targetPhase.id !== state.phase && phaseStab.n >= PHASE_STABLE_FRAMES;
    phase = canPhaseSwitch ? targetPhase : (action.phases.find((p) => p.id === state.phase) || targetPhase);
  }

  // 发力肌群：复合动作取所有命中动作的并集（提踵+弯举 → 小腿+肱二头肌都高亮）；
  // 补偿警示仍只看主动作（它针对的是「动作做错了」，不是「还有别的动作」）。
  const { compensations } = inferRoles(action, phase.id, joints);
  const roles = mergeRoles(detail.candidates, jointVel);
  const conf = matched ? confidenceOf(visibility, detail.score, detail.margin) : state.confidence;

  state.actionId = action.id;
  state.phase = phase.id;
  state.confidence = conf;
  state.joints = joints;

  // 角色着色：同一块肌肉若出现在多个角色里，取更“主动”的那个
  const next = new Map();
  for (const k of ['fixator', 'antagonist', 'synergist', 'prime']) {
    for (const id of roles[k] || []) next.set(id, k);
  }
  const same = next.size === state.roles.size && [...next].every(([k, v]) => state.roles.get(k) === v);
  if (!same) {
    state.roles = next;
    applyRoles();
  }
  renderActionPanel(action, phase, joints, conf, compensations, detail);
}

function renderActionPanel(action, phase, joints, conf, comps, detail) {
  $('#actName').textContent = action.zh;
  const ph = $('#actPhase');
  ph.textContent = phase.zh;
  ph.className = 'act-phase ' + phase.id;

  // 差哪一条 / 标定进度：比一句「未识别」有用得多 ——
  // 用户能立刻知道是差 3° 还是差 40°，该蹲深一点还是根本没进画面。
  const hint = $('#actHint');
  if (hint) {
    if (!calib.ready) {
      hint.textContent = `${calib.status} · 请自然站直 1 秒，用来校正相机角度偏差`;
      hint.className = 'act-hint calibrating';
    } else if (action.id === 'unknown') {
      hint.textContent = '没识别到动作 · 站到全身入镜，再试深蹲 / 平板 / 划船';
      hint.className = 'act-hint';
    } else if (detail && detail.approx && detail.fails && detail.fails.length) {
      const f = detail.fails[0];
      const name = JOINT_ZH[f.joint] || f.joint;
      hint.textContent = `近似匹配 · 差：${name} ${OP_ZH[f.op] || f.op} ${Math.round(f.value)}°（当前 ${Math.round(f.current)}°）`;
      hint.className = 'act-hint approx';
    } else {
      hint.textContent = '';
      hint.className = 'act-hint';
    }
  }

  const cells = [
    ['膝', joints.knee_flexion, '°'],
    ['髋', joints.hip_flexion, '°'],
    ['躯干', joints.trunk_inclination, '°'],
    ['肘', joints.elbow_flexion, '°'],
    ['肩', joints.shoulder_flexion, '°'],
    ['踝', joints.ankle_dorsiflexion, '°'],
  ];
  // 角度网格可隐藏（设置里关掉后只留动作识别，不显示这 6 个度数）
  const ag = $('#angleGrid');
  if (ag) ag.style.display = getSettings().showAngles === false ? 'none' : '';
  // 角度网格：数值没变就不重建 DOM。每帧重写 innerHTML 会让整块文字反复重排重绘，
  // 观感上就是「一直在闪、看不清」。
  const angleKey = cells.map(([, v]) => (v == null ? '-' : Math.round(v))).join(',');
  if (angleKey !== panelCache.angles) {
    panelCache.angles = angleKey;
    $('#angleGrid').innerHTML = cells
      .map(([k, v, u]) => `<div class="angle-cell"><div class="k">${k}</div><div class="v">${v == null ? '—' : Math.round(v)}<small>${u}</small></div></div>`)
      .join('');
  }

  $('#confBar').style.width = Math.round(conf * 100) + '%';
  $('#confText').textContent = Math.round(conf * 100) + '%';

  // 角色列表只在「真正的内容」变化时重建（原来每帧重建并重挂 click，
  // 按钮刚画出来就被替换，点击接不住）。
  //
  // 数据源必须是 state.roles（mergeRoles 的并集），不能再用 action.roles[phase]：
  // 3D 高亮走的是 state.roles，面板走单个动作的 roles，两者会不一致 ——
  // 用户看到身上红了 7 块，面板只列 3 块，就会认为「识别不到」。
  const roleKey = [...state.roles.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([id, r]) => id + ':' + r)
    .join('|');
  if (roleKey !== panelCache.roles) {
    panelCache.roles = roleKey;
    const roleZh = { prime: '原动肌', synergist: '协同肌', antagonist: '拮抗肌', fixator: '固定肌' };
    const order = ['prime', 'synergist', 'antagonist', 'fixator'];
    const dot = { prime: '#e23c30', synergist: '#e89a3c', antagonist: '#2f7fd0', fixator: '#8a8f99' };
    const grouped = { prime: [], synergist: [], antagonist: [], fixator: [] };
    for (const [id, r] of state.roles) (grouped[r] || grouped.fixator).push(id);
    $('#roles').innerHTML = order
      .filter((r) => grouped[r].length)
      .map((r) => `<div class="role-group">
          <div class="role-head ${r}">${roleZh[r]}<em>${grouped[r].length}</em></div>
          <div class="role-body">${grouped[r].map((id) => {
            // 知识库里有、atlas 里没有网格的结构点了也没有红色可看，
            // 直接标出来，比让用户以为「着色坏了」好
            const has = muscleParts.has(id);
            return `<button data-id="${id}"${has ? '' : ' class="dim" title="暂无三维网格，仅有知识卡"'}>`
              + `<i class="rdot" style="background:${dot[r]}"></i>${kb.name(id)}</button>`;
          }).join('')}</div>
        </div>`)
      .join('');
    $('#roles').querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => selectMuscle(b.dataset.id))
    );
  }

  const banner = $('#stageBanner');
  if (comps.length) {
    banner.classList.remove('hidden');
    banner.classList.add('warn');
    banner.textContent = `⚠ ${comps[0].zh}：${comps[0].text}`;
  } else if (action.id !== 'unknown' && action.id !== 'standing') {
    banner.classList.remove('hidden', 'warn');
    banner.textContent = `${action.zh} · ${phase.zh}`;
  } else {
    banner.classList.add('hidden');
  }

  if (!isProjection) pushStage();
}

// ---------------- 帧率 ----------------
let frames = 0, lastFpsT = performance.now();
function onFrame() {
  frames++;
  const now = performance.now();
  if (now - lastFpsT >= 1000) {
    state.fps = Math.round((frames * 1000) / (now - lastFpsT));
    frames = 0;
    lastFpsT = now;
    const el = $('#fps');
    if (el) el.textContent = state.fps + ' FPS';
    // 蒙皮实际状态也每秒同步一次，便于冒烟脚本与诊断读取
    state.skinFollow = skinFollow;
    state.skinOn = !!viewer && viewer.skinEnabled;
  }
}

// ---------------- 投影副屏 ----------------
let pushTimer = null;
let poseBuf = null;   // 复用的扁平矩阵缓冲，避免每帧 1.2KB 垃圾
let poseSentT = 0;

/** 骨骼矩阵 → 副屏。接受 Matrix4[]（驱动器的 _out）或已扁平的 Float32Array */
function pushPose(mats) {
  if (!window.host || isProjection || !mats || !mats.length) return;
  const n = mats.length;
  if (!poseBuf || poseBuf.length !== n * 16) poseBuf = new Float32Array(n * 16);
  for (let i = 0; i < n; i++) {
    const m = mats[i];
    const off = i * 16;
    if (m && m.isMatrix4) m.toArray(poseBuf, off);
    else if (m && m.length === 16) for (let j = 0; j < 16; j++) poseBuf[off + j] = m[j];
  }
  window.host.pushPose(poseBuf);
}

function pushStage() {
  if (!window.host || isProjection) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    // 原动肌只取前 3 条：副屏是三米外看的，列一长串名字反而读不出来
    const primes = [...state.roles.entries()]
      .filter(([, r]) => r === 'prime')
      .slice(0, 3)
      .map(([id]) => id);
    const bn = $('#stageBanner');
    window.host.pushStage({
      mode: state.mode,
      layer: state.layer,
      systems: state.systems,
      region: state.region,
      sex: state.sex,
      roles: [...state.roles],
      selected: state.selected,
      actionId: state.actionId,
      phase: state.phase,
      confidence: state.confidence,
      primes,
      skinFollow,
      banner: bn?.textContent || '',
      // 副屏的动作名/相位已经由 projInfo 大字显示，横幅只留给代偿警告，
      // 否则同一句话在屏幕上出现两遍
      bannerWarn: !!bn && bn.classList.contains('warn'),
    });
  }, 120);
}

async function wireProjection() {
  const btn = $('#btnProjection');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const displays = await window.host.listDisplays();
    if (displays.length < 2) {
      setStatus('未检测到第二个显示器。请先按 Win+P 选择「扩展」模式。');
      return;
    }
    const target = displays.find((d) => !d.primary) || displays[1];
    const r = await window.host.openProjection(target.id);
    if (!r.ok) setStatus('投影窗口打开失败：' + (r.reason || ''));
    else setStatus('投影视图已打开（全屏）');
  });
  window.host.onProjectionClosed(() => setStatus('投影视图已关闭'));
}

function wireProjectionReceiver() {
  let lastMode = null;
  window.host.onStageUpdate((s) => {
    state.layer = s.layer;
    state.systems = s.systems;
    state.selected = s.selected;
    state.roles = new Map(s.roles || []);
    state.actionId = s.actionId || state.actionId;
    state.phase = s.phase || state.phase;
    state.confidence = s.confidence ?? state.confidence;
    state.mode = s.mode || state.mode;
    viewer.setLayer(s.layer);
    viewer.setSystems(s.systems);
    if (s.sex) { state.sex = s.sex; viewer.setSex(s.sex); }
    // 蒙皮只在「主屏处着实景且开了三维跟随」时生效。副屏没有摄像头，
    // 姿势全靠 stage:pose 推过来；主屏一退出实景就立刻松掉，不然会冻在最后一帧。
    const skinOn = s.mode === 'pose' && s.skinFollow !== false;
    viewer.setSkinEnabled(skinOn);
    state.skinOn = skinOn;
    applyRoles();
    applyLayer(s.layer);
    renderProjInfo(s, skinOn);
    // 副屏的相机是独立的，主屏进/出实景换了取景它不知道 —— 只在这个切换点跟一次，
    // 之后仍交给副屏自己的鼠标操作，不去抢用户的手。
    if (s.mode !== lastMode) {
      lastMode = s.mode;
      if (s.mode === 'pose') viewer.framePose(skeletonDriver?.jointList());
      else viewer.fitView();
    }
    // 动作名/相位由 projInfo 负责，横幅只在代偿警告时出现，避免一句话说两遍
    const b = $('#stageBanner');
    if (s.banner && s.bannerWarn) {
      b.classList.remove('hidden');
      b.classList.add('warn');
      b.textContent = s.banner;
    } else {
      b.classList.add('hidden');
    }
  });

  // 骨骼矩阵：直接喂给 viewer。setBones 的扁平分支就是为这条路留的。
  window.host.onStagePose((flat) => {
    if (!viewer.skinReady || !flat || !flat.length) return;
    if (!viewer.skinEnabled) viewer.setSkinEnabled(true);
    viewer.setBones(flat);
  });
}

/**
 * 副屏左上角的动作信息卡。
 * 动作名/相位走 kb 查表（副屏加载的是同一份 bundle），原动肌只拿 id 过来查中文名，
 * 这样 IPC 上每帧只多十几个字节。
 */
let projInfoKey = '';
function renderProjInfo(s, skinOn) {
  const el = $('#projInfo');
  if (!el) return;
  const id = s.actionId;
  const known = id && id !== 'unknown';
  const show = skinOn && known;
  el.classList.toggle('hidden', !show);
  if (!show) {
    projInfoKey = '';
    return;
  }
  const primes = s.primes || [];
  const conf = Math.round((s.confidence || 0) * 100);
  const key = `${id}|${s.phase}|${Math.round(conf / 5)}|${primes.join(',')}`;
  if (key === projInfoKey) return;
  projInfoKey = key;

  const act = kb.actions.find((a) => a.id === id);
  const ph = act?.phases?.find((p) => p.id === s.phase);
  $('#piName').textContent = act?.zh || id;
  const phEl = $('#piPhase');
  phEl.textContent = ph?.zh || s.phase || '';
  phEl.className = 'pi-phase ' + (s.phase || '');
  $('#piConf').textContent = conf + '%';
  $('#piBar').style.width = conf + '%';
  $('#piPrimes').innerHTML = primes
    .map((pid) => `<span class="pi-muscle">${esc(kb.name(pid))}</span>`)
    .join('');
}

// ---------------- 小工具 ----------------
const pad2 = (n) => String(n).padStart(2, '0');
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

/** 目录名安全化：Windows 不允许 \ / : * ? " < > |，空格也换成下划线更好点开 */
const safeName = (s) =>
  String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || '记录';

function stampNow() {
  const d = new Date();
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());
  const ss = pad2(d.getSeconds());
  return { date, time: `${hh}:${mm}:${ss}`, clock: `${hh}${mm}${ss}`, human: `${date} ${hh}:${mm}:${ss}` };
}

function toast(msg, warn = false) {
  const el = $('#toast');
  if (!el) {
    setStatus(msg);
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
  el.classList.toggle('warn', !!warn);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

/**
 * 用 <video> 验证一段 MP4 能解码、能 seek。
 * 录制结束自动跑一次：重封装是否成功、progress 条能不能拖，不靠用户猜。
 */
function verifyMp4Playable(bytes, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let url = null;
    let settled = false;
    const done = (r) => {
      if (settled) return;
      settled = true;
      if (url) URL.revokeObjectURL(url);
      resolve(r);
    };
    const timer = setTimeout(() => done({ ok: false, reason: 'timeout' }), timeoutMs);
    try {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'metadata';
      v.onerror = () => { clearTimeout(timer); done({ ok: false, reason: 'decode-error' }); };
      v.onloadedmetadata = () => {
        const d = v.duration;
        if (!isFinite(d) || d <= 0) { clearTimeout(timer); return done({ ok: false, reason: 'no-duration' }); }
        v.onseeked = () => { clearTimeout(timer); done({ ok: true, duration: d, at: v.currentTime }); };
        v.currentTime = d * 0.5;
      };
      url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
      v.src = url;
      v.load();
    } catch (e) {
      clearTimeout(timer);
      done({ ok: false, reason: e?.message || 'exception' });
    }
  });
}

function blobToBytes(blob) {
  return new Promise((resolve) => {
    if (!blob) return resolve(null);
    const fr = new FileReader();
    fr.onload = () => resolve(new Uint8Array(fr.result));
    fr.onerror = () => resolve(null);
    fr.readAsArrayBuffer(blob);
  });
}

/** 抽屉缩略图：160px 宽够了，整张 300KB 的图读 60 条会有十几兆 */
function makeThumb(src, w = 320) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = Math.max(1, Math.round((src.height / src.width) * w));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.72));
}

const roundJoints = (j) =>
  Object.fromEntries(
    Object.entries(j || {})
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
      .map(([k, v]) => [k, Math.round(v)])
  );

/** 当前动作 + 相位。相位要按「驱动关节的当帧角速度」挑，和面板显示保持一致 */
function currentActionPhase() {
  const action = kb?.actionDef(state.actionId) || null;
  if (!action) return { action: null, phase: null };
  const v = action.phaseDriver ? jointVel[action.phaseDriver] || 0 : 0;
  return { action, phase: pickPhase(action, v) };
}

/** 信息条文案。图谱模式没有「动作/置信度」，硬套会得到「站立 · 置信度 0%」这种噪声。 */
function composeInfo(t) {
  if (state.mode === 'pose') {
    const { action, phase } = currentActionPhase();
    return {
      action: action?.zh || '未识别',
      phase: phase?.zh || '',
      confidence: state.confidence || 0,
      time: t.time,
      date: t.date,
    };
  }
  const sel = state.selected ? kb.name(state.selected) : '';
  return {
    action: sel || '解剖图谱',
    phase: '',
    confidence: null, // 传 null 才不画置信度胶囊
    time: t.time,
    date: t.date,
  };
}

// ---------------- 设置应用与面板 ----------------
/** 把设置灌进各子系统。启动时调一次，面板里改一项也调它（幂等） */
function applySettings() {
  const s = getSettings();
  if (viewer) {
    viewer.setRenderScale(s.renderScale || 1);
    viewer.setGhostOpacity((s.ghostOpacity ?? 13) / 100);
    // 头部皮肤默认实心（100%）。1~99 之间走玻璃材质，0 直接隐藏。
    viewer.setShellOpacity((s.skinOpacity ?? 100) / 100);
    // 皮肤是独立网格：默认系统表里 skin=false，这里必须显式同步一次，
    // 否则外壳会盖在头部肌肉上（默认状态就变成「什么都看不见」）。
    viewer.setShellVisible(!!state.systems.skin);
  }
  // SkeletonDriver.tau 的单位是秒
  if (skeletonDriver) skeletonDriver.tau = Math.max(0.02, (s.poseTau || 70) / 1000);
  if (poseEngine) {
    poseEngine.setInferenceInterval(s.inferenceMs);
    poseEngine.setMirror(s.mirrorCam !== false);
    poseEngine.setResolution(s.cameraW, s.cameraH);
  }
  // 性别（持久化）：恢复上次选择
  state.sex = s.sex === 'female' ? 'female' : 'male';
  viewer?.setSex(state.sex);
  $$('#sexChips button').forEach((b) => b.classList.toggle('active', b.dataset.sex === state.sex));
  skinFollow = s.skinFollow !== false;
  const sw = $('#swFollow');
  if (sw) sw.checked = skinFollow;
  updateLabels();
}

function syncSettingsUI() {
  const s = getSettings();
  const V = (id, x) => {
    const el = document.getElementById(id);
    if (el) el.value = x;
  };
  const C = (id, x) => {
    const el = document.getElementById(id);
    if (el) el.checked = !!x;
  };

  V('setRenderScale', String(s.renderScale));
  V('setGhost', s.ghostOpacity);
  const gv = $('#setGhostVal');
  if (gv) gv.textContent = s.ghostOpacity + '%';
  V('setSkin', s.skinOpacity ?? 100);
  const skv = $('#setSkinVal');
  if (skv) skv.textContent = (s.skinOpacity ?? 100) + '%';
  C('setLabels', s.showLabels);
  C('setAngles', s.showAngles !== false);

  V('setInfer', String(s.inferenceMs));
  V('setTau', s.poseTau);
  const tv = $('#setTauVal');
  if (tv) tv.textContent = s.poseTau + 'ms';
  const cs = $('#calState');
  // 图谱模式下标定根本不会跑，一直显示「站立标定中 0/18」会让人以为卡住了
  if (cs) cs.textContent = state.mode === 'pose' ? calib.status : calib.ready ? '基线已标定' : '未开始（进入实景后自动标定）';

  V('setCamera', s.cameraDevice || '');
  V('setCamRes', `${s.cameraW}x${s.cameraH}`);
  C('setMirror', s.mirrorCam);

  const rd = $('#setRecDir');
  if (rd) {
    rd.value = s.recordDir || recordRoot || '';
    rd.title = rd.value; // 长路径被省略号截断时，悬停能看全
  }
  V('setScope', s.recordScope);
  V('setVideoFmt', s.videoFormat);
  V('setBitrate', String(s.videoBitrate));
  V('setQuality', s.imageQuality);
  const qv = $('#setQualityVal');
  if (qv) qv.textContent = s.imageQuality + '%';
  C('setMic', s.recordMic);
  V('setDelay', s.delaySeconds);
  const vn = $('#videoNote');
  if (vn) vn.textContent = videoNote(s.videoFormat);
}

async function fillCameras() {
  const sel = $('#setCamera');
  if (!sel) return;
  let cams = [];
  try {
    cams = (await poseEngine?.listCameras?.()) || [];
  } catch {
    cams = [];
  }
  // 没授权时 enumerateDevices 拿不到 label，只能给出「摄像头 1/2」
  const opts = cams.map((c, i) => {
    const name = c.label || `摄像头 ${i + 1}`;
    return `<option value="${esc(c.deviceId)}">${esc(name)}</option>`;
  });
  sel.innerHTML = `<option value="">系统默认</option>` + opts.join('');
  sel.value = getSettings().cameraDevice || '';
}

async function fillDisplays() {
  const el = $('#displayList');
  if (!el) return;
  const displays = (await window.host?.listDisplays?.()) || [];
  if (!displays.length) {
    el.innerHTML = '<span class="set-note">未检测到显示器信息</span>';
    return;
  }
  el.innerHTML = displays
    .map(
      (d, i) =>
        `<div class="display-row"><span>${i + 1}. 显示器 ${esc(d.id)} · ${d.bounds.width}×${d.bounds.height}${d.primary ? '（主屏）' : ''}</span>
         <button class="btn ghost" data-id="${esc(d.id)}">投影到此</button></div>`
    )
    .join('');
  el.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', async () => {
      const r = await window.host?.openProjection?.(b.dataset.id);
      if (r && r.ok === false) {
        toast('投影失败：' + (r.reason || ''), true);
        return;
      }
      await patchSettings({ projectionDisplay: b.dataset.id });
      $('#settings').classList.add('hidden');
    })
  );
}

// ---------- 快捷键录制 ----------
let listeningBtn = null;

function normKey(e) {
  const k = e.key;
  if (!k) return '';
  if (k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta') return '';
  if (k.length === 1) return k.toUpperCase();
  return k; // F1~F12 / Escape / Tab …
}

function renderHotkeys() {
  const box = $('#hotkeyList');
  if (!box) return;
  const s = getSettings();
  box.innerHTML = Object.keys(HOTKEY_LABELS)
    .map(
      (act) =>
        `<div class="hotkey-row"><span>${esc(HOTKEY_LABELS[act])}</span>
         <button class="kbtn" data-act="${esc(act)}">${esc(s.hotkeys[act] || '未设置')}</button></div>`
    )
    .join('');
  box.querySelectorAll('.kbtn').forEach((b) => b.addEventListener('click', () => listenHotkey(b)));
}

function listenHotkey(btn) {
  if (listeningBtn) listeningBtn.classList.remove('listening');
  listeningBtn = btn;
  btn.classList.add('listening');
  btn.textContent = '按任意键…';

  const onKey = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.removeEventListener('keydown', onKey, true);
    btn.classList.remove('listening');
    listeningBtn = null;
    if (e.key === 'Escape') {
      renderHotkeys();
      return;
    }
    const key = normKey(e);
    if (!key) {
      renderHotkeys();
      return;
    }
    const s = getSettings();
    const dup = Object.entries(s.hotkeys).find(([a, k]) => a !== btn.dataset.act && k === key);
    if (dup) {
      toast(`「${key}」已经被「${HOTKEY_LABELS[dup[0]]}」占用`, true);
      renderHotkeys();
      return;
    }
    await patchSettings({ hotkeys: { [btn.dataset.act]: key } });
    renderHotkeys();
  };
  window.addEventListener('keydown', onKey, true);
}

function runHotkey(act) {
  if (act === 'capture') takeRecord();
  else if (act === 'delayCapture') scheduleRecord(getSettings().delaySeconds);
  else if (act === 'record') toggleRecord();
  else if (act === 'reset') resetView();
  else if (act === 'fullscreen') window.host?.toggleFullscreen();
}

function resetView() {
  // 实景里按 rest 包围盒复位会切头切脚，两个模式要各用各的取景
  if (state.mode === 'pose') viewer.framePose(skeletonDriver?.jointList());
  else viewer.fitView();
}

function wireSettings() {
  const on = (id, ev, fn) => document.getElementById(id)?.addEventListener(ev, fn);

  on('setRenderScale', 'change', async (e) => {
    const v = Number(e.target.value) || 1;
    viewer?.setRenderScale(v);
    await patchSettings({ renderScale: v });
  });
  // 滑杆拖的时候只改效果，松手才落盘 —— 否则拖一次会写几十遍文件
  on('setGhost', 'input', (e) => {
    const v = Number(e.target.value);
    viewer?.setGhostOpacity(v / 100);
    const gv = $('#setGhostVal');
    if (gv) gv.textContent = v + '%';
  });
  on('setGhost', 'change', async (e) => patchSettings({ ghostOpacity: Number(e.target.value) }));

  on('setSkin', 'input', (e) => {
    const v = Number(e.target.value);
    viewer?.setShellOpacity(v / 100);
    const sv = $('#setSkinVal');
    if (sv) sv.textContent = v + '%';
    // 拖到 0 等于关掉皮肤，让系统开关跟着变，别让两处状态打架
    const cb = $('#sw_skin');
    if (cb) cb.checked = v > 0;
    state.systems.skin = v > 0;
    applyLayerVisible();
  });
  on('setSkin', 'change', async (e) => patchSettings({ skinOpacity: Number(e.target.value) }));

  on('setLabels', 'change', async (e) => {
    await patchSettings({ showLabels: e.target.checked });
    updateLabels();
  });

  on('setAngles', 'change', async (e) => {
    await patchSettings({ showAngles: e.target.checked });
    const g = $('#angleGrid');
    if (g) g.style.display = e.target.checked ? '' : 'none';
  });

  on('setInfer', 'change', async (e) => {
    const ms = Number(e.target.value) || 50;
    poseEngine?.setInferenceInterval(ms);
    await patchSettings({ inferenceMs: ms });
  });
  on('setTau', 'input', (e) => {
    const v = Number(e.target.value);
    if (skeletonDriver) skeletonDriver.tau = Math.max(0.02, v / 1000);
    const tv = $('#setTauVal');
    if (tv) tv.textContent = v + 'ms';
  });
  on('setTau', 'change', async (e) => patchSettings({ poseTau: Number(e.target.value) }));
  on('btnRecal', 'click', () => {
    calib.reset();
    const cs = $('#calState');
    if (cs) cs.textContent = calib.status;
    toast(state.mode === 'pose' ? '请自然站直约 1 秒' : '切到「实景推断」后会自动标定');
  });

  on('setCamera', 'change', async (e) => {
    await patchSettings({ cameraDevice: e.target.value });
    if (state.mode === 'pose') await startPose();
  });
  on('btnCamReload', 'click', () => fillCameras());
  on('setCamRes', 'change', async (e) => {
    const [w, h] = String(e.target.value).split('x').map(Number);
    poseEngine?.setResolution(w, h);
    await patchSettings({ cameraW: w, cameraH: h });
    if (state.mode === 'pose') await startPose();
  });
  on('setMirror', 'change', async (e) => {
    poseEngine?.setMirror(e.target.checked);
    await patchSettings({ mirrorCam: e.target.checked });
  });

  on('btnPickRecDir', 'click', async () => {
    const cur = getSettings().recordDir || recordRoot;
    const p = await window.host?.pickDir?.(cur);
    if (!p) return;
    await patchSettings({ recordDir: p });
    recordRoot = p;
    const rd = $('#setRecDir');
    if (rd) rd.value = p;
    if (!$('#records').classList.contains('hidden')) renderRecords();
  });
  on('btnOpenRecDir', 'click', async () => window.host?.openPath?.(await ensureRecordRoot()));
  on('btnOpenDataDir', 'click', () => window.host?.openDataDir?.());

  on('setScope', 'change', async (e) => patchSettings({ recordScope: e.target.value }));
  on('setVideoFmt', 'change', async (e) => {
    await patchSettings({ videoFormat: e.target.value });
    const vn = $('#videoNote');
    if (vn) vn.textContent = videoNote(e.target.value);
  });
  on('setBitrate', 'change', async (e) => patchSettings({ videoBitrate: Number(e.target.value) }));
  on('setQuality', 'input', (e) => {
    const qv = $('#setQualityVal');
    if (qv) qv.textContent = Number(e.target.value) + '%';
  });
  on('setQuality', 'change', async (e) => patchSettings({ imageQuality: Number(e.target.value) }));
  on('setMic', 'change', async (e) => patchSettings({ recordMic: e.target.checked }));
  on('setDelay', 'change', async (e) => {
    const v = Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 5)));
    e.target.value = v;
    await patchSettings({ delaySeconds: v });
  });

  on('btnHotkeyReset', 'click', async () => {
    await patchSettings({ hotkeys: { ...DEFAULTS.hotkeys } });
    renderHotkeys();
  });
}

async function openSettings() {
  $('#settings').classList.remove('hidden');
  await ensureRecordRoot();
  syncSettingsUI();
  renderHotkeys();
  fillCameras();
  fillDisplays();
  const info = await window.host?.info?.();
  const dd = $('#setDataDir');
  if (dd) dd.textContent = info?.dataDir || '—';
  if (info?.dataDir) setStatus(`数据目录：${info.dataDir}`);
}

// ---------------- 记录 ----------------
async function ensureRecordRoot() {
  if (recordRoot) return recordRoot;
  const s = getSettings();
  if (s.recordDir) {
    recordRoot = s.recordDir;
    return recordRoot;
  }
  try {
    recordRoot = (await window.host?.defaultRecordDir?.()) || '';
  } catch {
    recordRoot = '';
  }
  return recordRoot;
}

/**
 * 合成一张「教学画面」并落成一组文件。
 * 返回 { files, meta, label }；files 直接喂给 record:save。
 * video 传入 { ext, ms } 时会写进 meta，用于录像那条记录。
 */
async function buildRecord(t, video = null) {
  const s = getSettings();
  const { action, phase } = currentActionPhase();
  const info = composeInfo(t);
  const label = `${t.clock}_${safeName(info.action)}${info.phase ? '_' + safeName(info.phase) : ''}`;

  compositor = compositor || new Compositor(viewer);
  const canvas = compositor.compose({
    mode: state.mode,
    video: state.mode === 'pose' ? $('#cam') : null,
    landmarks: state.mode === 'pose' ? lastLandmarks : null,
    mirror: s.mirrorCam !== false,
    labels: s.showLabels !== false,
    info,
  });

  const q = Math.max(0.5, Math.min(1, (s.imageQuality || 92) / 100));
  const big = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));
  const thumb = await makeThumb(canvas);
  // 纯模型图走另一块画布：compose() 里那块是复用的中转缓冲，这会儿已经被下一帧覆盖了
  const modelCanvas = compositor.composeModelOnly();
  const model = await new Promise((r) => modelCanvas.toBlob(r, 'image/png'));

  let roles = {};
  let comps = [];
  if (action && phase && state.mode === 'pose') {
    const out = inferRoles(action, phase.id, state.joints);
    roles = out.roles || {};
    comps = out.compensations || [];
  }
  const muscles = {};
  for (const id of Object.values(roles).flat()) {
    const m = kb.get(id);
    if (m) muscles[id] = m;
  }

  // 实景出动作卡片（发力肌群 + 起止点 + 代偿），图谱出单块肌肉页
  let note;
  if (state.mode === 'pose') {
    note = buildNoteMarkdown({
      time: t.human,
      action: info.action,
      phase: info.phase,
      confidence: info.confidence || 0,
      joints: state.joints,
      roles,
      muscles,
      comps,
    });
  } else {
    note = buildMuscleMarkdown(state.selected ? kb.get(state.selected) : null, t.human);
    if (!note) note = `# 解剖图谱\n\n- 时间：${t.human}\n- 动作：${info.action}\n\n未选中具体肌肉，仅记录画面。\n`;
  }

  const meta = {
    time: t.human,
    date: t.date,
    action: info.action,
    phase: info.phase,
    label,
    confidence: info.confidence == null ? null : Number(info.confidence.toFixed(3)),
    mode: state.mode,
    joints: roundJoints(state.joints),
    // 基线偏移一起存下来：换个人重标定后还能解释「当时为什么判成深蹲」
    calibration: calib.offsets,
    roles,
    compensations: comps.map((c) => c.zh),
    view: { layer: state.layer, systems: state.systems, region: state.region, selected: state.selected },
  };
  if (video) {
    meta.videoExt = video.ext;
    meta.videoMs = video.ms;
  }

  const files = [];
  for (const [name, blob] of [['frame.jpg', big], ['thumb.jpg', thumb], ['model.png', model]]) {
    const bytes = await blobToBytes(blob);
    if (bytes) files.push({ name, kind: 'bytes', data: bytes });
  }
  files.push({ name: 'note.md', kind: 'text', data: note });
  files.push({ name: 'meta.json', kind: 'text', data: JSON.stringify(meta, null, 1) });

  return { files, meta, label };
}

async function takeRecord() {
  if (!viewer || !kb) return { ok: false, reason: '尚未就绪' };
  cancelCountdown();
  const root = await ensureRecordRoot();
  if (!root || !window.host?.saveRecord) {
    toast('记录功能需要桌面端（当前在浏览器里打开）', true);
    return { ok: false, reason: 'no-host' };
  }
  const t = stampNow();
  try {
    const built = await buildRecord(t, null);
    // 正在录像时把截图塞进同一条记录，避免一次示范散成七八个文件夹
    const rel = recSession ? recSession.rel : `${t.date}/${built.label}`;
    const r = await window.host.saveRecord({ dir: root, rel, files: built.files });
    if (!r?.ok) {
      toast('保存失败：' + (r?.reason || '未知'), true);
      return { ok: false, reason: r?.reason || 'save-failed' };
    }
    toast(`已记录 · ${built.meta.action}${built.meta.phase ? ' · ' + built.meta.phase : ''}`);
    setStatus('已保存记录：' + r.dir);
    if (!$('#records').classList.contains('hidden')) renderRecords();
    return { ok: true, dir: r.dir, rel, meta: built.meta, files: built.files.map((f) => f.name) };
  } catch (e) {
    toast('记录失败：' + e.message, true);
    return { ok: false, reason: e.message };
  }
}

function scheduleRecord(sec) {
  const n = Math.max(1, Math.min(60, Math.round(sec || 5)));
  cancelCountdown();
  countdownLeft = n;
  const box = $('#countdown');
  const num = $('#countNum');
  if (box) box.classList.remove('hidden');
  if (num) num.textContent = n;
  toast(`将在 ${n} 秒后记录 · 按 Esc 取消`);
  countdownTimer = setInterval(() => {
    countdownLeft--;
    if (countdownLeft <= 0) {
      cancelCountdown();
      takeRecord();
      return;
    }
    if (num) num.textContent = countdownLeft;
  }, 1000);
}

function cancelCountdown() {
  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = null;
  countdownLeft = 0;
  $('#countdown')?.classList.add('hidden');
}

// ---------------- 录像 ----------------
function composeLiveFrame() {
  if (!compositor || !viewer) return;
  const s = getSettings();
  const d = new Date();
  compositor.compose({
    mode: state.mode,
    video: state.mode === 'pose' ? $('#cam') : null,
    landmarks: state.mode === 'pose' ? lastLandmarks : null,
    mirror: s.mirrorCam !== false,
    labels: s.showLabels !== false,
    info: composeInfo({
      time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`,
      date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    }),
  });
}

function startStageLoop() {
  recLastDraw = 0;
  const tick = (now) => {
    if (!recLoopOn) {
      recRaf = 0;
      return;
    }
    recRaf = requestAnimationFrame(tick);
    // 差 1ms 容差：显示器 60Hz 时 1000/25=40ms，帧间隔会落在 33/50 之间抖动
    if (now - recLastDraw < 1000 / REC_FPS - 1) return;
    recLastDraw = now;
    try {
      composeLiveFrame();
    } catch {
      /* 单帧合成失败不该终止整段录像 */
    }
  };
  recRaf = requestAnimationFrame(tick);
}

function stopStageLoop() {
  recLoopOn = false;
  if (recRaf) cancelAnimationFrame(recRaf);
  recRaf = 0;
}

async function toggleRecord() {
  if (recorder.active) return stopRecording();

  const root = await ensureRecordRoot();
  if (!root || !window.host?.saveRecord) {
    toast('录像功能需要桌面端（当前在浏览器里打开）', true);
    return;
  }
  const s = getSettings();
  const t = stampNow();
  const { action, phase } = currentActionPhase();
  const label = `${t.clock}_${safeName(action?.zh || '未识别')}${phase ? '_' + safeName(phase.zh) : ''}`;
  const rel = `${t.date}/${label}`;
  const tracks = [];
  let stream = null;
  // 整窗录制期间记录窗口状态：系统窗口捕获会动窗口（用户实测录完只剩桌面），
  // 主进程的 capture:begin 会把窗口钉在最前，结束后按这里的快照还原。
  let winState = null;

  try {
    if (s.recordScope === 'window') {
      // 主进程装了 setDisplayMediaRequestHandler，会直接给本应用主窗，不弹选择框
      winState = await window.host?.beginCapture?.() ?? null;
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: REC_FPS }, audio: false });
    } else {
      compositor = compositor || new Compositor(viewer);
      composeLiveFrame(); // 先画一帧，否则 captureStream 起步是黑屏
      stream = compositor.canvas.captureStream(REC_FPS);
      recLoopOn = true;
      startStageLoop();
    }
  } catch (e) {
    stopStageLoop();
    if (winState) await window.host?.endCapture?.();
    toast('无法开始录像：' + (e?.message || e?.name || '未知'), true);
    return;
  }
  for (const tr of stream.getVideoTracks()) tracks.push(tr);

  let micStream = null;
  if (s.recordMic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const tr of micStream.getAudioTracks()) {
        stream.addTrack(tr);
        tracks.push(tr);
      }
    } catch {
      toast('麦克风不可用，已跳过录音', true);
    }
  }

  let r;
  try {
    r = recorder.start(stream, {
      prefer: s.videoFormat === 'webm' ? 'webm' : 'mp4',
      bitrateMbps: s.videoBitrate,
    });
  } catch (e) {
    stopStageLoop();
    for (const tr of tracks) {
      try { tr.stop(); } catch {}
    }
    if (winState) await window.host?.endCapture?.();
    toast(e.message, true);
    return;
  }

  recSession = { root, rel, t, ext: r.ext, tracks, micStream, winState };
  const btn = $('#btnRecord');
  if (btn) {
    btn.classList.add('recording');
    btn.textContent = '停止';
  }
  toast(
    r.ext === 'mp4'
      ? '开始录像 · MP4 · 再按一次停止'
      : '开始录像 · 本机不支持 MP4，已改用 WebM · 再按一次停止',
    r.ext !== 'mp4'
  );
}

async function stopRecording() {
  const sess = recSession;
  recSession = null;
  const btn = $('#btnRecord');
  if (btn) {
    btn.classList.remove('recording');
    btn.textContent = '记录';
  }
  stopStageLoop();
  if (!sess) return;

  const r = await recorder.stop();
  // 先还原窗口，再走落盘（落盘可能要几秒，不能让窗口一直置顶）
  if (sess.winState) { try { await window.host?.endCapture?.(); } catch {} }
  for (const tr of sess.tracks) {
    try { tr.stop(); } catch {}
  }
  if (!r?.blob?.size) {
    toast('录像为空，已丢弃', true);
    return;
  }
  const rawBytes = await blobToBytes(r.blob);
  if (!rawBytes) {
    toast('读取录像数据失败', true);
    return;
  }

  // MediaRecorder 在 video/mp4 下写的是 fragmented MP4：mvhd.duration=0、
  // tkhd.timescale=0、没有索引 → 播放器不知道总长、无法定位，进度条拖不动。
  // 这里重封装成普通 MP4（重建 stbl 索引），并当场用 <video> 验一次能否 seek。
  let bytes = rawBytes;
  let remuxNote = '';
  if (r.ext === 'mp4') {
    try {
      if (needsRemux(rawBytes)) {
        const rr = remuxMp4(rawBytes);
        if (rr) {
          bytes = rr.data;
          const v = await verifyMp4Playable(rr.data);
          remuxNote = v.ok
            ? ` · 已重建索引（${rr.samples} 帧，可拖动）`
            : ` · 索引已重建但自检未通过（${v.reason}）`;
        } else {
          remuxNote = ' · 含音轨，未重建索引（进度条可能拖不动）';
        }
      }
    } catch (e) {
      remuxNote = ' · 重建索引失败：' + (e?.message || e);
    }
  }

  let built;
  try {
    built = await buildRecord(sess.t, { ext: r.ext, ms: r.ms });
  } catch (e) {
    toast('生成教学卡片失败：' + e.message, true);
    return;
  }
  built.files.push({ name: 'clip.' + r.ext, kind: 'bytes', data: bytes });

  const res = await window.host.saveRecord({ dir: sess.root, rel: sess.rel, files: built.files });
  if (!res?.ok) {
    toast('保存录像失败：' + (res?.reason || '未知'), true);
    return { ok: false, reason: res?.reason || 'save-failed' };
  }
  toast(`录像已保存 · ${Math.round(r.ms / 1000)} 秒 · ${r.ext.toUpperCase()} · ${(bytes.length / 1e6).toFixed(1)} MB${remuxNote}`);
  setStatus('已保存录像：' + res.dir);
  if (!$('#records').classList.contains('hidden')) renderRecords();
  return { ok: true, dir: res.dir, rel: sess.rel, bytes: bytes.length, ext: r.ext, ms: r.ms };
}

// ---------------- 记录夹 ----------------
async function openRecords() {
  $('#records').classList.remove('hidden');
  await renderRecords();
}

async function renderRecords() {
  const el = $('#recordList');
  if (!el) return;
  const root = await ensureRecordRoot();
  el.innerHTML = '<div class="rec-empty">读取中…</div>';
  const r = await window.host?.listRecords?.({ dir: root, limit: 60 });
  if (!r) {
    el.innerHTML = '<div class="rec-empty">记录功能需要桌面端。</div>';
    return;
  }
  if (!r.ok) {
    el.innerHTML = `<div class="rec-empty">读取失败：${esc(r.reason)}</div>`;
    return;
  }
  recordsCache = r.items || [];
  if (!recordsCache.length) {
    el.innerHTML = `<div class="rec-empty">还没有记录。<br/>按 <b>${esc(getSettings().hotkeys.capture)}</b> 一键记录，或点顶栏「记录」（右键为延迟记录）。<br/><br/>保存位置：<br/><span class="mono">${esc(root)}</span></div>`;
    return;
  }

  const byDay = new Map();
  recordsCache.forEach((it, i) => {
    if (!byDay.has(it.day)) byDay.set(it.day, []);
    byDay.get(it.day).push({ it, i });
  });

  const out = [];
  for (const [day, list] of byDay) {
    out.push(`<div class="rec-day">${esc(day)} · ${list.length} 条</div>`);
    for (const { it, i } of list) {
      const clock = (it.time || '').split(' ')[1] || it.clock || it.name;
      // 副标题只放「时刻 · 相位」。文件夹名是 时刻_动作_相位，整串贴上来会重复一遍标题
      const sub = [clock, it.phase].filter(Boolean).join(' · ');
      out.push(`<div class="rec-item" data-i="${i}" title="在资源管理器中显示">
        <div class="rec-thumb">${it.thumb ? `<img src="${it.thumb}" alt="">` : ''}</div>
        <div class="rec-meta">
          <div class="t">${esc(it.action || '记录')}${it.hasVideo ? ' <span class="rec-badge">视频</span>' : ''}</div>
          <div class="s">${esc(sub)}</div>
        </div>
        <div class="rec-act">
          <button data-act="open" data-i="${i}" title="在资源管理器中显示">位置</button>
          <button data-act="copy" data-i="${i}" title="复制教学卡片（Markdown）">卡片</button>
        </div>
      </div>`);
    }
  }
  el.innerHTML = out.join('');
}

async function copyNote(text) {
  if (!text) {
    toast('这条记录没有教学卡片', true);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('教学卡片已复制到剪贴板');
  } catch {
    toast('复制失败：系统剪贴板不可用', true);
  }
}

function onRecordListClick(e) {
  const btn = e.target.closest('button[data-act]');
  if (btn) {
    const it = recordsCache[Number(btn.dataset.i)];
    if (!it) return;
    if (btn.dataset.act === 'open') window.host?.reveal?.(it.dir);
    else copyNote(it.note);
    return;
  }
  const item = e.target.closest('.rec-item');
  if (!item) return;
  const it = recordsCache[Number(item.dataset.i)];
  if (it) window.host?.reveal?.(it.dir);
}

boot().catch((e) => {
  window.__BOOT_ERR__ = e?.stack || String(e);
  bootStage(100, '启动失败：' + (e?.message || e));
  setStatus('启动失败：' + (e?.message || e));
  bootDone();
});
