<div align="center">

# Vinyl

### 让数字流媒体，重获黑胶的物理灵魂

高透液态玻璃与拟物黑胶唱盘融合的 Windows 桌面音乐播放器

<p>
  <a href="https://vinyl.edgeone.run">
    <img src="https://img.shields.io/badge/官方网站-vinyl.edgeone.run-F97316?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Website" />
  </a>
  <a href="https://github.com/imnotkhalil/Vinyl/releases">
    <img src="https://img.shields.io/github/v/release/imnotkhalil/Vinyl?style=for-the-badge&label=Releases&color=18181B" alt="GitHub Release" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-0A84FF?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/Electron-React%20%C2%B7%20TypeScript-61DAFB?style=for-the-badge&logo=electron&logoColor=white" alt="Electron" />
  <img src="https://img.shields.io/badge/License-MIT-22C55E?style=for-the-badge" alt="License" />
</p>

<p>
  <a href="https://vinyl.edgeone.run">官网预览</a> ·
  <a href="https://pan.quark.cn/s/45626e1df5c1">夸克网盘下载</a> ·
  <a href="https://github.com/imnotkhalil/Vinyl/releases">GitHub Releases</a> ·
  <a href="#实机界面预览">实机截图</a> ·
  <a href="#本地开发与打包">本地开发</a>
</p>

<br />

<img src="public/screenshots/vinyl-player.png" alt="Vinyl 拟物黑胶唱盘与高透液态玻璃播放舞台" width="100%" />

</div>

---

## 核心特性

### 1. 高透液态玻璃 × 拟物黑胶唱盘
- **全局液态玻璃引擎**：支持 `0–100` 无极调节材质通透度，从深邃磨砂到水晶般高透流体，按钮、控制胶囊与灵动岛保持统一光学质感。
- **物理仪式感播放舞台**：拟真黑胶纹路旋转、金属唱臂平滑落针，动态提取专辑封面色彩生成呼吸式流体背景。
- **唱片封套与内页曲目单**：点击空白处优雅翻转封面，双列呈现整张专辑所有歌曲与星标收藏，支持插播选曲而不打乱当前队列；指针静置后界面按钮自动渐隐。

### 2. 四合一硬件控制台与宽银幕影院
- **多形态切换**：一键在 **黑胶唱盘 / CD 机 / 磁带机 / 宽银幕影院** 四种播放形态之间流畅切换。
- **宽银幕影院模式**：褪去多余控件，仅保留居中曲目胶囊与具备物理丝带拖动质感的双语逐字歌词，专注沉浸听感。

### 3. 120fps 3D 唱片架、360° 专辑墙与色盘电台
- **3D CoverFlow 唱片展架**：暗曜石镜面地板实时倒映专辑封面，随焦点丝滑切换氛围光晕。
- **360° 无尽专辑墙**：支持 **平行滚动 / 上下滚动** 双模式自动漫游，居中玻璃视窗实时滚动当前歌词。
- **同色系色盘电台**：按封面主色调聚类整座曲库，搭载物理惯性缓冲转盘随机抽色，一键连播全部同色系唱片。

### 4. 景深大时钟待机屏保
- **前景遮挡景深美学**：旋转黑胶与动态封面自然遮挡巨幅镂空时钟数字，打造桌面美学摆件。
- **高度可定制**：内置多种时钟材质与字号调节，鼠标静置 2 秒自动隐去光标与设置按钮，退出时平滑过渡回播放页。

### 5. 桌面灵动岛胶囊
- **随行高透悬浮岛**：与主界面一致的高透液态玻璃材质，支持自由拖拽、拉至屏幕顶部自动吸附、大小范围调节与一键居中。
- **即时联动**：未播放显示歌名与歌手，播放中平滑切换滚动歌词（支持调节歌词粗细）；展开后点击封面、歌名、歌手可直达对应专辑、播放页或歌手主页。

### 6. 多音源聚合与极简低内存架构
- **四大音源统一管理**：支持 **本地无损音乐（FLAC / WAV / MP3）**、**网易云音乐**、**QQ 音乐** 与 **酷狗音乐**。
- **原生系统集成**：内置 WebAudio 10 段参量均衡器（DSP）与原生 Windows WinRT SMTC 高清媒体控制桥。
- **前后台内存休眠优化**：窗口最小化或切至后台播放时自动降频释放渲染纹理，兼顾高帧率视觉与超低常驻内存。

---

## 实机界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="public/screenshots/coverflow.png" alt="120fps 3D CoverFlow 唱片展架" />
      <br />
      <sub><b>120fps 纵深 3D CoverFlow 唱片架</b></sub>
    </td>
    <td width="50%" align="center">
      <img src="public/screenshots/album-wall.png" alt="360° 无尽专辑墙与悬浮歌词视窗" />
      <br />
      <sub><b>360° 无尽专辑墙与悬浮视窗</b></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="public/screenshots/cinema-mode.png" alt="宽银幕影院与丝带拖动双语歌词" />
      <br />
      <sub><b>宽银幕影院与丝带拖动歌词</b></sub>
    </td>
    <td width="50%" align="center">
      <img src="public/screenshots/clock-screensaver.png" alt="景深遮挡大时钟待机屏保" />
      <br />
      <sub><b>景深大时钟待机屏保</b></sub>
    </td>
  </tr>
</table>

---

## 下载与安装

支持 **Windows 10 / Windows 11（64 位）**，推荐使用硬件加速渲染以获得最佳 120fps 流畅体验：

| 下载通道 | 说明 | 直达链接 |
| :--- | :--- | :--- |
| **官方网站** | 查看完整动效介绍、交互演示与更新通道 | [https://vinyl.edgeone.run](https://vinyl.edgeone.run) |
| **夸克网盘（国内推荐）** | 免代理高速下载 Windows 标准安装版 | [前往夸克网盘下载](https://pan.quark.cn/s/45626e1df5c1) |
| **GitHub Releases** | 官方发布归档与历史版本 | [前往 Releases 页面](https://github.com/imnotkhalil/Vinyl/releases) |

> **安装包完整性校验（SHA-256）**
> - Windows 标准安装版（`134.4 MB`）：`50B1C439DB06E82D3E013F7C052A3DCBCDF7120CD9765C583EEDCD5F279C2C5D`

---

## 仓库目录结构

```text
Vinyl/
├── src/                  # 官方宣传网站源码（Vite + React + TypeScript + Tailwind CSS + Framer Motion）
├── public/               # 官网 2K 实机画廊截图与静态资源
├── app/                  # Vinyl 桌面端播放器完整源码（Electron + React + TypeScript + Vitest）
│   ├── src/main/         # 主进程、音频流代理、本地/云端音源 Provider、SQLite 缓存与 WinRT SMTC 桥
│   ├── src/preload/      # 安全 IPC 预加载桥接层
│   ├── src/renderer/     # 黑胶唱盘、液态玻璃引擎、3D 唱片架、专辑墙、灵动岛、屏保时钟等全部界面
│   └── tests/            # 核心领域逻辑与音频 DSP 单元测试
└── README.md
```

---

## 本地开发与打包

### 运行 Vinyl 桌面端播放器
```bash
git clone https://github.com/imnotkhalil/Vinyl.git
cd Vinyl/app
npm install
npm run dev
```

### 运行单元测试与类型检查
```bash
cd app
npm run typecheck
npm test
```

### 打包 Windows 安装程序
```bash
cd app
npm run package:win
```

### 运行宣传官网本地预览
```bash
# 在仓库根目录执行
npm install
npm run dev
```

---

## 技术栈

- **桌面端应用**：Electron · React · TypeScript · Zustand · WebAudio API · SQL.js · WinRT SMTC（C# Native Bridge）
- **宣传官网**：Vite · React · TypeScript · Tailwind CSS · Framer Motion · Lenis

---

## 支持作者

如果你喜欢 Vinyl 带来的听歌体验，欢迎在仓库右上角点一颗 **Star**，也可以前往官网底部 [请作者喝杯咖啡](https://vinyl.edgeone.run/#sponsor) 支持持续开发与迭代。

## 开源协议

本项目基于 [MIT License](https://opensource.org/licenses/MIT) 开源，仅供个人学习与非商业交流使用。
