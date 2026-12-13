import React, { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  Disc3,
  Film,
  LayoutGrid,
  Library,
  Maximize2,
  X
} from 'lucide-react'
import { cn } from '../lib/utils'

interface ShowcaseSlide {
  id: string
  label: string
  tag: string
  title: string
  description: string
  src: string
  glow: string
  icon: React.ComponentType<{ className?: string }>
}

const SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    id: 'vinyl-player',
    label: '黑胶唱盘',
    tag: 'TURNTABLE STAGE',
    title: '拟物旋转黑胶与高透液态玻璃播放舞台',
    description:
      '真实模拟旋转唱盘纹路与金属唱臂落针，封面五色提取的动态流体背景与底部高透玻璃控制胶囊交融一体。',
    src: '/screenshots/vinyl-player.png',
    glow: 'rgba(249, 115, 22, 0.34)',
    icon: Disc3
  },
  {
    id: 'coverflow',
    label: '3D 唱片架',
    tag: '3D COVERFLOW',
    title: '120fps 纵深 3D CoverFlow 唱片展架',
    description:
      '暗曜石镜面地板实时倒映每一张专辑封面，随翻阅焦点平滑切换的氛围光晕让选碟本身成为视觉享受。',
    src: '/screenshots/coverflow.png',
    glow: 'rgba(59, 130, 246, 0.36)',
    icon: Library
  },
  {
    id: 'album-wall',
    label: '360° 专辑墙',
    tag: 'INFINITE ALBUM WALL',
    title: '无尽自动漫游 360° 专辑墙与悬浮视窗',
    description:
      '整座曲库化作平行或垂直无极漂移的沉浸式封面画廊，居中悬浮的玻璃视窗实时呈现当前歌曲与滚动歌词。',
    src: '/screenshots/album-wall.png',
    glow: 'rgba(245, 158, 11, 0.32)',
    icon: LayoutGrid
  },
  {
    id: 'cinema-mode',
    label: '宽银幕影院',
    tag: 'WIDESCREEN CINEMA',
    title: '纯粹宽银幕影院与丝带拖动歌词',
    description:
      '褪去一切视觉干扰，只留顶部居中曲目胶囊与如物理丝带般弹性拖动的双语逐字歌词，沉浸感拉满。',
    src: '/screenshots/cinema-mode.png',
    glow: 'rgba(96, 165, 250, 0.34)',
    icon: Film
  },
  {
    id: 'clock-screensaver',
    label: '景深时钟屏保',
    tag: 'DEPTH CLOCK STANDBY',
    title: '12 材质景深遮挡大时钟待机屏保',
    description:
      '旋转黑胶与动态封面前景真实遮挡巨幅镂空时钟数字，支持时钟与文字大小自定义，鼠标静置 2 秒自动隐去按钮。',
    src: '/screenshots/clock-screensaver.png',
    glow: 'rgba(251, 146, 60, 0.32)',
    icon: Clock
  }
]

export const RealShowcaseGallery: React.FC = () => {
  const [activeIdx, setActiveIdx] = useState(0)
  const [lightboxOpen, setLightboxOpen] = useState(false)

  const current = SHOWCASE_SLIDES[activeIdx]

  const goPrev = () =>
    setActiveIdx((idx) => (idx - 1 + SHOWCASE_SLIDES.length) % SHOWCASE_SLIDES.length)
  const goNext = () => setActiveIdx((idx) => (idx + 1) % SHOWCASE_SLIDES.length)

  useEffect(() => {
    if (!lightboxOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false)
      if (e.key === 'ArrowLeft') goPrev()
      if (e.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightboxOpen])

  return (
    <section id="real-showcase" className="relative py-24 sm:py-32 overflow-hidden">
      {/* Dynamic Mood Ambient Glow matching the active real screenshot */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-[520px] w-[860px] rounded-full blur-[150px] transition-colors duration-700"
        style={{ background: current.glow }}
        aria-hidden="true"
      />

      <div className="relative z-10 mx-auto max-w-[1240px] px-4 sm:px-6">
        {/* Heading */}
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] px-3.5 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-[#FDBA74]">
            <Camera className="h-3.5 w-3.5 text-[#F97316]" />
            REAL DESKTOP SCREENSHOTS
          </span>
          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-metallic sm:text-5xl">
            眼见为实的桌面黑胶美学
          </h2>
          <p className="mt-4 text-base text-[#A1A1AA]">
            以下全部画面均截取自 Vinyl Windows 实机运行界面，零后期修饰。点击任意画面支持全屏高清检视。
          </p>
        </div>

        {/* 5-Tab Sliding Pill Switcher */}
        <div className="mt-10 flex justify-center">
          <div className="inline-flex flex-wrap items-center justify-center gap-1 rounded-2xl sm:rounded-full border border-white/[0.1] bg-white/[0.03] p-1.5 backdrop-blur-xl">
            {SHOWCASE_SLIDES.map((slide, idx) => {
              const Icon = slide.icon
              const active = idx === activeIdx
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={cn(
                    'relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors duration-200',
                    active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="showcase-active-tab"
                      transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                      className="absolute inset-0 rounded-full border border-[#F97316]/50 bg-[#F97316]/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{slide.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Main 16:9 Flagship Screenshot Stage */}
        <div className="mx-auto mt-7 max-w-[1100px]">
          <div className="relative overflow-hidden rounded-[26px] border border-white/[0.14] bg-[#08090F] p-1.5 shadow-[0_36px_110px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.2)]">
            <div
              onClick={() => setLightboxOpen(true)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setLightboxOpen(true)
                }
              }}
              className="group relative aspect-[16/9] w-full overflow-hidden rounded-[20px] bg-black cursor-zoom-in"
            >
              <AnimatePresence mode="wait">
                <motion.img
                  key={current.id}
                  src={current.src}
                  alt={current.title}
                  initial={{ opacity: 0, scale: 1.025 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.985 }}
                  transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                  className="h-full w-full object-cover"
                />
              </AnimatePresence>

              {/* Subtle Bottom Caption & Fullscreen Pill */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent px-5 pb-5 pt-16 sm:px-7">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div className="max-w-2xl">
                    <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#FDBA74]">
                      {current.tag}
                    </span>
                    <h3 className="mt-1 text-base sm:text-xl font-bold tracking-tight text-white">
                      {current.title}
                    </h3>
                    <p className="mt-1 text-xs sm:text-sm text-zinc-300/90 leading-relaxed">
                      {current.description}
                    </p>
                  </div>

                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/45 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur-xl transition-transform duration-200 group-hover:scale-105">
                    <Maximize2 className="h-3.5 w-3.5 text-[#FDBA74]" />
                    <span>全屏高清查看</span>
                  </span>
                </div>
              </div>

              {/* Left / Right Quick Nav Arrows */}
              <button
                type="button"
                aria-label="上一张实机截图"
                onClick={(e) => {
                  e.stopPropagation()
                  goPrev()
                }}
                className="absolute left-3 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/45 text-white backdrop-blur-xl opacity-0 transition group-hover:opacity-100 hover:bg-black/70"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="下一张实机截图"
                onClick={(e) => {
                  e.stopPropagation()
                  goNext()
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/45 text-white backdrop-blur-xl opacity-0 transition group-hover:opacity-100 hover:bg-black/70"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* 5-Shot Thumbnail Filmstrip */}
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-3">
            {SHOWCASE_SLIDES.map((slide, idx) => {
              const active = idx === activeIdx
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={cn(
                    'group relative overflow-hidden rounded-2xl border p-1 text-left transition-all duration-300',
                    active
                      ? 'border-[#F97316]/75 bg-[#F97316]/12 shadow-[0_10px_30px_rgba(249,115,22,0.22)] -translate-y-0.5'
                      : 'border-white/[0.08] bg-white/[0.02] opacity-70 hover:opacity-100 hover:border-white/20'
                  )}
                >
                  <div className="aspect-[16/9] w-full overflow-hidden rounded-xl bg-black">
                    <img
                      src={slide.src}
                      alt={slide.label}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between px-1.5 pb-0.5">
                    <span className="truncate text-[11px] font-medium text-zinc-200">
                      {slide.label}
                    </span>
                    <span className="font-mono text-[9.5px] text-zinc-500">
                      0{idx + 1}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Fullscreen High-Res Screenshot Lightbox */}
      <AnimatePresence>
        {lightboxOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightboxOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 sm:p-8 backdrop-blur-lg"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.25 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-[1320px]"
            >
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-widest text-[#FDBA74]">
                    {current.tag} · 0{activeIdx + 1} / 0{SHOWCASE_SLIDES.length}
                  </span>
                  <h4 className="text-base font-bold text-white">{current.title}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="关闭全屏预览"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20 transition"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="relative overflow-hidden rounded-2xl border border-white/15 bg-black shadow-2xl">
                <img
                  src={current.src}
                  alt={current.title}
                  className="max-h-[78vh] w-full object-contain"
                />
                <button
                  type="button"
                  aria-label="上一张"
                  onClick={goPrev}
                  className="absolute left-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-xl hover:bg-black/80 transition"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  aria-label="下一张"
                  onClick={goNext}
                  className="absolute right-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-xl hover:bg-black/80 transition"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
