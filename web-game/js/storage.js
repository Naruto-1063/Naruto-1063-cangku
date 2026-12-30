import { REWARDS, TOTAL_LEVELS } from './config.js';
import { platform } from './platform.js';

const STORAGE_KEY = 'jieya_super_save_v2';

const DEFAULT_SAVE = {
  currentLevel: 1,
  maxClearedLevel: 0,
  coins: REWARDS.INITIAL_COINS,
  streak: 0,
  maxStreak: 0,
  propCounts: {
    broom: 0,
    refresh: 0,
  },
  settings: {
    music: true,
    sfx: true,
    vibrate: true,
  },
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

class StorageManager {
  constructor() {
    this.data = this.load();
  }

  load() {
    try {
      const parsed = platform.getStorage(STORAGE_KEY);
      if (!parsed) return clone(DEFAULT_SAVE);
      return {
        ...clone(DEFAULT_SAVE),
        ...parsed,
        propCounts: {
          broom: parsed.propCounts?.broom || 0,
          refresh: parsed.propCounts?.refresh || 0,
        },
        settings: { ...DEFAULT_SAVE.settings, ...(parsed.settings || {}) },
      };
    } catch {
      return clone(DEFAULT_SAVE);
    }
  }

  save() {
    platform.setStorage(STORAGE_KEY, this.data);
  }

  resetAll() {
    this.data = clone(DEFAULT_SAVE);
    this.save();
  }

  get currentLevel() { return this.data.currentLevel; }
  set currentLevel(v) {
    this.data.currentLevel = Math.max(1, Math.min(TOTAL_LEVELS, v | 0));
    this.save();
  }

  get maxClearedLevel() { return this.data.maxClearedLevel || 0; }

  get coins() { return this.data.coins; }
  addCoins(n) {
    this.data.coins = Math.max(0, (this.data.coins || 0) + (n | 0));
    this.save();
    return this.data.coins;
  }

  get streak() { return this.data.streak; }
  get maxStreak() { return this.data.maxStreak; }
  recordWin(playedLevel) {
    this.data.streak += 1;
    if (this.data.streak > this.data.maxStreak) {
      this.data.maxStreak = this.data.streak;
    }
    if (playedLevel > (this.data.maxClearedLevel || 0)) {
      this.data.maxClearedLevel = playedLevel;
    }
    this.addCoins(REWARDS.WIN_COINS);
    if (playedLevel < TOTAL_LEVELS) {
      this.data.currentLevel = playedLevel + 1;
    } else {
      this.data.currentLevel = TOTAL_LEVELS;
    }
    this.save();
  }

  recordFail() {
    this.data.streak = 0;
    this.save();
  }

  getPropCount(id) {
    return this.data.propCounts[id] || 0;
  }

  addProp(id, delta = 1) {
    if (!(id in this.data.propCounts)) return 0;
    this.data.propCounts[id] = Math.max(0, this.data.propCounts[id] + delta);
    this.save();
    return this.data.propCounts[id];
  }

  get settings() { return this.data.settings; }
  toggleSetting(key) {
    if (key in this.data.settings) {
      this.data.settings[key] = !this.data.settings[key];
      this.save();
    }
    return this.data.settings[key];
  }
}

export const storage = new StorageManager();
