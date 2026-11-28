// 摄像头 + 姿态推理
// 运行时用本地打包的 BlazePose（33 关键点，已离线化），不依赖任何 CDN
let poseLibLoading = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('脚本加载失败：' + src));
    document.head.appendChild(s);
  });
}

export async function ensurePoseLib(base = 'vendor/pose/') {
  if (window.Pose) return window.Pose;
  if (!poseLibLoading) {
    poseLibLoading = loadScript(base + 'pose.js').then(() => {
      if (!window.Pose) throw new Error('Pose 构造函数未导出');
      return window.Pose;
    });
  }
  return poseLibLoading;
}

const CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27],
  [24, 26], [26, 28], [27, 31], [28, 32], [0, 11], [0, 12],
];

/**
 * 把 33 点骨架画到 2D 画布上。
 * 抽出来是因为「记录截图」要在合成画布上重画一遍 —— 实景层是
 * <video> + 透明 canvas 叠出来的，WebGL 画布拍不到 DOM 上的骨架，
 * 只能按同样的映射再画一次。两处共用这一份，保证拍出来的和看到的一致。
 *
 * rect: { ox, oy, dw, dh } 视频在画布上的显示矩形（已含 letterbox 偏移）
 */
export function drawSkeleton(ctx, lm, rect, opts = {}) {
  if (!lm) return;
  const { ox, oy, dw, dh } = rect;
  const mirror = opts.mirror !== false;
  const lineWidth = opts.lineWidth ?? 2;
  const dotR = opts.dotR ?? 3;
  const px = (p) => [ox + (mirror ? 1 - p.x : p.x) * dw, oy + p.y * dh];

  ctx.strokeStyle = opts.stroke || 'rgba(255,255,255,0.85)';
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  for (const [a, b] of CONNECTIONS) {
    if (!lm[a] || !lm[b]) continue;
    const A = px(lm[a]), B = px(lm[b]);
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
  }
  ctx.stroke();

  ctx.fillStyle = opts.fill || '#ffd166';
  for (const i of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    if (!lm[i]) continue;
    const P = px(lm[i]);
    ctx.beginPath();
    ctx.arc(P[0], P[1], dotR, 0, Math.PI * 2);
    ctx.fill();
  }
}

export class PoseEngine {
  constructor({ video, canvas, onResult, onError }) {
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onResult = onResult;
    this.onError = onError;
    this.running = false;
    this.stream = null;
    this.pose = null;
    // 推理节流：原来每个 rAF（≈60fps）都跑一次推理，CPU 全被吃掉。
    // 教学场景 15~20fps 足够，且能让 3D 渲染拿到时间片。
    this.intervalMs = 50;
    this._lastSend = 0;
    this._busy = false;
    this._errCount = 0;
    // 采集分辨率与镜像都可在设置里改：对镜示范需要镜像，接外部相机后
    // 有时又必须关掉才不会左右颠倒
    this.width = 640;
    this.height = 480;
    this.mirror = true;
    this._loop = this._loop.bind(this);
  }

  setMirror(on) {
    this.mirror = !!on;
    document.getElementById('app')?.classList.toggle('no-mirror', !this.mirror);
  }

  setResolution(w, h) {
    this.width = w || 640;
    this.height = h || 480;
  }

  /** 推理间隔（毫秒）。设置面板的「每 X 秒识别一次」通过它落地。 */
  setInferenceInterval(ms) {
    this.intervalMs = Math.max(30, Math.min(5000, Number(ms) || 50));
  }

  async listCameras() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput');
  }

  async start(deviceId) {
    await this.stop();
    const constraints = {
      audio: false,
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: this.width },
        height: { ideal: this.height },
        frameRate: { ideal: 30, max: 30 },
      },
    };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (e) {
      throw new Error(this._explain(e));
    }
    this.video.srcObject = this.stream;
    await this.video.play();

    const Pose = await ensurePoseLib();
    if (!this.pose) {
      this.pose = new Pose({ locateFile: (f) => `vendor/pose/${f}` });
      this.pose.setOptions({
        modelComplexity: 1,
        smoothLandmarks: true,
        enableSegmentation: false,
        smoothSegmentation: false,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      this.pose.onResults((r) => this._results(r));
    }
    this.running = true;
    this._loop();
    return { ok: true, label: this.stream.getVideoTracks()[0]?.label || '' };
  }

  _explain(e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError')
      return '系统或应用拒绝了摄像头访问。请检查 Windows「设置 → 隐私和安全性 → 相机」。';
    if (n === 'NotFoundError' || n === 'OverconstrainedError')
      return '没有找到可用的摄像头，或该设备被其他程序占用。';
    if (n === 'NotReadableError') return '摄像头被其他程序独占（如会议软件），请关闭后重试。';
    return (e && e.message) || '未知错误';
  }

  async _loop() {
    if (!this.running) return;
    const now = performance.now();
    if (!this._busy && this.video.readyState >= 2 && now - this._lastSend >= this.intervalMs) {
      this._busy = true;
      this._lastSend = now;
      try {
        await this.pose.send({ image: this.video });
        this._errCount = 0;
      } catch (e) {
        // 原来这里把异常整个吞掉，用户只看到画面卡住却没有任何提示。
        // 连续失败时只报第一次，避免刷屏。
        this._errCount++;
        if (this._errCount === 1 && this.onError) this.onError(e);
      } finally {
        this._busy = false;
      }
    }
    requestAnimationFrame(this._loop);
  }

  _results(r) {
    // 视频是 object-fit: contain —— 它只占据格子的一部分，四周有留白。
    // 原来直接用 clientWidth/clientHeight 当绘制区域，4:3 的视频放进 1:1 的格子时
    // 骨架会上下错位上百像素，看起来「人和骨架对不上」。
    const cw = this.canvas.clientWidth || 640;
    const ch = this.canvas.clientHeight || 480;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(cw * dpr);
    const ph = Math.round(ch * dpr);
    if (this.canvas.width !== pw) this.canvas.width = pw;
    if (this.canvas.height !== ph) this.canvas.height = ph;

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // 之后统一按 CSS 像素作图
    ctx.clearRect(0, 0, cw, ch);

    const vw = this.video.videoWidth || 4;
    const vh = this.video.videoHeight || 3;
    const fit = Math.min(cw / vw, ch / vh);
    const dw = vw * fit;
    const dh = vh * fit;
    const ox = (cw - dw) / 2;
    const oy = (ch - dh) / 2;

    const lm = r.poseLandmarks;
    const world = r.poseWorldLandmarks;
    if (lm) {
      drawSkeleton(ctx, lm, { ox, oy, dw, dh }, {
        mirror: this.mirror,
        lineWidth: Math.max(2, cw / 320),
        dotR: Math.max(2.5, cw / 260),
      });
    }
    if (this.onResult) this.onResult({ landmarks: lm, world });
  }

  async stop() {
    this.running = false;
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    if (this.video) this.video.srcObject = null;
    // 释放推理后端：原来只停摄像头，wasm 与 GPU 上下文一直挂着，
    // 反复进出实景模式会累积占用。
    try {
      await this.pose?.close?.();
    } catch {
      /* 关闭失败不影响停止流程 */
    }
    this.pose = null;
    this._busy = false;
    this._errCount = 0;
  }
}
