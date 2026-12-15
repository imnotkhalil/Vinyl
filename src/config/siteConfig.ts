export interface DownloadEdition {
  id: 'installer' | 'portable'
  badge: string
  title: string
  subtitle: string
  fileName: string
  size: string
  sha256: string
  /**
   * 填入真实公网安装包直链（如 GitHub Releases / OSS / CDN 直链）后，点击按钮即直接下载；
   * 留空时自动展示优雅的校验信息与本地打包获取指引。
   */
  downloadUrl: string
}

export const SITE_CONFIG = {
  brandName: 'Vinyl',
  tagline: '让数字流媒体，重获黑胶的物理灵魂',
  englishTag: 'HIGH-CRAFT VINYL & LIQUID GLASS AUDIO ENGINE',
  platform: 'Windows 10 / 11 (64-bit)',
  architecture: 'Electron · WebGL 2.0 · WebAudio 10-Band DSP · WinRT SMTC',
  githubUrl: 'https://github.com/imnotkhalil/Vinyl',
  editions: [
    {
      id: 'installer',
      badge: '推荐安装',
      title: 'Windows 标准安装版',
      subtitle: '自动配置桌面快捷方式、系统文件关联与原生 WinRT 高清媒体控制桥',
      fileName: 'Vinyl-1.4.0-x64-Setup.exe',
      size: '134.5 MB',
      sha256: '6358D569405D8A185538B396916869071BB87B03EA52839E9813968BCF96E6A6',
      downloadUrl: 'https://pan.quark.cn/s/8c6ef160eb64'
    },
    {
      id: 'portable',
      badge: '绿色免装',
      title: 'Windows 便携独立版',
      subtitle: '解压即用、零注册表写入，适合放入移动固态硬盘随身携带',
      fileName: 'Vinyl-1.4.0-x64-Portable.exe',
      size: '118.0 MB',
      sha256: '21385AC3FF42B9D50D72F76B1C27DB54B9B80A33A0DB5D13EEA85CB4435B8164',
      downloadUrl: 'https://pan.quark.cn/s/8c6ef160eb64'
    }
  ] as DownloadEdition[]
}
