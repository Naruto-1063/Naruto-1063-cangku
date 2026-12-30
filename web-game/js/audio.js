import { storage } from './storage.js';
import { platform } from './platform.js';

// 双端稳定静态 WAV 音频管理器（兼容微信 iOS 真机切后台与静音键）
class AudioManager {
  constructor() {
    this.initialized = false;
    this.sfx = {};
    this.popPool = [];
    this.popIdx = 0;
    this.bgm = null;
    this.inBackground = false;
  }

  init() {
    if (this.initialized) return;
    this.initialized = true;

    const map = {
      click: ['assets/audio/click.wav', 0.65],
      carMove: ['assets/audio/car_move.wav', 0.7],
      iceBreak: ['assets/audio/ice_break.wav', 0.7],
      unlock: ['assets/audio/unlock.wav', 0.75],
      carComplete: ['assets/audio/car_complete.wav', 0.8],
      error: ['assets/audio/error.wav', 0.6],
      win: ['assets/audio/win.wav', 0.85],
      fail: ['assets/audio/fail.wav', 0.75],
    };
    for (const [key, [src, vol]] of Object.entries(map)) {
      this.sfx[key] = platform.createAudio(src, false, vol);
    }

    // 高频上车“啵啵”音使用 4 声道对象池轮转，避免连消截断
    for (let i = 0; i < 4; i++) {
      this.popPool.push(platform.createAudio('assets/audio/pop.wav', false, 0.55));
    }

    this.bgm = platform.createAudio('assets/audio/bgm.wav', true, 0.25);
  }

  unlock() {
    this.init();
    this.syncBgm();
  }

  syncBgm() {
    this.init();
    if (!this.bgm) return;
    if (storage.settings.music && !this.inBackground) {
      this.bgm.play();
    } else {
      this.bgm.pause();
    }
  }

  pauseAll() {
    this.inBackground = true;
    if (this.bgm) this.bgm.pause();
  }

  resumeAll() {
    this.inBackground = false;
    if (storage.settings.music && this.bgm) {
      this.bgm.play();
    }
  }

  _playSfx(key) {
    if (!storage.settings.sfx || this.inBackground) return;
    this.init();
    const a = this.sfx[key];
    if (a) a.play();
  }

  playClick() { this._playSfx('click'); }
  playCarMove() { this._playSfx('carMove'); }
  playIceBreak() { this._playSfx('iceBreak'); }
  playUnlock() { this._playSfx('unlock'); }
  playCarComplete() { this._playSfx('carComplete'); this.vibrate(); }
  playError() { this._playSfx('error'); this.vibrate(); }
  playWin() { this._playSfx('win'); this.vibrate(); }
  playFail() { this._playSfx('fail'); this.vibrate(); }

  playPop() {
    if (!storage.settings.sfx || this.inBackground) return;
    this.init();
    if (this.popPool.length === 0) return;
    const a = this.popPool[this.popIdx % this.popPool.length];
    this.popIdx++;
    a.play();
  }

  vibrate() {
    if (!storage.settings.vibrate) return;
    platform.vibrateShort();
  }
}

export const audio = new AudioManager();
