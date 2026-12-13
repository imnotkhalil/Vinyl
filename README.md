# Vinyl — 让数字流媒体，重获黑胶的物理灵魂

> 高透液态玻璃与拟物黑胶唱盘融合的 Windows 桌面音乐播放器。

- **官方宣传网站**：https://vinyl.edgeone.run

## 仓库结构

```text
Vinyl/
├── src/                  # 官方宣传网站前端源码 (Vite + React + TypeScript + Tailwind CSS)
├── public/               # 官网 2K 实机画廊截图与赞赏码素材
└── app/                  # Vinyl 桌面端音乐播放器完整源码 (Electron + React + TypeScript)
```

## 快速启动

### 1. 运行官网本地预览（根目录）
```bash
npm install
npm run dev
```

### 2. 运行 Vinyl 桌面端播放器（`app/` 目录）
```bash
cd app
npm install
npm run dev
```

### 3. 打包 Windows 安装程序
```bash
cd app
npm run package:win
```
