// 双端统一平台抽象层（自动适配 本地 Web 浏览器 / 微信小游戏）
export const isWechat = typeof wx !== 'undefined' && typeof wx.createCanvas === 'function';

function getWindowInfo() {
  if (isWechat) {
    if (typeof wx.getWindowInfo === 'function') return wx.getWindowInfo();
    return wx.getSystemInfoSync();
  }
  return {
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    pixelRatio: window.devicePixelRatio || 1,
    safeArea: { top: 0 },
  };
}

export const platform = {
  isWechat,

  /**
   * 初始化画布并返回统一逻辑坐标变换器
   */
  initCanvas(logicalW, logicalH) {
    let canvas;
    let ctx;
    let offsetX = 0;
    let offsetY = 0;
    let scale = 1;
    let dpr = 1;
    let screenW = logicalW;
    let screenH = logicalH;

    if (isWechat) {
      canvas = wx.createCanvas();
      ctx = canvas.getContext('2d');
    } else {
      canvas = document.getElementById('game-canvas');
      ctx = canvas.getContext('2d');
    }

    const resize = () => {
      const info = getWindowInfo();
      screenW = info.windowWidth || logicalW;
      screenH = info.windowHeight || logicalH;
      dpr = Math.min(info.pixelRatio || 1, 2);

      if (isWechat) {
        canvas.width = Math.floor(screenW * dpr);
        canvas.height = Math.floor(screenH * dpr);
        scale = Math.min(screenW / logicalW, screenH / logicalH);
        offsetX = (screenW - logicalW * scale) / 2;
        offsetY = (screenH - logicalH * scale) / 2;
      } else {
        const aspect = logicalW / logicalH;
        let cssW = screenW;
        let cssH = screenW / aspect;
        if (cssH > screenH) {
          cssH = screenH;
          cssW = screenH * aspect;
        }
        canvas.style.width = `${Math.floor(cssW)}px`;
        canvas.style.height = `${Math.floor(cssH)}px`;
        canvas.width = Math.floor(logicalW * dpr);
        canvas.height = Math.floor(logicalH * dpr);
        scale = cssW / logicalW;
        offsetX = 0;
        offsetY = 0;
      }
    };

    const beginFrame = () => {
      if (isWechat) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        // 填充超宽/长屏两侧安全底色
        ctx.fillStyle = '#1B2536';
        ctx.fillRect(0, 0, screenW, screenH);
        ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);
        ctx.clearRect(0, 0, logicalW, logicalH);
      } else {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, logicalW, logicalH);
      }
    };

    const toLogical = (clientX, clientY) => {
      if (isWechat) {
        return {
          x: (clientX - offsetX) / scale,
          y: (clientY - offsetY) / scale,
        };
      }
      const rect = canvas.getBoundingClientRect();
      return {
        x: (clientX - rect.left) / scale,
        y: (clientY - rect.top) / scale,
      };
    };

    resize();

    if (isWechat) {
      if (typeof wx.onWindowResize === 'function') wx.onWindowResize(resize);
    } else {
      window.addEventListener('resize', resize);
    }

    return { canvas, ctx, resize, beginFrame, toLogical };
  },

  /**
   * 顶部刘海/胶囊安全区偏移（转换为逻辑像素）
   */
  getSafeTopLogical(logicalH) {
    if (!isWechat) return 0;
    try {
      const info = getWindowInfo();
      const topPx = info.safeArea ? info.safeArea.top : (info.statusBarHeight || 0);
      const ratio = logicalH / Math.max(1, info.windowHeight || logicalH);
      // 预留少量缓冲，保证左上角关卡与暂停按钮不贴刘海
      return Math.min(72, Math.max(0, Math.round(topPx * ratio * 0.55)));
    } catch {
      return 24;
    }
  },

  createImage(src) {
    const img = isWechat ? wx.createImage() : new Image();
    img.src = src;
    return img;
  },

  getStorage(key) {
    try {
      if (isWechat) {
        const v = wx.getStorageSync(key);
        return v ? JSON.parse(v) : null;
      }
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  setStorage(key, value) {
    try {
      const str = JSON.stringify(value);
      if (isWechat) wx.setStorageSync(key, str);
      else localStorage.setItem(key, str);
    } catch {
      // 忽略存储配额限制
    }
  },

  bindPointerDown(canvas, onPoint) {
    if (isWechat) {
      wx.onTouchStart((res) => {
        const t = res.touches && res.touches[0];
        if (t) onPoint(t.clientX, t.clientY);
      });
    } else {
      canvas.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        onPoint(ev.clientX, ev.clientY);
      });
    }
  },

  onLifecycle(onHide, onShow) {
    if (isWechat) {
      wx.onHide(() => { if (onHide) onHide(); });
      wx.onShow(() => { if (onShow) onShow(); });
    } else {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { if (onHide) onHide(); }
        else { if (onShow) onShow(); }
      });
    }
  },

  vibrateShort() {
    try {
      if (isWechat) {
        wx.vibrateShort({ type: 'light' });
      } else if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(15);
      }
    } catch {
      // 忽略不支持震动的环境
    }
  },

  createAudio(src, loop = false, volume = 1.0) {
    if (isWechat) {
      const ctx = wx.createInnerAudioContext();
      ctx.src = src;
      ctx.loop = loop;
      ctx.volume = volume;
      return {
        play: () => {
          try {
            if (!loop) ctx.stop();
            ctx.play();
          } catch {}
        },
        pause: () => { try { ctx.pause(); } catch {} },
        stop: () => { try { ctx.stop(); } catch {} },
        setVolume: (v) => { try { ctx.volume = v; } catch {} },
      };
    }
    const audioEl = new Audio(src);
    audioEl.loop = loop;
    audioEl.volume = volume;
    audioEl.preload = 'auto';
    return {
      play: () => {
        try {
          if (!loop) audioEl.currentTime = 0;
          const p = audioEl.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
      },
      pause: () => { try { audioEl.pause(); } catch {} },
      stop: () => {
        try {
          audioEl.pause();
          audioEl.currentTime = 0;
        } catch {}
      },
      setVolume: (v) => { audioEl.volume = v; },
    };
  },

  setupWechatShare(title = '解压超解压！超治愈的像素车车消除') {
    if (!isWechat) return;
    try {
      wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
      wx.onShareAppMessage(() => ({
        title,
        imageUrl: 'assets/ui/home_bg.jpg',
      }));
    } catch {}
  },
};
