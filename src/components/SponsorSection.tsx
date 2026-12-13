import React, { useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Coffee, Heart, Maximize2, Sparkles, X } from 'lucide-react'

interface QrItem {
  id: 'alipay' | 'wechat'
  title: string
  badge: string
  hint: string
  src: string
  accentColor: string
  badgeBg: string
  badgeText: string
  cardBg: string
}

const QR_ITEMS: QrItem[] = [
  {
    id: 'alipay',
    title: '支付宝赞赏',
    badge: '推荐使用支付宝',
    hint: '打开支付宝 [扫一扫] 支持作者',
    src: '/qr/alipay-qr.jpg',
    accentColor: '#1677FF',
    badgeBg: 'rgba(22, 119, 255, 0.16)',
    badgeText: '#60A5FA',
    cardBg: 'bg-[#1677FF]/[0.05]'
  },
  {
    id: 'wechat',
    title: '微信赞赏',
    badge: '微信赞赏码',
    hint: '打开微信 [扫一扫] 支持作者',
    src: '/qr/wechat-qr.png',
    accentColor: '#07C160',
    badgeBg: 'rgba(7, 193, 96, 0.16)',
    badgeText: '#4ADE80',
    cardBg: 'bg-[#07C160]/[0.05]'
  }
]

export const SponsorSection: React.FC = () => {
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [zoomedQr, setZoomedQr] = useState<QrItem | null>(null)

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = panelRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    el.style.setProperty('--mouse-x', `${(e.clientX - rect.left).toFixed(1)}px`)
    el.style.setProperty('--mouse-y', `${(e.clientY - rect.top).toFixed(1)}px`)
    el.style.setProperty('--spotlight-opacity', '1')
  }

  const handleMouseLeave = () => {
    const el = panelRef.current
    if (!el) return
    el.style.setProperty('--spotlight-opacity', '0')
  }

  return (
    <section
      id="sponsor"
      className="relative py-24 sm:py-32 border-t border-white/[0.06] overflow-hidden"
    >
      {/* Atmospheric Deep Ambient Glow behind the Sponsor Stage */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-[480px] w-[780px] rounded-full opacity-35 blur-[150px]"
        style={{
          background:
            'radial-gradient(circle, rgba(249, 115, 22, 0.34) 0%, rgba(245, 158, 11, 0.14) 45%, transparent 72%)'
        }}
        aria-hidden="true"
      />
      <div className="dot-matrix-bg pointer-events-none absolute inset-0 opacity-35" aria-hidden="true" />

      <div className="relative z-10 mx-auto max-w-[920px] px-4 sm:px-6 text-center">
        {/* Eyebrow Badge */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.5 }}
          className="inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.035] px-4 py-1.5 backdrop-blur-xl"
        >
          <Coffee className="h-3.5 w-3.5 text-[#F97316]" />
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FDBA74]">
            赞赏通道 · SUPPORT THE AUTHOR
          </span>
        </motion.div>

        {/* Bold Centered Display Title */}
        <motion.h2
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.6, delay: 0.08 }}
          className="mt-5 text-3xl font-extrabold tracking-tight text-metallic sm:text-5xl"
        >
          请作者一杯咖啡
        </motion.h2>

        {/* Sincere Author Note */}
        <motion.p
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.6, delay: 0.14 }}
          className="mx-auto mt-5 max-w-2xl text-sm sm:text-base leading-relaxed text-[#A1A1AA]"
        >
          赞赏通道打开的目的是获取少量算力与研发费用来维持 Vinyl 的持续更新与打磨，收到的每一份心意都会全部用于软件开发与体验优化。
          <span className="block mt-1.5 text-zinc-300">
            承蒙所有 Vinyl 听众厚爱，感激不尽。
          </span>
        </motion.p>

        {/* Dual QR Code Liquid-Glass Spotlight Container */}
        <motion.div
          ref={panelRef}
          initial={{ opacity: 0, y: 26, scale: 0.97 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.65, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          className="bento-spotlight-card mx-auto mt-11 max-w-[760px] rounded-[28px] p-5 sm:p-7 shadow-[0_32px_100px_rgba(0,0,0,0.75)] backdrop-blur-2xl"
        >
          <div className="relative z-10">
            {/* Inner Top Header */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-4 text-left">
              <div className="flex items-center gap-2">
                <Heart className="h-4 w-4 fill-[#F97316] text-[#F97316]" />
                <span className="text-sm font-semibold text-white">
                  作者支持渠道
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
                <Sparkles className="h-3 w-3 text-[#FDBA74]" />
                点击二维码可放大扫码
              </span>
            </div>

            {/* Side-by-Side Alipay & WeChat QR Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {QR_ITEMS.map((item) => (
                <div
                  key={item.id}
                  onClick={() => setZoomedQr(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setZoomedQr(item)
                    }
                  }}
                  className={`group relative flex flex-col items-center rounded-2xl border border-white/[0.09] ${item.cardBg} p-4 sm:p-5 transition-all duration-300 hover:border-white/[0.24] hover:-translate-y-1 cursor-pointer`}
                >
                  {/* Platform Pill */}
                  <div className="mb-3.5 flex w-full items-center justify-between">
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
                      style={{
                        backgroundColor: item.badgeBg,
                        color: item.badgeText
                      }}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: item.accentColor }}
                      />
                      {item.badge}
                    </span>
                    <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-400 opacity-70 transition group-hover:opacity-100 group-hover:text-white">
                      <Maximize2 className="h-3.5 w-3.5" />
                    </span>
                  </div>

                  {/* Uncropped High-Contrast QR Image Container */}
                  <div className="relative flex aspect-square w-full max-w-[260px] items-center justify-center overflow-hidden rounded-2xl bg-white p-2 shadow-[0_14px_36px_rgba(0,0,0,0.42)]">
                    <img
                      src={item.src}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full rounded-xl object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  </div>

                  {/* Caption */}
                  <p className="mt-3.5 text-xs font-medium text-zinc-300">{item.hint}</p>
                </div>
              ))}
            </div>

            {/* Subtle Footer Appreciation Pill */}
            <div className="mt-5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-2.5 text-xs text-zinc-400">
              为了让 Vinyl 持续打磨进化，感谢每一杯续命咖啡与算力支援
            </div>
          </div>
        </motion.div>
      </div>

      {/* Click-to-Zoom Lightbox for Easy Long-Distance Scanning */}
      <AnimatePresence>
        {zoomedQr && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setZoomedQr(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-sm rounded-[26px] border border-white/[0.18] bg-[#0B0C13]/95 p-5 text-center shadow-2xl backdrop-blur-2xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-bold text-white">{zoomedQr.title}</span>
                <button
                  type="button"
                  onClick={() => setZoomedQr(null)}
                  aria-label="关闭放大二维码"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-zinc-300 hover:bg-white/15 hover:text-white transition"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="overflow-hidden rounded-2xl bg-white p-2.5 shadow-xl">
                <img
                  src={zoomedQr.src}
                  alt={zoomedQr.title}
                  className="mx-auto max-h-[65vh] w-full rounded-xl object-contain"
                />
              </div>
              <p className="mt-3 text-xs text-zinc-300">{zoomedQr.hint}</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
