<p align="center">
  <img src="public/screenshots/launch-splash.png" alt="Vinyl — Analog Soul · High-Fidelity Audio" width="100%" />
</p>

<div align="center">

# Vinyl

**Analog Soul · High-Fidelity Audio // 让数字流媒体，重获黑胶的物理灵魂**

高透液态玻璃与拟物黑胶唱盘融合的 Windows 沉浸式桌面音乐播放器

<p>
  <a href="https://vinylplayer.top">
    <img src="https://img.shields.io/badge/官方网站-vinylplayer.top-F97316?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Official Website" />
  </a>
  <a href="https://github.com/imnotkhalil/Vinyl/releases">
    <img src="https://img.shields.io/github/v/release/imnotkhalil/Vinyl?style=for-the-badge&label=Release&color=18181B" alt="GitHub Release" />
  </a>
  <a href="https://github.com/imnotkhalil/Vinyl/stargazers">
    <img src="https://img.shields.io/github/stars/imnotkhalil/Vinyl?style=for-the-badge&color=F59E0B" alt="GitHub Stars" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-0A84FF?style=for-the-badge&logo=windows&logoColor=white" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/Stack-Electron%20%C2%B7%20React%20%C2%B7%20TS-61DAFB?style=for-the-badge&logo=electron&logoColor=white" alt="Electron Stack" />
  <img src="https://img.shields.io/badge/License-MIT-22C55E?style=for-the-badge" alt="MIT License" />
</p>

<p>
  <a href="#快速下载">快速下载</a> ·
  <a href="#实机界面预览">实机预览</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#交互与使用指南">使用指南</a> ·
  <a href="#本地开发与打包">本地开发</a> ·
  <a href="#支持作者">支持作者</a>
</p>

</div>

---

> [!IMPORTANT]
> **唯一官方入口与下载渠道**
> - **官方网站**：<https://vinylplayer.top>
> - **开源仓库**：<https://github.com/imnotkhalil/Vinyl>
> - **安装包发布**：请仅通过本仓库 [GitHub Releases](https://github.com/imnotkhalil/Vinyl/releases) 或官网内置的 [夸克网盘通道](https://pan.quark.cn/s/8c6ef160eb64) 获取，请勿从不明第三方下载站获取修改版安装包。

---

## 项目简介

在算法推荐与信息流充斥屏幕的时代，听歌往往被压缩成后台角落里的一行列表。

**Vinyl** 是一款面向 Windows 桌面的沉浸式黑胶音乐播放器，致力于把「选一张唱片、翻开封套、轻落唱针、静听整张专辑」的物理仪式感带回数字流媒体时代。它将 **高透液态玻璃光学引擎**、**拟物旋转黑胶唱盘**、**四合一硬件控制台**、**120fps 3D 唱片展架**、**360° 专辑墙**、**桌面灵动岛** 与 **景深大时钟待机屏保** 融为一体，并统一聚合你的本地无损曲库与主流在线音乐平台，让每一次打开播放器都成为一场视听享受。

---

## 快速下载

支持 **Windows 10 / Windows 11（64 位）**，建议开启系统硬件加速以获得最佳 120fps 液态玻璃与 3D 渲染流畅度：

| 下载通道 | 适用网络 | 文件说明 | 直达入口 |
| :--- | :--- | :--- | :--- |
| **官方网站** | 国内免代理直连 | 完整交互式官网演示、校验信息与最新版本入口 | [前往 vinylplayer.top](https://vinylplayer.top) |
| **夸克网盘** | 国内高速下载（推荐） | Windows 标准安装版 / 绿色便携版（`v1.4.3`） | [前往夸克网盘下载](https://pan.quark.cn/s/8c6ef160eb64) |
| **GitHub Releases** | 全球直链 / 开源归档 | 官方发布安装包与版本更新记录 | [前往 Releases 页面](https://github.com/imnotkhalil/Vinyl/releases) |

<details>
<summary><b>查看安装包 SHA-256 完整性校验值</b></summary>

下载完成后可在 PowerShell 中运行 `Get-FileHash <安装包路径> -Algorithm SHA256` 核对文件完整性：

| 版本形态 | 文件体积 | SHA-256 校验值 |
| :--- | :--- | :--- |
| Windows 标准安装版（推荐） | `135.0 MB` | `605259A840012F87332D1BEC1C22FBBA76A8C29B1736799739A8F3E80E052DC5` |
| Windows 绿色便携版 | `118.4 MB` | `E67C83D7A7EFE91B83816B9B80B6DD031454B11ADE99DB18B97DC6CD187F91AD` |

</details>

### 下载或安装被拦截怎么办？

> [!TIP]
> 由于 Vinyl 为个人独立开发的 Electron 桌面应用，未购买昂贵的商业 EV 代码签名证书，首次下载或安装时，浏览器或 Windows SmartScreen 可能会弹出常规安全提示：
> 1. **浏览器下载拦截**：在浏览器下载列表中点击右键或 `…`，选择 **「保留」 / 「仍要保留」**；
> 2. **Windows 已保护你的电脑（蓝屏弹窗）**：点击提示文字里的 **「更多信息」**，再点击底部的 **「仍要运行」** 即可正常安装。
> 3. 本项目全部源代码均在本仓库 `app/` 目录下完全公开，你也可以自行审查代码并通过 `npm run package:win` 在本地亲手打包。

---

## 实机界面预览

### 主播放舞台：拟物黑胶唱盘 × 高透液态玻璃
<p align="center">
  <img src="public/screenshots/vinyl-player.png" alt="Vinyl 拟物黑胶唱盘与高透液态玻璃播放舞台" width="100%" />
</p>

### 更多沉浸模式与曲库视图
<table>
  <tr>
    <td width="50%" align="center">
      <img src="public/screenshots/coverflow.png" alt="120fps 3D CoverFlow 唱片架" />
      <br />
      <b>120fps 纵深 3D CoverFlow 唱片架</b>
      <br />
      <sub>暗曜石镜面地板实时倒映专辑封面，随翻阅焦点平滑切换氛围光晕</sub>
    </td>
    <td width="50%" align="center">
      <img src="public/screenshots/album-wall.png" alt="360° 无尽专辑墙与悬浮歌词视窗" />
      <br />
      <b>360° 无尽专辑墙与悬浮视窗</b>
      <br />
      <sub>支持水平 / 垂直双模式无极漫游，居中玻璃视窗实时滚动当前歌词</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="public/screenshots/cinema-mode.png" alt="宽银幕影院与丝带拖动双语歌词" />
      <br />
      <b>宽银幕影院与丝带拖动歌词</b>
      <br />
      <sub>褪去视觉干扰，顶部居中胶囊搭配物理丝带般弹性拖动的双语歌词</sub>
    </td>
    <td width="50%" align="center">
      <img src="public/screenshots/clock-screensaver.png" alt="景深遮挡大时钟待机屏保" />
      <br />
      <b>景深大时钟待机屏保</b>
      <br />
      <sub>旋转黑胶与动态封面前景遮挡巨幅镂空时钟，多材质与字号随心调节</sub>
    </td>
  </tr>
</table>

---

## 核心能力

### 视觉与交互体验
| 模块 | 核心特性说明 |
| :--- | :--- |
| **高透液态玻璃引擎** | 全局支持 `0–100` 无极调节材质通透度，从深邃磨砂到水晶般高透流体，按钮、播放胶囊、封面播放键与灵动岛保持统一通透光学质感。 |
| **四合一硬件控制台** | 播放舞台支持在 **黑胶唱盘 / CD 机 / 磁带机 / 宽银幕影院** 四种形态间一键切换，满足不同审美与听歌氛围。 |
| **封套与内页双面翻转** | 点击播放页空白区域优雅翻转封面，双列呈现整张专辑曲目单，已收藏歌曲附带星标装饰；内页选歌自动插播而不覆盖原播放列表。 |
| **3D 唱片架与专辑墙** | 120fps 纵深 3D CoverFlow 镜面选碟；360° 专辑墙支持设置内一键切换 **平行滚动 / 上下滚动**。 |
| **同色系色盘电台** | 自动提取每张专辑封面主色调建立视觉色盘，支持物理惯性缓冲转盘随机抽色，一键连播该色调下全部同色系唱片。 |
| **景深大时钟屏保** | 旋转唱片与动态封面前景遮挡巨幅时钟数字，内置多种时钟材质（含镂空等）与自由字号缩放；鼠标静置 2 秒自动隐去光标与设置按钮，退出时平滑过渡回播放页。 |
| **桌面灵动岛胶囊** | 独立悬浮于桌面的高透液态玻璃胶囊，支持自由拖拽、顶部自动吸附、大小缩放、一键居中与歌词粗细调节；未播放显示歌名/歌手，播放中自动滚动歌词，点击封面/歌名/歌手直达对应页面。 |

### 音源、声学与性能架构
- **多音源统一聚合**：无缝整合 **本地无损音乐（FLAC / WAV / MP3 等）**、**QQ 音乐**、**网易云音乐**、**酷狗音乐**、**酷狗概念版**、**Apple Music（Windows 原生 Edge WebView2 伴侣进程驱动官方完整 DRM 播放、资料库曲目与原生逐字歌词）**、**Spotify**、**汽水音乐**、**波点音乐（原生扫码登录与完整曲库）** 与 **自定义音源（Subsonic / Custom JSON）**，各平台独立空间隔离管理。
- **WebAudio 10 段参量均衡器（DSP）**：内置多频段专业均衡器与发烧声学调音。
- **Windows 原生 WinRT SMTC 桥**：内置 C# 原生媒体桥（`VinylSmtcBridge`），完美对接 Windows 系统锁屏、媒体快捷键与任务栏高清封面卡片。
- **前后台极简内存架构**：窗口最小化或切至后台播放时自动降频、挂起非必要视觉渲染并释放纹理缓存，兼顾 120fps 丝滑动画与低内存常驻。

---

## 交互与使用指南

- **快速切换封面 / 内页曲目单**：在播放界面点击专辑周边空白处即可丝滑翻转查看整张专辑双列曲目单；点选内页任意歌曲将以「插播」形式播放，不会冲掉你原本排好的播放队列。
- **自动隐匿无干扰模式**：在设置中可自定义按钮自动隐藏时间；鼠标静置后，播放页与屏保界面的控制图标和光标将自然淡出，移动鼠标即优雅唤醒。
- **快捷直达歌手与专辑页**：首页选碟或展开桌面灵动岛时，点击歌手名可直接带过渡动画跳转歌手主页，点击封面直达所属专辑选歌页。
- **选歌跳转偏好自定义**：在设置中可自由选择「选歌界面点击播放后是否直接跳转至播放页」。
- **色盘抽签听歌**：进入「色盘」页面点击随机色调，物理惯性转盘停靠后，下方同色系唱片将原地优雅翻转，点击即可连播全部同色系专辑。

---

## 仓库目录结构

本仓库同时托管 **Vinyl 官方宣传网站**（根目录）与 **Vinyl 桌面端播放器完整源码**（`app/` 目录），二者构建完全隔离：

```text
Vinyl/
├── src/                        # 官方宣传网站源码（Vite + React + TypeScript + Tailwind CSS + Framer Motion）
├── public/                     # 官网 2K 无损实机截图与赞赏码素材
│   ├── screenshots/            # 启动屏与 5 大核心模式 2K 无损截图
│   └── qr/                     # 支付宝 / 微信高清赞赏码
├── app/                        # Vinyl 桌面端音乐播放器完整源码（Electron + React + TypeScript）
│   ├── src/main/               # Electron 主进程、音频流代理、本地/云端 Provider、SQLite 缓存、WinRT SMTC 桥
│   ├── src/preload/            # 安全 IPC 预加载桥接层
│   ├── src/renderer/           # 黑胶唱盘、液态玻璃引擎、3D 唱片架、专辑墙、色盘、灵动岛、景深屏保等界面
│   └── tests/                  # 聚合领域逻辑、歌词解析、提色与音频 DSP 单元测试（Vitest）
└── README.md
```

---

## 本地开发与打包

本分支还提供 [macOS 测试版使用与构建指南](macOS.md)，涵盖 Apple 芯片、Intel 和通用安装包。

### 环境要求
- **Node.js** `>= 20`（推荐 `22.x`）
- **操作系统**：Windows 10 / 11（64 位，用于桌面端打包与 WinRT SMTC 桥接）

### 1. 运行桌面端播放器
```bash
git clone https://github.com/imnotkhalil/Vinyl.git
cd Vinyl/app
npm install
npm run dev
```

### 2. 类型检查与单元测试
```bash
cd app
npm run typecheck
npm test
```

### 3. 本地打包 Windows 安装程序
```bash
cd app
npm run package:win
```
打包完成后安装包位于 `app/dist/` 目录。

### 4. 运行官方宣传网站本地预览
```bash
# 在仓库根目录执行
npm install
npm run dev
```

<details>
<summary><b>技术栈一览</b></summary>

| 端侧 | 核心技术 |
| :--- | :--- |
| **桌面端客户端 (`app/`)** | Electron · Electron-Vite · React 19 · TypeScript · Zustand · WebAudio API · SQL.js · music-metadata · C# WinRT SMTC · Vitest |
| **官方宣传网站 (`src/`)** | Vite 6 · React 18 · TypeScript · Tailwind CSS · Framer Motion · Lenis · Lucide React |

</details>

---

## 用户数据与隐私说明

> [!NOTE]
> - **本地音乐仅在本地处理**：导入的本地音频文件与封面元数据仅在你的电脑本地读取与建立 SQLite 缓存索引，**绝不上传任何音频文件或个人曲库数据至外部服务器**。
> - **账号凭证本地加密保存**：第三方音乐平台登录态仅存储于本机受保护的凭据缓存中，仅用于直接请求对应官方音乐平台接口拉取你的歌单、收藏与音频流。

---

## 创建者与贡献者

- 原作与 Windows 客户端 · [@imnotkhalil](https://github.com/imnotkhalil)
- [macOS 客户端移植](macOS.md) · [@lil-finger](https://github.com/lil-finger)

## 支持作者

Vinyl 是独立打磨的个人开源项目。如果它在某个深夜或午后陪伴你听完了一张好专辑，欢迎在仓库右上角点一颗 **Star ⭐** 让更多人发现它；也可以扫描下方二维码请作者喝杯咖啡，所有赞赏都将用于软件的持续迭代与维护，感激不尽！

<table align="center">
  <tr>
    <td align="center" width="280">
      <img src="public/qr/alipay-qr.jpg" alt="支付宝赞赏码" height="280" />
      <br />
      <b>支付宝赞赏（推荐）</b>
      <br />
      <sub>打开支付宝「扫一扫」支持作者</sub>
    </td>
    <td align="center" width="280">
      <img src="public/qr/wechat-qr.png" alt="微信赞赏码" height="280" />
      <br />
      <b>微信赞赏</b>
      <br />
      <sub>打开微信「扫一扫」支持作者</sub>
    </td>
  </tr>
</table>

---

## 免责声明与开源协议

> [!WARNING]
> - **第三方平台说明**：本项目仅作为本地及公开网络音频内容的桌面端播放界面工具，本身不存储、不分发任何受版权保护的音乐资源。所有在线音乐内容版权均归原权利人及对应音乐平台所有，请尊重正版并遵守相关平台服务协议。
> - **使用限制**：本项目仅供个人学习、技术研究与非商业交流使用，严禁用于任何商业盈利或违法违规用途；如因不当使用引发任何问题，均由使用者自行承担。

本项目代码基于 **[MIT License](https://opensource.org/licenses/MIT)** 开源发布。
