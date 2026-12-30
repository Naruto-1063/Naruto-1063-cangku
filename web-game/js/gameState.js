import { LOGICAL_WIDTH, LAYOUT, SPEED_MODES } from './config.js';
import { buildLevel } from './levelBuilder.js';
import { storage } from './storage.js';
import { audio } from './audio.js';

export function getBoardMetrics(gridSize = LAYOUT.GRID_SIZE) {
  const frameX = LAYOUT.BOARD_SIDE_MARGIN;
  const frameW = LOGICAL_WIDTH - LAYOUT.BOARD_SIDE_MARGIN * 2;
  const frameY = LAYOUT.BOARD_TOP;
  const frameH = LAYOUT.BOARD_BOTTOM - LAYOUT.BOARD_TOP;
  const innerX = frameX + LAYOUT.BOARD_FRAME_PAD;
  const innerY = frameY + LAYOUT.BOARD_FRAME_PAD;
  const innerW = frameW - LAYOUT.BOARD_FRAME_PAD * 2;
  const innerH = frameH - LAYOUT.BOARD_FRAME_PAD;
  const cellSize = Math.min(innerW, innerH) / gridSize;
  const gridW = cellSize * gridSize;
  const gridX = innerX + (innerW - gridW) / 2;
  const gridY = innerY + (innerH - gridW);
  return { frameX, frameY, frameW, frameH, gridX, gridY, gridW, cellSize, gridSize };
}

export function getSlotRect(index) {
  const totalW = LAYOUT.SLOT_COUNT * LAYOUT.SLOT_W + (LAYOUT.SLOT_COUNT - 1) * LAYOUT.SLOT_GAP;
  const startX = (LOGICAL_WIDTH - totalW) / 2;
  return {
    x: startX + index * (LAYOUT.SLOT_W + LAYOUT.SLOT_GAP),
    y: LAYOUT.SLOTS_Y - LAYOUT.SLOT_H / 2,
    w: LAYOUT.SLOT_W,
    h: LAYOUT.SLOT_H,
  };
}

export function getGarageCarRect(cols, col, row) {
  const gap = cols === 4 ? 34 : 20;
  const totalW = cols * LAYOUT.CAR_W + (cols - 1) * gap;
  const startX = (LOGICAL_WIDTH - totalW) / 2;
  return {
    x: startX + col * (LAYOUT.CAR_W + gap),
    y: LAYOUT.GARAGE_ROW_START_Y - LAYOUT.CAR_H / 2 + row * LAYOUT.GARAGE_ROW_GAP,
    w: LAYOUT.CAR_W,
    h: LAYOUT.CAR_H,
  };
}

export class GameState {
  constructor() {
    this.levelNum = 1;
    this.levelName = '';
    this.gridSize = 16;
    this.cols = 4;
    this.speedModeIdx = 0; // 0->1x, 1->1.5x, 2->2x
    this.palette = [];
    this.grid = [];
    this.garage = [];
    this.slots = new Array(LAYOUT.SLOT_COUNT).fill(null);
    this.unlockedSlots = LAYOUT.SLOT_DEFAULT_UNLOCKED;

    this.openMask = new Uint8Array(16 * 16);
    this.openDist = new Int16Array(16 * 16);
    this.openParent = new Int16Array(16 * 16);
    this.maskDirty = true;

    this.runners = [];
    this.particles = [];
    this.flyingKeys = [];
    this.bubbles = [];
    this.thumbs = [];
    this.toasts = [];

    this.absorbCooldown = 0;
    this.deadlockTimer = 0;
    this.hardBannerTimer = 0;
    this.sprintActive = false;
    this.sprintBannerTimer = 0;
    this.bubbleTimer = 1.6;
    this.time = 0;

    // 仅保留 'broom' 选车消除模式（已删除 'moveOut'）
    this.selectMode = null;

    this.phase = 'playing'; // playing | revive | win | fail
    this.winDelay = 0;
    this.revivedOnce = false;
  }

  get speedMultiplier() {
    return SPEED_MODES[this.speedModeIdx] || 1;
  }

  cycleSpeedMode() {
    this.speedModeIdx = (this.speedModeIdx + 1) % SPEED_MODES.length;
    const label = `${this.speedMultiplier}x`;
    this.addToast(`已切换为 ${label} 速度`, 1.0);
    return this.speedMultiplier;
  }

  startLevel(levelNum) {
    const data = buildLevel(levelNum);
    this.levelNum = data.levelNum;
    this.levelName = data.name;
    this.gridSize = data.gridSize;
    this.cols = data.cols;
    this.speedModeIdx = 0; // 默认从容 1x 节奏
    this.palette = data.palette;
    this.grid = data.grid;
    this.garage = data.garage;
    this.slots = new Array(LAYOUT.SLOT_COUNT).fill(null);
    this.unlockedSlots = LAYOUT.SLOT_DEFAULT_UNLOCKED;

    const total = this.gridSize * this.gridSize;
    this.openMask = new Uint8Array(total);
    this.openDist = new Int16Array(total);
    this.openParent = new Int16Array(total);

    this.runners = [];
    this.particles = [];
    this.flyingKeys = [];
    this.bubbles = [];
    this.thumbs = [];
    this.toasts = [];

    this.absorbCooldown = 0;
    this.deadlockTimer = 0;
    this.hardBannerTimer = data.showHardBanner ? 1.85 : 0;
    this.sprintActive = false;
    this.sprintBannerTimer = 0;
    this.bubbleTimer = 1.5;
    this.selectMode = null;
    this.phase = 'playing';
    this.winDelay = 0;
    this.revivedOnce = false;
    this.maskDirty = true;

    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.garage[c].length; r++) {
        const rect = getGarageCarRect(this.cols, c, r);
        const car = this.garage[c][r];
        car.rx = rect.x;
        car.ry = rect.y;
        car.tx = rect.x;
        car.ty = rect.y;
        car.scale = 1;
        car.doorOpen = 0;
        car.bounceTimer = 0;
        car.departAngle = 0;
      }
    }
    this.recomputeOpenMask();
  }

  addToast(text, duration = 1.45) {
    this.toasts.push({ text, timer: duration, maxTimer: duration });
    if (this.toasts.length > 3) this.toasts.shift();
  }

  getRemainingBlockCount() {
    const N = this.gridSize;
    let cnt = 0;
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const cell = this.grid[r][c];
        if (cell && cell.type === 'block') cnt++;
      }
    }
    return cnt;
  }

  getFreeSlotIndex() {
    for (let i = 0; i < this.unlockedSlots; i++) {
      if (!this.slots[i]) return i;
    }
    return -1;
  }

  getFreeSlotCount() {
    let n = 0;
    for (let i = 0; i < this.unlockedSlots; i++) {
      if (!this.slots[i]) n++;
    }
    return n;
  }

  // 多源 BFS：记录每个可达空地到最近底边出口的步数 openDist 与下一跳父指针 openParent
  recomputeOpenMask() {
    const N = this.gridSize;
    this.openMask.fill(0);
    this.openDist.fill(-1);
    this.openParent.fill(-1);
    const queue = [];

    for (let c = 0; c < N; c++) {
      if (!this.grid[N - 1][c]) {
        const idx = (N - 1) * N + c;
        this.openMask[idx] = 1;
        this.openDist[idx] = 0;
        this.openParent[idx] = -1; // -1 表示已抵达底边出口
        queue.push(idx);
      }
    }

    let head = 0;
    const dirs = [[1, 0], [0, -1], [0, 1], [-1, 0]];
    while (head < queue.length) {
      const idx = queue[head++];
      const r = (idx / N) | 0;
      const c = idx % N;
      const d = this.openDist[idx];
      for (let i = 0; i < 4; i++) {
        const nr = r + dirs[i][0];
        const nc = c + dirs[i][1];
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const nIdx = nr * N + nc;
        if (this.openMask[nIdx]) continue;
        if (!this.grid[nr][nc]) {
          this.openMask[nIdx] = 1;
          this.openDist[nIdx] = d + 1;
          this.openParent[nIdx] = idx;
          queue.push(nIdx);
        }
      }
    }
    this.maskDirty = false;
  }

  // 返回方块相邻的最小出口步数空地格索引（-1 表示不在可达边缘；-2 表示就在第 N-1 行直接出口）
  getBestNeighborExit(r, c) {
    const N = this.gridSize;
    if (r === N - 1) return { entryIdx: -2, steps: 0 };
    let bestIdx = -1;
    let bestSteps = 99999;
    const dirs = [[1, 0], [0, -1], [0, 1], [-1, 0]];
    for (let i = 0; i < 4; i++) {
      const nr = r + dirs[i][0];
      const nc = c + dirs[i][1];
      if (nr >= 0 && nr < N && nc >= 0 && nc < N) {
        const nIdx = nr * N + nc;
        if (this.openMask[nIdx] && this.openDist[nIdx] < bestSteps) {
          bestSteps = this.openDist[nIdx];
          bestIdx = nIdx;
        }
      }
    }
    if (bestIdx < 0) return null;
    return { entryIdx: bestIdx, steps: bestSteps + 1 };
  }

  // 原版扇形波纹掏洞：以「出口步数 + 到目标车位中心距离」由近及远选取最近暴露方块
  findBestExposedCellForCar(car, slotIdx) {
    const N = this.gridSize;
    const bm = getBoardMetrics(N);
    const slotRect = getSlotRect(slotIdx);
    const targetX = slotRect.x + slotRect.w / 2;
    const targetY = slotRect.y;

    let best = null;
    let bestScore = Infinity;

    for (let r = N - 1; r >= 0; r--) {
      for (let c = 0; c < N; c++) {
        const cell = this.grid[r][c];
        if (!cell || cell.type !== 'block') continue;
        if (!car.isRainbow && cell.colorIdx !== car.colorIdx) continue;
        const exitInfo = this.getBestNeighborExit(r, c);
        if (!exitInfo) continue;

        const px = bm.gridX + (c + 0.5) * bm.cellSize;
        const py = bm.gridY + (r + 0.5) * bm.cellSize;
        const distCells = Math.hypot(px - targetX, py - targetY) / bm.cellSize;
        // 越靠近车位上方且走出棋盘步数越少越优先（形成原版扇形掏洞）
        const score = exitInfo.steps * 0.65 + distCells * 1.1;
        if (score < bestScore) {
          bestScore = score;
          best = { r, c, cell, entryIdx: exitInfo.entryIdx };
        }
      }
    }
    return best;
  }

  // 生成严格沿棋盘真实空地走廊绕行障碍的奔跑航点路径（绝不穿墙），最后汇入打开的后车门
  buildRunnerPath(r, c, entryIdx, slotIdx, bm) {
    const N = this.gridSize;
    const pts = [];
    const startX = bm.gridX + (c + 0.5) * bm.cellSize;
    const startY = bm.gridY + (r + 0.5) * bm.cellSize;
    pts.push({ x: startX, y: startY });

    // 沿着 BFS openParent 追溯至底边出口
    if (entryIdx >= 0) {
      let cur = entryIdx;
      let guard = 0;
      while (cur >= 0 && guard < N * N) {
        guard++;
        const cr = (cur / N) | 0;
        const cc = cur % N;
        pts.push({
          x: bm.gridX + (cc + 0.5) * bm.cellSize,
          y: bm.gridY + (cr + 0.5) * bm.cellSize,
        });
        cur = this.openParent[cur];
      }
    }

    const last = pts[pts.length - 1];
    const exitY = bm.gridY + bm.gridW + 14;
    pts.push({ x: last.x, y: exitY });

    const slotRect = getSlotRect(slotIdx);
    const doorX = slotRect.x + slotRect.w / 2;
    const doorY = slotRect.y + 14;

    // 出口到车门之间加一个平滑过渡控制点，让队列呈现自然弧线进门
    const midX = last.x + (doorX - last.x) * 0.55;
    const midY = exitY + (doorY - exitY) * 0.52;
    pts.push({ x: midX, y: midY });
    pts.push({ x: doorX, y: doorY });

    // 计算总路径长度用于恒定逻辑像素速度奔跑
    let totalLen = 0;
    const cumLen = [0];
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      cumLen.push(totalLen);
    }
    return { pts, cumLen, totalLen: Math.max(1, totalLen) };
  }

  samplePath(path, dist) {
    const { pts, cumLen, totalLen } = path;
    if (dist <= 0) return { x: pts[0].x, y: pts[0].y, dx: 0, dy: 1 };
    if (dist >= totalLen) {
      const a = pts[pts.length - 2];
      const b = pts[pts.length - 1];
      return { x: b.x, y: b.y, dx: b.x - a.x, dy: b.y - a.y };
    }
    for (let i = 1; i < cumLen.length; i++) {
      if (dist <= cumLen[i]) {
        const segLen = Math.max(0.0001, cumLen[i] - cumLen[i - 1]);
        const u = (dist - cumLen[i - 1]) / segLen;
        const a = pts[i - 1];
        const b = pts[i];
        return {
          x: a.x + (b.x - a.x) * u,
          y: a.y + (b.y - a.y) * u,
          dx: b.x - a.x,
          dy: b.y - a.y,
        };
      }
    }
    const last = pts[pts.length - 1];
    return { x: last.x, y: last.y, dx: 0, dy: 1 };
  }

  findGarageCarPos(carId) {
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.garage[c].length; r++) {
        if (this.garage[c][r].id === carId) return { col: c, row: r, car: this.garage[c][r] };
      }
    }
    return null;
  }

  updateGarageTargets() {
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.garage[c].length; r++) {
        const car = this.garage[c][r];
        const rect = getGarageCarRect(this.cols, c, r);
        car.tx = rect.x;
        car.ty = rect.y;
        if (r === 0 && car.isMystery && !car.revealed) {
          car.revealed = true;
          car.revealFlash = 0.6;
          this.spawnBurst(rect.x + rect.w / 2, rect.y + rect.h / 2, '#FFFFFF', 10);
          audio.playUnlock();
        }
      }
    }
  }

  unlockLockGroup(groupId, originX, originY) {
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.garage[c].length; r++) {
        const target = this.garage[c][r];
        if (target.locked && target.lockGroup === groupId) {
          const rect = getGarageCarRect(this.cols, c, r);
          this.flyingKeys.push({
            x: originX, y: originY,
            sx: originX, sy: originY,
            tx: rect.x + rect.w / 2, ty: rect.y + rect.h / 2,
            t: 0, dur: 0.46,
            targetCar: target,
          });
          return;
        }
      }
    }
  }

  moveCarToSlot(col, row, slotIdx) {
    const car = this.garage[col][row];
    const startRect = getGarageCarRect(this.cols, col, row);
    const slotRect = getSlotRect(slotIdx);

    if (car.isMystery && !car.revealed) {
      car.revealed = true;
      car.revealFlash = 0.5;
    }

    this.garage[col].splice(row, 1);
    car.state = 'moving';
    car.rx = startRect.x;
    car.ry = startRect.y;
    car.tx = slotRect.x + (slotRect.w - LAYOUT.CAR_W) / 2;
    car.ty = slotRect.y + (slotRect.h - LAYOUT.CAR_H) / 2;
    car.inFlightCount = 0;
    car.slotIdx = slotIdx;
    car.doorOpen = 0;
    car.bounceTimer = 0;
    car.departAngle = 0;
    this.slots[slotIdx] = car;

    if (car.isKey && car.keyGroup !== null) {
      this.unlockLockGroup(car.keyGroup, startRect.x + startRect.w / 2, startRect.y + startRect.h / 2);
      car.isKey = false;
    }

    this.updateGarageTargets();
    audio.playCarMove();
    audio.vibrate(15);
  }

  handleGarageClick(col, row) {
    if (this.phase !== 'playing') return false;
    const car = this.garage[col]?.[row];
    if (!car) return false;

    if (this.selectMode === 'broom') {
      this._executeBroomOnGarage(col, row);
      return true;
    }

    if (row !== 0) {
      car.shakeTimer = 0.32;
      audio.playError();
      this.addToast('只能点击第一行哦~');
      return true;
    }

    if (car.locked) {
      car.shakeTimer = 0.35;
      audio.playError();
      this.addToast('请先派出钥匙车解锁');
      return true;
    }

    if (car.linkId && car.linkedTo) {
      const partner = this.findGarageCarPos(car.linkedTo);
      if (partner) {
        if (partner.row !== 0) {
          car.shakeTimer = 0.35;
          partner.car.shakeTimer = 0.35;
          audio.playError();
          this.addToast('需要与连接的车子一起移出');
          return true;
        }
        if (this.getFreeSlotCount() < 2) {
          car.shakeTimer = 0.35;
          audio.playError();
          this.addToast('需要至少 2 个空停车位');
          return true;
        }
        const slotA = this.getFreeSlotIndex();
        car.linkId = null; car.linkedTo = null;
        partner.car.linkId = null; partner.car.linkedTo = null;
        this.moveCarToSlot(col, row, slotA);
        const slotB = this.getFreeSlotIndex();
        const partnerNew = this.findGarageCarPos(partner.car.id);
        if (partnerNew && slotB >= 0) {
          this.moveCarToSlot(partnerNew.col, partnerNew.row, slotB);
        }
        this.deadlockTimer = 0;
        return true;
      }
    }

    const freeSlot = this.getFreeSlotIndex();
    if (freeSlot < 0) {
      car.shakeTimer = 0.35;
      audio.playError();
      this.addToast('停车位已满');
      return true;
    }

    this.moveCarToSlot(col, row, freeSlot);
    this.deadlockTimer = 0;
    return true;
  }

  handleSlotClick(slotIdx) {
    if (this.phase !== 'playing') return false;
    if (slotIdx >= this.unlockedSlots) return false;
    const car = this.slots[slotIdx];
    if (!car) return false;
    if (this.selectMode === 'broom') {
      this._executeBroomOnSlot(slotIdx);
      return true;
    }
    return false;
  }

  isGarageEmpty() {
    for (let c = 0; c < this.cols; c++) {
      if (this.garage[c].length > 0) return false;
    }
    return true;
  }

  // 核心守恒同步扣减：彩虹车每吸走 1 点 colorIdx 需求，立即从同色普通车同步扣减 1 点容量
  // 优先扣车库末尾无锁无连线车，其次车库任意同色车，最后停车位可用余量车；归 0 自动消车或发车
  syncDeductNormalCar(colorIdx, amount) {
    let rem = amount;
    let garageChanged = false;

    const tryRemoveGarageCar = (c, r) => {
      const car = this.garage[c][r];
      const rect = getGarageCarRect(this.cols, c, r);
      if (car.isKey && car.keyGroup !== null) {
        this.unlockLockGroup(car.keyGroup, rect.x + rect.w / 2, rect.y + rect.h / 2);
      }
      if (car.linkId && car.linkedTo) {
        const p = this.findGarageCarPos(car.linkedTo);
        if (p) { p.car.linkId = null; p.car.linkedTo = null; }
      }
      this.garage[c].splice(r, 1);
      this.spawnBurst(rect.x + rect.w / 2, rect.y + rect.h / 2, car.color, 10);
      garageChanged = true;
    };

    // 优先级 1：车库末尾优先（先无锁无连线，再允许扣任意同色车）
    for (let pass = 0; pass < 2 && rem > 0; pass++) {
      for (let c = this.cols - 1; c >= 0 && rem > 0; c--) {
        for (let r = this.garage[c].length - 1; r >= 0 && rem > 0; r--) {
          const car = this.garage[c][r];
          if (car.isRainbow || car.colorIdx !== colorIdx) continue;
          if (pass === 0 && (car.locked || car.isKey || car.linkId)) continue;
          const take = Math.min(rem, car.remaining);
          car.remaining -= take;
          car.revealFlash = 0.25;
          rem -= take;
          if (car.remaining <= 0) {
            tryRemoveGarageCar(c, r);
          }
        }
      }
    }

    if (garageChanged) {
      this.updateGarageTargets();
    }

    // 优先级 2：停车位中同色且尚有未派出余量的普通车
    for (let i = 0; i < this.unlockedSlots && rem > 0; i++) {
      const car = this.slots[i];
      if (!car || car.isRainbow || car.colorIdx !== colorIdx) continue;
      if (car.state === 'departing') continue;
      const avail = car.remaining - (car.inFlightCount || 0);
      if (avail <= 0) continue;
      const take = Math.min(rem, avail);
      car.remaining -= take;
      car.bounceTimer = 0.1;
      rem -= take;
      if (car.remaining === 0 && (car.inFlightCount || 0) === 0 && car.state === 'parked') {
        const sRect = getSlotRect(i);
        car.state = 'departing';
        car.departTimer = 0.42;
        this.spawnThumb(sRect.x + sRect.w / 2, sRect.y + 4);
        this.spawnBurst(sRect.x + sRect.w / 2, sRect.y + sRect.h / 2, car.color, 14);
        audio.playCarComplete();
      }
    }
  }

  _removeBoardDemand(colorIdx, amount, anyColor = false) {
    const N = this.gridSize;
    const bm = getBoardMetrics(N);
    let rem = amount;
    for (let r = N - 1; r >= 0 && rem > 0; r--) {
      for (let c = 0; c < N && rem > 0; c++) {
        const cell = this.grid[r][c];
        if (!cell || cell.type !== 'block') continue;
        if (!anyColor && cell.colorIdx !== colorIdx) continue;
        const px = bm.gridX + (c + 0.5) * bm.cellSize;
        const py = bm.gridY + (r + 0.5) * bm.cellSize;
        const take = Math.min(rem, cell.hp);
        const removedColor = cell.colorIdx;
        rem -= take;
        cell.hp -= take;
        if (cell.hp <= 0) {
          this.grid[r][c] = null;
          this.spawnBurst(px, py, cell.color, 3);
        } else {
          cell.iceLevel = Math.max(0, cell.hp - 1);
          this.spawnBurst(px, py, '#D4F5FF', 4);
        }
        // 扫把消除彩虹车时，同步从被消除色块的同色普通车扣减等量容量
        if (anyColor) {
          this.syncDeductNormalCar(removedColor, take);
        }
      }
    }
    this.maskDirty = true;
  }

  _executeBroomOnSlot(slotIdx) {
    const car = this.slots[slotIdx];
    if (!car) return;
    const rect = getSlotRect(slotIdx);
    // 先结算已离格在途小人，避免多消棋盘方块
    const effectiveRem = Math.max(0, car.remaining - (car.inFlightCount || 0));
    this.runners = this.runners.filter((rn) => rn.targetCar !== car);
    car.inFlightCount = 0;
    this._removeBoardDemand(car.colorIdx, effectiveRem, car.isRainbow);
    this.slots[slotIdx] = null;
    this.selectMode = null;
    this.spawnBurst(rect.x + rect.w / 2, rect.y + rect.h / 2, car.isRainbow ? '#FFD836' : car.color, 18);
    audio.playCarComplete();
    this.addToast('已消除车辆并同步清块');
    this.deadlockTimer = 0;
  }

  _executeBroomOnGarage(col, row) {
    const car = this.garage[col][row];
    if (!car) return;
    if (car.isKey && car.keyGroup !== null) {
      const r = getGarageCarRect(this.cols, col, row);
      this.unlockLockGroup(car.keyGroup, r.x + r.w / 2, r.y + r.h / 2);
    }
    if (car.linkId && car.linkedTo) {
      const p = this.findGarageCarPos(car.linkedTo);
      if (p) { p.car.linkId = null; p.car.linkedTo = null; }
    }
    const rect = getGarageCarRect(this.cols, col, row);
    this._removeBoardDemand(car.colorIdx, car.remaining, car.isRainbow);
    this.garage[col].splice(row, 1);
    this.selectMode = null;
    this.updateGarageTargets();
    this.spawnBurst(rect.x + rect.w / 2, rect.y + rect.h / 2, car.isRainbow ? '#FFD836' : car.color, 18);
    audio.playCarComplete();
    this.addToast('已消除车辆并同步清块');
  }

  applyRefresh() {
    const all = [];
    for (let c = 0; c < this.cols; c++) {
      while (this.garage[c].length > 0) {
        const car = this.garage[c].shift();
        if (car.linkId) { car.linkId = null; car.linkedTo = null; }
        all.push(car);
      }
    }
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [all[i], all[j]] = [all[j], all[i]];
    }
    all.forEach((car, idx) => {
      this.garage[idx % this.cols].push(car);
    });
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.garage[c].length; r++) {
        if (this.garage[c][r].locked && r === 0 && this.garage[c].length > 1) {
          const swapIdx = this.garage[c].length - 1;
          if (!this.garage[c][swapIdx].locked) {
            [this.garage[c][r], this.garage[c][swapIdx]] = [this.garage[c][swapIdx], this.garage[c][r]];
          }
        }
      }
    }
    this.updateGarageTargets();
    audio.playUnlock();
    this.addToast('已刷新车库队列顺序');
  }

  reviveReturnThreeCars() {
    let returned = 0;
    const indices = [];
    for (let i = 0; i < this.unlockedSlots; i++) {
      if (this.slots[i]) indices.push(i);
    }
    for (let k = 0; k < Math.min(3, indices.length); k++) {
      const sIdx = indices[k];
      const car = this.slots[sIdx];
      if (!car) continue;
      this.runners = this.runners.filter((rn) => rn.targetCar !== car);
      // 先扣除已离格在途小人，避免退回车库后容量虚高
      car.remaining = Math.max(0, car.remaining - (car.inFlightCount || 0));
      car.inFlightCount = 0;
      car.state = 'garage';
      car.slotIdx = null;
      car.doorOpen = 0;
      if (car.remaining > 0) {
        this.garage[returned % this.cols].push(car);
      }
      this.slots[sIdx] = null;
      returned++;
    }
    this.updateGarageTargets();
    this.phase = 'playing';
    this.deadlockTimer = 0;
    this.revivedOnce = true;
    audio.playUnlock();
    this.addToast(`已退回 ${returned} 辆车至队列末尾`);
  }

  unlockSixthSlot() {
    this.unlockedSlots = LAYOUT.SLOT_COUNT;
    const rect = getSlotRect(LAYOUT.SLOT_COUNT - 1);
    this.spawnBurst(rect.x + rect.w / 2, rect.y + rect.h / 2, '#FFD836', 16);
    audio.playUnlock();
    this.deadlockTimer = 0;
  }

  spawnBurst(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = 65 + Math.random() * 175;
      this.particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 70,
        size: 4 + Math.random() * 5,
        color,
        life: 0.4 + Math.random() * 0.28,
        maxLife: 0.68,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 12,
      });
    }
  }

  spawnThumb(x, y) {
    this.thumbs.push({ x, y, life: 0.85, maxLife: 0.85 });
  }

  update(dt) {
    this.time += dt;

    for (let i = this.toasts.length - 1; i >= 0; i--) {
      this.toasts[i].timer -= dt;
      if (this.toasts[i].timer <= 0) this.toasts.splice(i, 1);
    }
    if (this.hardBannerTimer > 0) this.hardBannerTimer = Math.max(0, this.hardBannerTimer - dt);
    if (this.sprintBannerTimer > 0) this.sprintBannerTimer = Math.max(0, this.sprintBannerTimer - dt);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 380 * dt;
      p.rot += p.vrot * dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.thumbs.length - 1; i >= 0; i--) {
      this.thumbs[i].life -= dt;
      this.thumbs[i].y -= 36 * dt;
      if (this.thumbs[i].life <= 0) this.thumbs.splice(i, 1);
    }

    for (let i = this.flyingKeys.length - 1; i >= 0; i--) {
      const fk = this.flyingKeys[i];
      fk.t += dt / fk.dur;
      if (fk.t >= 1) {
        fk.targetCar.locked = false;
        fk.targetCar.revealFlash = 0.65;
        this.spawnBurst(fk.tx, fk.ty, '#FFD836', 14);
        audio.playUnlock();
        this.flyingKeys.splice(i, 1);
      } else {
        const u = fk.t;
        fk.x = fk.sx + (fk.tx - fk.sx) * u;
        fk.y = fk.sy + (fk.ty - fk.sy) * u + Math.sin(u * Math.PI) * -90;
      }
    }

    if (this.phase !== 'playing') return;

    // 车库平滑补位
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.garage[c].length; r++) {
        const car = this.garage[c][r];
        car.rx += (car.tx - car.rx) * Math.min(1, dt * 13);
        car.ry += (car.ty - car.ry) * Math.min(1, dt * 13);
        if (car.shakeTimer > 0) car.shakeTimer = Math.max(0, car.shakeTimer - dt);
        if (car.revealFlash > 0) car.revealFlash = Math.max(0, car.revealFlash - dt);
      }
    }

    // 停车位车辆移动、尾门开合、Q 弹回缩与满员斜向漂移离场
    for (let i = 0; i < LAYOUT.SLOT_COUNT; i++) {
      const car = this.slots[i];
      if (!car) continue;
      if (car.bounceTimer > 0) car.bounceTimer = Math.max(0, car.bounceTimer - dt);
      if (car.state === 'moving') {
        car.rx += (car.tx - car.rx) * Math.min(1, dt * 11);
        car.ry += (car.ty - car.ry) * Math.min(1, dt * 11);
        if (Math.hypot(car.tx - car.rx, car.ty - car.ry) < 4) {
          car.rx = car.tx;
          car.ry = car.ty;
          car.state = 'parked';
        }
      } else if (car.state === 'parked') {
        // 停稳后车尾双门向外翻开
        car.doorOpen = Math.min(1, car.doorOpen + dt * 5.2);
      } else if (car.state === 'departing') {
        car.doorOpen = Math.max(0, car.doorOpen - dt * 8.0);
        car.departTimer -= dt;
        const dir = i < 3 ? -1 : 1;
        car.rx += dir * 145 * dt;
        car.ry += 440 * dt;
        car.departAngle = dir * (1 - car.departTimer / 0.42) * 0.48;
        car.scale = Math.max(0.25, car.departTimer / 0.42);
        if (car.departTimer <= 0) {
          this.slots[i] = null;
        }
      }
    }

    // 棋盘表情气泡
    this.bubbleTimer -= dt;
    if (this.bubbleTimer <= 0) {
      this.bubbleTimer = 1.8 + Math.random() * 1.8;
      const bm = getBoardMetrics(this.gridSize);
      const rr = 2 + Math.floor(Math.random() * Math.max(1, this.gridSize - 5));
      const cc = 2 + Math.floor(Math.random() * Math.max(1, this.gridSize - 4));
      if (this.grid[rr]?.[cc]?.type === 'block') {
        const emojis = ['😄', '😆', '😜', '😠', '🤔', '🥳'];
        this.bubbles.push({
          x: bm.gridX + (cc + 0.5) * bm.cellSize,
          y: bm.gridY + (rr + 0.5) * bm.cellSize,
          emoji: emojis[Math.floor(Math.random() * emojis.length)],
          life: 1.4,
        });
      }
    }
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      this.bubbles[i].life -= dt;
      this.bubbles[i].y -= 12 * dt;
      if (this.bubbles[i].life <= 0) this.bubbles.splice(i, 1);
    }

    if (this.maskDirty) this.recomputeOpenMask();

    // 冲刺时间与从容 1x 基准速度
    const remBlocks = this.getRemainingBlockCount();
    const sprintThreshold = Math.max(24, Math.floor(this.gridSize * this.gridSize * 0.085));
    if (!this.sprintActive && remBlocks > 0 && remBlocks <= sprintThreshold) {
      this.sprintActive = true;
      this.sprintBannerTimer = 1.35;
      audio.playUnlock();
    }
    const mult = this.speedMultiplier * (this.sprintActive ? 1.55 : 1.0);
    const dispatchRate = 7.2 * mult; // 原版从容派人节奏（1x ≈ 每秒 7 人/车）
    const runnerPixelSpeed = 235 * mult; // 1x 时穿过半屏约 1.7~1.9 秒

    // 按扇形波纹掏洞顺序派出奔跑小人
    this.absorbCooldown -= dt * dispatchRate;
    if (this.absorbCooldown <= 0) {
      let dispatchedAny = false;
      const bm = getBoardMetrics(this.gridSize);
      for (let i = 0; i < this.unlockedSlots; i++) {
        const car = this.slots[i];
        if (!car || car.state !== 'parked' || car.doorOpen < 0.45) continue;
        const availableCap = car.remaining - (car.inFlightCount || 0);
        if (availableCap <= 0) continue;

        const target = this.findBestExposedCellForCar(car, i);
        if (!target) continue;

        const { r, c, cell, entryIdx } = target;
        const absorbedColorIdx = cell.colorIdx;
        const absorbedColor = cell.color;
        const sx = bm.gridX + (c + 0.5) * bm.cellSize;
        const sy = bm.gridY + (r + 0.5) * bm.cellSize;
        const path = this.buildRunnerPath(r, c, entryIdx, i, bm);

        // 冰壳逐层破冰（双层 hp=2，三层深冻 hp=3）
        if (cell.hp > 1) {
          cell.hp -= 1;
          cell.iceLevel = Math.max(0, cell.hp - 1);
          this.spawnBurst(sx, sy, cell.iceLevel === 1 ? '#60A5FA' : '#D9F7FF', 5);
          audio.playIceBreak();
        } else {
          this.grid[r][c] = null;
          this.maskDirty = true;
        }

        // 若是彩虹万能车跨色吸取，实时同步从同色普通车扣减 1 点容量，100% 保证守恒
        if (car.isRainbow) {
          this.syncDeductNormalCar(absorbedColorIdx, 1);
        }

        car.inFlightCount = (car.inFlightCount || 0) + 1;
        this.runners.push({
          x: sx,
          y: sy,
          dx: 0,
          dy: 1,
          dist: 0,
          path,
          speed: runnerPixelSpeed,
          phase: Math.random() * Math.PI * 2,
          color: absorbedColor,
          size: Math.max(15, Math.min(26, bm.cellSize * 0.96)),
          targetCar: car,
          slotIdx: i,
        });
        dispatchedAny = true;
      }
      this.absorbCooldown = dispatchedAny ? 1.0 : 0.08;
    }

    // 奔跑小人沿真实空地路径前进与进车门
    for (let i = this.runners.length - 1; i >= 0; i--) {
      const rn = this.runners[i];
      rn.dist += rn.speed * dt;
      rn.phase += dt * 15 * mult;

      if (rn.dist >= rn.path.totalLen) {
        const car = rn.targetCar;
        const sRect = getSlotRect(rn.slotIdx);
        car.inFlightCount = Math.max(0, (car.inFlightCount || 0) - 1);
        car.remaining = Math.max(0, car.remaining - 1);
        car.bounceTimer = 0.14;
        // 门缝持续喷出彩色小纸屑
        this.spawnBurst(sRect.x + sRect.w / 2, sRect.y + 18, rn.color, 3);
        audio.playPop();

        if (car.remaining === 0 && car.inFlightCount === 0 && car.state === 'parked') {
          car.state = 'departing';
          car.departTimer = 0.42;
          this.spawnThumb(sRect.x + sRect.w / 2, sRect.y + 4);
          this.spawnBurst(sRect.x + sRect.w / 2, sRect.y + sRect.h / 2, car.isRainbow ? '#FFD836' : car.color, 16);
          audio.playCarComplete();
        }
        this.runners.splice(i, 1);
      } else {
        const pos = this.samplePath(rn.path, rn.dist);
        rn.x = pos.x;
        rn.y = pos.y;
        rn.dx = pos.dx;
        rn.dy = pos.dy;
      }
    }

    // 胜利判定：棋盘清零后，若停车位残留未吸满的额外彩虹车，自动欢呼发车离场
    if (this.getRemainingBlockCount() === 0 && this.runners.length === 0) {
      for (let i = 0; i < this.unlockedSlots; i++) {
        const car = this.slots[i];
        if (car && car.state === 'parked' && car.isRainbow) {
          const sRect = getSlotRect(i);
          car.state = 'departing';
          car.departTimer = 0.42;
          this.spawnThumb(sRect.x + sRect.w / 2, sRect.y + 4);
          this.spawnBurst(sRect.x + sRect.w / 2, sRect.y + sRect.h / 2, '#FFD836', 14);
          audio.playCarComplete();
        }
      }
      const hasDeparting = this.slots.some((c) => c && c.state === 'departing');
      if (!hasDeparting) {
        this.winDelay += dt;
        if (this.winDelay >= 0.5) {
          this.phase = 'win';
          storage.recordWin(this.levelNum);
          audio.playWin();
          for (let k = 0; k < 5; k++) {
            this.spawnBurst(120 + Math.random() * 510, 420 + Math.random() * 300, ['#FF4D5A', '#FFD836', '#52D43B', '#3AC2F5'][k % 4], 18);
          }
        }
      }
      return;
    }

    // 死锁判定：停车位全满 OR 车库已全空，且无在途小人、无可吸方块
    if ((this.getFreeSlotCount() === 0 || this.isGarageEmpty()) && this.runners.length === 0) {
      let anyCanMove = false;
      for (let i = 0; i < this.unlockedSlots; i++) {
        const car = this.slots[i];
        if (!car) continue;
        if (car.state === 'departing' || car.state === 'moving') { anyCanMove = true; break; }
        if (car.remaining > 0 && this.findBestExposedCellForCar(car, i)) { anyCanMove = true; break; }
      }
      if (!anyCanMove) {
        this.deadlockTimer += dt;
        if (this.deadlockTimer >= 0.9) {
          this.phase = 'revive';
          this.selectMode = null;
          audio.playError();
        }
      } else {
        this.deadlockTimer = 0;
      }
    } else {
      this.deadlockTimer = 0;
    }
  }
}
