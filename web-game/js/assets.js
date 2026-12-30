import { platform } from './platform.js';

// 仅保留实际使用的 6 张 UI 资产，路径无前导 ./ 以完全兼容微信小游戏
const UI_MANIFEST = {
  homeBg: 'assets/ui/home_bg.jpg',
  catHeader: 'assets/ui/cat_header.png',
  mascotHappy: 'assets/ui/mascot_happy.png',
  mascotSad: 'assets/ui/mascot_sad.png',
  iconBroom: 'assets/ui/icon_broom.png',
  iconRefresh: 'assets/ui/icon_refresh.png',
};

export const assets = {
  images: {},
  loaded: 0,
  total: Object.keys(UI_MANIFEST).length,
  progress: 0,
  ready: false,
};

export function loadAllAssets(onProgress) {
  const entries = Object.entries(UI_MANIFEST);
  assets.total = entries.length;
  assets.loaded = 0;

  return new Promise((resolve) => {
    if (entries.length === 0) {
      assets.progress = 1;
      assets.ready = true;
      resolve(assets);
      return;
    }

    const doneOne = () => {
      assets.loaded++;
      assets.progress = assets.loaded / assets.total;
      if (onProgress) onProgress(assets.progress);
      if (assets.loaded >= assets.total) {
        assets.ready = true;
        resolve(assets);
      }
    };

    for (const [key, src] of entries) {
      const img = platform.createImage(src);
      img.onload = () => {
        assets.images[key] = img;
        doneOne();
      };
      img.onerror = () => {
        assets.images[key] = null;
        doneOne();
      };
    }
  });
}
