import { platform } from './platform.js';

// 上线前在微信小游戏后台「流量主」申请激励视频广告位，将 ID 填入下方即可生效；
// 留空时自动降级为模拟播放成功发奖，方便本地 Web 与开发者工具调试。
export const WECHAT_AD_CONFIG = {
  rewardedVideoAdUnitId: '',
};

const PROP_POOL = ['broom', 'refresh'];

export const AdService = {
  _busy: false,
  _videoAd: null,
  _pendingReward: null,
  _pendingToast: null,

  preload() {
    if (!platform.isWechat || !WECHAT_AD_CONFIG.rewardedVideoAdUnitId) return;
    if (this._videoAd || typeof wx.createRewardedVideoAd !== 'function') return;
    try {
      const ad = wx.createRewardedVideoAd({ adUnitId: WECHAT_AD_CONFIG.rewardedVideoAdUnitId });
      ad.onError((err) => {
        console.warn('[AdService] 激励视频加载失败:', err);
        this._busy = false;
        if (this._pendingToast) this._pendingToast('广告暂时不可用，请稍后再试');
        this._pendingReward = null;
        this._pendingToast = null;
      });
      ad.onClose((res) => {
        this._busy = false;
        const cb = this._pendingReward;
        const toast = this._pendingToast;
        this._pendingReward = null;
        this._pendingToast = null;
        if (res && res.isEnded) {
          if (cb) cb({ simulated: false });
        } else if (toast) {
          toast('完整观看视频后才能领取奖励哦');
        }
        ad.load().catch(() => {});
      });
      ad.load().catch(() => {});
      this._videoAd = ad;
    } catch (e) {
      console.warn('[AdService] 创建激励视频失败:', e);
    }
  },

  showRewardedVideo(sceneTag, onReward, onToast) {
    if (this._busy) return;

    // 已配置微信真实广告位时拉起真实激励视频
    if (platform.isWechat && WECHAT_AD_CONFIG.rewardedVideoAdUnitId && this._videoAd) {
      this._busy = true;
      this._pendingReward = onReward;
      this._pendingToast = onToast;
      this._videoAd.show().catch(() => {
        this._videoAd.load()
          .then(() => this._videoAd.show())
          .catch(() => {
            this._busy = false;
            this._pendingReward = null;
            this._pendingToast = null;
            if (onToast) onToast('暂无可用广告，请稍后再试');
          });
      });
      return;
    }

    // 未填 adUnitId 或 Web 端：模拟广告播放并直接发奖
    this._busy = true;
    if (onToast) onToast('正在模拟广告播放...');
    setTimeout(() => {
      this._busy = false;
      if (onToast) onToast('模拟广告完成，已发放奖励');
      if (onReward) onReward({ sceneTag, simulated: true });
    }, 280);
  },

  shareForReward(onReward, onToast) {
    if (this._busy) return;
    const names = { broom: '消除', refresh: '刷新' };
    const deliver = () => {
      const propId = PROP_POOL[Math.floor(Math.random() * PROP_POOL.length)];
      if (onToast) onToast(`分享成功，${names[propId]} +1`);
      if (onReward) onReward({ propId, simulated: !platform.isWechat });
    };

    if (platform.isWechat && typeof wx.shareAppMessage === 'function') {
      try {
        wx.shareAppMessage({
          title: '解压超解压！超治愈的像素车车消除，快来一起闯关',
          imageUrl: 'assets/ui/home_bg.jpg',
        });
        // 微信取消分享回调限制后，通常在拉起分享返回时直接奖励
        setTimeout(deliver, 450);
        return;
      } catch {}
    }

    this._busy = true;
    setTimeout(() => {
      this._busy = false;
      deliver();
    }, 200);
  },
};
