// 逻辑画布尺寸与原版 1:1 区域纵向占比
export const LOGICAL_WIDTH = 750;
export const LOGICAL_HEIGHT = 1624;

// 全关卡常驻循环倍速档位
export const SPEED_MODES = [1, 1.5, 2];

export const LAYOUT = {
  // 顶部装饰与状态栏：0% ~ 8.8%
  TOP_BAR_BOTTOM: LOGICAL_HEIGHT * 0.05,
  // 核心动态网格白框棋盘：留出顶部白猫探头空间
  BOARD_TOP: LOGICAL_HEIGHT * 0.088,
  BOARD_BOTTOM: LOGICAL_HEIGHT * 0.514,
  BOARD_SIDE_MARGIN: LOGICAL_WIDTH * 0.062,
  BOARD_FRAME_PAD: 12,
  GRID_SIZE: 32, // 默认兜底尺寸，实际以关卡自身的 gridSize 为准

  // 中间候车 / 停车位区：51.5% ~ 71.5%
  ROAD_TOP: LOGICAL_HEIGHT * 0.515,
  ROAD_BOTTOM: LOGICAL_HEIGHT * 0.715,
  // 右上方循环倍速按钮（位置保持不变，全关卡常驻）
  SPEED_BTN_X: LOGICAL_WIDTH * 0.918,
  SPEED_BTN_Y: LOGICAL_HEIGHT * 0.544,
  SPEED_BTN_R: 34,

  // 6 个居中停车位（两侧留出充足空间放置精致小圆「消除」与「刷新」按钮）
  SLOTS_Y: LOGICAL_HEIGHT * 0.642,
  SLOT_COUNT: 6,
  SLOT_DEFAULT_UNLOCKED: 5,
  SLOT_W: 86,
  SLOT_H: 122,
  SLOT_GAP: 10,

  // 候车区两侧精简道具按钮（彻底释放车库底部）
  PROP_BTN_R: 32,
  LEFT_PROP_X: 46,
  LEFT_PROP_Y: LOGICAL_HEIGHT * 0.642,
  RIGHT_PROP_X: LOGICAL_WIDTH - 46,
  RIGHT_PROP_Y: LOGICAL_HEIGHT * 0.642,

  // 底部车库队列区：71.5% ~ 99.5%（完全无遮挡完整显示前 3 整行）
  GARAGE_TOP: LOGICAL_HEIGHT * 0.715,
  GARAGE_BOTTOM: LOGICAL_HEIGHT * 0.992,
  GARAGE_ROW_START_Y: LOGICAL_HEIGHT * 0.774,
  GARAGE_ROW_GAP: 132,
  CAR_W: 94,
  CAR_H: 110,
};

export const COLORS = {
  TOP_BG: '#EFF2F6',
  ROAD_BG: '#AEBDD0',
  GARAGE_BG: '#7E96B0',
  GARAGE_DIVIDER: '#96ACC4',
  FRAME_WHITE: '#FFFFFF',
  FRAME_SHADOW: '#C5CED9',
  SLOT_BORDER: 'rgba(255,255,255,0.88)',
  SLOT_WARN_BG: 'rgba(255, 118, 148, 0.52)',
  SLOT_LOCKED_BG: 'rgba(108, 124, 144, 0.68)',
};

// 仅保留「消除」和「刷新」两个道具（已删除「移出」与「升级」）
export const PROPS = [
  { id: 'broom', name: '消除', cost: 700, desc: '指定任意车子直接消除', iconKey: 'iconBroom', btnText: '使用' },
  { id: 'refresh', name: '刷新', cost: 500, desc: '刷新车子颜色', iconKey: 'iconRefresh', btnText: '使用' },
];

export const REWARDS = {
  WIN_COINS: 20,
  STREAK_TARGET: 3,
  INITIAL_COINS: 100,
};

export const TOTAL_LEVELS = 50;
export const GAME_VERSION = 'v1.2.0';
