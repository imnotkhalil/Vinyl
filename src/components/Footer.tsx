import React from 'react'
import { Disc3 } from 'lucide-react'
import { SITE_CONFIG } from '../config/siteConfig'

interface FooterProps {
  onOpenDownload: () => void
}

export const Footer: React.FC<FooterProps> = ({ onOpenDownload }) => {
  return (
    <footer className="border-t border-white/[0.07] bg-[#020204] pt-16 pb-12">
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-12 pb-12 border-b border-white/[0.06]">
          {/* Brand Column */}
          <div className="lg:col-span-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.04]">
                <Disc3 className="h-4 w-4 text-[#F97316]" />
              </span>
              <span className="text-base font-bold tracking-tight text-white">
                {SITE_CONFIG.brandName}
              </span>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-[#A1A1AA]">
              {SITE_CONFIG.tagline}。将模拟黑胶的触觉仪式、高透液态光学折射与母带级无损声学引擎融于方寸桌面。
            </p>
            <p className="font-mono text-[11px] text-zinc-500">{SITE_CONFIG.architecture}</p>
            <p className="text-xs leading-relaxed text-zinc-400">
              原作 <a className="hover:text-white" href="https://github.com/imnotkhalil">@imnotkhalil</a>
              {' · '}macOS 移植 <a className="hover:text-white" href="https://github.com/lil-finger">@lil-finger</a>
            </p>
          </div>

          {/* Column 2: Core Experience */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="font-mono text-xs uppercase tracking-widest text-zinc-300">核心体验</h4>
            <ul className="space-y-2.5 text-sm text-zinc-400">
              <li>
                <a href="#hero-stage" className="hover:text-white transition">
                  黑胶唱盘舞台
                </a>
              </li>
              <li>
                <a href="#hero-stage" className="hover:text-white transition">
                  3D CoverFlow 唱片架
                </a>
              </li>
              <li>
                <a href="#bento-features" className="hover:text-white transition">
                  黑胶色盘电台
                </a>
              </li>
              <li>
                <a href="#bento-features" className="hover:text-white transition">
                  宽银幕影院歌词
                </a>
              </li>
            </ul>
          </div>

          {/* Column 3: Craft & Tech */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="font-mono text-xs uppercase tracking-widest text-zinc-300">声学与工艺</h4>
            <ul className="space-y-2.5 text-sm text-zinc-400">
              <li>
                <a href="#bento-features" className="hover:text-white transition">
                  0–100 高透液态玻璃
                </a>
              </li>
              <li>
                <a href="#workflow" className="hover:text-white transition">
                  10 段均衡器与电子管暖声
                </a>
              </li>
              <li>
                <a href="#workflow" className="hover:text-white transition">
                  顶部磁吸灵动岛 & 景深时钟
                </a>
              </li>
              <li>
                <a href="#bento-features" className="hover:text-white transition">
                  后台深度休眠低内存架构
                </a>
              </li>
            </ul>
          </div>

          {/* Column 4: Get Vinyl */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="font-mono text-xs uppercase tracking-widest text-zinc-300">桌面客户端</h4>
            <ul className="space-y-2.5 text-sm text-zinc-400">
              <li>
                <button
                  type="button"
                  onClick={onOpenDownload}
                  className="text-left text-[#FDBA74] hover:text-orange-200 transition"
                >
                  Windows 标准安装版
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenDownload}
                  className="text-left hover:text-white transition"
                >
                  Windows 便携免装版
                </button>
              </li>
              <li>
                <a className="hover:text-white transition" href={`${SITE_CONFIG.githubUrl}/blob/main/macOS.md`}>
                  macOS 测试版构建指南
                </a>
              </li>
              <li className="text-xs text-zinc-500 pt-1">{SITE_CONFIG.platform}</li>
            </ul>
          </div>
        </div>

        <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <p>© {new Date().getFullYear()} Vinyl Audio Studio. Crafted for music lovers.</p>
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>ALL AUDIO ENGINES NOMINAL</span>
          </div>
        </div>
      </div>
    </footer>
  )
}
