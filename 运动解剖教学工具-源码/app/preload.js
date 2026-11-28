// 预加载脚本：向渲染层暴露受控的宿主能力（不做 nodeIntegration）
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  info: () => ipcRenderer.invoke('app:info'),
  listDisplays: () => ipcRenderer.invoke('display:list'),
  openProjection: (displayId) => ipcRenderer.invoke('projection:open', displayId),
  closeProjection: () => ipcRenderer.invoke('projection:close'),
  toggleFullscreen: () => ipcRenderer.invoke('app:toggle-fullscreen'),
  openCameraSettings: () => ipcRenderer.invoke('app:open-camera-settings'),
  openDataDir: () => ipcRenderer.invoke('app:open-datadir'),
  pushStage: (payload) => ipcRenderer.send('stage:update', payload),
  // 骨骼矩阵单走一条高频通道：stage:update 有 120ms 防抖，拿它传姿势会变幻灯片
  pushPose: (flat) => ipcRenderer.send('stage:pose', flat),
  // 设置持久化：落 %APPDATA%\AnatomyAtlas\settings.json
  settings: {
    load: () => ipcRenderer.invoke('settings:load'),
    save: (obj) => ipcRenderer.invoke('settings:save', obj),
  },
  // 记录 / 录像
  // 整窗录制的窗口保护：采集期间把窗口钉在最前，结束后还原最大化/最小化状态
  beginCapture: () => ipcRenderer.invoke('capture:begin'),
  endCapture: () => ipcRenderer.invoke('capture:end'),
  defaultRecordDir: () => ipcRenderer.invoke('records:defaultDir'),
  saveRecord: (payload) => ipcRenderer.invoke('record:save', payload),
  listRecords: (payload) => ipcRenderer.invoke('records:list', payload),
  pickDir: (current) => ipcRenderer.invoke('app:pick-dir', current),
  openPath: (p) => ipcRenderer.invoke('app:open-path', p),
  reveal: (p) => ipcRenderer.invoke('app:reveal', p),
  onStageUpdate: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('stage:update', handler);
    return () => ipcRenderer.removeListener('stage:update', handler);
  },
  onStagePose: (cb) => {
    const handler = (_e, flat) => cb(flat);
    ipcRenderer.on('stage:pose', handler);
    return () => ipcRenderer.removeListener('stage:pose', handler);
  },
  onProjectionClosed: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('projection:closed', handler);
    return () => ipcRenderer.removeListener('projection:closed', handler);
  },
  projReady: () => ipcRenderer.send('proj:ready'),
});
