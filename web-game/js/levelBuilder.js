import { LEVELS_DATA } from './levelsData.js';

const CHAR_INDEX = '0123456789abcdefghijklmnopqrstuvwxyz';

function createRng(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 50 关阶梯难度与创新机制配置
function getLevelMeta(lv) {
  // L01~L02: 16×16 4列新手爽玩
  if (lv <= 2) {
    return { cols: 4, showHardBanner: false, lockPairs: 0, linkPairs: 0, mysteryRatio: 0, ice2Count: 0, ice3Count: 0, stoneMode: 'none', stoneCount: 0, rainbowCars: 0, scrambleRate: 0.08 };
  }
  // L03~L04: 20×20 5列标准进阶
  if (lv <= 4) {
    return { cols: 5, showHardBanner: false, lockPairs: 0, linkPairs: 0, mysteryRatio: 0, ice2Count: 0, ice3Count: 0, stoneMode: 'none', stoneCount: 0, rainbowCars: 0, scrambleRate: 0.14 };
  }
  // L05~L08: 24×24 原版困难障碍（锁+钥匙、连线双车、组合）
  if (lv === 5) return { cols: 5, showHardBanner: true, lockPairs: 1, linkPairs: 0, mysteryRatio: 0, ice2Count: 0, ice3Count: 0, stoneMode: 'none', stoneCount: 0, rainbowCars: 0, scrambleRate: 0.22 };
  if (lv === 6) return { cols: 5, showHardBanner: true, lockPairs: 0, linkPairs: 1, mysteryRatio: 0, ice2Count: 0, ice3Count: 0, stoneMode: 'none', stoneCount: 0, rainbowCars: 0, scrambleRate: 0.24 };
  if (lv <= 8) return { cols: 5, showHardBanner: true, lockPairs: 1, linkPairs: 1, mysteryRatio: 0, ice2Count: 0, ice3Count: 0, stoneMode: 'none', stoneCount: 0, rainbowCars: 0, scrambleRate: 0.28 };
  // L09~L14: 28×28 -> 32×32 盲盒问号车 + 双层冰壳
  if (lv <= 14) {
    return {
      cols: 5,
      showHardBanner: lv >= 11,
      lockPairs: lv >= 12 ? 1 : 0,
      linkPairs: lv >= 13 ? 1 : 0,
      mysteryRatio: 0.18 + (lv - 9) * 0.02,
      ice2Count: 14 + (lv - 9) * 6,
      ice3Count: 0,
      stoneMode: 'none',
      stoneCount: 0,
      rainbowCars: 0,
      scrambleRate: 0.30,
    };
  }
  // L15~L22: 32×32 固定石柱 + 双钥匙串联锁
  if (lv <= 22) {
    return {
      cols: 5,
      showHardBanner: true,
      lockPairs: lv >= 18 ? 2 : 1,
      linkPairs: lv >= 20 ? 2 : 1,
      mysteryRatio: 0.22,
      ice2Count: 28 + (lv - 15) * 4,
      ice3Count: 0,
      stoneMode: 'scatter',
      stoneCount: 10 + (lv - 15) * 2,
      rainbowCars: 0,
      scrambleRate: 0.34,
    };
  }
  // L23~L32: 32×32 彩虹万能车 + 三层深冻冰块
  if (lv <= 32) {
    return {
      cols: 5,
      showHardBanner: true,
      lockPairs: 2,
      linkPairs: lv >= 27 ? 2 : 1,
      mysteryRatio: 0.24,
      ice2Count: 26,
      ice3Count: 10 + (lv - 23) * 2,
      stoneMode: 'scatter',
      stoneCount: 14,
      rainbowCars: lv >= 28 ? 2 : 1,
      scrambleRate: 0.36,
    };
  }
  // L33~L42: 32×32 双向石柱迷宫走廊 + 多组连线/盲盒/彩虹
  if (lv <= 42) {
    return {
      cols: 5,
      showHardBanner: true,
      lockPairs: 2,
      linkPairs: 2,
      mysteryRatio: 0.26,
      ice2Count: 30,
      ice3Count: 22,
      stoneMode: 'maze',
      stoneCount: 20,
      rainbowCars: 2,
      scrambleRate: 0.40,
    };
  }
  // L43~L50: 全机制大师终极挑战
  return {
    cols: 5,
    showHardBanner: true,
    lockPairs: 3,
    linkPairs: 2,
    mysteryRatio: 0.30,
    ice2Count: 34,
    ice3Count: 28,
    stoneMode: 'maze',
    stoneCount: 24,
    rainbowCars: 2,
    scrambleRate: 0.45,
  };
}

// 根据网格尺寸缩放单车容量档位
function getCapTiers(N) {
  if (N <= 16) return { big: 16, small: 8, mid: 12 };
  if (N <= 20) return { big: 20, small: 12, mid: 16 };
  if (N <= 24) return { big: 30, small: 16, mid: 24 };
  if (N <= 28) return { big: 32, small: 20, mid: 24 };
  return { big: 40, small: 20, mid: 28 };
}

function splitCapacityByTier(total, N, rng) {
  const { big, small } = getCapTiers(N);
  const caps = [];
  let rem = total;
  while (rem > 0) {
    if (rem >= big + small) {
      const pick = rng() < 0.56 ? big : small;
      caps.push(pick);
      rem -= pick;
    } else if (rem >= big) {
      caps.push(big);
      rem -= big;
    } else if (rem > small * 1.45) {
      const a = Math.floor(rem / 2);
      caps.push(a, rem - a);
      rem = 0;
    } else {
      caps.push(rem);
      rem = 0;
    }
  }
  return caps;
}

// 从底边出口出发验证所有非石柱方块是否均可四连通到达
function allBlocksReachable(grid, N) {
  const visited = new Uint8Array(N * N);
  const queue = [];
  for (let c = 0; c < N; c++) {
    const cell = grid[N - 1][c];
    if (cell && cell.type !== 'stone') {
      const idx = (N - 1) * N + c;
      if (!visited[idx]) {
        visited[idx] = 1;
        queue.push(idx);
      }
    }
  }
  let head = 0;
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  while (head < queue.length) {
    const idx = queue[head++];
    const r = (idx / N) | 0;
    const c = idx % N;
    for (let i = 0; i < 4; i++) {
      const nr = r + dirs[i][0];
      const nc = c + dirs[i][1];
      if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
      const nIdx = nr * N + nc;
      if (visited[nIdx]) continue;
      const ncCell = grid[nr][nc];
      if (ncCell && ncCell.type !== 'stone') {
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }
  }
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const cell = grid[r][c];
      if (cell && cell.type !== 'stone' && !visited[r * N + c]) return false;
    }
  }
  return true;
}

// 核心算法：模拟「剥洋葱」从底边逐波剥离棋盘，算出每个方块真实的暴露波次 waveMap[r * N + c]
function computeOnionWaves(grid, N) {
  const wave = new Int16Array(N * N);
  wave.fill(-1);
  const removed = new Uint8Array(N * N);
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  let curWave = 0;
  while (true) {
    // 计算当前可达空地
    const open = new Uint8Array(N * N);
    const q = [];
    for (let c = 0; c < N; c++) {
      const idx = (N - 1) * N + c;
      if (removed[idx] || !grid[N - 1][c]) {
        open[idx] = 1;
        q.push(idx);
      }
    }
    let head = 0;
    while (head < q.length) {
      const idx = q[head++];
      const r = (idx / N) | 0;
      const c = idx % N;
      for (let i = 0; i < 4; i++) {
        const nr = r + dirs[i][0];
        const nc = c + dirs[i][1];
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const nIdx = nr * N + nc;
        if (open[nIdx]) continue;
        if (removed[nIdx] || !grid[nr][nc]) {
          open[nIdx] = 1;
          q.push(nIdx);
        }
      }
    }

    // 收集本波暴露的所有方块
    const exposed = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const idx = r * N + c;
        if (removed[idx]) continue;
        const cell = grid[r][c];
        if (!cell || cell.type !== 'block') continue;
        let touch = r === N - 1;
        if (!touch) {
          for (let i = 0; i < 4; i++) {
            const nr = r + dirs[i][0];
            const nc = c + dirs[i][1];
            if (nr >= 0 && nr < N && nc >= 0 && nc < N && open[nr * N + nc]) {
              touch = true;
              break;
            }
          }
        }
        if (touch) exposed.push(idx);
      }
    }

    if (exposed.length === 0) break;
    for (const idx of exposed) {
      removed[idx] = 1;
      wave[idx] = curWave;
    }
    curWave++;
  }
  return { wave, totalWaves: Math.max(1, curWave) };
}

export function buildLevel(levelNum) {
  const safeLv = Math.max(1, Math.min(LEVELS_DATA.length, levelNum | 0));
  const raw = LEVELS_DATA[safeLv - 1];
  const N = raw.gridSize;
  const meta = getLevelMeta(safeLv);
  const rng = createRng(safeLv * 1997 + 31);
  const palette = raw.palette.slice();

  const grid = Array.from({ length: N }, (_, r) =>
    Array.from({ length: N }, (_, c) => {
      const ch = raw.grid[r][c];
      const colorIdx = CHAR_INDEX.indexOf(ch);
      return {
        type: 'block',
        colorIdx: colorIdx >= 0 ? colorIdx : 0,
        color: palette[colorIdx >= 0 ? colorIdx : 0],
        hp: 1,
        maxHp: 1,
        iceLevel: 0, // 0=普通 1=双层冰壳(hp=2) 2=三层深冻(hp=3)
      };
    })
  );

  // 放置石柱障碍（scatter 随机点阵 / maze 双向迷宫走廊）
  if (meta.stoneCount > 0) {
    if (meta.stoneMode === 'maze') {
      // 双向走廊式水平短墙，迫使小人绕行左右或中间通道
      const rowA = Math.floor(N * 0.42);
      const rowB = Math.floor(N * 0.66);
      const candidates = [];
      for (let c = 3; c < Math.floor(N * 0.42); c++) candidates.push([rowA, c]);
      for (let c = Math.floor(N * 0.58); c < N - 3; c++) candidates.push([rowA, c]);
      for (let c = Math.floor(N * 0.25); c < Math.floor(N * 0.75); c++) candidates.push([rowB, c]);
      for (const [r, c] of candidates) {
        if (!grid[r]?.[c] || grid[r][c].type !== 'block') continue;
        const backup = { ...grid[r][c] };
        grid[r][c] = { type: 'stone', colorIdx: -1, color: '#6E7B8B', hp: 999, maxHp: 999, iceLevel: 0 };
        if (!allBlocksReachable(grid, N)) grid[r][c] = backup;
      }
    } else {
      let placed = 0;
      let tries = 0;
      while (placed < meta.stoneCount && tries < meta.stoneCount * 22) {
        tries++;
        const r = 4 + Math.floor(rng() * (N - 10));
        const c = 3 + Math.floor(rng() * (N - 6));
        const cell = grid[r]?.[c];
        if (!cell || cell.type !== 'block') continue;
        const backup = { ...cell };
        grid[r][c] = { type: 'stone', colorIdx: -1, color: '#6E7B8B', hp: 999, maxHp: 999, iceLevel: 0 };
        if (allBlocksReachable(grid, N)) placed++;
        else grid[r][c] = backup;
      }
    }
  }

  // 放置双层冰壳(hp=2)与三层深冻冰块(hp=3)
  const icePool = [];
  for (let r = Math.floor(N * 0.25); r < N - 1; r++) {
    for (let c = 1; c < N - 1; c++) {
      if (grid[r][c] && grid[r][c].type === 'block') icePool.push([r, c]);
    }
  }
  for (let i = icePool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [icePool[i], icePool[j]] = [icePool[j], icePool[i]];
  }
  let ip = 0;
  for (let i = 0; i < meta.ice3Count && ip < icePool.length; i++, ip++) {
    const [r, c] = icePool[ip];
    grid[r][c].hp = 3;
    grid[r][c].maxHp = 3;
    grid[r][c].iceLevel = 2;
  }
  for (let i = 0; i < meta.ice2Count && ip < icePool.length; i++, ip++) {
    const [r, c] = icePool[ip];
    grid[r][c].hp = 2;
    grid[r][c].maxHp = 2;
    grid[r][c].iceLevel = 1;
  }

  // 1. 计算真实「剥洋葱」波次
  const { wave: waveMap, totalWaves } = computeOnionWaves(grid, N);

  // 2. 统计各色总需求与各波次暴露分布
  const colorDemand = new Map();
  const colorWavePoints = new Map(); // colorIdx -> [wave, ...]（按 hp 展开以便算出真实中位波次）
  let totalDemand = 0;

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const cell = grid[r][c];
      if (!cell || cell.type !== 'block') continue;
      const w = Math.max(0, waveMap[r * N + c]);
      colorDemand.set(cell.colorIdx, (colorDemand.get(cell.colorIdx) || 0) + cell.hp);
      if (!colorWavePoints.has(cell.colorIdx)) colorWavePoints.set(cell.colorIdx, []);
      const arr = colorWavePoints.get(cell.colorIdx);
      for (let h = 0; h < cell.hp; h++) arr.push(w);
      totalDemand += cell.hp;
    }
  }

  // 3. 彩虹万能车作为「额外万能破局车」加入（不再从单一颜色扣减普通车容量！）
  //    游玩时彩虹车每吸走 1 个任意颜色方块，gameState.js 会实时同步从同色普通车扣减 1 点容量，
  //    确保任意时刻每一种颜色严格守恒、永不串色！
  const rainbowCarCaps = [];
  if (meta.rainbowCars > 0) {
    const { small } = getCapTiers(N);
    for (let rc = 0; rc < meta.rainbowCars; rc++) {
      rainbowCarCaps.push({ cap: small, targetWave: Math.floor(totalWaves * (0.28 + rc * 0.25)) });
    }
  }

  // 4. 按每种颜色真实暴露波次分段拆车，并赋予每车准确的 targetWave
  let nextCarId = 1;
  const cars = [];
  for (const [colorIdx, demand] of colorDemand.entries()) {
    if (demand <= 0) continue;
    const waves = (colorWavePoints.get(colorIdx) || [0]).slice().sort((a, b) => a - b);
    const caps = splitCapacityByTier(demand, N, rng);
    let cursor = 0;
    for (const cap of caps) {
      const sampleIdx = Math.min(waves.length - 1, Math.floor(cursor + cap * 0.35));
      cursor += cap;
      cars.push({
        id: nextCarId++,
        colorIdx,
        color: palette[colorIdx],
        isRainbow: false,
        capacity: cap,
        remaining: cap,
        targetWave: waves[sampleIdx] ?? 0,
        locked: false,
        lockGroup: null,
        isKey: false,
        keyGroup: null,
        linkId: null,
        linkedTo: null,
        isMystery: false,
        revealed: true,
        state: 'garage',
        doorOpen: 0,
        bounceTimer: 0,
        shakeTimer: 0,
        revealFlash: 0,
      });
    }
  }

  for (const rc of rainbowCarCaps) {
    cars.push({
      id: nextCarId++,
      colorIdx: -99,
      color: '#FFFFFF',
      isRainbow: true,
      capacity: rc.cap,
      remaining: rc.cap,
      targetWave: rc.targetWave,
      locked: false,
      lockGroup: null,
      isKey: false,
      keyGroup: null,
      linkId: null,
      linkedTo: null,
      isMystery: false,
      revealed: true,
      state: 'garage',
      doorOpen: 0,
      bounceTimer: 0,
      shakeTimer: 0,
      revealFlash: 0,
    });
  }

  // 逐色严格守恒断言：所有普通单色车的容量总和必须精确等于该色棋盘总需求
  const normalCapByColor = new Map();
  for (const car of cars) {
    if (car.isRainbow) continue;
    normalCapByColor.set(car.colorIdx, (normalCapByColor.get(car.colorIdx) || 0) + car.capacity);
  }
  for (const [ci, demand] of colorDemand.entries()) {
    const got = normalCapByColor.get(ci) || 0;
    if (got !== demand) {
      throw new Error(`L${safeLv} 颜色 ${ci} 容量不守恒: demand=${demand}, cap=${got}`);
    }
  }

  // 5. 按剥洋葱波次升序排列（同波次内轻微洗牌）
  cars.sort((a, b) => a.targetWave - b.targetWave + (rng() - 0.5) * 1.4);

  // 6. 受控局部交错扰动（L1~L4 丝滑顺畅，L5+ 适度把部分外层车压到 2~3 行制造策略）
  const swaps = Math.floor(cars.length * meta.scrambleRate);
  for (let s = 0; s < swaps; s++) {
    const i = Math.floor(rng() * Math.max(1, cars.length - 1));
    const dist = 1 + Math.floor(rng() * Math.min(meta.cols, cars.length - 1 - i));
    const j = Math.min(cars.length - 1, i + dist);
    // 保护前 2 辆最外层开局车不沉太深，避免开局死锁
    if (i < 2 && j > meta.cols) continue;
    [cars[i], cars[j]] = [cars[j], cars[i]];
  }

  // 7. 分配到 4 或 5 列车库
  const garage = Array.from({ length: meta.cols }, () => []);
  cars.forEach((car, idx) => {
    garage[idx % meta.cols].push(car);
  });

  // 8. 注入锁头车 + 钥匙车（保证钥匙车绝不在锁头车正下方）
  for (let lp = 0; lp < meta.lockPairs; lp++) {
    const lockCol = Math.min(meta.cols - 1, lp % meta.cols);
    const lockRow = lp === 0 ? 1 : 2;
    const keyCol = (lockCol + 1 + lp) % meta.cols;
    const keyRow = lp === 0 ? 0 : 1;
    const lockCar = garage[lockCol]?.[lockRow];
    const keyCar = garage[keyCol]?.[keyRow];
    if (lockCar && keyCar && !lockCar.locked && !lockCar.isKey && !keyCar.locked && !keyCar.isKey && !lockCar.isRainbow && !keyCar.isRainbow) {
      const gId = lp + 1;
      lockCar.locked = true;
      lockCar.lockGroup = gId;
      keyCar.isKey = true;
      keyCar.keyGroup = gId;
    }
  }

  // 9. 注入连线绑定双车（相邻两列，行差 ≤ 1）
  let linkCounter = 1;
  for (let ln = 0; ln < meta.linkPairs; ln++) {
    const colA = (ln * 2 + 1) % (meta.cols - 1);
    const colB = colA + 1;
    const rowA = 1 + ln;
    const rowB = Math.min((garage[colB]?.length || 1) - 1, rowA);
    const carA = garage[colA]?.[rowA];
    const carB = garage[colB]?.[rowB];
    if (
      carA && carB &&
      !carA.locked && !carB.locked &&
      !carA.isKey && !carB.isKey &&
      !carA.linkId && !carB.linkId &&
      !carA.isRainbow && !carB.isRainbow
    ) {
      const lId = linkCounter++;
      carA.linkId = lId;
      carB.linkId = lId;
      carA.linkedTo = carB.id;
      carB.linkedTo = carA.id;
    }
  }

  // 10. 注入盲盒问号车（第 2 行及以下隐藏颜色，到达第 1 行揭晓）
  if (meta.mysteryRatio > 0) {
    for (let c = 0; c < meta.cols; c++) {
      for (let r = 1; r < garage[c].length; r++) {
        const car = garage[c][r];
        if (car.locked || car.isKey || car.linkId || car.isRainbow) continue;
        if (rng() < meta.mysteryRatio) {
          car.isMystery = true;
          car.revealed = false;
        }
      }
    }
  }

  return {
    levelNum: safeLv,
    name: raw.name,
    gridSize: N,
    cols: meta.cols,
    showHardBanner: meta.showHardBanner,
    palette,
    grid,
    garage,
    totalDemand,
    totalCars: cars.length,
    meta,
  };
}
