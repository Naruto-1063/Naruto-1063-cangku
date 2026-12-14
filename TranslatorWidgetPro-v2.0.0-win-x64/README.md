# 翻译挂件 Pro (TranslatorWidgetPro)



**极致轻量的 Windows 单文件桌面中英翻译与增强 OCR 小挂件（仅约 185 KB）**

**TranslatorWidgetPro** 是一款专为桌面高频划词、截图翻译场景打造的极简透明小窗工具。  
它坚持**单文件 ~185 KB、免安装运行、低内存常驻**的设计哲学，在不引入几十 MB 离线模型包的前提下，从底层算法与网络路由上重点攻克了桌面翻译工具最常见的两大痛点：

1. **彻底改善截图大小字混排 / 深色背景 OCR 乱码问题**：自研纯 C# 零体积多尺度两级版面切分流水线 + 孤立乱码自动复扫，无需外部模型即可精准识别同一张图中的大标题与小字正文。
2. **摆脱对 Google 与代理的单一依赖**：内置 **7 大翻译渠道**（微软必应、有道翻译、必应国际版、彩云小译、Google 翻译、DeepSeek / OpenAI 兼容大模型、百度翻译 API），**未开代理时开箱即用**，并支持**主渠道失效自动故障降级**。

---

## 核心特性亮点

### 1. 极致轻量：单文件 ~185 KB，开箱即用

- 纯 C# + WPF + Windows 原生组件构建，系统自带 `.NET Framework 4.8` 即可运行，无需安装 .NET Desktop Runtime、Python 或 Node.js。
- 无需解压任何 DLL 或模型文件夹，一个 `TranslatorWidgetPro.exe` 随拷贝随运行。

### 2. 零体积多尺度截图 OCR 流水线（专治大小字不一致乱码）

传统调用 `Windows.Media.Ocr` 的工具在面对“大标题 + 小正文”、“深色网页白字”或“同一行大小字混排”时经常识别崩溃或输出生僻汉字乱码。本挂件采用如下纯本地高速处理流水线：

```mermaid
flowchart LR
    A["全屏物理像素无损捕获<br/>(PerMonitorV2 高DPI适配)"] --> B["背景亮度估算<br/>深色截图抗锯齿保真反色"]
    B --> C["两级版面切分<br/>1.水平文本带投影<br/>2.同行大小字间隙拆分"]
    C --> D["独立缩放归一化<br/>每块缩放至 28px 黄金行高<br/>+ 32px 纯白留白"]
    D --> E["Windows OCR 识别"]
    E --> F{"检测到英文夹杂<br/>孤立汉字乱码?"}
    F -- "是" --> G["切换 22px / 35px<br/>局部复扫并择优"]
    F -- "否" --> H["智能空格清理与段落输出"]
    G --> H
```

- **可选零体积云端 OCR 扩展**：若遇到艺术字、手写体或复杂数学公式，可在设置中一键切换 **百度高精度 OCR**、**视觉大模型 OCR（支持硅基流动 Qwen-VL / GPT-4o 等）** 或 **OCR.space**。

### 3. 七大翻译渠道 + 智能容错与代理切换

| 翻译渠道          |   是否需要 Key   |    无代理国内直连    | 核心特点                                                      |
| :------------ | :----------: | :-----------: | :-------------------------------------------------------- |
| **微软必应**（默认）  |     免 Key    |     ✅ 稳定可用    | 带语义润色，支持多行分段与自动语种检测                                       |
| **有道翻译**      |     免 Key    | ✅ 极速 (~150ms) | 中英互译响应极快，适合高频划词                                           |
| **必应国际版**     |     免 Key    |     ✅ 稳定可用    | `www.bing.com` 镜像通道，自动作必应备选                               |
| **彩云小译**      |     免 Key    |    ⚠️ 共享限流    | 分段对齐精准（公共演示令牌高并发时可能限流）                                    |
| **Google 翻译** |     免 Key    |    ❌ 通常需代理    | 内置主 + `clients5` 双接口，开代理时使用                               |
| **AI 大模型**    |    自填 Key    |     ✅ 视服务商    | 一键预设 DeepSeek / 硅基流动 / 通义千问 / 本地 Ollama；支持 **OCR 错字智能纠偏** |
| **百度翻译 API**  | 自填 AppID/Key |      ✅ 极稳     | 官方开放平台接口，个人认证月免 100 万字符                                   |

- **主界面秒级切换**：主窗口控制栏自带渠道与 OCR 下拉框，切换立即重新翻译，无需频繁打开设置。
- **自动故障降级**：主渠道超时、被限流或断网时，自动依次切换可用的免 Key 国内直连渠道，并在底部状态栏标明实际生效渠道与耗时。
- **3 种网络代理模式**：支持 **跟随系统代理** / **强制直连（绕过失效代理）** / **自定义 HTTP 代理**。

### 4. 顺手好用的桌面效率细节

- **UIA + 无损剪贴板双模划词**：优先使用 Windows UI Automation 静默取词；不支持 UIA 的软件自动回退模拟 `Ctrl+C`，取词后完整还原剪贴板原有内容（包括图片与富文本）。
- **`Ctrl+V` 直接贴图翻译**：微信/系统截图在剪贴板中时，直接在挂件内按 `Ctrl+V`（或点击“贴图翻译”）即可识别并翻译，无需先保存图片文件。
- **高 DPI 无损截图遮罩**：选区旁实时显示 `宽 × 高 px` 物理像素尺寸，支持右键或 `Esc` 立即取消。
- **最近 20 条历史记录**：顶栏 `←` / `→` 随时翻回查看刚刚翻译过的记录。
- **本地中英文语音朗读**：内置 Windows SAPI 本地语音合成，支持原文与译文一键朗读，不上传任何音频数据。
- **无边框透明悬浮小窗**：支持窗口置顶、拖动边缘自由缩放、内容自适应高度与系统托盘常驻。

---

## 快速开始

### 方式一：安装版（推荐）

1. 前往 [Releases](../../releases) 下载最新的 `TranslatorWidgetPro-v2.0.0-win-x64.zip` 并解压到任意文件夹。
2. 双击运行 **`install.cmd`**（无需管理员权限）。
3. 默认安装至 `%LOCALAPPDATA%\TranslatorWidgetPro`，并自动在桌面和开始菜单创建 **“翻译挂件 Pro”** 快捷方式。
   - 如需安装到自定义目录或添加开机自启，可在 PowerShell 中运行：
     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -InstallDir "D:\Tools\TranslatorWidgetPro" -Startup
     ```

### 方式二：绿色便携版

解压发行包后，直接双击 **`TranslatorWidgetPro.exe`** 即可使用，不会修改注册表或创建快捷方式。

> 配置文件与日志统一存放在 `%APPDATA%\TranslatorWidgetPro`（若本机曾使用过原版 `%APPDATA%\TranslatorWidget`，首次启动会自动只读导入快捷键习惯，绝不改动原文件）。

---

## 使用说明

### 默认快捷键

| 快捷键              | 功能            | 说明                         |
| :--------------- | :------------ | :------------------------- |
| `Ctrl + Alt + T` | **划词翻译**      | 在任意程序选中文字后按下，自动取词并在鼠标旁弹出翻译 |
| `Ctrl + Alt + S` | **截图识别翻译**    | 弹出全屏遮罩，框选屏幕区域后本地 OCR 识别并翻译 |
| `Ctrl + Alt + W` | **显示 / 隐藏窗口** | 快速呼出主挂件或隐藏至系统托盘            |
| `Ctrl + Enter`   | **立即翻译**      | 在原文输入框内按下触发翻译              |
| `Ctrl + V`       | **贴图 OCR 翻译** | 剪贴板为图片时，在原文框内粘贴直接识别并翻译     |
| `Esc`            | **隐藏 / 取消**   | 在主窗口隐藏到托盘；在截图遮罩中取消截图       |

> 所有全局快捷键均可在右上角 **“设置 → 常规与快捷键”** 中点击输入框直接按下新组合键进行录制，保存时会自动检测热键冲突。

### 常见配置指南

#### 1. 配置 DeepSeek / 硅基流动 / 本地 Ollama 大模型翻译

打开 **设置 → 翻译渠道与网络**：

1. 在“翻译渠道选择”中选 **AI 大模型 (DeepSeek等)**；
2. 点击下方的预设按钮（如 `DeepSeek`、`硅基流动`、`通义千问`、`本地 Ollama`）自动填入接口地址与模型名；
3. 填入你的 `API Key`，勾选 **“来自截图 OCR 时结合上下文纠偏轻微识别错误”**；
4. 点击 **“测试当前渠道连通性”** 验证成功后点击 **“保存并应用”**。

#### 2. 进一步提升英文截图准确率（可选，0 KB 挂件体积）

如果本机尚未安装 Windows 英文 OCR 语言包（仅安装了简体中文包），设置窗口的 **“截图与 OCR 引擎”** 页会自动给出状态提示，并可一键复制以下命令在**管理员 PowerShell** 中补装系统英文 OCR 包：

```powershell
Add-WindowsCapability -Online -Name "Language.OCR~~~en-US~0.0.1.0"
```

安装后，挂件在 `英→中` 模式下会自动路由到 `en-US` 模型，纯英文截图识别准确率可进一步提升至接近 100%。

---

## 从源码构建与自动化测试

本项目不依赖第三方 NuGet 包或外部 SDK，任何安装了 **Windows 10 / 11（64 位）** 的电脑均可直接使用系统自带的 `.NET Framework 4.8` 编译器 (`csc.exe`) 完成编译：

```powershell
# 1. 克隆仓库
git clone https://github.com/<your-username>/TranslatorWidgetPro.git
cd TranslatorWidgetPro

# 2. 编译生成单文件 dist\TranslatorWidgetPro.exe（自动生成并嵌入 app.ico）
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1

# 3. 运行一键构建与自动化验收测试（含多字号/深色图 OCR 对比及无代理渠道实测）
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\SmokeTest.ps1
```

### 目录结构

```text
TranslatorWidgetPro/
├── .github/workflows/build.yml   # GitHub Actions 自动编译与打包工作流
├── src/
│   ├── Program.cs                # 程序入口、单实例锁与 --self-test 自动化压测
│   ├── Core/                     # 配置读写、热键、UIA/剪贴板划词、历史、SAPI语音与托盘
│   ├── Ocr/                      # 图像预处理、两级多尺度切分、乱码自纠偏及云端 OCR
│   ├── Translation/              # HTTP 代理工厂、七大翻译渠道与自动故障降级路由
│   └── UI/                       # 深色主题、主挂件窗体、物理像素截图遮罩、三分页设置窗体
├── tests/SmokeTest.ps1           # 一键编译与自动化自检脚本
├── build.ps1                     # 使用系统自带 csc.exe 单文件构建脚本
├── generate_icon.ps1             # 生成与系统托盘一致的多分辨率 app.ico
├── install.ps1 / install.cmd     # 一键安装与创建快捷方式脚本
├── uninstall.ps1 / uninstall.cmd # 安全卸载脚本
├── app.manifest                  # PerMonitorV2 高 DPI 与 Win10/11 兼容性清单
├── CHANGELOG.md
└── LICENSE                       # MIT 开源协议
```

---

## 隐私与安全声明

- **本地优先**：默认 **本地增强 OCR** 完全在本机内存中处理截图，不会将任何图片上传到网络；**本地 SAPI 朗读** 完全离线完成。
- **密钥本地保存**：你填写的 DeepSeek、百度等 API Key 仅明文保存在本地用户目录 `%APPDATA%\TranslatorWidgetPro\settings.json` 中，不会上传至任何第三方收集服务器。
- **在线接口说明**：使用在线翻译或可选云端 OCR 时，对应文本/图片会发送至你所选的服务提供商。请勿使用在线渠道处理涉密或高度敏感信息。

---

## 常见问题 (FAQ)

- **Q：为什么某些软件（如任务管理器、管理员权限运行的终端）按划词热键取不到词？**
  - A：Windows 安全机制（UIPI）禁止普通权限程序向管理员权限窗口发送按键或读取焦点。右键 `TranslatorWidgetPro.exe` 选择“以管理员身份运行”，或直接使用截图翻译即可。
- **Q：提示“快捷键注册失败”怎么办？**
  - A：说明该快捷键已被其他软件（如微信、QQ、输入法、显卡驱动）占用，请在设置中更换其他组合键。
- **Q：安装后桌面快捷方式暂时显示白图标？**
  - A：这是 Windows 资源管理器图标缓存刷新延迟，在桌面空白处按 `F5` 刷新即可正常显示蓝色“译”字图标。

---

## 卸载

双击安装目录中的 **`uninstall.cmd`**，或在 PowerShell 运行：

```powershell
# 卸载程序与快捷方式（保留配置）
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1

# 卸载并同时清除所有配置与日志
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -RemoveSettings
```

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。欢迎提交 Issue 或 Pull Request 一起完善这个轻量桌面小工具！
