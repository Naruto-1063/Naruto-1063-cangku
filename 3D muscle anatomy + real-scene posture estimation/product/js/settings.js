// 设置：默认值 + 落盘 + 读取
//
// 存储位置是 %APPDATA%\AnatomyAtlas\settings.json（由主进程负责读写），
// 不用 localStorage —— 它跟着 app:// 的 origin 走，换机型、重装、清缓存都会丢，
// 用户看不见也备份不了。

export const DEFAULTS = {
  // 显示与性能
  renderScale: 1,          // 1 / 0.667 / 0.5
  ghostOpacity: 13,        // 幽灵透明度（百分比）
  skinOpacity: 100,        // 头部皮肤不透明度（百分比）。100=实心，1~99=玻璃，0=隐藏
  showLabels: true,        // 三维视图上的肌肉标签
  showAngles: true,        // 实景面板的关节角度网格（隐藏后仍保留动作识别）
  sex: 'male',             // 'male' | 'female'：生殖系统按性别切换

  // 实景与识别
  inferenceMs: 50,         // 推理间隔，毫秒
  poseTau: 70,             // 姿势平滑时间常数，毫秒（SkeletonDriver.tau 的 1000 倍）
  skinFollow: true,        // 进实景默认开启三维跟随

  // 相机
  cameraDevice: '',        // deviceId，空 = 系统默认
  cameraW: 640,
  cameraH: 480,
  mirrorCam: true,

  // 投屏
  projectionDisplay: '',   // displayId，空 = 自动找副屏

  // 记录与录像
  recordDir: '',           // 空 = documents/AnatomyRecords
  imageQuality: 92,        // JPEG 质量
  videoFormat: 'mp4',      // mp4 | webm
  videoBitrate: 6,         // Mbps
  recordScope: 'stage',    // stage（教学画面）| window（整窗）
  // 一次性迁移标记：旧配置若是 window，会切回 stage（见 merge 里的说明）
  scopeFix: 0,
  recordMic: false,
  delaySeconds: 5,

  // 快捷键（仅应用内生效）
  hotkeys: {
    capture: 'F2',
    delayCapture: 'F3',
    record: 'F4',
    reset: 'R',
    fullscreen: 'F',
  },
};

const HOTKEY_LABELS = {
  capture: '一键记录',
  delayCapture: '延迟记录',
  record: '开始/停止录像',
  reset: '复位视角',
  fullscreen: '全屏',
};
export { HOTKEY_LABELS };

let cache = JSON.parse(JSON.stringify(DEFAULTS));
let ready = false;

function merge(saved) {
  const out = { ...DEFAULTS, ...(saved || {}) };
  out.hotkeys = { ...DEFAULTS.hotkeys, ...(saved?.hotkeys || {}) };
  // 数值型字段可能被手改成字符串（用户直接编辑 json），统一成数字
  for (const k of ['renderScale', 'ghostOpacity', 'skinOpacity', 'inferenceMs', 'poseTau', 'cameraW', 'cameraH', 'imageQuality', 'videoBitrate', 'delaySeconds', 'sex']) {
    const v = Number(out[k]);
    out[k] = Number.isFinite(v) ? v : DEFAULTS[k];
  }
  // 一次性迁移：整窗录制在部分 Windows 机器上会把窗口推离前台 —— 用户实测
  // 「录制时应用自动最小化，录了个寂寞」。旧配置里是 window 的，第一次启动
  // 切回教学画面并打标；用户之后仍可在设置里手动改回 window（scopeFix 已是 1，
  // 不会再被覆盖），那条路径有 capture:begin/end 的窗口保护兜着。
  if (out.recordScope === 'window' && !out.scopeFix) {
    out.recordScope = 'stage';
    out.scopeFix = 1;
  }
  out.scopeFix = out.scopeFix ? 1 : 0;
  return out;
}

export async function loadSettings() {
  if (ready) return cache;
  let saved = null;
  try {
    saved = await window.host?.settings?.load?.();
  } catch {
    saved = null;
  }
  cache = merge(saved);
  // 迁移结果要立刻落盘，否则用户不改设置就永远在内存里迁一次
  if (saved && saved.recordScope === 'window' && cache.recordScope === 'stage') {
    try { await window.host?.settings?.save?.(cache); } catch { /* 落盘失败不影响使用 */ }
  }
  ready = true;
  return cache;
}

export function getSettings() {
  return cache;
}

export async function patchSettings(patch) {
  const next = { ...cache, ...patch };
  if (patch.hotkeys) next.hotkeys = { ...cache.hotkeys, ...patch.hotkeys };
  cache = merge(next);
  try {
    await window.host?.settings?.save?.(cache);
  } catch {
    /* 写盘失败不阻塞使用，下一次改动会重试 */
  }
  return cache;
}

export async function resetSettings() {
  cache = JSON.parse(JSON.stringify(DEFAULTS));
  try {
    await window.host?.settings?.save?.(cache);
  } catch {}
  return cache;
}

/** 当前按下的键是否命中某个动作。返回动作名或 null */
export function matchHotkey(e) {
  const key = e.key;
  for (const [act, k] of Object.entries(cache.hotkeys)) {
    if (!k) continue;
    if (k.length === 1 ? key.toLowerCase() === k.toLowerCase() : key === k) return act;
  }
  return null;
}
