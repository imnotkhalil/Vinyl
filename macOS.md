# Vinyl 1.4.3 · macOS 本地测试版

原作 [@imnotkhalil](https://github.com/imnotkhalil) · macOS 移植 [@lil-finger](https://github.com/lil-finger)

本分支基于 [imnotkhalil/Vinyl 的 c84ca6b](https://github.com/imnotkhalil/Vinyl/tree/c84ca6b93f3636fe960aee3d87169e4b6c183e3a)，沿用原项目的 Electron 客户端、播放引擎和曲库。Windows 构建命令保留在同一个 `app` 目录。

## 在 Mac 上听第一首歌

通用包包含 Apple 芯片和 Intel 两种架构，最低系统版本设为 macOS 13。打开 DMG，将 Vinyl 拖入「应用程序」，或在开发机上直接打开 `app/dist/mac-universal/Vinyl.app`。

1. 点击「点击进入」或按回车，按 ⌘O 选择一个音乐文件夹。支持同时选择多个目录。
2. 点击唱片封面上的播放键。歌曲旁的同名 `.lrc` 文件会用于显示歌词。
3. 点击左下角「本地音乐」切换到 QQ 音乐、网易云音乐、酷狗、酷狗概念版、Spotify、汽水音乐、波点音乐、Apple Music 或自定义音源。第三方平台的登录、曲库和可播放内容取决于账号及平台服务。
4. 默认点击红色按钮会隐藏主窗口并继续播放。点击 Dock 图标或从菜单栏唱片图标选择「显示主窗口」即可返回。按 ⌘Q 完全退出。要改成关窗即退出，在「设置 → 桌面行为与缓存」中关闭后台运行。

这个包使用本地临时签名，未经 Apple 公证。通过网络传给另一台 Mac 后，系统可能会阻止打开。请将此包用于开发验证。对外发布前应使用项目方的 Developer ID Application 签名，启用 Hardened Runtime，完成 Apple 公证及票据装订，再在干净的 Mac 上验证下载与安装。

## 常用快捷键

| 操作 | 按键 |
| --- | --- |
| 添加音乐文件夹 | ⌘O |
| 搜索、设置 | ⌘K、⌘, |
| 播放或暂停 | 空格或 ⌘P |
| 上一曲、下一曲 | ⌘[、⌘] |
| 全局播放或暂停 | ⌃⌘P |
| 全局上一曲、下一曲 | ⌃⌘←、⌃⌘→ |
| 迷你唱片、桌面歌词、灵动岛 | ⇧⌘M、⇧⌘L、⇧⌘I |
| 显示主窗口、切换全屏 | ⌘1、⌃⌘F |

如果其他应用占用了全局快捷键，可从菜单栏或 Dock 菜单控制播放。

## 本地数据与联网选项

曲库索引、偏好、缓存和凭证保存在 `~/Library/Application Support/vinyl-player/`。移除曲库目录只删除索引。请勿把该数据目录放入源码包或发给其他人。

Mac 版默认关闭本地音乐的联网封面匹配与歌词翻译。可以在「设置 → 桌面行为与缓存」中手动开启。开启后会用歌曲、专辑和歌手信息向 Apple 查询动态封面，用待翻译的歌词向 Google 请求翻译。在线音源仍需访问相应平台。

账号凭证使用 Electron safeStorage 及系统钥匙串保护。系统加密不可用时，凭证只保留在当前进程中。网页登录使用独立的内存会话。

## 从源码构建

在 Mac 上准备 Node.js 22.12 或更高的兼容版本、npm 和 Xcode 命令行工具。首次构建需要下载 Electron 及打包依赖。在源码根目录运行以下命令。

```bash
cd app
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.https://github.com/.insteadOf GIT_CONFIG_VALUE_0=ssh://git@github.com/ npm ci
npm run dev
```

结束开发进程后再运行测试和打包。集成测试会打开临时窗口，在独立目录创建两首 WAV 和同名歌词，以模拟选择器代替访问个人曲库，并拦截联网请求。

```bash
npm run typecheck
npm test
npm run test:mac
npm run package:mac
node_modules/.bin/electron tests/macos-smoke.cjs --packaged
```

通用构建输出为 `dist/mac-universal/Vinyl.app` 和 `dist/Vinyl-1.4.3-mac-universal.dmg`。若只需单一架构，可使用 `npm run package:mac:arm64` 或 `npm run package:mac:x64`。以上命令均不会发布到 GitHub。

检查安装包完整性与二进制架构时，在 `app` 目录运行以下命令。

```bash
hdiutil verify dist/Vinyl-1.4.3-mac-universal.dmg
codesign --verify --deep --strict --verbose=2 dist/mac-universal/Vinyl.app
lipo -archs dist/mac-universal/Vinyl.app/Contents/MacOS/Vinyl
```

## 发布前验证

macOS 使用项目锁定的 castLabs Electron 45.5.0+wvcus 和 MusicKit 桥。Windows 专用的 WebView2 伴侣和 SMTC 不随 Mac 版分发。受保护内容受平台授权、订阅和运行时签名约束。发布前请按 castLabs 的要求验证 VMP 签名，并检查最终 Apple 签名和公证结果。本地测试构建不提供生产签名。

集成测试检查十个音源入口和本地 WAV 播放。请另用真实账号逐个平台确认登录、曲库同步和完整播放，并检查媒体键、外接显示器、Intel 实机以及 Windows 安装包。
