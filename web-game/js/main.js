import { LOGICAL_WIDTH, LOGICAL_HEIGHT, LAYOUT, TOTAL_LEVELS } from './config.js';
import { platform } from './platform.js';
import { loadAllAssets, assets } from './assets.js';
import { storage } from './storage.js';
import { audio } from './audio.js';
import { AdService } from './adService.js';
import { GameState, getGarageCarRect, getSlotRect } from './gameState.js';
import { GameRenderer } from './renderer.js';
import { ModalRenderer } from './modalRenderer.js';
import { buildLevel } from './levelBuilder.js';

const { canvas, ctx, beginFrame, toLogical } = platform.initCanvas(LOGICAL_WIDTH, LOGICAL_HEIGHT);

const gs = new GameState();
const renderer = new GameRenderer();
const modals = new ModalRenderer();

let scene = 'loading'; // loading | home | game
let modalState = { type: null, inGame: false, propId: null, page: 0 };
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
let loadStart = nowMs();
let lastFrame = nowMs();
let pausedByLifecycle = false;

// 仅在 Web 调试环境下挂载校验钩子
if (!platform.isWechat && typeof window !== 'undefined') {
  window.__JIEYA__ = {
    gs,
    storage,
    buildLevel,
    getScene: () => scene,
    getModal: () => modalState,
    validateLevels: (count = TOTAL_LEVELS) => {
      const results = [];
      for (let lv = 1; lv <= count; lv++) {
        const data = buildLevel(lv);
        const N = data.gridSize;
        const colorDemand = {};
        let demandSum = 0;
        for (let r = 0; r < N; r++) {
          for (let c = 0; c < N; c++) {
            const cell = data.grid[r][c];
            if (cell && cell.type === 'block') {
              demandSum += cell.hp;
              colorDemand[cell.colorIdx] = (colorDemand[cell.colorIdx] || 0) + cell.hp;
            }
          }
        }
        const normalCap = {};
        let rainbowCap = 0;
        for (let c = 0; c < data.cols; c++) {
          for (const car of data.garage[c]) {
            if (car.isRainbow) rainbowCap += car.capacity;
            else normalCap[car.colorIdx] = (normalCap[car.colorIdx] || 0) + car.capacity;
          }
        }
        const keys = new Set([...Object.keys(colorDemand), ...Object.keys(normalCap)]);
        let ok = true;
        for (const k of keys) {
          if ((colorDemand[k] || 0) !== (normalCap[k] || 0)) ok = false;
        }
        results.push({ lv, name: data.name, gridSize: N, demandSum, rainbowCap, ok });
      }
      return results;
    },
  };
}

function hitRect(rect, x, y) {
  return rect && x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

function toast(text) {
  gs.addToast(text);
}

function applyPropEffect(propId) {
  if (propId === 'refresh') {
    gs.applyRefresh();
    modalState = { type: null, inGame: false, propId: null, page: 0 };
    return;
  }
  gs.selectMode = 'broom';
  modalState = { type: null, inGame: false, propId: null, page: 0 };
  toast('请点击要消除的车子');
}

function handleModalAction(act) {
  audio.playClick();
  switch (act.action) {
    case 'close_modal':
      modalState = { type: null, inGame: false, propId: null, page: 0 };
      break;
    case 'go_home':
      modalState = { type: null, inGame: false, propId: null, page: 0 };
      scene = 'home';
      break;
    case 'level_page':
      modalState.page = act.payload;
      break;
    case 'select_level': {
      const targetLv = act.payload;
      storage.currentLevel = targetLv;
      modalState = { type: null, inGame: false, propId: null, page: 0 };
      scene = 'game';
      gs.startLevel(targetLv);
      break;
    }
    case 'confirm_reset_all':
      storage.resetAll();
      modalState = { type: null, inGame: false, propId: null, page: 0 };
      scene = 'home';
      toast('已重置进度回到第 1 关');
      break;
    case 'toggle_setting':
      storage.toggleSetting(act.payload);
      if (act.payload === 'music') audio.syncBgm();
      break;
    case 'restart_level':
      modalState = { type: null, inGame: false, propId: null, page: 0 };
      gs.startLevel(gs.levelNum);
      break;
    case 'next_level':
      modalState = { type: null, inGame: false, propId: null, page: 0 };
      gs.startLevel(storage.currentLevel);
      break;
    case 'skip_level':
      AdService.showRewardedVideo('skip_level', () => {
        const next = Math.min(TOTAL_LEVELS, gs.levelNum + 1);
        storage.currentLevel = next;
        modalState = { type: null, inGame: false, propId: null, page: 0 };
        gs.startLevel(next);
      }, toast);
      break;
    case 'buy_prop_coin': {
      const { propId, cost } = act.payload;
      if (storage.coins < cost) {
        audio.playError();
        toast('金币不足，可看广告免费使用');
        return;
      }
      storage.addCoins(-cost);
      applyPropEffect(propId);
      break;
    }
    case 'buy_prop_ad':
      AdService.showRewardedVideo(`prop_${act.payload.propId}`, () => {
        applyPropEffect(act.payload.propId);
      }, toast);
      break;
    case 'do_revive':
      AdService.showRewardedVideo('revive', () => {
        gs.reviveReturnThreeCars();
      }, toast);
      break;
    case 'give_up_revive':
      gs.phase = 'fail';
      storage.recordFail();
      audio.playFail();
      break;
    case 'share_reward':
      AdService.shareForReward(({ propId }) => {
        storage.addProp(propId, 1);
      }, toast);
      break;
    default:
      break;
  }
}

platform.bindPointerDown(canvas, (clientX, clientY) => {
  audio.unlock();
  const { x, y } = toLogical(clientX, clientY);

  if (scene === 'loading') return;

  if (modalState.type || (scene === 'game' && gs.phase !== 'playing')) {
    const hit = modals.hitTest(x, y);
    if (hit) handleModalAction(hit);
    return;
  }

  if (scene === 'home') {
    if (hitRect(renderer.hitBoxes.homeStartBtn, x, y)) {
      audio.playClick();
      scene = 'game';
      gs.startLevel(storage.currentLevel);
      return;
    }
    if (hitRect(renderer.hitBoxes.homeSelectBtn, x, y)) {
      audio.playClick();
      modalState = { type: 'level_select', inGame: false, propId: null, page: Math.floor((storage.currentLevel - 1) / 20) };
      return;
    }
    if (hitRect(renderer.hitBoxes.homeResetBtn, x, y)) {
      audio.playClick();
      modalState = { type: 'confirm_reset', inGame: false, propId: null, page: 0 };
      return;
    }
    if (hitRect(renderer.hitBoxes.homeSettingsBtn, x, y)) {
      audio.playClick();
      modalState = { type: 'settings', inGame: false, propId: null, page: 0 };
      return;
    }
    if (hitRect(renderer.hitBoxes.ageBadgeBtn, x, y)) {
      audio.playClick();
      modalState = { type: 'age_tip', inGame: false, propId: null, page: 0 };
      return;
    }
    return;
  }

  if (hitRect(renderer.hitBoxes.pauseBtn, x, y)) {
    audio.playClick();
    modalState = { type: 'settings', inGame: true, propId: null, page: 0 };
    return;
  }

  if (hitRect(renderer.hitBoxes.speedBtn, x, y)) {
    audio.playClick();
    gs.cycleSpeedMode();
    return;
  }

  if (gs.unlockedSlots < LAYOUT.SLOT_COUNT && hitRect(renderer.hitBoxes.sixthSlotBtn, x, y)) {
    audio.playClick();
    AdService.showRewardedVideo('unlock_slot', () => {
      gs.unlockSixthSlot();
    }, toast);
    return;
  }

  for (const pb of renderer.hitBoxes.propBtns) {
    if (hitRect(pb, x, y)) {
      audio.playClick();
      if (storage.getPropCount(pb.id) > 0) {
        storage.addProp(pb.id, -1);
        applyPropEffect(pb.id);
      } else {
        modalState = { type: 'prop', inGame: true, propId: pb.id, page: 0 };
      }
      return;
    }
  }

  if (gs.selectMode === 'broom') {
    for (let i = 0; i < gs.unlockedSlots; i++) {
      if (hitRect(getSlotRect(i), x, y)) {
        if (gs.handleSlotClick(i)) return;
      }
    }
  }

  if (y >= LAYOUT.GARAGE_TOP) {
    for (let c = 0; c < gs.cols; c++) {
      const visibleRows = Math.min(3, gs.garage[c].length);
      for (let r = 0; r < visibleRows; r++) {
        if (hitRect(getGarageCarRect(gs.cols, c, r), x, y)) {
          gs.handleGarageClick(c, r);
          return;
        }
      }
    }
  }
});

// 切后台自动暂停音频与冻结逻辑步进，防回前台 dt 跳变
platform.onLifecycle(
  () => {
    pausedByLifecycle = true;
    audio.pauseAll();
  },
  () => {
    pausedByLifecycle = false;
    lastFrame = nowMs();
    audio.resumeAll();
  }
);

platform.setupWechatShare();
AdService.preload();

function tick(now) {
  const ts = typeof now === 'number' ? now : nowMs();
  const dt = pausedByLifecycle ? 0 : Math.min(0.05, Math.max(0, (ts - lastFrame) / 1000));
  lastFrame = ts;

  beginFrame();

  if (scene === 'loading') {
    const elapsed = (ts - loadStart) / 1000;
    const visualProgress = Math.min(1, Math.min(assets.progress || 0.15, 0.99), elapsed / 1.0);
    const showProgress = assets.ready ? Math.min(1, elapsed / 0.8) : visualProgress;
    renderer.renderLoading(ctx, showProgress);
    if (assets.ready && elapsed >= 0.85) scene = 'home';
  } else if (scene === 'home') {
    renderer.renderHome(ctx, ts / 1000);
    modals.renderOverlay(ctx, modalState, null);
  } else {
    if (!modalState.type && !pausedByLifecycle) gs.update(dt);
    renderer.renderGame(ctx, gs);
    modals.renderOverlay(ctx, modalState, gs);
  }

  requestAnimationFrame(tick);
}

loadAllAssets();
requestAnimationFrame(tick);
