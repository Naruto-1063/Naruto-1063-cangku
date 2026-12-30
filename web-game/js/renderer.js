import { LOGICAL_WIDTH, LOGICAL_HEIGHT, LAYOUT, COLORS, PROPS, GAME_VERSION } from './config.js';
import { assets } from './assets.js';
import { storage } from './storage.js';
import { getBoardMetrics, getSlotRect } from './gameState.js';
import { platform } from './platform.js';

function drawAgeBadge(ctx, x, y) {
  ctx.save();
  const w = 68, h = 84;
  roundRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.strokeStyle = '#16A34A'; ctx.lineWidth = 4; ctx.stroke();
  roundRect(ctx, x + 4, y + 4, w - 8, 52, 6);
  ctx.fillStyle = '#16A34A'; ctx.fill();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 30px Arial, sans-serif';
  ctx.fillText('8+', x + w / 2, y + 31);
  ctx.fillStyle = '#15803D';
  ctx.font = '800 14px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('适龄提示', x + w / 2, y + 70);
  ctx.restore();
  return { x: x - 6, y: y - 6, w: w + 12, h: h + 12 };
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawCoverImage(ctx, img, x, y, w, h) {
  if (!img) return;
  const ir = img.width / img.height;
  const tr = w / h;
  let sx = 0, sy = 0, sw = img.width, sh = img.height;
  if (ir > tr) {
    sw = img.height * tr;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / tr;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function drawTitleLogo(ctx, cx, cy, scale = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 94px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.strokeStyle = '#1C4EA3';
  ctx.lineWidth = 22;
  ctx.strokeText('解压超解压', 0, 8);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 14;
  ctx.strokeText('解压超解压', 0, 0);

  const gLeft = ctx.createLinearGradient(0, -45, 0, 45);
  gLeft.addColorStop(0, '#FFE95C');
  gLeft.addColorStop(1, '#FF9E1B');
  ctx.fillStyle = gLeft;
  ctx.fillText('解压', -142, 0);

  const gRight = ctx.createLinearGradient(0, -45, 0, 45);
  gRight.addColorStop(0, '#FFFFFF');
  gRight.addColorStop(1, '#A4DAFF');
  ctx.fillStyle = gRight;
  ctx.fillText('超解压', 95, 0);

  ctx.save();
  ctx.translate(0, -82);
  roundRect(ctx, -38, -28, 76, 56, 16);
  const mg = ctx.createLinearGradient(0, -28, 0, 28);
  mg.addColorStop(0, '#FFEE64');
  mg.addColorStop(1, '#F7B91B');
  ctx.fillStyle = mg; ctx.fill();
  ctx.strokeStyle = '#A86E00'; ctx.lineWidth = 4; ctx.stroke();
  ctx.strokeStyle = '#4A2B00'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(-14, -4, 7, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  ctx.beginPath(); ctx.arc(14, -4, 7, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 6, 9, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
  ctx.restore();
  ctx.restore();
}

export function drawGlossButton(ctx, x, y, w, h, label, topColor, botColor, borderColor, textColor = '#FFFFFF', fontSize = 40) {
  ctx.save();
  roundRect(ctx, x, y + 6, w, h, Math.min(26, h / 2));
  ctx.fillStyle = borderColor;
  ctx.fill();

  roundRect(ctx, x, y, w, h, Math.min(26, h / 2));
  const grad = ctx.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, topColor);
  grad.addColorStop(1, botColor);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4.5;
  ctx.stroke();

  roundRect(ctx, x + 12, y + 6, w - 24, h * 0.30, Math.min(14, h * 0.2));
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fill();

  ctx.font = `900 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 6;
  ctx.strokeText(label, x + w / 2, y + h / 2 + 1);
  ctx.fillStyle = textColor;
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
}

function drawCoinPill(ctx, x, y, coins) {
  ctx.save();
  roundRect(ctx, x, y, 168, 56, 28);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 3; ctx.stroke();

  ctx.beginPath(); ctx.arc(x + 28, y + 28, 25, 0, Math.PI * 2);
  const cg = ctx.createLinearGradient(x, y, x, y + 56);
  cg.addColorStop(0, '#FFE854'); cg.addColorStop(1, '#F59E0B');
  ctx.fillStyle = cg; ctx.fill();
  ctx.strokeStyle = '#B45309'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#92400E';
  ctx.font = '900 28px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('G', x + 28, y + 29);

  ctx.fillStyle = '#1E293B';
  ctx.font = '900 32px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(String(coins), x + 64, y + 30);
  ctx.restore();
}

export class GameRenderer {
  constructor() {
    this.hitBoxes = {
      homeStartBtn: null,
      homeSelectBtn: null,
      homeResetBtn: null,
      homeSettingsBtn: null,
      ageBadgeBtn: null,
      pauseBtn: null,
      speedBtn: null,
      sixthSlotBtn: null,
      propBtns: [],
    };
  }

  renderLoading(ctx, progress) {
    if (assets.images.homeBg) {
      drawCoverImage(ctx, assets.images.homeBg, 0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
      g.addColorStop(0, '#6BC5FF'); g.addColorStop(1, '#DFF4FF');
      ctx.fillStyle = g; ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }
    drawTitleLogo(ctx, LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.16, 1.0);

    // 左下角适龄提示徽标
    drawAgeBadge(ctx, 22, LOGICAL_HEIGHT * 0.72);
    const tipY = LOGICAL_HEIGHT * 0.85;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(0, tipY - 22, LOGICAL_WIDTH, 180);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 4;
    ctx.font = '700 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    [
      '《健康游戏忠告》',
      '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。',
      '适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。',
    ].forEach((ln, idx) => {
      ctx.strokeText(ln, LOGICAL_WIDTH / 2, tipY + idx * 30);
      ctx.fillText(ln, LOGICAL_WIDTH / 2, tipY + idx * 30);
    });

    const bx = 76, by = LOGICAL_HEIGHT * 0.935, bw = LOGICAL_WIDTH - bx * 2, bh = 38;
    roundRect(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = '#2B3A4A'; ctx.fill();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4; ctx.stroke();
    const fillW = Math.max(24, (bw - 8) * Math.min(1, progress));
    roundRect(ctx, bx + 4, by + 4, fillW, bh - 8, (bh - 8) / 2);
    const pg = ctx.createLinearGradient(0, by, 0, by + bh);
    pg.addColorStop(0, '#9DF058'); pg.addColorStop(1, '#46B31E');
    ctx.fillStyle = pg; ctx.fill();
  }

  // 主大厅：第X关 + 下方并排「关卡选择」与「重新开始」
  renderHome(ctx, time) {
    if (assets.images.homeBg) {
      drawCoverImage(ctx, assets.images.homeBg, 0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
      g.addColorStop(0, '#6BC5FF'); g.addColorStop(1, '#DFF4FF');
      ctx.fillStyle = g; ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }

    // 左上角设置按钮
    const sx = 64, sy = 96, sr = 38;
    ctx.save();
    ctx.beginPath(); ctx.arc(sx, sy + 4, sr, 0, Math.PI * 2);
    ctx.fillStyle = '#1E4C9A'; ctx.fill();
    ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    const sg = ctx.createLinearGradient(0, sy - sr, 0, sy + sr);
    sg.addColorStop(0, '#64B5FF'); sg.addColorStop(1, '#2D7AE8');
    ctx.fillStyle = sg; ctx.fill();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4; ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath(); ctx.arc(sx, sy, 13, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      ctx.save(); ctx.translate(sx + Math.cos(a) * 15, sy + Math.sin(a) * 15);
      ctx.rotate(a); ctx.fillRect(-4, -4, 8, 8); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#2D7AE8'; ctx.fill();
    ctx.restore();
    this.hitBoxes.homeSettingsBtn = { x: sx - sr - 6, y: sy - sr - 6, w: sr * 2 + 12, h: sr * 2 + 12 };

    drawCoinPill(ctx, 120, 68, storage.coins);
    drawTitleLogo(ctx, LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.165 + Math.sin(time * 2.2) * 5, 1.0);

    // 主按钮：第X关
    const pulse = 1 + Math.sin(time * 3.1) * 0.018;
    const bw = 420 * pulse, bh = 114 * pulse;
    const bx = (LOGICAL_WIDTH - bw) / 2;
    const by = LOGICAL_HEIGHT * 0.775 - (bh - 114) / 2;
    drawGlossButton(ctx, bx, by, bw, bh, `第${storage.currentLevel}关`, '#9CF04D', '#43AF1E', '#2A7210', '#FFFFFF', 54);
    this.hitBoxes.homeStartBtn = { x: bx, y: by, w: bw, h: bh };

    // 下方并排：「关卡选择」与「重新开始」
    const subY = LOGICAL_HEIGHT * 0.875;
    const subW = 200, subH = 74, subGap = 24;
    const leftX = (LOGICAL_WIDTH - (subW * 2 + subGap)) / 2;
    const rightX = leftX + subW + subGap;
    drawGlossButton(ctx, leftX, subY, subW, subH, '关卡选择', '#74C2FF', '#2C7BE5', '#1C4E99', '#FFFFFF', 30);
    drawGlossButton(ctx, rightX, subY, subW, subH, '重新开始', '#FDBA74', '#EA580C', '#9A3412', '#FFFFFF', 30);
    this.hitBoxes.homeSelectBtn = { x: leftX, y: subY, w: subW, h: subH };
    this.hitBoxes.homeResetBtn = { x: rightX, y: subY, w: subW, h: subH };

    // 左下角 CADPA 8+ 适龄提示徽标（点击弹出合规说明）
    this.hitBoxes.ageBadgeBtn = drawAgeBadge(ctx, 22, LOGICAL_HEIGHT - 144);

    ctx.font = '600 22px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(GAME_VERSION, 24, LOGICAL_HEIGHT - 22);
  }

  renderGame(ctx, gs) {
    ctx.fillStyle = COLORS.TOP_BG;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LAYOUT.ROAD_TOP);

    ctx.fillStyle = COLORS.ROAD_BG;
    ctx.fillRect(0, LAYOUT.ROAD_TOP, LOGICAL_WIDTH, LAYOUT.GARAGE_TOP - LAYOUT.ROAD_TOP);

    ctx.fillStyle = COLORS.GARAGE_BG;
    ctx.fillRect(0, LAYOUT.GARAGE_TOP, LOGICAL_WIDTH, LOGICAL_HEIGHT - LAYOUT.GARAGE_TOP);

    ctx.fillStyle = COLORS.GARAGE_DIVIDER;
    ctx.fillRect(0, LAYOUT.GARAGE_TOP, LOGICAL_WIDTH, 6);

    const bm = getBoardMetrics(gs.gridSize);

    // 1. 顶部探头白猫装饰
    if (assets.images.catHeader) {
      const cat = assets.images.catHeader;
      const sy = cat.height * 0.56;
      const sh = cat.height * 0.44;
      const drawW = LOGICAL_WIDTH * 0.62;
      const drawH = (sh / cat.width) * drawW;
      ctx.drawImage(cat, 0, sy, cat.width, sh, (LOGICAL_WIDTH - drawW) / 2, bm.gridY - LAYOUT.BOARD_FRAME_PAD - drawH * 0.88, drawW, drawH);
    }

    // 2. 紧贴正方形像素区的白色立体画框（底边敞开）
    const tightFrameY = bm.gridY - LAYOUT.BOARD_FRAME_PAD;
    const tightFrameH = bm.frameY + bm.frameH - tightFrameY;
    ctx.save();
    ctx.fillStyle = COLORS.FRAME_SHADOW;
    roundRect(ctx, bm.frameX - 4, tightFrameY - 2, bm.frameW + 8, tightFrameH + 2, 24);
    ctx.fill();
    ctx.fillStyle = COLORS.FRAME_WHITE;
    roundRect(ctx, bm.frameX, tightFrameY, bm.frameW, tightFrameH, 20);
    ctx.fill();
    ctx.fillStyle = COLORS.ROAD_BG;
    ctx.fillRect(bm.gridX - 2, bm.gridY, bm.gridW + 4, bm.gridW + 24);
    ctx.restore();

    // 3. 动态网格方块
    this._renderBoard(ctx, gs, bm);

    // 4. 6 个虚线停车位（先画车位框）
    this._renderSlotFrames(ctx, gs);

    // 5. 候车区两侧精简道具图标：「消除」（左）与「刷新」（右）
    this._renderSideProps(ctx, gs);

    // 6. 右上方全关卡常驻循环倍速钮（1x -> 1.5x -> 2x -> 1x）
    this._renderSpeedButton(ctx, gs);

    // 7. 停车位上的车辆（含车尾双开门 & Q 弹回缩）
    this._renderSlotCars(ctx, gs);

    // 8. 站立摇摆奔跑小方块人（绘制在车尾门之上，呈现钻进打开车门的感觉）
    this._renderRunners(ctx, gs);

    // 9. 左上角关卡标题与暂停按钮
    this._renderTopHud(ctx, gs);

    // 10. 底部无遮挡车库队列（完整清晰显示前 3 整行）
    this._renderGarage(ctx, gs);

    // 11. 飞翔钥匙、👍 动效与粒子
    this._renderEffects(ctx, gs);

    // 12. 扫把消除提示条
    if (gs.selectMode === 'broom') {
      ctx.save();
      roundRect(ctx, 130, LAYOUT.ROAD_TOP + 10, LOGICAL_WIDTH - 260, 48, 24);
      ctx.fillStyle = 'rgba(20, 32, 54, 0.88)'; ctx.fill();
      ctx.strokeStyle = '#FFD836'; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('点击任意车子直接消除（同步清块）', LOGICAL_WIDTH / 2, LAYOUT.ROAD_TOP + 34);
      ctx.restore();
    }
  }

  _renderBoard(ctx, gs, bm) {
    const N = gs.gridSize;
    const cs = bm.cellSize;
    const pad = Math.max(0.8, cs * 0.055);

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const cell = gs.grid[r][c];
        if (!cell) continue;
        const x = bm.gridX + c * cs;
        const y = bm.gridY + r * cs;

        if (cell.type === 'stone') {
          roundRect(ctx, x + pad, y + pad, cs - pad * 2, cs - pad * 2, cs * 0.2);
          ctx.fillStyle = '#475569'; ctx.fill();
          ctx.fillStyle = '#7E8D9F';
          roundRect(ctx, x + pad + 1.5, y + pad + 1.5, cs - pad * 2 - 3, cs - pad * 2 - 4, cs * 0.16);
          ctx.fill();
          ctx.strokeStyle = '#1E293B'; ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x + cs * 0.28, y + cs * 0.28); ctx.lineTo(x + cs * 0.72, y + cs * 0.72);
          ctx.moveTo(x + cs * 0.72, y + cs * 0.28); ctx.lineTo(x + cs * 0.28, y + cs * 0.72);
          ctx.stroke();
          continue;
        }

        // 最底行露出一对小脚
        if (r === N - 1) {
          ctx.fillStyle = 'rgba(0,0,0,0.28)';
          ctx.fillRect(x + cs * 0.24, y + cs - 1, cs * 0.18, 4);
          ctx.fillRect(x + cs * 0.58, y + cs - 1, cs * 0.18, 4);
        }

        roundRect(ctx, x + pad, y + pad, cs - pad * 2, cs - pad * 2, cs * 0.22);
        ctx.fillStyle = cell.color; ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.24)'; ctx.lineWidth = 1; ctx.stroke();

        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(x + pad + 2, y + pad + 1.5, cs - pad * 2 - 4, cs * 0.2);

        // 冰壳层级（1=双层浅冰，2=三层深冻厚冰）
        if (cell.iceLevel >= 1) {
          const isDeep = cell.iceLevel >= 2;
          roundRect(ctx, x + pad, y + pad, cs - pad * 2, cs - pad * 2, cs * 0.22);
          ctx.fillStyle = isDeep ? 'rgba(56, 189, 248, 0.58)' : 'rgba(205, 245, 255, 0.44)';
          ctx.fill();
          ctx.strokeStyle = isDeep ? '#0284C7' : '#E0FAFF';
          ctx.lineWidth = isDeep ? 2.5 : 1.8;
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x + cs * 0.18, y + cs * 0.38);
          ctx.lineTo(x + cs * 0.56, y + cs * 0.16);
          if (isDeep) {
            ctx.moveTo(x + cs * 0.45, y + cs * 0.82);
            ctx.lineTo(x + cs * 0.82, y + cs * 0.5);
          }
          ctx.stroke();
        }
      }
    }

    for (const b of gs.bubbles) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, b.life * 2);
      ctx.font = '26px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b.emoji, b.x, b.y);
      ctx.restore();
    }
  }

  // 原版同款「站起来摇摆迈腿跑过来上车」小方块人
  _renderRunners(ctx, gs) {
    for (const rn of gs.runners) {
      const s = rn.size;
      const stride = Math.sin(rn.phase);
      const bob = Math.abs(Math.cos(rn.phase)) * 4.5;
      const tilt = stride * 0.14;

      ctx.save();
      ctx.translate(rn.x, rn.y);

      // 脚底椭圆投影
      ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
      ctx.beginPath();
      ctx.ellipse(0, s * 0.58, s * 0.42, s * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(0, -bob);
      ctx.rotate(tilt);

      // 交替迈动的小短腿
      const leftLegY = s * 0.36 + stride * 4;
      const rightLegY = s * 0.36 - stride * 4;
      ctx.fillStyle = '#1E293B';
      roundRect(ctx, -s * 0.28, leftLegY, s * 0.2, s * 0.28, 3); ctx.fill();
      roundRect(ctx, s * 0.08, rightLegY, s * 0.2, s * 0.28, 3); ctx.fill();

      // 两侧挥舞的小短手
      ctx.fillStyle = rn.color;
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1.4;
      const armSwing = -stride * 4;
      roundRect(ctx, -s * 0.62, -s * 0.06 + armSwing, s * 0.2, s * 0.3, 4); ctx.fill(); ctx.stroke();
      roundRect(ctx, s * 0.42, -s * 0.06 - armSwing, s * 0.2, s * 0.3, 4); ctx.fill(); ctx.stroke();

      // 立体圆角方块身体
      roundRect(ctx, -s * 0.46, -s * 0.48, s * 0.92, s * 0.9, s * 0.24);
      ctx.fillStyle = rn.color; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1.6; ctx.stroke();

      // 顶部光泽高光
      ctx.fillStyle = 'rgba(255,255,255,0.36)';
      ctx.fillRect(-s * 0.32, -s * 0.38, s * 0.64, s * 0.18);

      // 可爱黑豆眼（朝向奔跑方向微偏）
      const lookX = Math.max(-2, Math.min(2, rn.dx * 0.05));
      ctx.fillStyle = '#111827';
      ctx.beginPath(); ctx.arc(-s * 0.16 + lookX, -s * 0.06, Math.max(1.8, s * 0.09), 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(s * 0.16 + lookX, -s * 0.06, Math.max(1.8, s * 0.09), 0, Math.PI * 2); ctx.fill();

      ctx.restore();
    }
  }

  _renderTopHud(ctx, gs) {
    const safeTop = platform.getSafeTopLogical(LOGICAL_HEIGHT);
    ctx.save();
    ctx.font = '900 32px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 6;
    ctx.strokeText(`第${gs.levelNum}关`, 18, 48 + safeTop);
    ctx.fillStyle = '#1E293B';
    ctx.fillText(`第${gs.levelNum}关`, 18, 48 + safeTop);

    const px = 54, py = 104 + safeTop, pr = 33;
    ctx.beginPath(); ctx.arc(px, py + 4, pr, 0, Math.PI * 2);
    ctx.fillStyle = '#1C4B94'; ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2);
    const pg = ctx.createLinearGradient(0, py - pr, 0, py + pr);
    pg.addColorStop(0, '#59B4FF'); pg.addColorStop(1, '#2673E0');
    ctx.fillStyle = pg; ctx.fill();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4; ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    roundRect(ctx, px - 11, py - 13, 8, 26, 3); ctx.fill();
    roundRect(ctx, px + 3, py - 13, 8, 26, 3); ctx.fill();
    ctx.restore();
    this.hitBoxes.pauseBtn = { x: px - pr - 8, y: py - pr - 8, w: pr * 2 + 16, h: pr * 2 + 16 };
  }

  // 全关卡常驻循环倍速钮：1x -> 1.5x -> 2x -> 1x
  _renderSpeedButton(ctx, gs) {
    const x = LAYOUT.SPEED_BTN_X;
    const y = LAYOUT.SPEED_BTN_Y;
    const r = LAYOUT.SPEED_BTN_R;
    const mult = gs.speedMultiplier;
    const isFast = mult > 1;
    const ringColor = mult === 2 ? '#EF4444' : (mult === 1.5 ? '#F59E0B' : '#3B82F6');
    const fillColor = mult === 2 ? '#FEE2E2' : (mult === 1.5 ? '#FEF3C7' : '#FFFFFF');

    ctx.save();
    ctx.beginPath(); ctx.arc(x, y + 3, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.35)'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fillColor; ctx.fill();
    ctx.strokeStyle = ringColor; ctx.lineWidth = 4.5; ctx.stroke();

    ctx.fillStyle = ringColor;
    ctx.font = '900 26px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${mult}x`, x, y + 1);

    ctx.font = '800 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.strokeStyle = '#1E293B'; ctx.lineWidth = 4;
    const tip = isFast ? '倍速中' : '倍速';
    ctx.strokeText(tip, x, y + r + 15);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(tip, x, y + r + 15);
    ctx.restore();
    this.hitBoxes.speedBtn = { x: x - r - 8, y: y - r - 8, w: r * 2 + 16, h: r * 2 + 28 };
  }

  // 候车区左右两侧精简小圆图标：左「消除」、右「刷新」（彻底释放车库底部）
  _renderSideProps(ctx, gs) {
    this.hitBoxes.propBtns = [];
    const positions = [
      { prop: PROPS[0], x: LAYOUT.LEFT_PROP_X, y: LAYOUT.LEFT_PROP_Y },
      { prop: PROPS[1], x: LAYOUT.RIGHT_PROP_X, y: LAYOUT.RIGHT_PROP_Y },
    ];
    const r = LAYOUT.PROP_BTN_R;

    for (const { prop, x, y } of positions) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y + 4, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 35, 75, 0.38)'; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      const bg = ctx.createLinearGradient(0, y - r, 0, y + r);
      bg.addColorStop(0, '#9BE0FF'); bg.addColorStop(1, '#3B9DF5');
      ctx.fillStyle = bg; ctx.fill();
      ctx.strokeStyle = gs.selectMode === prop.id ? '#FFD836' : '#FFFFFF';
      ctx.lineWidth = gs.selectMode === prop.id ? 6 : 4;
      ctx.stroke();

      const img = assets.images[prop.iconKey];
      if (img) ctx.drawImage(img, x - r * 0.7, y - r * 0.7, r * 1.4, r * 1.4);

      // 名称放在圆钮正下方
      ctx.font = '800 20px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#1E293B'; ctx.lineWidth = 4;
      ctx.strokeText(prop.name, x, y + r + 17);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(prop.name, x, y + r + 17);

      // 右上角库存或橙色 + 角标
      const cnt = storage.getPropCount(prop.id);
      const bx = x + r - 6, by = y - r + 10;
      ctx.beginPath(); ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fillStyle = cnt > 0 ? '#22C55E' : '#F97316'; ctx.fill();
      ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 17px Arial, sans-serif';
      ctx.fillText(cnt > 0 ? String(cnt) : '+', bx, by + 1);
      ctx.restore();

      this.hitBoxes.propBtns.push({ id: prop.id, x: x - r - 8, y: y - r - 8, w: r * 2 + 16, h: r * 2 + 30 });
    }
  }

  _renderSlotFrames(ctx, gs) {
    const freeCount = gs.getFreeSlotCount();
    const warnFlash = freeCount === 1 && Math.sin(gs.time * 10) > -0.2;
    let firstEmptyShown = false;

    for (let i = 0; i < LAYOUT.SLOT_COUNT; i++) {
      const rect = getSlotRect(i);
      const isLocked = i >= gs.unlockedSlots;

      ctx.save();
      roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 15);
      if (isLocked) {
        ctx.fillStyle = COLORS.SLOT_LOCKED_BG; ctx.fill();
        ctx.setLineDash([7, 5]); ctx.strokeStyle = COLORS.SLOT_BORDER; ctx.lineWidth = 2.8; ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = '#FFFFFF';
        roundRect(ctx, rect.x + rect.w / 2 - 18, rect.y + 30, 36, 24, 5); ctx.fill();
        ctx.fillStyle = '#64748B';
        ctx.beginPath();
        ctx.moveTo(rect.x + rect.w / 2 - 4, rect.y + 36);
        ctx.lineTo(rect.x + rect.w / 2 + 8, rect.y + 42);
        ctx.lineTo(rect.x + rect.w / 2 - 4, rect.y + 48);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 20px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('解锁', rect.x + rect.w / 2, rect.y + 82);
        this.hitBoxes.sixthSlotBtn = rect;
      } else {
        if (!gs.slots[i] && warnFlash && !firstEmptyShown) {
          ctx.fillStyle = COLORS.SLOT_WARN_BG; ctx.fill();
          firstEmptyShown = true;
        }
        ctx.setLineDash([8, 6]); ctx.strokeStyle = COLORS.SLOT_BORDER; ctx.lineWidth = 2.8; ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.restore();
    }
    if (gs.unlockedSlots >= LAYOUT.SLOT_COUNT) this.hitBoxes.sixthSlotBtn = null;
  }

  _renderSlotCars(ctx, gs) {
    for (let i = 0; i < LAYOUT.SLOT_COUNT; i++) {
      const car = gs.slots[i];
      if (!car) continue;
      this._drawCar(ctx, car, car.rx, car.ry, LAYOUT.CAR_W, LAYOUT.CAR_H, true, gs.selectMode === 'broom');
    }
  }

  _renderGarage(ctx, gs) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, LAYOUT.GARAGE_TOP, LOGICAL_WIDTH, LOGICAL_HEIGHT - LAYOUT.GARAGE_TOP);
    ctx.clip();

    // 连线绑定双车斜线
    const drawnLinks = new Set();
    for (let c = 0; c < gs.cols; c++) {
      for (let r = 0; r < Math.min(3, gs.garage[c].length); r++) {
        const car = gs.garage[c][r];
        if (!car.linkId || drawnLinks.has(car.linkId)) continue;
        const partner = gs.findGarageCarPos(car.linkedTo);
        if (!partner) continue;
        drawnLinks.add(car.linkId);
        const ax = car.rx + LAYOUT.CAR_W / 2, ay = car.ry + LAYOUT.CAR_H / 2;
        const bx = partner.car.rx + LAYOUT.CAR_W / 2, by = partner.car.ry + LAYOUT.CAR_H / 2;
        ctx.save(); ctx.lineCap = 'round';
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 14;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        const lg = ctx.createLinearGradient(ax, ay, bx, by);
        lg.addColorStop(0, car.color); lg.addColorStop(0.5, car.color);
        lg.addColorStop(0.5, partner.car.color); lg.addColorStop(1, partner.car.color);
        ctx.strokeStyle = lg; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        ctx.restore();
      }
    }

    // 完整无遮挡绘制前 3 整行车辆
    for (let c = 0; c < gs.cols; c++) {
      for (let r = 0; r < Math.min(3, gs.garage[c].length); r++) {
        const car = gs.garage[c][r];
        const shakeX = car.shakeTimer > 0 ? Math.sin(car.shakeTimer * 48) * 7 : 0;
        const isFirst = r === 0;
        const selectable = gs.selectMode === 'broom';
        this._drawCar(ctx, car, car.rx + shakeX, car.ry, LAYOUT.CAR_W, LAYOUT.CAR_H, isFirst || selectable, selectable);
      }
    }
    ctx.restore();
  }

  _drawCar(ctx, car, x, y, w, h, bright, highlightRing) {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);

    // 满员漂移旋转 + 上车 Q 弹压缩回弹
    if (car.departAngle) ctx.rotate(car.departAngle);
    const sc = car.scale || 1;
    let sx = sc, sy = sc;
    if (car.bounceTimer > 0) {
      const b = Math.sin((car.bounceTimer / 0.14) * Math.PI);
      sx *= 1 + b * 0.12;
      sy *= 1 - b * 0.10;
    }
    ctx.scale(sx, sy);
    ctx.translate(-w / 2, -h / 2);

    // 车身底色（锁定/盲盒/彩虹万能车）
    let bodyFill = car.locked ? '#8D99AE' : (car.isMystery && !car.revealed ? '#6366F1' : car.color);
    if (car.isRainbow && !car.locked) {
      const rg = ctx.createLinearGradient(0, 0, w, h);
      rg.addColorStop(0, '#FF4D5A');
      rg.addColorStop(0.25, '#FFD836');
      rg.addColorStop(0.5, '#52D43B');
      rg.addColorStop(0.75, '#3AC2F5');
      rg.addColorStop(1, '#9B5DE5');
      bodyFill = rg;
    }

    // 底部阴影
    roundRect(ctx, 4, 8, w - 8, h - 6, 22);
    ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fill();

    // 车尾对开双车门动画（位于朝向棋盘的上端，停稳后向外翻开 125°）
    if (car.doorOpen > 0.02) {
      const openAngle = car.doorOpen * (Math.PI * 0.68);
      // 敞开的深色车厢入口
      roundRect(ctx, 16, -2, w - 32, 22, 6);
      ctx.fillStyle = '#0F172A'; ctx.fill();

      // 左扇尾门
      ctx.save();
      ctx.translate(14, 6);
      ctx.rotate(-openAngle);
      roundRect(ctx, 0, -5, w / 2 - 14, 10, 4);
      ctx.fillStyle = bodyFill; ctx.fill();
      ctx.strokeStyle = '#1E293B'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.restore();

      // 右扇尾门
      ctx.save();
      ctx.translate(w - 14, 6);
      ctx.rotate(openAngle);
      roundRect(ctx, -(w / 2 - 14), -5, w / 2 - 14, 10, 4);
      ctx.fillStyle = bodyFill; ctx.fill();
      ctx.strokeStyle = '#1E293B'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.restore();
    }

    // 轮胎
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(0, 18, 8, 22); ctx.fillRect(w - 8, 18, 8, 22);
    ctx.fillRect(0, h - 38, 8, 22); ctx.fillRect(w - 8, h - 38, 8, 22);

    // 车身主体
    roundRect(ctx, 6, 4, w - 12, h - 10, 22);
    ctx.fillStyle = bodyFill; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.38)'; ctx.lineWidth = 3; ctx.stroke();

    // 车顶高光面
    roundRect(ctx, 13, 12, w - 26, h - 38, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();

    // 前挡风玻璃
    roundRect(ctx, 14, h - 31, w - 28, 17, 6);
    ctx.fillStyle = 'rgba(20, 32, 48, 0.52)'; ctx.fill();

    // 车灯
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(14, h - 12, 14, 6); ctx.fillRect(w - 28, h - 12, 14, 6);

    if (!bright) {
      roundRect(ctx, 6, 4, w - 12, h - 10, 22);
      ctx.fillStyle = 'rgba(25, 35, 55, 0.16)'; ctx.fill();
    }
    if (highlightRing) {
      roundRect(ctx, 2, 0, w - 4, h - 2, 24);
      ctx.strokeStyle = '#FFD836'; ctx.lineWidth = 4; ctx.stroke();
    }
    if (car.revealFlash > 0) {
      roundRect(ctx, 4, 2, w - 8, h - 6, 22);
      ctx.fillStyle = `rgba(255,255,255,${Math.min(0.85, car.revealFlash * 1.4)})`; ctx.fill();
    }

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (car.locked) {
      ctx.strokeStyle = '#92400E'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(w / 2, h / 2 - 12, 14, Math.PI, 0); ctx.stroke();
      roundRect(ctx, w / 2 - 20, h / 2 - 10, 40, 32, 8);
      ctx.fillStyle = '#FFD836'; ctx.fill();
      ctx.strokeStyle = '#92400E'; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = '#78350F';
      ctx.beginPath(); ctx.arc(w / 2, h / 2 + 4, 5, 0, Math.PI * 2); ctx.fill();
    } else if (car.isMystery && !car.revealed) {
      ctx.font = '900 44px Arial, sans-serif';
      ctx.strokeStyle = '#1E1B4B'; ctx.lineWidth = 8;
      ctx.strokeText('?', w / 2, h / 2 - 6);
      ctx.fillStyle = '#FDE047';
      ctx.fillText('?', w / 2, h / 2 - 6);
    } else {
      const numStr = String(car.remaining);
      ctx.font = '900 34px Arial, sans-serif';
      ctx.strokeStyle = '#111827'; ctx.lineWidth = 7;
      ctx.strokeText(numStr, w / 2, h / 2 - 6);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(numStr, w / 2, h / 2 - 6);

      if (car.isRainbow) {
        ctx.font = '20px sans-serif';
        ctx.fillText('🌈', w / 2, 18);
      }
      if (car.isKey) {
        ctx.save(); ctx.translate(w - 18, 18);
        ctx.fillStyle = '#FFD836'; ctx.strokeStyle = '#92400E'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#92400E'; ctx.font = '900 18px sans-serif';
        ctx.fillText('🗝', 0, 1); ctx.restore();
      }
    }
    ctx.restore();
  }

  _renderEffects(ctx, gs) {
    for (const fk of gs.flyingKeys) {
      ctx.save(); ctx.translate(fk.x, fk.y); ctx.rotate(fk.t * Math.PI * 2);
      ctx.fillStyle = '#FFD836'; ctx.strokeStyle = '#92400E'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#92400E'; ctx.font = '900 22px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('🗝', 0, 1); ctx.restore();
    }
    for (const p of gs.particles) {
      ctx.save(); ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    }
    for (const th of gs.thumbs) {
      ctx.save(); ctx.globalAlpha = Math.max(0, th.life / th.maxLife);
      ctx.beginPath(); ctx.arc(th.x, th.y, 26, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 4; ctx.stroke();
      ctx.font = '30px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('👍', th.x, th.y + 1); ctx.restore();
    }
  }
}
