import React from 'react'
import { motion } from 'framer-motion'
import { Disc3, Download, ShieldCheck, Sparkles } from 'lucide-react'
import { MagneticButton } from './MagneticButton'
import { SITE_CONFIG } from '../config/siteConfig'

interface CTASectionProps {
  onOpenDownload: () => void
}

export const CTASection: React.FC<CTASectionProps> = ({ onOpenDownload }) => {
  return (
    <section id="cta-download" className="relative py-24 sm:py-32 overflow-hidden">
      <div className="mx-auto max-w-[1160px] px-4 sm:px-6">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden rounded-[32px] border border-white/[0.12] bg-gradient-to-b from-white/[0.045] to-[#06060A] px-6 py-16 sm:px-14 sm:py-24 text-center shadow-[0_40px_120px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.2)]"
        >
          {/* Dynamic Breathing Aurora / Amber Ambient Orbs */}
          <motion.div
            animate={{
              x: [-30, 35, -30],
              y: [-20, 25, -20],
              scale: [1, 1.14, 1]
            }}
            transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute -left-20 -top-24 h-80 w-80 rounded-full bg-[#F97316]/25 blur-[110px]"
            aria-hidden="true"
          />
          <motion.div
            animate={{
              x: [30, -35, 30],
              y: [20, -25, 20],
              scale: [1.08, 0.94, 1.08]
            }}
            transition={{ duration: 13, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute -bottom-24 -right-20 h-80 w-80 rounded-full bg-[#F59E0B]/20 blur-[115px]"
            aria-hidden="true"
          />

          <div className="relative z-10 mx-auto max-w-2xl">
            <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#F97316]/40 bg-[#F97316]/15 shadow-[0_0_40px_rgba(249,115,22,0.35)]">
              <Disc3 className="h-7 w-7 text-[#FDBA74] animate-spin-vinyl" />
            </div>

            <h2 className="text-3xl font-extrabold tracking-tight sm:text-5xl">
              <span className="text-metallic">准备好在桌面落针</span>
              <span className="block mt-1 text-amber-metallic">开启你的私人黑胶馆了吗？</span>
            </h2>

            <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-[#A1A1AA]">
              无需繁琐配置，安装即享高透液态玻璃界面、四合一拟物唱机、多平台收藏曲库聚合与羽量级后台播放体验。
            </p>

            <div className="mt-9 flex flex-col sm:flex-row items-center justify-center gap-4">
              <MagneticButton
                conicBeam
                onClick={onOpenDownload}
                innerClassName="px-9 py-4 text-base font-semibold"
                ariaLabel="立即免费获取 Vinyl 桌面版"
              >
                <Download className="h-4 w-4 text-[#FDBA74]" />
                <span>立即获取 Vinyl 桌面版</span>
              </MagneticButton>

              <MagneticButton
                onClick={() =>
                  document.getElementById('hero-stage')?.scrollIntoView({ behavior: 'smooth' })
                }
                className="px-7 py-4 text-sm"
              >
                <Sparkles className="h-4 w-4 text-[#F97316]" />
                <span>回到顶部交互舞台</span>
              </MagneticButton>
            </div>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 font-mono text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                纯净无广告 · 本地加密凭据保险箱
              </span>
              <span>·</span>
              <span>支持 {SITE_CONFIG.platform}</span>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  )
}
