// 记录与录像
//
// 三件事：
//   1) 合成画面 —— 实景视频 + 骨架 + 三维模型 + 肌肉标签 + 信息条，一次画成一张图
//   2) 录像 —— 同一块画布 captureStream，MediaRecorder 直接出 MP4（不支持时退 WebM）
//   3) 教学卡片 —— 把当时的动作/关节角/发力肌群/起止点写成 markdown
//
// 为什么要自己合成：实景层是 <video> + 一块透明 canvas 叠出来的，
// 三维层是 WebGL canvas，标签是 DOM —— 三个都拍不进同一张图里。

import { drawSkeleton } from './pose.js';

export const STAGE_W = 1600;
export const STAGE_H = 900;

const BG = '#f8f5ef';
const PANEL = '#ffffff';
// 三维视图的清屏色（viewer 里 setClearColor(0xece7dd)）。模型区必须用它铺底：
// grab() 是 contain 贴图，左右会留边，底色不一致就会看到两条竖直接缝。
const MODEL_BG = '#ece7dd';
const INK = '#3a322c';
const MUTED = '#8a7f75';
const LINE = '#e2dad0';
const ACCENT = '#a9552f';

// ---------------------------------------------------------------- 视频格式
const MP4_TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'];
const WEBM_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

const supported = (t) => {
  try {
    return typeof MediaRecorder !== 'undefined' && !!MediaRecorder.isTypeSupported?.(t);
  } catch {
    return false;
  }
};

/** 运行时探测本机支持哪些封装。Electron 33 = Chromium 130，Windows 上通常有 H.264 */
export function probeVideoTypes() {
  return {
    mp4: MP4_TYPES.find(supported) || '',
    webm: WEBM_TYPES.find(supported) || '',
  };
}

export function pickMime(prefer = 'mp4') {
  const p = probeVideoTypes();
  if (prefer === 'mp4' && p.mp4) return { mime: p.mp4, ext: 'mp4' };
  if (p.webm) return { mime: p.webm, ext: 'webm' };
  if (p.mp4) return { mime: p.mp4, ext: 'mp4' };
  return { mime: '', ext: 'webm' };
}

export function videoNote(prefer = 'mp4') {
  const p = probeVideoTypes();
  if (prefer === 'mp4') {
    return p.mp4
      ? '本机原生支持 MP4（H.264）。MediaRecorder 写的是分片 MP4（时长 0、无索引），'
        + '保存前会自动重建索引，进度条可以拖动。'
      : '当前运行环境不支持 MP4 录制，会保存为 WebM。可用剪辑软件转一次，或在设置里改选 WebM。';
  }
  return p.webm ? 'WebM 可用，体积更小但部分剪辑软件需要转码。' : '当前环境不支持 WebM 录制。';
}

// ---------------------------------------------------------------- 绘图小工具
function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function panel(ctx, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = PANEL;
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 18);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function pill(ctx, cx, cy, text, color, opts = {}) {
  const fs = opts.fontSize || 24;
  ctx.font = `600 ${fs}px "Microsoft YaHei", system-ui, sans-serif`;
  const tw = ctx.measureText(text).width;
  const padX = fs * 0.62;
  const h = fs * 1.9;
  const w = tw + padX * 2;
  // align:'left' 时 cx 是左边缘。信息条上的胶囊紧跟标题，按中心对齐会压住标题末尾。
  const x = opts.align === 'left' ? cx : cx - w / 2;
  const y = cy - h / 2;
  ctx.save();
  ctx.fillStyle = color;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, cy + 1);
  ctx.restore();
}

/** 按 contain 方式算出视频在矩形里的实际显示区域 */
function containRect(vw, vh, x, y, w, h) {
  const s = Math.min(w / (vw || 4), h / (vh || 3));
  const dw = (vw || 4) * s;
  const dh = (vh || 3) * s;
  return { ox: x + (w - dw) / 2, oy: y + (h - dh) / 2, dw, dh };
}

// ---------------------------------------------------------------- 合成
export class Compositor {
  constructor(viewer) {
    this.viewer = viewer;
    this.canvas = document.createElement('canvas');
    this.canvas.width = STAGE_W;
    this.canvas.height = STAGE_H;
    this.ctx = this.canvas.getContext('2d');
    // 三维那半边的中转画布。复用而不是每帧新建：录像 25fps 时
    // 新建 1600×900 画布等于每秒 140 MB 垃圾。
    this._modelBuf = document.createElement('canvas');
  }

  /**
   * @param {object} o
   * @param {'pose'|'atlas'} o.mode
   * @param {HTMLVideoElement} [o.video]
   * @param {Array} [o.landmarks]
   * @param {boolean} [o.mirror]
   * @param {object} o.info  { action, phase, confidence, time, date }
   */
  compose(o = {}) {
    const { ctx } = this;
    const pose = o.mode === 'pose';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);

    const HEAD = 84;
    const PAD = 24;

    // ---- 信息条 ----
    const info = o.info || {};
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 34px "Microsoft YaHei", system-ui, sans-serif';
    const title = `${info.action || '未识别'}${info.phase ? ' · ' + info.phase : ''}`;
    ctx.fillText(title, PAD + 8, HEAD / 2);

    const titleW = ctx.measureText(title).width;
    if (info.confidence != null) {
      pill(ctx, PAD + 8 + titleW + 22, HEAD / 2 + 1, `置信度 ${Math.round(info.confidence * 100)}%`, ACCENT, {
        fontSize: 20,
        align: 'left',
      });
    }

    ctx.textAlign = 'right';
    ctx.font = '500 22px "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillStyle = MUTED;
    ctx.fillText(info.time || '', STAGE_W - PAD - 8, HEAD / 2);

    // ---- 主体 ----
    const top = HEAD;
    const bodyH = STAGE_H - HEAD - PAD;

    if (pose) {
      const gap = 16;
      const leftW = Math.round((STAGE_W - PAD * 2 - gap) * 0.48);
      const rightW = STAGE_W - PAD * 2 - gap - leftW;

      // 左：实景
      const lx = PAD, ly = top, lh = bodyH;
      panel(ctx, lx, ly, leftW, lh);
      if (o.video && o.video.videoWidth) {
        const r = containRect(o.video.videoWidth, o.video.videoHeight, lx + 2, ly + 2, leftW - 4, lh - 4);
        ctx.save();
        // 圆角裁切：视频是矩形，不减掉四角会顶穿面板的圆角
        roundRect(ctx, lx + 2, ly + 2, leftW - 4, lh - 4, 16);
        ctx.clip();
        // 视频层在页面上是 CSS 镜像的，drawImage 不吃 transform，得手工翻
        if (o.mirror !== false) {
          ctx.translate(r.ox + r.dw, r.oy);
          ctx.scale(-1, 1);
          ctx.drawImage(o.video, 0, 0, r.dw, r.dh);
        } else {
          ctx.drawImage(o.video, r.ox, r.oy, r.dw, r.dh);
        }
        ctx.restore();
        if (o.landmarks) {
          drawSkeleton(ctx, o.landmarks, r, {
            mirror: o.mirror !== false,
            lineWidth: 3,
            dotR: 4.5,
          });
        }
      } else {
        ctx.fillStyle = MUTED;
        ctx.textAlign = 'center';
        ctx.font = '500 22px "Microsoft YaHei", system-ui, sans-serif';
        ctx.fillText('摄像头未开启', lx + leftW / 2, ly + lh / 2);
      }

      // 右：三维模型
      this._drawModel(ctx, lx + leftW + gap, ly, rightW, lh, o.labels !== false);
    } else {
      this._drawModel(ctx, PAD, top, STAGE_W - PAD * 2, bodyH, o.labels !== false);
    }

    // ---- 页脚 ----
    ctx.textAlign = 'left';
    ctx.fillStyle = MUTED;
    ctx.font = '400 17px "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillText(`运动解剖教学工具 · ${info.date || ''}`, PAD + 8, STAGE_H - 9);

    return this.canvas;
  }

  _drawModel(ctx, x, y, w, h, withLabels = true) {
    // 模型区整块用渲染器清屏色铺底，圆角裁切后再把贴图按原尺寸叠上去。
    // 不这么做时 grab() 的 contain 留边会露出另一种底色，图上就是两条竖线。
    ctx.save();
    ctx.fillStyle = MODEL_BG;
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, h, 18);
    ctx.fill();

    ctx.save();
    ctx.clip();
    const g = this.viewer.grab(w, h, MODEL_BG, this._modelBuf);
    ctx.drawImage(g.canvas, x, y);
    ctx.restore();

    ctx.stroke();
    ctx.restore();

    if (!withLabels) return;

    // 标签是 DOM，拍不到 —— 按投影坐标在 2D 画布上重画胶囊
    const { points } = this.viewer.labelScreenPoints();
    const sx = g.cssW ? g.dw / g.cssW : 1;
    for (const p of points) {
      const cx = x + g.ox + p.x * sx;
      const cy = y + g.oy + p.y * sx;
      // 引线：标签已外推到轮廓外，没有这条线就看不出它指的是哪块肌肉
      if (p.ax != null && p.ay != null) {
        const ax = x + g.ox + p.ax * sx;
        const ay = y + g.oy + p.ay * sx;
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = p.color || ACCENT;
        ctx.lineWidth = Math.max(1, 1.4 * sx);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ax, ay, Math.max(1.5, 2.4 * sx), 0, Math.PI * 2);
        ctx.fillStyle = p.color || ACCENT;
        ctx.globalAlpha = 0.7;
        ctx.fill();
        ctx.restore();
      }
      pill(ctx, cx, cy, p.text, p.color || ACCENT, { fontSize: 20 });
    }
  }

  /** 只出模型图（透明底，方便直接贴课件） */
  composeModelOnly() {
    return this.viewer.grab(1000, 1400, null).canvas;
  }

  toBlob(type = 'image/jpeg', quality = 0.92) {
    return new Promise((resolve) => this.canvas.toBlob(resolve, type, quality));
  }
}

// ---------------------------------------------------------------- 录像
export class Recorder {
  constructor() {
    this.rec = null;
    this.chunks = [];
    this.mime = '';
    this.ext = 'webm';
    this.startedAt = 0;
  }

  get active() {
    return !!this.rec && this.rec.state === 'recording';
  }

  /**
   * @param {MediaStream} stream
   * @param {{prefer?:'mp4'|'webm', bitrateMbps?:number}} opts
   */
  start(stream, opts = {}) {
    const { mime, ext } = pickMime(opts.prefer || 'mp4');
    if (!mime) throw new Error('当前环境不支持视频录制（MediaRecorder 无可用封装）');
    this.mime = mime;
    this.ext = ext;
    this.chunks = [];
    this.rec = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: Math.round((opts.bitrateMbps || 6) * 1e6),
    });
    this.rec.ondataavailable = (e) => {
      if (e.data && e.data.size) this.chunks.push(e.data);
    };
    this.rec.start(1000);
    this.startedAt = Date.now();
    return { mime, ext };
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.rec) return resolve(null);
      const rec = this.rec;
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mime });
        this.rec = null;
        this.chunks = [];
        resolve({ blob, ext: this.ext, mime: this.mime, ms: Date.now() - this.startedAt });
      };
      try {
        rec.stop();
      } catch {
        resolve(null);
      }
    });
  }
}

// ---------------------------------------------------------------- 教学卡片
const JOINTS_ZH = {
  knee_flexion: '膝屈曲', hip_flexion: '髋屈曲', elbow_flexion: '肘屈曲',
  shoulder_flexion: '肩屈曲', trunk_inclination: '躯干前倾',
  ankle_dorsiflexion: '踝背屈', shoulder_abduction: '肩外展',
  knee_valgus: '膝内扣', neck_shoulder_gap: '颈肩间距',
};

export function buildNoteMarkdown(payload) {
  const {
    time = '', action = '未识别', phase = '', confidence = 0,
    joints = {}, roles = {}, muscles = {}, comps = [],
  } = payload;
  const L = [];
  L.push(`# ${action}${phase ? ' · ' + phase : ''}`);
  L.push('');
  L.push(`- 时间：${time}`);
  L.push(`- 置信度：${Math.round(confidence * 100)}%（基于关节角与关键点可见度的推断，非肌电测量）`);

  const angles = Object.entries(joints)
    .filter(([k, v]) => JOINTS_ZH[k] && typeof v === 'number' && !Number.isNaN(v))
    .map(([k, v]) => `${JOINTS_ZH[k]} ${Math.round(v)}°`);
  if (angles.length) L.push(`- 关节角：${angles.join(' / ')}`);
  L.push('');

  const ROLE_ZH = { prime: '原动肌', synergist: '协同肌', antagonist: '拮抗肌', fixator: '固定肌' };
  for (const role of ['prime', 'synergist', 'antagonist', 'fixator']) {
    const ids = roles[role] || [];
    if (!ids.length) continue;
    L.push(`## ${ROLE_ZH[role]}`);
    for (const id of ids) {
      const m = muscles[id];
      if (!m) { L.push(`- ${id.replace('muscle.', '')}`); continue; }
      L.push(`### ${m.zh}${m.en ? `（${m.en}）` : ''}`);
      if (m.origin) L.push(`- 起点：${m.origin}`);
      if (m.insertion) L.push(`- 止点：${m.insertion}`);
      if (m.innervation) L.push(`- 神经：${m.innervation}`);
      if (m.notes) L.push(`- 要点：${m.notes}`);
      L.push('');
    }
  }

  if (comps.length) {
    L.push('## 代偿提示');
    for (const c of comps) L.push(`- **${c.zh}**：${c.text || ''}`);
    L.push('');
  }

  L.push('---');
  L.push('本卡片由「运动解剖教学工具」自动生成，供教学参考，不构成医学诊断。');
  return L.join('\n');
}

/**
 * 图谱模式下记录的是「某块肌肉」而不是「某个动作」，用动作卡片会得到一张
 * 只有标题的空文档。这里单独出一份肌肉页，起止点/神经/功能/体表定位都带上。
 */
export function buildMuscleMarkdown(m, time) {
  if (!m) return '';
  const L = [];
  L.push(`# ${m.zh}${m.en ? ` · ${m.en}` : ''}`);
  L.push('');
  if (time) L.push(`- 时间：${time}`);
  if (m.la) L.push(`- 拉丁名：${m.la}`);
  if (m.group) L.push(`- 所属：${m.group}`);
  L.push('');

  L.push('## 解剖');
  if (m.origin) L.push(`- 起点：${m.origin}`);
  if (m.insertion) L.push(`- 止点：${m.insertion}`);
  if (m.innervation) L.push(`- 神经支配：${m.innervation}`);
  L.push('');

  const acts = (m.actions || []).map((a) => a.motion).filter(Boolean);
  if (acts.length) {
    L.push('## 功能');
    for (const a of acts) L.push(`- ${a}`);
    L.push('');
  }
  if (m.palpation) {
    L.push('## 体表定位');
    L.push(m.palpation);
    L.push('');
  }
  if (m.commonIssues?.length) {
    L.push('## 常见问题与代偿');
    for (const x of m.commonIssues) L.push(`- ${x}`);
    L.push('');
  }
  if (m.notes) {
    L.push('## 教学要点');
    L.push(m.notes);
    L.push('');
  }
  if (m.evidence?.length) {
    L.push('## 依据');
    for (const x of m.evidence) L.push(`- ${x}`);
    L.push('');
  }
  L.push('---');
  L.push(`本卡片由「运动解剖教学工具」自动生成。${m.review === 'draft' ? '条目状态：待专家审核（草稿）。' : ''}`);
  return L.join('\n');
}
