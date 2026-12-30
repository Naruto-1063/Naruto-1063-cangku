import { LOGICAL_WIDTH, LOGICAL_HEIGHT, PROPS, REWARDS, TOTAL_LEVELS } from './config.js';
import { assets } from './assets.js';
import { storage } from './storage.js';
import { drawGlossButton } from './renderer.js';
import { LEVELS_DATA } from './levelsData.js';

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

function drawRibbon(ctx, cx, cy, w, title, colorTop, colorBot, darkColor) {
  ctx.save();
  ctx.fillStyle = darkColor;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2 + 12, cy - 18); ctx.lineTo(cx - w / 2 - 42, cy - 18);
  ctx.lineTo(cx - w / 2 - 22, cy + 12); ctx.lineTo(cx - w / 2 - 42, cy + 42);
  ctx.lineTo(cx - w / 2 + 18, cy + 42); ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + w / 2 - 12, cy - 18); ctx.lineTo(cx + w / 2 + 42, cy - 18);
  ctx.lineTo(cx + w / 2 + 22, cy + 12); ctx.lineTo(cx + w / 2 + 42, cy + 42);
  ctx.lineTo(cx + w / 2 - 18, cy + 42); ctx.closePath(); ctx.fill();

  roundRect(ctx, cx - w / 2, cy - 38, w, 76, 20);
  const g = ctx.createLinearGradient(0, cy - 38, 0, cy + 38);
  g.addColorStop(0, colorTop); g.addColorStop(1, colorBot);
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4; ctx.stroke();

  ctx.font = '900 44px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.strokeStyle = darkColor; ctx.lineWidth = 7;
  ctx.strokeText(title, cx, cy + 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(title, cx, cy + 2);
  ctx.restore();
}

function drawCloseBtn(ctx, cx, cy) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, 32, 0, Math.PI * 2);
  ctx.fillStyle = '#EF4444'; ctx.fill();
  ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 5; ctx.stroke();
  ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 8; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx - 12, cy - 12); ctx.lineTo(cx + 12, cy + 12);
  ctx.moveTo(cx + 12, cy - 12); ctx.lineTo(cx - 12, cy + 12); ctx.stroke();
  ctx.restore();
  return { x: cx - 38, y: cy - 38, w: 76, h: 76 };
}

function drawHomeIconBtn(ctx, cx, cy) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  ctx.fillStyle = '#3B82F6'; ctx.fill();
  ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 16); ctx.lineTo(cx - 18, cy - 1); ctx.lineTo(cx - 12, cy - 1);
  ctx.lineTo(cx - 12, cy + 15); ctx.lineTo(cx + 12, cy + 15);
  ctx.lineTo(cx + 12, cy - 1); ctx.lineTo(cx + 18, cy - 1); ctx.closePath(); ctx.fill();
  ctx.restore();
  return { x: cx - 40, y: cy - 40, w: 80, h: 80 };
}

function drawMiniCoinBar(ctx, coins) {
  const w = 180, h = 54, x = (LOGICAL_WIDTH - w) / 2, y = 148;
  ctx.save();
  roundRect(ctx, x, y, w, h, 27);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.arc(x + 28, y + 27, 23, 0, Math.PI * 2);
  ctx.fillStyle = '#FACC15'; ctx.fill();
  ctx.strokeStyle = '#B45309'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#92400E'; ctx.font = '900 26px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('G', x + 28, y + 28);
  ctx.fillStyle = '#1E293B'; ctx.font = '900 30px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(String(coins), x + 64, y + 28);
  ctx.restore();
}

function drawAdIcon(ctx, x, y) {
  ctx.save();
  roundRect(ctx, x - 18, y - 13, 36, 26, 6);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.fillStyle = '#2563EB';
  ctx.beginPath();
  ctx.moveTo(x - 5, y - 6); ctx.lineTo(x + 8, y); ctx.lineTo(x - 5, y + 6); ctx.closePath(); ctx.fill();
  ctx.restore();
}

export class ModalRenderer {
  constructor() {
    this.actions = [];
  }

  reset() {
    this.actions = [];
  }

  addAction(rect, action, payload) {
    this.actions.push({ ...rect, action, payload });
  }

  hitTest(x, y) {
    for (let i = this.actions.length - 1; i >= 0; i--) {
      const a = this.actions[i];
      if (x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) {
        return { action: a.action, payload: a.payload };
      }
    }
    return null;
  }

  renderOverlay(ctx, modalState, gs) {
    this.reset();

    if (gs && gs.hardBannerTimer > 0 && !modalState.type && gs.phase === 'playing') {
      this._renderBanner(ctx, '难度飙升！', '#F59E0B', '#DC2626', gs.hardBannerTimer / 1.85);
    } else if (gs && gs.sprintBannerTimer > 0 && !modalState.type && gs.phase === 'playing') {
      this._renderBanner(ctx, '冲刺时间！', '#38BDF8', '#2563EB', gs.sprintBannerTimer / 1.35);
    }

    if (modalState.type === 'settings') {
      this._renderSettings(ctx, modalState.inGame);
    } else if (modalState.type === 'prop') {
      this._renderPropModal(ctx, modalState.propId);
    } else if (modalState.type === 'level_select') {
      this._renderLevelSelect(ctx, modalState.page || 0);
    } else if (modalState.type === 'confirm_reset') {
      this._renderConfirmReset(ctx);
    } else if (modalState.type === 'age_tip') {
      this._renderAgeTip(ctx);
    } else if (gs && gs.phase === 'revive') {
      this._renderReviveModal(ctx);
    } else if (gs && gs.phase === 'win') {
      this._renderResultModal(ctx, true);
    } else if (gs && gs.phase === 'fail') {
      this._renderResultModal(ctx, false);
    }

    if (gs && gs.toasts.length > 0) {
      const t = gs.toasts[gs.toasts.length - 1];
      const alpha = Math.min(1, t.timer * 3);
      ctx.save();
      ctx.globalAlpha = alpha;
      const bw = Math.max(280, t.text.length * 30 + 64);
      const bx = (LOGICAL_WIDTH - bw) / 2;
      const by = LOGICAL_HEIGHT * 0.44 - (1 - Math.min(1, t.timer / t.maxTimer)) * 26;
      roundRect(ctx, bx, by, bw, 68, 34);
      ctx.fillStyle = 'rgba(255,255,255,0.96)'; ctx.fill();
      ctx.strokeStyle = '#334155'; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = '#1E293B';
      ctx.font = '800 28px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(t.text, LOGICAL_WIDTH / 2, by + 35);
      ctx.restore();
    }
  }

  _renderBanner(ctx, text, c1, c2, ratio) {
    const a = ratio < 0.2 ? ratio / 0.2 : (ratio > 0.85 ? (1 - ratio) / 0.15 : 1);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, a));
    const by = LOGICAL_HEIGHT * 0.41;
    const g = ctx.createLinearGradient(0, by - 55, 0, by + 55);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(0, by - 58, LOGICAL_WIDTH, 116);
    ctx.fillStyle = g;
    ctx.fillRect(0, by - 46, LOGICAL_WIDTH, 92);
    ctx.font = '900 58px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#7C2D12'; ctx.lineWidth = 10;
    ctx.strokeText(text, LOGICAL_WIDTH / 2, by + 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(text, LOGICAL_WIDTH / 2, by + 2);
    ctx.restore();
  }

  _drawDim(ctx, alpha = 0.72) {
    ctx.fillStyle = `rgba(10, 18, 30, ${alpha})`;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  }

  // 50 关自由选关弹窗（3 页，每页 20 关；严格不显示网格尺寸）
  _renderLevelSelect(ctx, page) {
    this._drawDim(ctx, 0.78);
    const perPage = 20;
    const totalPages = Math.ceil(TOTAL_LEVELS / perPage);
    const curPage = Math.max(0, Math.min(totalPages - 1, page));

    const pw = 670, ph = 920;
    const px = (LOGICAL_WIDTH - pw) / 2;
    const py = 330;
    roundRect(ctx, px, py, pw, ph, 38);
    ctx.fillStyle = '#FFF9E8'; ctx.fill();
    ctx.strokeStyle = '#3B82F6'; ctx.lineWidth = 8; ctx.stroke();

    drawRibbon(ctx, LOGICAL_WIDTH / 2, py + 4, 420, '关卡选择', '#6EC5FF', '#2B8BE8', '#1D5CA8');
    const closeRect = drawCloseBtn(ctx, px + pw - 22, py + 24);
    this.addAction(closeRect, 'close_modal');

    const startLv = curPage * perPage + 1;
    const endLv = Math.min(TOTAL_LEVELS, startLv + perPage - 1);
    const cols = 4, cellW = 140, cellH = 114, gapX = 14, gapY = 16;
    const gridStartX = px + (pw - (cols * cellW + (cols - 1) * gapX)) / 2;
    const gridStartY = py + 110;

    for (let i = 0; i < endLv - startLv + 1; i++) {
      const lv = startLv + i;
      const meta = LEVELS_DATA[lv - 1];
      const r = (i / cols) | 0;
      const c = i % cols;
      const x = gridStartX + c * (cellW + gapX);
      const y = gridStartY + r * (cellH + gapY);

      const isCurrent = lv === storage.currentLevel;
      const isCleared = lv <= storage.maxClearedLevel;

      ctx.save();
      roundRect(ctx, x, y, cellW, cellH, 18);
      if (isCurrent) {
        ctx.fillStyle = '#FEF08A'; ctx.fill();
        ctx.strokeStyle = '#EA580C'; ctx.lineWidth = 5; ctx.stroke();
      } else if (isCleared) {
        ctx.fillStyle = '#DCFCE7'; ctx.fill();
        ctx.strokeStyle = '#22C55E'; ctx.lineWidth = 3.5; ctx.stroke();
      } else {
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 3; ctx.stroke();
      }

      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = isCurrent ? '#C2410C' : '#1E293B';
      ctx.font = '900 32px Arial, sans-serif';
      ctx.fillText(String(lv), x + cellW / 2, y + 40);

      ctx.fillStyle = '#475569';
      ctx.font = '700 18px "PingFang SC", "Microsoft YaHei", sans-serif';
      const shortName = meta ? meta.name : `第${lv}关`;
      ctx.fillText(shortName, x + cellW / 2, y + 82);

      if (isCleared) {
        ctx.fillStyle = '#16A34A';
        ctx.font = '900 22px sans-serif';
        ctx.fillText('✓', x + cellW - 20, y + 22);
      }
      ctx.restore();

      this.addAction({ x, y, w: cellW, h: cellH }, 'select_level', lv);
    }

    // 底部翻页栏
    const navY = py + ph - 110;
    const prevBtn = { x: px + 56, y: navY, w: 160, h: 72 };
    const nextBtn = { x: px + pw - 216, y: navY, w: 160, h: 72 };
    drawGlossButton(ctx, prevBtn.x, prevBtn.y, prevBtn.w, prevBtn.h, '上一页', curPage > 0 ? '#74C2FF' : '#CBD5E1', curPage > 0 ? '#2C7BE5' : '#94A3B8', curPage > 0 ? '#1C4E99' : '#64748B', '#FFFFFF', 26);
    drawGlossButton(ctx, nextBtn.x, nextBtn.y, nextBtn.w, nextBtn.h, '下一页', curPage < totalPages - 1 ? '#74C2FF' : '#CBD5E1', curPage < totalPages - 1 ? '#2C7BE5' : '#94A3B8', curPage < totalPages - 1 ? '#1C4E99' : '#64748B', '#FFFFFF', 26);
    if (curPage > 0) this.addAction(prevBtn, 'level_page', curPage - 1);
    if (curPage < totalPages - 1) this.addAction(nextBtn, 'level_page', curPage + 1);

    ctx.fillStyle = '#334155';
    ctx.font = '900 28px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${curPage + 1} / ${totalPages}  (${startLv}-${endLv})`, LOGICAL_WIDTH / 2, navY + 36);
  }

  // 首页「重新开始」二次确认弹窗（清档回第 1 关）
  _renderConfirmReset(ctx) {
    this._drawDim(ctx, 0.78);
    const pw = 580, ph = 420;
    const px = (LOGICAL_WIDTH - pw) / 2;
    const py = 560;
    roundRect(ctx, px, py, pw, ph, 36);
    ctx.fillStyle = '#FFF9E8'; ctx.fill();
    ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 8; ctx.stroke();

    drawRibbon(ctx, LOGICAL_WIDTH / 2, py + 4, 380, '重新开始', '#FDBA74', '#EA580C', '#9A3412');
    const closeRect = drawCloseBtn(ctx, px + pw - 22, py + 24);
    this.addAction(closeRect, 'close_modal');

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1E293B';
    ctx.font = '800 32px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('确定重置全部进度回到第 1 关吗？', LOGICAL_WIDTH / 2, py + 150);
    ctx.fillStyle = '#64748B';
    ctx.font = '700 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('金币、连胜、通关记录和道具将被清空', LOGICAL_WIDTH / 2, py + 204);

    drawGlossButton(ctx, px + 44, py + 276, 224, 92, '取消', '#CBD5E1', '#64748B', '#334155', '#FFFFFF', 34);
    drawGlossButton(ctx, px + pw - 268, py + 276, 224, 92, '确认重置', '#FCA5A5', '#EF4444', '#991B1B', '#FFFFFF', 34);
    this.addAction({ x: px + 44, y: py + 276, w: 224, h: 92 }, 'close_modal');
    this.addAction({ x: px + pw - 268, y: py + 276, w: 224, h: 92 }, 'confirm_reset_all');
  }

  // 合规 CADPA 8+ 适龄提示说明弹窗
  _renderAgeTip(ctx) {
    this._drawDim(ctx, 0.78);
    const pw = 610, ph = 660;
    const px = (LOGICAL_WIDTH - pw) / 2;
    const py = 450;
    roundRect(ctx, px, py, pw, ph, 36);
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.strokeStyle = '#16A34A'; ctx.lineWidth = 8; ctx.stroke();

    drawRibbon(ctx, LOGICAL_WIDTH / 2, py + 4, 420, '适龄提示', '#4ADE80', '#16A34A', '#166534');
    const closeRect = drawCloseBtn(ctx, px + pw - 22, py + 24);
    this.addAction(closeRect, 'close_modal');

    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#1E293B';
    ctx.font = '700 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    const lines = [
      '1. 本游戏是一款休闲益智类消除小游戏，适用',
      '   于年满 8 周岁及以上的用户，建议未成年人',
      '   在家长监护下使用游戏产品。',
      '',
      '2. 本游戏采用明亮卡通像素美术风格，无暴力、',
      '   恐怖、低俗等不良内容，玩法以颜色匹配与',
      '   逻辑排序为主，有助于锻炼观察与规划能力。',
      '',
      '3. 本游戏无需实名充值或付费内购，不含陌生人',
      '   社交功能，仅提供本地进度保存与自愿广告',
      '   激励辅助功能。',
    ];
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, px + 44, py + 92 + idx * 36);
    });

    drawGlossButton(ctx, (LOGICAL_WIDTH - 280) / 2, py + ph - 122, 280, 88, '我知道了', '#86EFAC', '#22C55E', '#15803D', '#FFFFFF', 36);
    this.addAction({ x: (LOGICAL_WIDTH - 280) / 2, y: py + ph - 122, w: 280, h: 88 }, 'close_modal');
  }

  _renderSettings(ctx, inGame) {
    this._drawDim(ctx, 0.72);
    if (inGame) {
      const homeRect = drawHomeIconBtn(ctx, 76, 198);
      this.addAction(homeRect, 'go_home');
    }

    const pw = 600, ph = 520;
    const px = (LOGICAL_WIDTH - pw) / 2;
    const py = 460;
    roundRect(ctx, px, py, pw, ph, 36);
    ctx.fillStyle = '#FCD378'; ctx.fill();
    ctx.strokeStyle = '#D97706'; ctx.lineWidth = 8; ctx.stroke();

    drawRibbon(ctx, LOGICAL_WIDTH / 2, py + 4, 420, '设置', '#6EC5FF', '#2B8BE8', '#1D5CA8');
    const closeRect = drawCloseBtn(ctx, px + pw - 22, py + 24);
    this.addAction(closeRect, 'close_modal');

    const rows = [
      { key: 'music', label: '音乐', icon: '♪' },
      { key: 'sfx', label: '音效', icon: '🔊' },
      { key: 'vibrate', label: '震动', icon: '📳' },
    ];
    rows.forEach((row, idx) => {
      const ry = py + 145 + idx * 120;
      const on = storage.settings[row.key];
      ctx.font = '900 40px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#5C3B09';
      ctx.fillText(row.icon, px + 68, ry);
      ctx.fillText(row.label, px + 140, ry);

      const tx = px + 320, ty = ry - 30, tw = 190, th = 60;
      roundRect(ctx, tx, ty, tw, th, 30);
      ctx.fillStyle = on ? '#22C55E' : '#8A7B6D'; ctx.fill();
      ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4; ctx.stroke();
      const knobW = 104;
      const kx = on ? tx + tw - knobW - 4 : tx + 4;
      roundRect(ctx, kx, ty + 4, knobW, th - 8, 26);
      ctx.fillStyle = on ? '#86EFAC' : '#B8AAA0'; ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 28px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(on ? '开' : '关', kx + knobW / 2, ry + 1);
      this.addAction({ x: tx - 10, y: ty - 10, w: tw + 20, h: th + 20 }, 'toggle_setting', row.key);
    });

    if (inGame) {
      drawGlossButton(ctx, (LOGICAL_WIDTH - 340) / 2, py + ph + 44, 340, 100, '重新开始', '#9CF04D', '#43AF1E', '#2A7210', '#FFFFFF', 40);
      this.addAction({ x: (LOGICAL_WIDTH - 340) / 2, y: py + ph + 44, w: 340, h: 100 }, 'restart_level');
      drawGlossButton(ctx, (LOGICAL_WIDTH - 340) / 2, py + ph + 174, 340, 100, '继续游戏', '#74C2FF', '#2C7BE5', '#1C4E99', '#FFFFFF', 40);
      this.addAction({ x: (LOGICAL_WIDTH - 340) / 2, y: py + ph + 174, w: 340, h: 100 }, 'close_modal');
      const sx = LOGICAL_WIDTH - 160, sy = py + ph + 108;
      drawGlossButton(ctx, sx, sy, 118, 96, '跳过', '#D875FF', '#9B28E0', '#5E1291', '#FFFFFF', 28);
      this.addAction({ x: sx, y: sy, w: 118, h: 96 }, 'skip_level');
    } else {
      drawGlossButton(ctx, (LOGICAL_WIDTH - 340) / 2, py + ph + 54, 340, 100, '确认返回', '#74C2FF', '#2C7BE5', '#1C4E99', '#FFFFFF', 40);
      this.addAction({ x: (LOGICAL_WIDTH - 340) / 2, y: py + ph + 54, w: 340, h: 100 }, 'close_modal');
    }
  }

  // 仅保留「消除」和「刷新」两个道具弹窗
  _renderPropModal(ctx, propId) {
    const prop = PROPS.find((p) => p.id === propId);
    if (!prop) return;
    this._drawDim(ctx, 0.72);
    drawMiniCoinBar(ctx, storage.coins);

    const pw = 620, ph = 700;
    const px = (LOGICAL_WIDTH - pw) / 2;
    const py = 450;
    roundRect(ctx, px, py, pw, ph, 38);
    ctx.fillStyle = '#FFF9E8'; ctx.fill();
    ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 8; ctx.stroke();

    drawRibbon(ctx, LOGICAL_WIDTH / 2, py + 4, 420, prop.name, '#6EC5FF', '#2B8BE8', '#1D5CA8');
    const closeRect = drawCloseBtn(ctx, px + pw - 22, py + 24);
    this.addAction(closeRect, 'close_modal');

    const img = assets.images[prop.iconKey];
    if (img) ctx.drawImage(img, LOGICAL_WIDTH / 2 - 145, py + 95, 290, 290);

    roundRect(ctx, px + 44, py + 422, pw - 88, 102, 20);
    ctx.fillStyle = '#FEF3C7'; ctx.fill();
    ctx.setLineDash([8, 6]); ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 3; ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#1E293B';
    ctx.font = '800 32px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(prop.desc, LOGICAL_WIDTH / 2, py + 474);

    drawGlossButton(ctx, px + 36, py + 566, 260, 100, `G ${prop.cost}`, '#9CF04D', '#43AF1E', '#2A7210', '#FFFFFF', 36);
    this.addAction({ x: px + 36, y: py + 566, w: 260, h: 100 }, 'buy_prop_coin', { propId, cost: prop.cost });
    drawGlossButton(ctx, px + pw - 296, py + 566, 260, 100, '  使用', '#74C2FF', '#2C7BE5', '#1C4E99', '#FFFFFF', 36);
    drawAdIcon(ctx, px + pw - 232, py + 616);
    this.addAction({ x: px + pw - 296, y: py + 566, w: 260, h: 100 }, 'buy_prop_ad', { propId });
  }

  _renderReviveModal(ctx) {
    this._drawDim(ctx, 0.74);
    const pw = 600, ph = 620;
    const px = (LOGICAL_WIDTH - pw) / 2;
    const py = 460;
    roundRect(ctx, px, py, pw, ph, 38);
    ctx.fillStyle = '#FFF9E8'; ctx.fill();
    ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 8; ctx.stroke();

    drawRibbon(ctx, LOGICAL_WIDTH / 2, py + 4, 420, '继续挑战？', '#6EC5FF', '#2B8BE8', '#1D5CA8');
    const closeRect = drawCloseBtn(ctx, px + pw - 22, py + 24);
    this.addAction(closeRect, 'give_up_revive');

    if (assets.images.iconBroom) ctx.drawImage(assets.images.iconBroom, px + 70, py + 125, 190, 190);
    ctx.font = '900 58px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#16A34A'; ctx.fillText('+', LOGICAL_WIDTH / 2, py + 225);
    ctx.font = '130px sans-serif'; ctx.fillText('❤️', px + 440, py + 230);

    ctx.fillStyle = '#334155';
    ctx.font = '800 32px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('复活并清空停车位上的3辆车', LOGICAL_WIDTH / 2, py + 392);

    const bw = 380, bh = 104, bx = (LOGICAL_WIDTH - bw) / 2, by = py + 462;
    drawGlossButton(ctx, bx, by, bw, bh, '   马上复活', '#9CF04D', '#43AF1E', '#2A7210', '#FFFFFF', 40);
    drawAdIcon(ctx, bx + 78, by + bh / 2);
    this.addAction({ x: bx, y: by, w: bw, h: bh }, 'do_revive');
  }

  _renderResultModal(ctx, isWin) {
    this._drawDim(ctx, 0.82);
    drawMiniCoinBar(ctx, storage.coins);
    const homeRect = drawHomeIconBtn(ctx, 76, 174);
    this.addAction(homeRect, 'go_home');

    if (isWin) {
      ctx.font = '92px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('👑', LOGICAL_WIDTH / 2, 340);
      drawRibbon(ctx, LOGICAL_WIDTH / 2, 412, 500, '闯关成功', '#FF6B6B', '#DC2626', '#991B1B');
    } else {
      drawRibbon(ctx, LOGICAL_WIDTH / 2, 396, 500, '闯关失败', '#A1AAB8', '#64748B', '#334155');
    }

    const mascot = isWin ? assets.images.mascotHappy : assets.images.mascotSad;
    if (mascot) ctx.drawImage(mascot, LOGICAL_WIDTH / 2 - 180, 480, 360, 360);

    ctx.textAlign = 'center'; ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`当前连胜：${storage.streak}     最高连胜：${storage.maxStreak}`, LOGICAL_WIDTH / 2, 886);

    const remain = Math.max(0, REWARDS.STREAK_TARGET - (storage.streak % REWARDS.STREAK_TARGET));
    const ratio = (storage.streak % REWARDS.STREAK_TARGET) / REWARDS.STREAK_TARGET;
    const pbx = 120, pby = 922, pbw = LOGICAL_WIDTH - 240, pbh = 34;
    roundRect(ctx, pbx, pby, pbw, pbh, 17);
    ctx.fillStyle = '#334155'; ctx.fill();
    ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = 3; ctx.stroke();
    if (ratio > 0) {
      roundRect(ctx, pbx + 4, pby + 4, (pbw - 8) * ratio, pbh - 8, 13);
      ctx.fillStyle = '#4ADE80'; ctx.fill();
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`再连胜${remain || REWARDS.STREAK_TARGET}关，可获得奖励`, LOGICAL_WIDTH / 2, pby + 18);

    const mainLabel = isWin ? '下一关' : '重玩';
    const mx = (LOGICAL_WIDTH - 360) / 2, my = 1018;
    drawGlossButton(ctx, mx, my, 360, 108, mainLabel, '#FFE347', '#F59E0B', '#B45309', '#FFFFFF', 48);
    this.addAction({ x: mx, y: my, w: 360, h: 108 }, isWin ? 'next_level' : 'restart_level');

    const sx = (LOGICAL_WIDTH - 220) / 2, sy = 1178;
    drawGlossButton(ctx, sx, sy, 220, 74, '分享', '#86EFAC', '#22C55E', '#15803D', '#FFFFFF', 34);
    roundRect(ctx, sx - 28, sy - 20, 138, 34, 17);
    ctx.fillStyle = '#EF4444'; ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('随机道具+1', sx + 41, sy - 2);
    this.addAction({ x: sx, y: sy, w: 220, h: 74 }, 'share_reward');
  }
}
