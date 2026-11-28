# 运动解剖 · 教学工具

面向医学生与运动教学的**三维解剖 + 实景姿态推断**桌面应用。

用摄像头识别你的动作，推断正在发力的肌群并在模型上高亮；也可以脱离摄像头，  
一层层剖开看深层结构。

![三维解剖图谱：点选胸大肌，标签自动让到人体轮廓外并用引线指回，右侧显示该肌肉的完整知识卡](docs/img/overview.png)

> **定位边界**：软件给出的是基于关节角度与力矩方向的**推断**，不是肌电测量，  
> 不输出「激活百分比」，不用于诊断、康复评估或运动处方。

---

## 功能

| 能力        | 说明                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------- |
| 三维解剖图谱    | **1096 个结构 / 263.7 万三角面**，真实解剖网格                                                               |
| 15 个系统开关  | 骨骼 / 肌肉 / 器官 / 神经 / 软骨 / 牙齿 默认开；血管 / 筋膜 / 韧带 / 肌腱腱膜 / 皮肤 / 内分泌 / 生殖 默认关；淋巴 / 脂肪本套数据无网格，置灰不放假开关 |
| 分层剖开      | 滑杆 0–70 连续剥离，被剖开的结构以半透明「幽灵」保留方位感                                                               |
| 点选查肌肉     | 知识卡含起点 / 止点 / 神经 / 功能 / 体表定位 / 常见代偿 / 出处，**181 条，覆盖全部 155 类有网格的肌肉**                            |
| 三正交切面     | 矢状面 / 冠状面 / 水平面                                                                                |
| 标注避让      | 标签自动让到人体轮廓外，细引线指回目标，不遮挡结构                                                                      |
| 实景姿态推断    | MediaPipe Pose 33 关键点 → 关节角 → 规则引擎 → 发力肌群高亮（红=原动肌，橙=协同肌，蓝=拮抗肌）                                 |
| 支持 15 种动作 | 深蹲 / 硬拉 / 平板 / 俯卧撑 / 过顶推举 / 划船 / 弓步 / 侧平举 / 弯举 / 提踵 / 臀桥 / 卷腹 / 开合跳 / 高抬腿 / 站立                 |
| 记录        | F2 截图出教学卡片（含关节角与发力肌群），F4 录像，自动重建 MP4 索引保证进度条可拖动                                                |
| 投影副屏      | 双显示器时副屏独立全屏，字号自动放大                                                                             |

## 快捷键

| 键    | 作用        |
| ---- | --------- |
| `F2` | 截图并生成教学卡片 |
| `F3` | 延迟 5 秒截图  |
| `F4` | 开始 / 停止录像 |
| `R`  | 复位视角      |
| `F`  | 全屏        |

---

## 快速开始

### 直接运行（Windows 64 位）

```bash
npm install          # 只装 esbuild + three，约 37 MB
npm run dev          # 构建 + 同步到本地运行时
```

需要一份 Electron 运行时（`AnatomyAtlas-win32-x64/`）。本仓库不附带，  
可以放任何 Electron 33 发行版并把 `AnatomyAtlas.exe` 指向 `electron.exe`，  
或者自行 `npm i -D electron@33` 后用 `tools/pack.mjs` 打包。

### 开发（只改前端，不用每次打包）

```bash
npm run build        # product/ → app/renderer/（bundle + 静态资源 + 数据）
npm run sync         # app/ → AnatomyAtlas-win32-x64/resources/app/
```

`build` 末尾会自动跑 `tools/check-bundle.mjs`：用最小 DOM 桩在 Node 里 `import()`  
一次产物。esbuild 不校验未定义全局，少一行 import 也能构建成功、但运行时会白屏，  
这道闸就是拦这个的。

### 重建三维资产（可选，需要原始数据）

```bash
npm run fetch        # 下载 BodyParts3D 与 Z-Anatomy 原始文件到 assets/_raw/
npm run atlas        # OBJ/glTF → atlas.json + anatomy.bin（含分类、归并、抽稀）
npm run build:skeleton   # 骨架 + 蒙皮权重（skin.bin），带质量自检
node tools/build-extra.mjs --force   # 程序化补建缺失结构（腹直肌/背阔肌等）
```

完整链路（顺序不能乱）：

```
fetch-assets → build-atlas → build-skeleton → 刷新 tools/.cache/base
             → build-extra → build → dev-sync
```

> `build-extra` 会从 `tools/.cache/base/` 读**纯基线**再追加。如果先跑了  
> `build-extra` 又把结果刷进 `.cache/base`，下一轮会重复追加 —— 这是踩过的坑。

---

## 目录结构

```
app/                 Electron 主进程
  main.js            窗口、IPC、录屏源、启动自检
  preload.js         contextBridge 暴露的宿主能力
product/             前端（构建输入）
  js/                13 个模块：viewer / skeleton-pose / rules / capture / mp4-remux …
  data/              运行时资产：atlas.json + anatomy.bin(60MB) + skin.bin + 知识库
  index.html
  styles.css
tools/               构建与验证管线（38 个脚本）
  build-atlas.mjs    OBJ/glTF → 统一几何 + 分类 + 归并 + 抽稀
  build-skeleton.mjs 骨架推导 + 蒙皮权重 + 区域一致性检查
  build-extra.mjs    程序化补建缺失结构
  import-zanatomy.mjs Z-Anatomy glTF 导入（Draco 解码 + 坐标配准）
  test-*.mjs         6 套回归（43 + 25 + 33 + 6 + 12 + 22 项）
  lib/               分类器、名称表、器官表、PNG 编码等
docs/                开发过程中的技术决策与风险记录
spike/vendor/pose/   MediaPipe Pose 运行时（构建时拷进 app/renderer/vendor/）
```

## 测试

```bash
node tools/test-rules.mjs          # 43 项：关节角、动作判定、相位、角色推断
node tools/test-skeleton-pose.mjs  # 25 项：静止为单位矩阵、旋转、接缝、伸缩
node tools/test-skin-quality.mjs   # 33 项：边长拉伸、权重断层、跨区绑定
node tools/test-head-rigid.mjs     #  6 项：头部刚性 + 侧身不歪头
node tools/test-roles.mjs          # 12 项：实景四段链路端到端
node tools/test-mp4-remux.mjs      # 22 项：fMP4 重封装的索引与逐 sample 字节
```

`test-skin-quality` 是最有价值的一套：它把每块肌肉摆到极限姿势，检查边长拉伸比、  
相邻顶点权重差、跨区绑定（脚绑到手臂之类）。改权重规则后必须跑。

---

## 数据来源与授权

| 内容                        | 来源                                                        | 授权              |
| ------------------------- | --------------------------------------------------------- | --------------- |
| 骨骼 / 肌肉 / 器官 / 血管         | [BodyParts3D 4.0](https://lifesciencedb.jp/bp3d/)（DBCLS）  | CC BY-SA 2.1 JP |
| 周围神经 / 颅骨 / 牙 / 鼻软骨 / 表情肌 | [Z-Anatomy](https://www.z-anatomy.com/)                   | CC BY-SA 4.0    |
| 三维渲染                      | [three.js](https://threejs.org/)                          | MIT             |
| 姿态识别                      | [MediaPipe Pose](https://developers.google.com/mediapipe) | Apache-2.0      |

**本仓库的代码**以 MIT 分发（见 `LICENSE`）；  
**`product/data/` 下的几何数据**是上述开放数据的整理产物，按 **CC BY-SA** 分发，  
二次分发必须保留署名并以相同协议共享。

## 已知限制

- 只支持 **Windows x64**（Electron 打包依赖 Windows 运行时；代码本身跨平台）
- 实景推断是**规则引擎**，不是机器学习分类器：动作判定依赖 33 个关键点的可见度，  
  全身入镜 + 1 秒标定是前提
- 面部表情肌、颅骨、牙来自 Z-Anatomy，与 BodyParts3D 的躯干在颈部接缝处  
  有 3~6 mm 的位置差（已用头部局部配准压到 3 mm，肉眼不可见）
- 没有皮肤贴图：头部是「面肌 + 鼻软骨 + 空眶」的解剖态，  
  因为 BodyParts3D 的皮肤数据是无五官的光头、Z-Anatomy 没有皮肤层
- 淋巴、脂肪两类没有网格，面板上置灰

## 致谢

- **作者**：王剑、陈美琪
- BodyParts3D（DBCLS，日本）提供了整套解剖网格
- Z-Anatomy 提供了逐条建模的周围神经与颅面部细节
- `docs/` 里的五篇技术决策记录，是这个项目从 400 个结构做到 1096 个结构的过程留档
