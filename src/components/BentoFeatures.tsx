import React, { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Activity,
  Clock,
  Cpu,
  Disc3,
  Layers,
  Palette,
  Play,
  Shuffle,
  Sliders,
  Sparkles
} from 'lucide-react'
import { cn } from '../lib/utils'

interface SpotlightCardProps {
  children: React.ReactNode
  className?: string
}

/** Zero-latency Mouse-Tracking Spotlight Bento Card (updates CSS variables directly in DOM, 0 React re-renders) */
const SpotlightCard: React.FC<SpotlightCardProps> = ({ children, className }) => {
  const cardRef = useRef<HTMLDivElement | null>(null)

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    el.style.setProperty('--mouse-x', `${(e.clientX - rect.left).toFixed(1)}px`)
    el.style.setProperty('--mouse-y', `${(e.clientY - rect.top).toFixed(1)}px`)
    el.style.setProperty('--spotlight-opacity', '1')
  }

  const handleMouseLeave = () => {
    const el = cardRef.current
    if (!el) return
    el.style.setProperty('--spotlight-opacity', '0')
  }

  return (
    <motion.div
      ref={cardRef}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={cn('bento-spotlight-card rounded-[26px] p-6 sm:p-7 flex flex-col justify-between', className)}
    >
      <div className="relative z-10 flex h-full flex-col justify-between gap-6">{children}</div>
    </motion.div>
  )
}

export const BentoFeatures: React.FC = () => {
  // Micro-demo 1: Liquid Glass Optical Clarity Level (0..100)
  const [glassLevel, setGlassLevel] = useState<number>(100)

  // Micro-demo 2: 4-in-1 Hardware Form Factor
  const [hwMode, setHwMode] = useState<'vinyl' | 'cassette' | 'cd' | 'cinema'>('vinyl')

  // Micro-demo 3: Color Wheel Inertia Spin
  const [wheelAngle, setWheelAngle] = useState<number>(32)
  const [activeMoodIdx, setActiveMoodIdx] = useState<number>(0)
  const MOODS = [
    { name: '落日暖橘', hex: '#F97316', count: 42 },
    { name: '绯红暗房', hex: '#F43F5E', count: 29 },
    { name: '琥珀鎏金', hex: '#EAB308', count: 35 },
    { name: '松林秘境', hex: '#10B981', count: 24 },
    { name: '深海蓝调', hex: '#38BDF8', count: 38 }
  ]

  // Micro-demo 4: 12-Material Depth Clock Screensaver
  const [clockMat, setClockMat] = useState<'hollow' | 'chrome' | 'gold' | 'prism'>('hollow')

  // Micro-demo 5: Live 10-Band EQ & Foreground/Background Memory Hibernation Chart
  const [bgHibernated, setBgHibernated] = useState<boolean>(true)
  const [eqTick, setEqTick] = useState<number>(0)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setEqTick((t) => (t + 1) % 100)
    }, 650)
    return () => window.clearInterval(timer)
  }, [])

  const spinMiniWheel = () => {
    const next = (activeMoodIdx + 1 + Math.floor(Math.random() * (MOODS.length - 1))) % MOODS.length
    setWheelAngle((prev) => prev + 540 + next * 72)
    setActiveMoodIdx(next)
  }

  // Compute optical glass style dynamically from 0..100 slider
  const t = glassLevel / 100
  const blurPx = (16 * (1 - t) + 2.8 * t).toFixed(1)
  const satPct = Math.round(115 + 115 * t)
  const baseAlpha = (0.86 * Math.pow(1 - t, 1.5)).toFixed(3)

  return (
    <section id="bento-features" className="relative py-24 sm:py-32">
      {/* Ambient Section Glow */}
      <div
        className="pointer-events-none absolute right-1/4 top-24 h-96 w-96 rounded-full bg-[#F97316]/12 blur-[140px] animate-pulse-slow"
        aria-hidden="true"
      />

      <div className="mx-auto max-w-[1240px] px-4 sm:px-6">
        {/* Section Heading */}
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] px-3.5 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-[#FDBA74]">
            <Layers className="h-3.5 w-3.5 text-[#F97316]" />
            CRAFTSMANSHIP & ARCHITECTURE
          </span>
          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-metallic sm:text-5xl">
            五大声学与视觉黑科技
          </h2>
          <p className="mt-4 text-base text-[#A1A1AA]">
            每一处交互皆可亲手把玩。移动鼠标感受零延迟聚光灯追踪，点击或拖动卡片内的微缩控件实时体验。
          </p>
        </div>

        {/* 5-Card Asymmetric Bento Grid */}
        <div className="mt-14 grid grid-cols-1 md:grid-cols-12 gap-5">
          {/* ====================================================================
              CARD 1 (7 Cols): High-Clarity Liquid Glass & 5-Color Fluid
             ==================================================================== */}
          <SpotlightCard className="md:col-span-7">
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#FDBA74]">
                  <Sparkles className="h-3.5 w-3.5 text-[#F97316]" />
                  01 · LIQUID GLASS OPTICS
                </span>
                <span className="rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-0.5 font-mono text-[11px] text-zinc-300">
                  通透度 {glassLevel}%
                </span>
              </div>
              <h3 className="mt-2.5 text-xl sm:text-2xl font-bold tracking-tight text-white">
                0–100 无级液态玻璃与封面五色流体光影
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#A1A1AA]">
                告别发闷的传统毛玻璃。中心仅 0.2% 极净底色搭配 2.8px 高饱和光学折射与四向菲涅尔高光棱边，背后五色封面流体清晰透出。
              </p>
            </div>

            {/* Interactive Optical Swatch Stage */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#06070B] p-4 sm:p-5">
              <div className="relative flex h-40 items-center justify-center overflow-hidden rounded-xl border border-white/10">
                {/* Vivid background typography & chromatic shapes */}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'radial-gradient(circle at 22% 32%, #F97316 0%, transparent 52%), radial-gradient(circle at 78% 36%, #EC4899 0%, transparent 50%), radial-gradient(circle at 52% 85%, #F59E0B 0%, #090A10 72%)'
                  }}
                />
                <div className="pointer-events-none select-none font-extrabold tracking-tighter text-3xl sm:text-4xl text-white/90">
                  ANALOG · 液态高透折射
                </div>

                {/* Live Optical Glass Lens Pill Floating Over Artwork */}
                <div
                  className="absolute flex items-center gap-3 rounded-full px-6 py-3 text-white transition-all duration-150"
                  style={{
                    background: `linear-gradient(154deg, rgba(255,255,255,${(0.05 + 0.1 * t).toFixed(2)}) 0%, rgba(255,255,255,0.004) 55%, rgba(255,255,255,0.045) 100%), rgba(18,20,28,${baseAlpha})`,
                    backdropFilter: `blur(${blurPx}px) saturate(${satPct}%) brightness(${(1 + 0.12 * t).toFixed(2)})`,
                    WebkitBackdropFilter: `blur(${blurPx}px) saturate(${satPct}%) brightness(${(1 + 0.12 * t).toFixed(2)})`,
                    border: `1px solid rgba(255,255,255,${(0.18 + 0.24 * t).toFixed(2)})`,
                    boxShadow: `0 12px 32px rgba(0,0,0,0.28), inset 0 1.2px 0.8px rgba(255,255,255,${(0.2 + 0.72 * t).toFixed(2)}), inset 0 -1px 1px rgba(255,255,255,${(0.05 + 0.35 * t).toFixed(2)})`
                  }}
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/40 bg-white/10">
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                  </span>
                  <div className="text-left">
                    <div className="text-xs font-semibold">即时播放此唱片</div>
                    <div className="font-mono text-[10px] text-white/75">
                      {glassLevel >= 85
                        ? 'Level 100 · 液态高透'
                        : glassLevel >= 40
                          ? 'Level 50 · 柔雾磨砂'
                          : 'Level 0 · 曜石实体'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Interactive Slider + Presets */}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Sliders className="h-4 w-4 text-[#F97316]" />
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={glassLevel}
                  onChange={(e) => setGlassLevel(Number(e.target.value))}
                  aria-label="调节液态玻璃通透度"
                  className="flex-1 accent-[#F97316] cursor-pointer"
                />
                <div className="flex gap-1.5">
                  {[
                    { label: '实体', val: 0 },
                    { label: '柔雾', val: 50 },
                    { label: '液态高透', val: 100 }
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setGlassLevel(p.val)}
                      className={cn(
                        'rounded-lg border px-2.5 py-1 text-[11px] transition',
                        glassLevel === p.val
                          ? 'border-[#F97316]/60 bg-[#F97316]/20 text-white font-medium'
                          : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white'
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </SpotlightCard>

          {/* ====================================================================
              CARD 2 (5 Cols): 4-in-1 Tactile Acoustic Form Factors
             ==================================================================== */}
          <SpotlightCard className="md:col-span-5">
            <div>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#FDBA74]">
                <Disc3 className="h-3.5 w-3.5 text-[#F97316]" />
                02 · 4 HARDWARE DECKS
              </span>
              <h3 className="mt-2.5 text-xl sm:text-2xl font-bold tracking-tight text-white">
                四合一拟物声学硬件形态
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#A1A1AA]">
                黑胶唱机、透明磁带机、水晶激光 CD 与宽银幕丝带歌词影院一键无缝切换。
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#06070B] p-4">
              {/* Mini Hardware Switcher Pills */}
              <div className="grid grid-cols-4 gap-1.5 mb-4">
                {(
                  [
                    { id: 'vinyl', label: '黑胶盘' },
                    { id: 'cassette', label: '透明磁带' },
                    { id: 'cd', label: '水晶 CD' },
                    { id: 'cinema', label: '宽银幕' }
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setHwMode(m.id)}
                    className={cn(
                      'rounded-xl border py-1.5 text-[11px] font-medium transition',
                      hwMode === m.id
                        ? 'border-[#F97316]/60 bg-[#F97316]/20 text-white'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white'
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Dynamic Miniature Deck Stage */}
              <div className="relative flex h-36 items-center justify-center overflow-hidden rounded-xl border border-white/[0.07] bg-gradient-to-br from-[#F97316]/12 via-black to-amber-950/20">
                <AnimatePresence mode="wait">
                  {hwMode === 'vinyl' && (
                    <motion.div
                      key="hw-vinyl"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      className="flex items-center gap-4"
                    >
                      <div className="h-24 w-24 rounded-xl bg-gradient-to-br from-orange-400 to-amber-900 border border-white/20 shadow-lg flex items-end p-2">
                        <span className="font-mono text-[9px] font-bold text-white">SIDE A</span>
                      </div>
                      <div className="relative h-24 w-24 rounded-full border border-white/20 bg-gradient-to-br from-orange-500/80 via-stone-900 to-black animate-spin-vinyl flex items-center justify-center">
                        <div className="absolute inset-3 rounded-full border border-white/10" />
                        <div className="h-7 w-7 rounded-full bg-[#F97316] border border-white/40" />
                      </div>
                    </motion.div>
                  )}

                  {hwMode === 'cassette' && (
                    <motion.div
                      key="hw-cassette"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      className="flex h-24 w-48 flex-col justify-between rounded-xl border border-white/25 bg-white/[0.06] p-3 backdrop-blur-md"
                    >
                      <div className="flex justify-between font-mono text-[9px] text-[#FDBA74]">
                        <span>TYPE II · CR-O2</span>
                        <span>HIGH BIAS</span>
                      </div>
                      <div className="flex items-center justify-around rounded-lg border border-white/15 bg-black/45 py-2">
                        <div className="h-7 w-7 rounded-full border-2 border-dashed border-[#F97316] animate-spin-vinyl" />
                        <div className="h-2 w-12 rounded bg-amber-900/60" />
                        <div className="h-7 w-7 rounded-full border-2 border-dashed border-[#FDBA74] animate-spin-vinyl" />
                      </div>
                    </motion.div>
                  )}

                  {hwMode === 'cd' && (
                    <motion.div
                      key="hw-cd"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      className="relative h-24 w-24 rounded-full border border-white/40 animate-spin-vinyl flex items-center justify-center shadow-[0_0_30px_rgba(255,255,255,0.15)]"
                      style={{
                        background:
                          'conic-gradient(from 0deg, rgba(255,255,255,0.25), rgba(249,115,22,0.45), rgba(56,189,248,0.4), rgba(236,72,153,0.4), rgba(255,255,255,0.25))'
                      }}
                    >
                      <div className="h-7 w-7 rounded-full border border-white/60 bg-[#06070B]" />
                    </motion.div>
                  )}

                  {hwMode === 'cinema' && (
                    <motion.div
                      key="hw-cinema"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      className="space-y-1.5 text-center px-4"
                    >
                      <p className="text-[11px] text-zinc-500">Every groove remembers</p>
                      <p className="text-sm font-bold text-white">
                        唱针轻落入琥珀色的微醺夜光
                      </p>
                      <p className="text-[11px] text-[#FDBA74]/70">
                        弹性丝带拖动换行 · 宽银幕沉浸声场
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </SpotlightCard>

          {/* ====================================================================
              CARD 3 (4 Cols): Chroma Wheel Inertia Radio
             ==================================================================== */}
          <SpotlightCard className="md:col-span-4">
            <div>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#FDBA74]">
                <Palette className="h-3.5 w-3.5 text-[#F97316]" />
                03 · CHROMA WHEEL
              </span>
              <h3 className="mt-2 text-lg sm:text-xl font-bold tracking-tight text-white">
                黑胶色盘惯性漫游电台
              </h3>
              <p className="mt-1.5 text-sm text-[#A1A1AA]">
                自动提取全库封面色相。点击转盘以物理惯性缓冲停靠，一键连播全部同色系唱片。
              </p>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#06070B] p-4">
              <div className="relative h-24 w-24 flex-shrink-0">
                <div
                  className="h-full w-full rounded-full p-2.5 transition-transform duration-1000 ease-[cubic-bezier(0.16,1,0.3,1)]"
                  style={{
                    transform: `rotate(${wheelAngle}deg)`,
                    background:
                      'conic-gradient(from 0deg, #ef4444, #f97316, #eab308, #10b981, #38bdf8, #8b5cf6, #ec4899, #ef4444)'
                  }}
                >
                  <div className="h-full w-full rounded-full bg-[#06070B]" />
                </div>
                <span
                  className="absolute inset-0 m-auto h-4 w-4 rounded-full shadow"
                  style={{ background: MOODS[activeMoodIdx].hex }}
                />
              </div>

              <div className="flex-1 min-w-0">
                <div className="text-sm font-bold text-white">{MOODS[activeMoodIdx].name}</div>
                <div className="mt-0.5 font-mono text-[11px] text-zinc-400">
                  匹配 {MOODS[activeMoodIdx].count} 张同色系唱片
                </div>
                <button
                  type="button"
                  onClick={spinMiniWheel}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#F97316]/40 bg-[#F97316]/15 px-3 py-1.5 text-xs font-medium text-orange-100 hover:bg-[#F97316]/25 transition"
                >
                  <Shuffle className="h-3 w-3 text-[#FDBA74]" />
                  <span>转盘抽选色调</span>
                </button>
              </div>
            </div>
          </SpotlightCard>

          {/* ====================================================================
              CARD 4 (4 Cols): Magnetic Island & 12-Material Depth Clock Screensaver
             ==================================================================== */}
          <SpotlightCard className="md:col-span-4">
            <div>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#FDBA74]">
                <Clock className="h-3.5 w-3.5 text-[#F97316]" />
                04 · STANDBY DEPTH CLOCK
              </span>
              <h3 className="mt-2 text-lg sm:text-xl font-bold tracking-tight text-white">
                磁吸灵动岛与 12 材质景深屏保
              </h3>
              <p className="mt-1.5 text-sm text-[#A1A1AA]">
                动态封面前景遮挡巨幅时钟，内置镂空描边、液态金属等 12 种材质，静止 2 秒无感隐去控件。
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#06070B] p-4">
              {/* Depth Occlusion Clock Preview */}
              <div className="relative flex h-24 flex-col items-center justify-center overflow-hidden rounded-xl border border-white/[0.06] bg-gradient-to-b from-orange-950/35 to-black">
                <div
                  className="select-none font-extrabold text-4xl tracking-tighter leading-none transition-all duration-300"
                  style={
                    clockMat === 'hollow'
                      ? {
                          color: 'transparent',
                          WebkitTextStroke: '1.5px rgba(255,255,255,0.82)'
                        }
                      : clockMat === 'chrome'
                        ? {
                            background:
                              'linear-gradient(180deg, #FFFFFF 0%, #94A3B8 52%, #F8FAFC 100%)',
                            WebkitBackgroundClip: 'text',
                            color: 'transparent'
                          }
                        : clockMat === 'gold'
                          ? {
                              background:
                                'linear-gradient(180deg, #FEF3C7 0%, #F59E0B 55%, #B45309 100%)',
                              WebkitBackgroundClip: 'text',
                              color: 'transparent'
                            }
                          : {
                              background:
                                'linear-gradient(90deg, #F97316 0%, #EC4899 50%, #38BDF8 100%)',
                              WebkitBackgroundClip: 'text',
                              color: 'transparent'
                            }
                  }
                >
                  21:45
                </div>
                {/* Foreground Occluding Mini Vinyl Sleeve */}
                <div className="-mt-3 z-10 flex items-center gap-1.5 rounded-lg border border-white/25 bg-[#12141E]/90 px-2.5 py-1 shadow-xl backdrop-blur-md">
                  <span className="h-3 w-3 rounded-full bg-[#F97316] animate-pulse" />
                  <span className="font-mono text-[10px] text-white">前景动态封面景深遮挡</span>
                </div>
              </div>

              <div className="mt-2.5 grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'hollow', label: '镂空' },
                    { id: 'chrome', label: '液态银' },
                    { id: 'gold', label: '鎏金' },
                    { id: 'prism', label: '极光' }
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setClockMat(c.id)}
                    className={cn(
                      'rounded-lg border py-1 text-[10.5px] transition',
                      clockMat === c.id
                        ? 'border-[#F97316]/60 bg-[#F97316]/20 text-white font-medium'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white'
                    )}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          </SpotlightCard>

          {/* ====================================================================
              CARD 5 (4 Cols): Multi-Source Lossless + 10-Band DSP & Ultra-Low RAM
             ==================================================================== */}
          <SpotlightCard className="md:col-span-4">
            <div>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#FDBA74]">
                <Cpu className="h-3.5 w-3.5 text-[#F97316]" />
                05 · DSP & HIBERNATION
              </span>
              <h3 className="mt-2 text-lg sm:text-xl font-bold tracking-tight text-white">
                多源无损直连与后台羽量级内存
              </h3>
              <p className="mt-1.5 text-sm text-[#A1A1AA]">
                聚合 QQ音乐、网易云、酷狗与本地 FLAC；最小化至托盘自动卸载 GPU 纹理与解码器。
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#06070B] p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                  <Activity className="h-3 w-3" />
                  {bgHibernated ? '托盘深度休眠 · 极低占用' : '前台 120fps 满血渲染'}
                </span>
                <button
                  type="button"
                  onClick={() => setBgHibernated((v) => !v)}
                  className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10px] text-zinc-200 hover:bg-white/10 transition"
                >
                  切换 {bgHibernated ? '前台' : '后台'}
                </button>
              </div>

              {/* Live Animated SVG Memory & 10-Band DSP Telemetry Line Chart */}
              <svg viewBox="0 0 240 74" className="w-full h-20 overflow-visible">
                <defs>
                  <linearGradient id="memArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#F97316" stopOpacity="0.38" />
                    <stop offset="100%" stopColor="#F97316" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {/* Grid lines */}
                <line x1="0" y1="20" x2="240" y2="20" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                <line x1="0" y1="54" x2="240" y2="54" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />

                {/* Animated 10-band EQ subtle background bars */}
                {Array.from({ length: 12 }).map((_, i) => {
                  const wave = Math.sin((eqTick + i * 1.3) * 0.8) * 10 + 18
                  return (
                    <rect
                      key={i}
                      x={10 + i * 19}
                      y={66 - wave}
                      width="6"
                      height={wave}
                      rx="3"
                      fill="rgba(255,255,255,0.08)"
                      className="transition-all duration-500"
                    />
                  )
                })}

                {/* Smooth Memory Curve plunging on Background Hibernation */}
                <motion.path
                  animate={{
                    d: bgHibernated
                      ? 'M 4 24 C 48 22, 76 26, 108 42 C 138 58, 178 60, 236 60'
                      : 'M 4 32 C 52 24, 96 36, 142 26 C 184 20, 210 28, 236 24'
                  }}
                  transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
                  fill="none"
                  stroke="#F97316"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <motion.circle
                  animate={{ cx: 236, cy: bgHibernated ? 60 : 24 }}
                  transition={{ duration: 0.65 }}
                  r="4"
                  fill="#FDBA74"
                />
              </svg>

              <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[9.5px] text-zinc-400">
                <span className="rounded bg-white/[0.05] px-1.5 py-0.5">QQ音乐</span>
                <span className="rounded bg-white/[0.05] px-1.5 py-0.5">网易云</span>
                <span className="rounded bg-white/[0.05] px-1.5 py-0.5">酷狗</span>
                <span className="rounded bg-[#F97316]/15 text-[#FDBA74] px-1.5 py-0.5">
                  本地 FLAC
                </span>
              </div>
            </div>
          </SpotlightCard>
        </div>
      </div>
    </section>
  )
}
