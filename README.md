# CrestEQ · PC 端 64-bit Hi-Fi 有线耳机调音工作站

[![Build Windows Release](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6?style=flat-square)](../../releases)
[![DSP Precision](https://img.shields.io/badge/DSP-64--Bit%20Float%20Real--Time-6cb6f8?style=flat-square)](#核心功能一览)
[![License: MIT](https://img.shields.io/badge/License-MIT-34d399?style=flat-square)](LICENSE)

一款面向 Windows 发烧友的桌面级有线耳机 / USB DAC 小尾巴调音软件（原 AuraTune Studio），内置 **64-bit 双精度浮点实时 DSP 引擎**、**Equalizer APO 0ms 底层直驱**、**WASAPI 共享/独占直出**、**AutoEQ 数学拟合器**、**分段 FFT FIR 卷积**、**系统托盘常驻与全局快捷键** 及 **原生 Edge WebView2 专业声学仪器界面**。

---

## 直接下载成品软件（无需安装 Python / Node）

1. 前往本仓库右侧 **[Releases](../../releases)** 页面，下载最新版 **`CrestEQ-v2.0.0-Windows-x64.zip`**。
2. 解压到任意目录后，直接双击 **`CrestEQ.exe`** 即可运行（Windows 10/11 已自带 Edge WebView2 运行时，开箱即用；软件内已内置官方校验版 **Equalizer APO v1.4.2** 离线安装包，免二次下载）。

---

## 核心功能一览

1. **高精度 64-bit 参量均衡器 (PEQ)**
   - 最多支持 **31 段**（`PK` 峰值 / `LSQ` 低频搁架 / `HSQ` 高频搁架 / `LPQ` 低通 / `HPQ` 高通 / `NO` 陷波 / `BP` 带通 / `AP` 全通）。
   - **主画布直觉交互**：拖拽节点实时调节频率与增益、**滚轮微调 Q 值**、双击空白新增频段、双击节点旁通、右键删除；参数调整采用余弦平滑淡入淡出（无爆音）。
   - **自动防削波 Preamp** + **4× 真峰值防爆音保护限制器 (Clip Guard)**，保护高灵敏度入耳耳塞与小尾巴 DAC。
2. **耳机频响库 & 数学 AutoEQ 求解器**
   - 内置 15 款经典有线头戴与入耳耳塞参考频响（水月雨准星 Position、Blessing 3、Truthear Hexa、Sennheiser HD 600 / HD 650 / HD 800 S / IE 600、HiFiMAN Sundara / Arya Stealth / Edition XS、Beyerdynamic DT 1990 Pro / DT 770 Pro、Focal Clear MG、ATH-R70x、Sony MDR-7506）。
   - 支持直接导入 **Squiglink / Crinacle / Oratory1990 / REW** 的 `.txt/.csv` 实测频响文件。
   - 内置 **Harman OE 2018 / Harman IE 2019v2 / IEF Neutral 2023 / IEF+Bass / JM-1 扩散场** 目标曲线及低频/高频个人口味倾斜，非线性最小二乘法一键求解 PEQ 并展示 RMSE 误差对比。
3. **耳机听感增强模块**
   - **BS2B 交叉馈送 (Crossfeed)**：Default / Chu Moy / Jan Meier 与自定义频率/馈送深度，缓解耳机“头中效应”。
   - **Class-A 胆味偶次谐波润色**：4× 相位一致过采样非对称三极管软削波 + 直流阻断，小信号 0 dB 响度守恒并实时显示 `H2 / H3 / THD`。
   - **声道与相位精调**：左右偏音平衡、L/R 独立微延迟（0–3 ms）、M/S 立体声宽度、单声道监听、左右互换与单边反相。
4. **64-bit 分段 FFT FIR 卷积引擎 & WAV 导出**
   - 实时加载立体声 `.wav` 脉冲响应（HeSuVi、AutoEQ FIR、听音室 IR），内置 3 套即用声学脉冲预设。
   - **PEQ → FIR 生成器**：一键导出 **线性相位 (Linear-Phase)** 或 **最小相位 (Minimum-Phase)** 32-bit Float `.wav` 供 Roon / HQPlayer / Foobar2000 / Equalizer APO 使用。
5. **试音室 · 精准扫频定位齿音 & 统计级 ABX 盲测**
   - 内置无损播放器（FLAC / WAV / AIFF / OGG / MP3）+ **免文件内置全频段 Hi-Fi 试音曲**。
   - 手动/自动对数正弦扫频 + 粉噪/白噪 + 同反相/左右声道测试，扫到齿音或耳道共振峰时**一键在当前 Hz 添加削峰滤波段**。
   - 完整 **Slot A / Slot B** 无缝对比与 **Blind ABX 盲听测试**（实时计算二项检验 `p-value`）。
6. **三模式 Windows 音频路由 & 多平台导入导出**
   - **不换设备 · 0 延迟底层直驱（内置 Equalizer APO v1.4.2 离线安装包）**：无需二次下载，在「设置 → 声音连接与音量」里一键启动软件内置官方安装程序并挂载你的有线耳机/小尾巴，此后不切换系统默认设备、0 ms 延迟直驱 PEQ / 防削波 / 声道平衡 / 声场宽度 / 微延迟 / FIR，关闭软件后调音依然永久生效。
   - **免装驱动全局调音 (Windows 原生 WASAPI Loopback)**：**无需安装任何第三方驱动！** 自动利用系统已有的备用/虚拟输出口（如 `Steam Streaming Speakers` / `Nahimic VAD` / 板载 `Realtek`）实时捕获网易云音乐、QQ音乐、B站、浏览器、游戏全电脑声音，经全套 64-bit PEQ + BS2B + 胆味 + FIR 卷积 + 实时频谱后直出你的 USB DAC（如原道 NK1）！
   - **独立无损直出模式**：内置 FLAC/WAV 播放与扫频发生器，支持 **WASAPI 共享** 及 **WASAPI 独占 (Bit-Perfect)**。
   - **可选联动**：同样完整支持 **Equalizer APO 零延迟热同步** 与 **VB-Cable 桥接**，以及一键导入/导出 Equalizer APO `.txt`、Wavelet `GraphicEQ.txt`、Qudelix / FiiO / Roon `JSON` 与 FIR `.wav`。

---

## 开发者从源码运行与打包

环境要求：Windows 10/11、[uv](https://docs.astral.sh/uv/)（Python 3.12+）、Node.js 22+ & `pnpm`。

```powershell
# 1. 安装后端依赖并运行声学 DSP 单元测试
uv sync
uv run pytest -v

# 2. 构建前端界面
cd frontend
pnpm install
pnpm build
cd ..

# 3. 启动原生桌面端
uv run python launcher.py

# 4. 一键打包独立 Windows .exe 软件与便携 ZIP
powershell -ExecutionPolicy Bypass -File scripts/build_windows.ps1
```
