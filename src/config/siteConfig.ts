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
      fileName: 'Vinyl-x64-Setup.exe',
      size: '134.4 MB',
      sha256: '50B1C439DB06E82D3E013F7C052A3DCBCDF7120CD9765C583EEDCD5F279C2C5D',
      downloadUrl: 'https://pan.quark.cn/s/45626e1df5c1'
    },
    {
      id: 'portable',
      badge: '绿色免装',
      title: 'Windows 便携独立版',
      subtitle: '解压即用、零注册表写入，适合放入移动固态硬盘随身携带',
      fileName: 'Vinyl-x64-Portable.exe',
      size: '117.9 MB',
      sha256: '6807EB1FE7A4DF98DAABFD4BA14E7B7E5307DE2F7BDF6DF0D5A7941492E98E33',
      downloadUrl: 'https://pan.quark.cn/s/45626e1df5c1'
    }
  ] as DownloadEdition[]
}
