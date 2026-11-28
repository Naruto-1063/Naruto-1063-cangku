// Electron 主进程：运动解剖教学工具
// 设计要点：
//   1) 自定义 app:// 协议 —— file:// 下 WebAssembly / ES 模块会被 CORS 拦死
//   2) 绿色免安装：所有数据写 %APPDATA%\<name>，不写注册表
//   3) 投影副屏：独立全屏窗口，主屏保留控制台
//   4) 摄像头权限：绿色版无法自动打开 Windows 系统开关，失败时弹图文引导
const { app, BrowserWindow, protocol, session, ipcMain, screen, shell, dialog, desktopCapturer } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const RENDERER_ROOT = path.join(__dirname, 'renderer');
const isDev = process.argv.includes('--dev');
const SMOKE = process.env.ANATOMY_SMOKE === '1' || process.env.ANATOMY_SMOKE === '2';
const SMOKE_DEEP = process.env.ANATOMY_SMOKE === '2';

// 单实例：避免教师双击两次出现两个窗口
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

// ---------- 日志（仅冒烟测试用） ----------
function log(line) {
  if (!SMOKE) return;
  try {
    fs.appendFileSync(
      path.join(path.dirname(app.getPath('exe')), 'smoke.log'),
      `${new Date().toISOString()} ${line}\n`
    );
  } catch (e) {}
}

// ---------- 用户数据目录 ----------
function dataDir() {
  const dir = path.join(app.getPath('userData'), 'data');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  return dir;
}

// ---------- 协议 ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.binarypb': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.task': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

function registerProtocol() {
  protocol.handle('app', async (req) => {
    try {
      const url = new URL(req.url);
      let rel = decodeURIComponent(url.pathname);
      if (!rel || rel === '/') rel = '/index.html';
      const full = path.join(RENDERER_ROOT, path.normalize(rel).replace(/^[/\\]+/, ''));
      if (!full.startsWith(RENDERER_ROOT)) {
        return new Response('forbidden', { status: 403 });
      }
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
        return new Response('not found: ' + rel, { status: 404 });
      }
      const ext = path.extname(full).toLowerCase();
      const body = await fs.promises.readFile(full);
      // .bin 是 25MB 几何 / 2MB 蒙皮，启动时读它们占了 IO 的大头。
      // 一律 no-cache 会让每次启动都重新走一遍协议往返；打包后文件不会变，
      // 所以二进制给长缓存。html/js/css 仍走 no-cache，避免开发期看到旧代码。
      const immutable = ext === '.bin' || ext === '.png' || ext === '.jpg';
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': MIME[ext] || 'application/octet-stream',
          'cache-control': immutable ? 'public, max-age=86400' : 'no-cache',
        },
      });
    } catch (e) {
      return new Response('error: ' + e.message, { status: 500 });
    }
  });
}

// ---------- 摄像头权限 ----------
function grantMediaPermissions() {
  const allowed = ['media', 'camera', 'audioCapture', 'videoCapture', 'display-capture'];
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(allowed.includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) =>
    allowed.includes(permission)
  );

  // 整窗录屏：Electron 33 的现代写法是 getDisplayMedia + 这个 handler。
  // 老式的 getUserMedia({ mandatory: { chromeMediaSource } }) 已经不可靠。
  // 默认直接把本应用的主窗当作采集源，不弹系统选择框（教学场景没有别的可录）。
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        // 必须是非零尺寸：thumbnailSize 给 0 时部分驱动/Windows 版本返回的
        // source 不稳定，id 与 getMediaSourceId() 匹配不上，进而触发下面那个
        // 「兜底拿 sources[0]」——结果录到的是别的窗口或桌面，用户看到的就是
        // 「录了个寂寞」。给一个小缩略图既便宜又能保证 source 可匹配。
        thumbnailSize: { width: 320, height: 180 },
      });
      const own =
        sources.find((s) => mainWin && !mainWin.isDestroyed() && s.id === mainWin.getMediaSourceId()) ||
        sources.find((s) => /运动解剖|Anatomy/.test(s.name));
      if (own) return callback({ video: own });
      // 匹配不到就拒绝，绝不静默换成 sources[0]：
      // 宁可让它报错，也不能录一段「别的窗口」当教学视频。
      console.warn('[capture] 未找到本应用窗口，拒绝整窗录制');
      callback({});
    } catch (e) {
      callback({});
    }
  }, { useSystemPicker: false });
}

// ---------- 窗口 ----------
let mainWin = null;
let projWin = null;

function createMainWindow() {
  let bounds = { width: 1600, height: 900 };
  try {
    const st = JSON.parse(fs.readFileSync(path.join(dataDir(), 'window.json'), 'utf8'));
    if (st && st.width > 800 && st.height > 600) bounds = st;
  } catch (e) {}

  const isProjection = process.argv.includes('--projection');
  mainWin = new BrowserWindow({
    ...bounds,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#ece7dd',
    title: '运动解剖教学工具',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  if (process.env.ANATOMY_SIZE) {
    const [w, h] = process.env.ANATOMY_SIZE.split('x').map(Number);
    if (w > 400 && h > 300) mainWin.setSize(w, h);
  }
  mainWin.loadURL('app://local/index.html');

  // 启动自检（仅当设置了 ANATOMY_BOOTLOG 时启用）：
  // 本机 localhost 的 HTTP 访问被拦，CDP 读不到渲染进程状态，于是让主进程
  // 直接把「加载遮罩是否消失 / 系统面板是否生成 / 有无启动错误」写进文件。
  // 这是唯一能在无截图环境下证明 app 真的进到主界面的办法。
  if (process.env.ANATOMY_BOOTLOG) {
    // 把渲染进程的 console 也落盘：皮肤壳装载失败只会 console.warn，不抓看不到
    try {
      mainWin.webContents.on('console-message', (_e, level, message) => {
        try { fs.appendFileSync(process.env.ANATOMY_BOOTLOG + '.console', `[${level}] ${message}\n`); } catch (e) {}
      });
    } catch (e) {}
    const t0 = Date.now();
    const tick = setInterval(async () => {
      try {
        const js = "JSON.stringify({err:(window.__BOOT_ERR__||''),parts:(window.__ANATOMY_DIAG__&&window.__ANATOMY_DIAG__.parts)||0,grid:(document.querySelector('#sysGrid')?document.querySelector('#sysGrid').children.length:-1),mask:(document.getElementById('bootMask')?'present':'removed'),note:(document.getElementById('bootNote')?document.getElementById('bootNote').textContent:''),status:(document.getElementById('statusLeft')?document.getElementById('statusLeft').textContent:''),shell:(window.__ANATOMY_DIAG__&&window.__ANATOMY_DIAG__.viewer&&window.__ANATOMY_DIAG__.viewer.meshShell)?1:0,shellVis:(window.__ANATOMY_DIAG__&&window.__ANATOMY_DIAG__.viewer&&window.__ANATOMY_DIAG__.viewer.meshShell&&window.__ANATOMY_DIAG__.viewer.meshShell.visible)?1:0})";
        const r = await mainWin.webContents.executeJavaScript(js);
        fs.writeFileSync(process.env.ANATOMY_BOOTLOG, r);
        const o = JSON.parse(r);
        if (o.mask === 'removed' || Date.now() - t0 > 30000) {
          clearInterval(tick);
          if (process.env.ANATOMY_BOOTLOG_EXIT) app.quit();
        }
        // 截图通道：本机没有可用的 CDP 截图，用主进程 capturePage 落盘，
        // 配合 ANATOMY_SHOT_JS 可以先点开关/选肌肉，再截「那个状态」。
        if (process.env.ANATOMY_SHOT && o.mask === 'removed' && !global.__shotDone) {
          global.__shotDone = true;
          setTimeout(async () => {
            try {
              if (process.env.ANATOMY_SHOT_JS) {
                await mainWin.webContents.executeJavaScript(process.env.ANATOMY_SHOT_JS);
                await new Promise((r) => setTimeout(r, 1200));
              }
              const img = await mainWin.webContents.capturePage();
              fs.writeFileSync(process.env.ANATOMY_SHOT, img.toPNG());
            } catch (e) { /* 截图失败不影响启动 */ }
            if (process.env.ANATOMY_SHOT_EXIT) app.quit();
          }, 2500);
        }
      } catch (e) { /* 页面还在加载 */ }
    }, 2000);
  }

  mainWin.once('ready-to-show', () => {
    mainWin.show();
    // 默认最大化打开（用户可手动还原/拖动）；截图模式下保持固定尺寸
    if (!process.env.ANATOMY_SIZE) mainWin.maximize();
  });

  mainWin.on('resize', () => {
    if (!mainWin || mainWin.isDestroyed()) return;
    try {
      fs.writeFileSync(path.join(dataDir(), 'window.json'), JSON.stringify(mainWin.getBounds()));
    } catch (e) {}
  });

  if (isDev) mainWin.webContents.openDevTools({ mode: 'detach' });

  if (SMOKE) {
    mainWin.webContents.on('console-message', (_e, level, message) => {
      log(`[renderer:${level}] ${message}`);
    });
    mainWin.webContents.on('did-finish-load', () => {
      log('did-finish-load');
      if (SMOKE_DEEP) {
        setTimeout(async () => {
          try {
            const r = await mainWin.webContents.executeJavaScript(`(async () => {
              const out = {};
              const scene = ${JSON.stringify(process.env.ANATOMY_SCENE || 'default')};
              // 静止对照：什么都不改，直接截一张原始姿态，用于和摆姿势后的图对比
              if (scene === 'rest') { out.ok = true; return out; }
              if (scene === 'pose') {
                document.querySelector('.mode-btn[data-mode="pose"]')?.click();
                await new Promise((r) => setTimeout(r, 3500));
                out.camError = document.querySelector('#camReason')?.textContent || null;
                out.camVisible = !document.querySelector('#camEmpty')?.classList.contains('hidden');
                return out;
              }
              // 蒙皮验证：注入「抬右臂 + 屈左肘」的人工姿势，检查模型是否跟随变形
              if (scene === 'skin') {
                const v = window.__ANATOMY_VIEWER__;
                const drv = window.__ANATOMY_DRIVER__;
                if (!v || !drv) { out.err = 'missing viewer/driver'; return out; }
                out.skinReady = v.skinReady;
                out.boneCount = drv.skel.bones.length;
                const J = drv.skel.joints;
                const hc = [
                  (J.hipL[0] + J.hipR[0]) / 2,
                  (J.hipL[1] + J.hipR[1]) / 2,
                  (J.hipL[2] + J.hipR[2]) / 2,
                ];
                const toMp = (p) => ({
                  x: p[0] - hc[0], y: -(p[1] - hc[1]), z: -(p[2] - hc[2]), visibility: 1,
                });
                const rotZ = (p, c, deg) => {
                  const vx = p[0] - c[0], vy = p[1] - c[1];
                  const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
                  return [c[0] + vx * ca - vy * sa, c[1] + vx * sa + vy * ca, p[2]];
                };
                const rotX = (p, c, deg) => {
                  const vy = p[1] - c[1], vz = p[2] - c[2];
                  const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
                  return [p[0], c[1] + vy * ca - vz * sa, c[2] + vy * sa + vz * ca];
                };
                const ov = {};
                // 右臂绕肩向外上抬 85°
                ov.elbowR = rotZ(J.elbowR, J.shoulderR, -85);
                ov.wristR = rotZ(J.wristR, J.shoulderR, -85);
                // 左肘屈曲 90°（绕肘，前臂向前上）
                ov.wristL = rotX(J.wristL, J.elbowL, -95);
                // 左腿抬起（髋屈曲 70°）
                ov.kneeL = rotX(J.kneeL, J.hipL, -70);
                ov.ankleL = rotX(J.ankleL, J.hipL, -70);

                const map = [
                  [11, 'shoulderL'], [12, 'shoulderR'], [13, 'elbowL'], [14, 'elbowR'],
                  [15, 'wristL'], [16, 'wristR'], [23, 'hipL'], [24, 'hipR'],
                  [25, 'kneeL'], [26, 'kneeR'], [27, 'ankleL'], [28, 'ankleR'],
                  [31, 'toeL'], [32, 'toeR'],
                ];
                const lms = new Array(33).fill(null).map(() => ({ x: 0, y: 0, z: 0, visibility: 1 }));
                for (const pair of map) lms[pair[0]] = toMp(ov[pair[1]] || J[pair[1]]);
                lms[0] = toMp(J.nose);

                v.setSkinEnabled(true);
                v.setBones(drv.update(lms, 1000));
                v.setView(${JSON.stringify(process.env.ANATOMY_SKIN_VIEW || 'front')});
                out.applied = 'rightArm85_leftElbow95_leftHip70';
                out.skinOn = v.skinEnabled;
                // 跟随开关的接线验证：点一下关、再点一下开，回读状态
                const cb = document.querySelector('#swFollow');
                if (cb) {
                  out.followBefore = cb.checked;
                  cb.click();
                  out.skinOnAfterOff = v.skinEnabled;
                  cb.click();
                  out.followAfter = cb.checked;
                  out.skinOnAfterOn = v.skinEnabled;
                }
                // 逐帧压力：每帧都重算骨矩阵并上传，复现实景链路的真实负载
                out.fps = await new Promise((res) => {
                  let n = 0;
                  const t0 = performance.now();
                  const tick = () => {
                    n++;
                    const jitter = Math.sin(n * 0.3) * 0.004;
                    const w2 = lms.map((p) => ({ x: p.x + jitter, y: p.y, z: p.z, visibility: 1 }));
                    v.setBones(drv.update(w2, 16));
                    if (performance.now() - t0 < 1500) requestAnimationFrame(tick);
                    else res(Math.round(n / ((performance.now() - t0) / 1000)));
                  };
                  requestAnimationFrame(tick);
                });
                return out;
              }
              const pickLayer = scene === 'layer30' ? '30' : '60';
              const chip = document.querySelector('#layerChips button[data-layer="' + pickLayer + '"]');
              if (chip) chip.click();
              out.layer = document.querySelector('#layerName')?.textContent;
              const v = window.__ANATOMY_VIEWER__;
              const isMuscle = (p) => p.kind === 'muscle';
              const idx = v ? v.atlas.parts.findIndex((p) => isMuscle(p) && p.muscle === 'muscle.pectoralis_major') : -1;
              out.targetIdx = idx;
              const sp = idx >= 0 ? v.screenPosOf(idx) : null;
              out.screen = sp;
              const hit = sp ? v.pick(sp.x, sp.y) : null;
              out.hit = hit ? { zh: hit.part.zh, kind: hit.part.kind, muscle: hit.part.muscle } : null;
              if (hit && hit.part.muscle) {
                window.__ANATOMY_SELECT__(hit.part.muscle);
              }
              out.card = document.querySelector('#card')?.querySelector('.zh')?.textContent || null;
              // 测试剖切
              if (scene === 'cut') document.querySelector('#cutChips button[data-cut="coronal"]')?.click();
              else document.querySelector('#cutChips button[data-cut=""]')?.click();
              document.querySelector('#viewChips button[data-view="front"]')?.click();
              return out;
            })()`);
            log('DEEP ' + JSON.stringify(r));
          } catch (e) {
            log('DEEP_FAIL ' + e.message);
          }
        }, 5000);
      }
      const wait = SMOKE_DEEP ? 12000 : 6000;
      setTimeout(async () => {
        try {
          const img = await mainWin.webContents.capturePage();
          const outDir = path.dirname(app.getPath('exe'));
          fs.writeFileSync(path.join(outDir, 'smoke.png'), img.toPNG());
          const state = await mainWin.webContents.executeJavaScript(
            'window.__ANATOMY_STATE__ ? JSON.stringify(window.__ANATOMY_STATE__) : "{}"'
          );
          fs.writeFileSync(path.join(outDir, 'smoke-state.json'), state);
          log('SMOKE_OK');
        } catch (e) {
          log('SMOKE_FAIL ' + e.message);
        }
        app.quit();
      }, wait);
    });
  }
}

// ---------- 投影副屏 ----------
// 开发期验收用：单显示器也能把副屏开成一个 1280×720 的普通窗口，
// 否则「副屏到底跟不跟动作」只能到教室现场才知道。默认关闭，不影响正常使用。
const PROJ_DEV = process.env.ANATOMY_PROJ_DEV === '1';

function openProjection(displayId) {
  const displays = screen.getAllDisplays();
  const target = displays.find((d) => String(d.id) === String(displayId));
  if (displays.length < 2 && !PROJ_DEV) {
    return { ok: false, reason: 'single-display' };
  }
  if (!target && !PROJ_DEV) return { ok: false, reason: 'no-display' };
  if (projWin && !projWin.isDestroyed()) {
    if (!PROJ_DEV) projWin.setFullScreen(true);
    return { ok: true };
  }
  const box = PROJ_DEV
    ? { x: 80, y: 60, width: 1280, height: 720 }
    : target.bounds;
  projWin = new BrowserWindow({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    backgroundColor: '#ece7dd',
    frame: PROJ_DEV,
    fullscreen: !PROJ_DEV,
    title: '投影视图',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  projWin.loadURL('app://local/index.html?view=projection');
  projWin.on('closed', () => {
    projWin = null;
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('projection:closed');
  });
  return { ok: true };
}

// ---------- IPC ----------
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  dataDir: dataDir(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
}));
ipcMain.handle('display:list', () =>
  screen.getAllDisplays().map((d) => ({
    id: d.id,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
    primary: d.id === screen.getPrimaryDisplay().id,
  }))
);
ipcMain.handle('projection:open', (_e, displayId) => openProjection(displayId));
ipcMain.handle('projection:close', () => {
  if (projWin && !projWin.isDestroyed()) projWin.close();
  return { ok: true };
});
// 整窗录制的窗口保护。
// 系统窗口捕获（WGC）开始采集时可能把目标窗口推离前台 —— 全仓库并没有
// mainWin.minimize()，但用户实测录完只剩桌面。这里在采集期间把窗口钉在最前，
// 并记录/还原最大化状态，保证「录到的就是正在操作的那个窗口」。
let captureState = null;
ipcMain.handle('capture:begin', () => {
  if (!mainWin || mainWin.isDestroyed()) return null;
  captureState = {
    max: mainWin.isMaximized(),
    min: mainWin.isMinimized(),
    top: mainWin.isAlwaysOnTop(),
  };
  if (captureState.min) mainWin.restore();
  mainWin.setAlwaysOnTop(true, 'screen-saver');
  return captureState;
});
ipcMain.handle('capture:end', () => {
  if (!mainWin || mainWin.isDestroyed()) { captureState = null; return true; }
  const st = captureState;
  captureState = null;
  if (!st) return true;
  if (!st.top) mainWin.setAlwaysOnTop(false);
  if (st.min) mainWin.minimize();
  else if (st.max && !mainWin.isMaximized()) mainWin.maximize();
  return true;
});

ipcMain.handle('app:toggle-fullscreen', () => {
  if (!mainWin) return false;
  const next = !mainWin.isFullScreen();
  mainWin.setFullScreen(next);
  return next;
});
ipcMain.handle('app:open-camera-settings', async () => {
  await shell.openExternal('ms-settings:privacy-webcam');
  return true;
});
ipcMain.handle('app:open-datadir', async () => {
  await shell.openPath(dataDir());
  return true;
});

// ---------- 设置（%APPDATA%\<name>\settings.json） ----------
// 故意不用 localStorage：它跟着 app:// 的 origin 走，换机型/重装/清缓存就丢，
// 而且用户看不见、备份不了。放在 userData 里可以直接拷走。
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

ipcMain.handle('settings:load', () => {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return null;
  }
});
ipcMain.handle('settings:save', (_e, obj) => {
  try {
    const p = settingsFile();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(obj, null, 1), 'utf8');
    return { ok: true, path: p };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
});

// ---------- 记录目录 ----------
function defaultRecordDir() {
  // documents 下而不是 userData：用户要能直接进文件夹拿图、发微信
  return path.join(app.getPath('documents'), 'AnatomyRecords');
}
function safeUnder(root, rel) {
  const r = path.resolve(root);
  const t = path.resolve(root, rel || '.');
  if (t !== r && !t.startsWith(r + path.sep)) return null;
  return t;
}

ipcMain.handle('records:defaultDir', () => defaultRecordDir());

ipcMain.handle('record:save', (_e, { dir, rel, files } = {}) => {
  try {
    const root = dir || defaultRecordDir();
    const target = safeUnder(root, rel);
    if (!target) return { ok: false, reason: '目标路径越界' };
    fs.mkdirSync(target, { recursive: true });
    for (const f of files || []) {
      const p = path.join(target, path.basename(f.name));
      if (f.kind === 'bytes') fs.writeFileSync(p, Buffer.from(f.data));
      else if (f.kind === 'base64') {
        const s = String(f.data);
        fs.writeFileSync(p, Buffer.from(s.slice(s.indexOf(',') + 1), 'base64'));
      } else fs.writeFileSync(p, String(f.data), 'utf8');
    }
    return { ok: true, dir: target };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
});

/** 列记录：只读 thumb.jpg（拍的时候顺手缩的 160px 小图），不读整张 300KB 大图 */
ipcMain.handle('records:list', (_e, { dir, limit = 40 } = {}) => {
  const root = dir || defaultRecordDir();
  const out = [];
  try {
    if (!fs.existsSync(root)) return { ok: true, dir: root, items: [] };
    for (const day of fs.readdirSync(root).sort().reverse()) {
      const dayDir = path.join(root, day);
      if (!fs.statSync(dayDir).isDirectory()) continue;
      for (const rec of fs.readdirSync(dayDir).sort().reverse()) {
        const recDir = path.join(dayDir, rec);
        if (!fs.statSync(recDir).isDirectory()) continue;
        let meta = null;
        try { meta = JSON.parse(fs.readFileSync(path.join(recDir, 'meta.json'), 'utf8')); } catch {}
        let thumb = '';
        try {
          const b = fs.readFileSync(path.join(recDir, 'thumb.jpg'));
          thumb = 'data:image/jpeg;base64,' + b.toString('base64');
        } catch {}
        // 教学卡片一并带出来，抽屉里「复制卡片」就不用再走一次 IPC。
        // 单个文件几十 KB，40 条也就一两 MB。
        let note = '';
        try { note = fs.readFileSync(path.join(recDir, 'note.md'), 'utf8').slice(0, 40000); } catch {}
        out.push({
          day, name: rec, dir: recDir,
          time: meta?.time || '', action: meta?.action || '', phase: meta?.phase || '',
          label: meta?.label || '',
          thumb, note,
          hasVideo: fs.existsSync(path.join(recDir, 'clip.' + (meta?.videoExt || 'mp4'))),
        });
        if (out.length >= limit) return { ok: true, dir: root, items: out };
      }
    }
    return { ok: true, dir: root, items: out };
  } catch (e) {
    return { ok: false, reason: e.message, dir: root, items: out };
  }
});

ipcMain.handle('app:pick-dir', async (_e, current) => {
  const r = await dialog.showOpenDialog(mainWin, {
    title: '选择文件夹',
    defaultPath: current || undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('app:open-path', async (_e, p) => {
  if (!p) return { ok: false };
  fs.mkdirSync(p, { recursive: true });
  await shell.openPath(p);
  return { ok: true };
});
ipcMain.handle('app:reveal', (_e, p) => {
  if (p) shell.showItemInFolder(p);
  return { ok: true };
});

// 舞台状态同步：主窗 -> 副窗
ipcMain.on('stage:update', (_e, payload) => {
  if (projWin && !projWin.isDestroyed()) projWin.webContents.send('stage:update', payload);
});
// 骨骼矩阵：30Hz、1.2KB/帧，和 stage:update 的 120ms 防抖分开走
ipcMain.on('stage:pose', (_e, flat) => {
  if (projWin && !projWin.isDestroyed()) projWin.webContents.send('stage:pose', flat);
});
ipcMain.on('proj:ready', () => {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('proj:ready');
});

app.on('second-instance', () => {
  if (mainWin) {
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.focus();
  }
});

app.whenReady().then(() => {
  log(`appPath=${app.getAppPath()} dirname=${__dirname} scene=${process.env.ANATOMY_SCENE || '-'}`);
  registerProtocol();
  grantMediaPermissions();
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => app.quit());
