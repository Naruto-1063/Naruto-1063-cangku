# 《解压超解压》微信小游戏导入与上线说明

本项目为**双端一体结构**，同一套核心代码同时支持本地 Web 预览与微信小游戏直接运行：

- **本地 Web 预览**：在当前目录运行 `python -m http.server 8080`，浏览器打开 `http://127.0.0.1:8080`。
- **微信小游戏调试**：打开 **微信开发者工具** → 选择「**小游戏**」→ 导入本目录 `F:\Antigravity工作区\微信小程序\web-game`（已内置 `game.js`、`game.json`、`project.config.json`）。

---

## 上线前只需替换这 2 处配置

1. **小游戏 AppID**：打开 `project.config.json`，将 `"appid": "touristappid"` 替换为你在微信公众平台注册的**小游戏** AppID。
2. **激励视频广告位 ID**：打开 `js/adService.js`，将 `WECHAT_AD_CONFIG.rewardedVideoAdUnitId` 填入后台「流量主」申请的广告位 ID（留空时自动降级为模拟播放成功发奖，方便开发调试）。

---

## 提审与合规自检清单

- **类目要求**：必须选择 **微信小游戏** 类目提审（纯游戏玩法若以普通微信小程序提审会被驳回）。
- **资质准备**：个人/企业做纯广告变现（IAA，无充值内购）无需版号，但需提前准备 **计算机软件著作权** 与 **ICP 备案**（企业主体另需游戏自审自查报告）。
- **包体瘦身**：`project.config.json` 的 `packOptions.ignore` 已自动排除 `index.html`、`css/`、`tools/`、`assets/raw_levels/` 与本文档，上线主包远小于微信小游戏 `4 MB` 限制。
- **已内置合规项**：
  - 启动页《健康游戏忠告》
  - 启动页与首页左下角 `CADPA 8+` 适龄提示徽标及说明弹窗
  - 刘海屏 / 微信右上角胶囊安全区避让
  - 切后台自动暂停音频与冻结逻辑计时（`wx.onHide` / `wx.onShow`）
  - 静态 WAV 轻量音频 + `wx.createInnerAudioContext()` 稳定播放池
