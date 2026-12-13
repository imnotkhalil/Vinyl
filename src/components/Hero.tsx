import React, { useEffect, useRef, useState } from 'react'
import {
  AnimatePresence,
  motion,
  useScroll,
  useSpring,
  useTransform
} from 'framer-motion'
import {
  Disc3,
  Download,
  Film,
  Heart,
  Library,
  Palette,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Star,
  Volume2
} from 'lucide-react'
import { MagneticButton } from './MagneticButton'
import { cn } from '../lib/utils'

interface HeroProps {
  onOpenDownload: () => void
}

type MockupTab = 'turntable' | 'coverflow' | 'colorwheel' | 'cinema'

interface DemoAlbum {
  id: string
  title: string
  artist: string
  year: string
  hueLabel: string
  hueDeg: number
  primary: string
  secondary: string
  tertiary: string
  vinylColor: string
  tracks: Array<{ no: string; title: string; dur: string; liked?: boolean }>
  lyrics: Array<{ en: string; zh: string }>
}

const DEMO_ALBUMS: DemoAlbum[] = [
  {
    id: 'amber-reverie',
    title: 'Sunset Analog Dreams',
    artist: 'The Velvet Trio',
    year: '2025 · 24-BIT FLAC',
    hueLabel: '落日暖橘',
    hueDeg: 26,
    primary: '#F97316',
    secondary: '#F59E0B',
    tertiary: '#7C2D12',
    vinylColor: 'from-orange-500/85 via-amber-700/90 to-stone-950',
    tracks: [
      { no: '01', title: 'Warm Needle Drop', dur: '3:42', liked: true },
      { no: '02', title: 'Amber Glass Horizon', dur: '4:15', liked: true },
      { no: '03', title: 'Late Night Vinyl Cafe', dur: '3:58' },
      { no: '04', title: 'Tube Preamp Glow', dur: '4:31', liked: true },
      { no: '05', title: 'Analog Love Letter', dur: '3:26' },
      { no: '06', title: 'Side B Interlude', dur: '2:19', liked: true }
    ],
    lyrics: [
      {
        en: 'Drop the needle into warm amber light',
        zh: '唱针轻落入琥珀色的微醺夜光'
      },
      {
        en: 'Every groove remembers how silence breathes',
        zh: '每一道纹路都记得寂静呼吸的模样'
      },
      {
        en: 'Liquid glass refracts a thousand midnight chords',
        zh: '液态玻璃折射出千百道午夜和弦'
      },
      {
        en: 'Analog soul in a weightless digital sky',
        zh: '在失重的数字天际重拾模拟灵魂'
      }
    ]
  },
  {
    id: 'crimson-velvet',
    title: 'Crimson Nocturne',
    artist: 'Rosie & Midnight Room',
    year: '2025 · HI-RES AUDIO',
    hueLabel: '绯红暗房',
    hueDeg: 348,
    primary: '#F43F5E',
    secondary: '#FB7185',
    tertiary: '#4C0519',
    vinylColor: 'from-rose-500/85 via-red-900/90 to-zinc-950',
    tracks: [
      { no: '01', title: 'Velvet Curtains', dur: '3:18', liked: true },
      { no: '02', title: 'Darkroom Silhouette', dur: '4:04' },
      { no: '03', title: '33 RPM Heartbeat', dur: '3:51', liked: true },
      { no: '04', title: 'Rose Quartz Refraction', dur: '4:22', liked: true },
      { no: '05', title: 'Afterhours Encore', dur: '3:47' },
      { no: '06', title: 'Fading Neon Tape', dur: '2:56' }
    ],
    lyrics: [
      {
        en: 'Crimson shadows dance across the spinning wax',
        zh: '绯红暗影在旋转的虫胶盘面轻轻摇曳'
      },
      {
        en: 'Slow down the rush, let the overtones bloom',
        zh: '放慢喧嚣，任凭泛音在暗房缓缓盛放'
      },
      {
        en: 'Touch the sleeve and flip to the hidden B-side',
        zh: '轻触封套，翻向那页私藏的 B 面曲目'
      },
      {
        en: 'Music was meant to be held, not just scrolled',
        zh: '音乐本该被珍藏凝视，而非匆匆划过'
      }
    ]
  },
  {
    id: 'champagne-gold',
    title: 'Golden Hour Solitude',
    artist: 'Stefanie · Studio Live',
    year: '2024 · MASTERING GRADE',
    hueLabel: '琥珀鎏金',
    hueDeg: 45,
    primary: '#EAB308',
    secondary: '#FDBA74',
    tertiary: '#713F12',
    vinylColor: 'from-amber-400/85 via-yellow-800/90 to-neutral-950',
    tracks: [
      { no: '01', title: 'Golden Dust Motes', dur: '4:09', liked: true },
      { no: '02', title: 'Sunlit Turntable', dur: '3:35', liked: true },
      { no: '03', title: 'Paper Sleeve Memories', dur: '4:18' },
      { no: '04', title: '10-Band Warmth', dur: '3:52', liked: true },
      { no: '05', title: ' Champagne Echoes', dur: '4:40' },
      { no: '06', title: 'Quiet Epilogue', dur: '2:44' }
    ],
    lyrics: [
      {
        en: 'Champagne sunlight pours across the brushed brass arm',
        zh: '香槟色日光倾洒在拉丝黄铜唱臂之上'
      },
      {
        en: 'Zero clutter, only pure optical clarity',
        zh: '褪去繁杂，只留纯粹通透的光学质感'
      },
      {
        en: 'Ten bands of warmth sculpted to your room',
        zh: '十段温润均衡，为你量身雕琢私享声场'
      },
      {
        en: 'Stay a little longer before the side ends',
        zh: '在唱针抵达尾声前，再多停留片刻'
      }
    ]
  },
  {
    id: 'emerald-mist',
    title: 'Botanical Synth Forest',
    artist: 'Aether & Moss Quartet',
    year: '2025 · SPATIAL STEREO',
    hueLabel: '松林秘境',
    hueDeg: 156,
    primary: '#10B981',
    secondary: '#34D399',
    tertiary: '#064E3B',
    vinylColor: 'from-emerald-500/80 via-teal-900/90 to-zinc-950',
    tracks: [
      { no: '01', title: 'Rain on Cedar Leaves', dur: '3:50', liked: true },
      { no: '02', title: '翡翠棱镜 (Jade Prism)', dur: '4:11', liked: true },
      { no: '03', title: 'Moss & Modular', dur: '3:29' },
      { no: '04', title: 'Deep Forest Reverb', dur: '5:02' },
      { no: '05', title: 'Dewdrop Frequency', dur: '3:41', liked: true },
      { no: '06', title: 'Canopy Horizon', dur: '3:15' }
    ],
    lyrics: [
      {
        en: 'Emerald mist drifts beneath the crystal stylus',
        zh: '松林薄雾在水晶唱针下悄然流淌'
      },
      {
        en: 'Every cover color breathes into the backdrop',
        zh: '每一抹封面色彩都化作流淌的呼吸背景'
      },
      {
        en: 'Featherlight memory, uncompromising fidelity',
        zh: '羽量级内存占用，毫不妥协的无损音质'
      },
      {
        en: 'Listen deeper into the quiet green night',
        zh: '在静谧苍翠的夜色里，听见更深处的回响'
      }
    ]
  },
  {
    id: 'ocean-indigo',
    title: 'Midnight Blue Note',
    artist: 'Blue Coast Ensemble',
    year: '2024 · PURE DSD REMUX',
    hueLabel: '深海蓝调',
    hueDeg: 215,
    primary: '#38BDF8',
    secondary: '#818CF8',
    tertiary: '#0C4A6E',
    vinylColor: 'from-sky-500/80 via-indigo-950/90 to-slate-950',
    tracks: [
      { no: '01', title: 'Harbor Trumpet Solo', dur: '4:28', liked: true },
      { no: '02', title: 'Indigo Tide', dur: '3:56' },
      { no: '03', title: 'Sapphire Groove', dur: '4:14', liked: true },
      { no: '04', title: 'Double Bass Whisper', dur: '5:10', liked: true },
      { no: '05', title: 'Moonlit Pier', dur: '3:39' },
      { no: '06', title: 'Last Train Home', dur: '4:05' }
    ],
    lyrics: [
      {
        en: 'Deep sea indigo wraps around the late saxophone',
        zh: '深海靛蓝温柔包裹着深夜的萨克斯风'
      },
      {
        en: 'Seamless sync across local FLAC and cloud libraries',
        zh: '本地无损与云端收藏在同一座唱片架无缝共鸣'
      },
      {
        en: 'A single click spins the wheel of serendipity',
        zh: '指尖轻拨色盘，邂逅久违的同色系旋律'
      },
      {
        en: 'Timeless vinyl ritual on your modern desktop',
        zh: '在现代桌面之上，延续永不过时的黑胶仪式'
      }
    ]
  }
]

/** Procedural High-Craft Vector Album Cover so there are ZERO broken external images */
const ProceduralCover: React.FC<{ album: DemoAlbum; className?: string }> = ({
  album,
  className
}) => {
  return (
    <div
      className={cn('relative h-full w-full overflow-hidden select-none', className)}
      style={{
        background: `radial-gradient(circle at 26% 24%, ${album.secondary} 0%, ${album.primary} 42%, ${album.tertiary} 100%)`
      }}
    >
      {/* Abstract Geometric Bauhaus / Vinyl Cover SVG Art */}
      <svg
        viewBox="0 0 240 240"
        className="absolute inset-0 h-full w-full opacity-80 mix-blend-soft-light"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`grad-${album.id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.45" />
          </linearGradient>
        </defs>
        <circle cx="176" cy="66" r="78" fill={`url(#grad-${album.id})`} />
        <circle
          cx="120"
          cy="120"
          r="86"
          fill="none"
          stroke="rgba(255,255,255,0.32)"
          strokeWidth="1.2"
        />
        <circle
          cx="120"
          cy="120"
          r="54"
          fill="none"
          stroke="rgba(255,255,255,0.22)"
          strokeDasharray="4 6"
          strokeWidth="1.2"
        />
        <path
          d="M0 178 Q 84 128 156 174 T 240 158 L 240 240 L 0 240 Z"
          fill="rgba(0,0,0,0.38)"
        />
      </svg>

      {/* Editorial Cover Typography */}
      <div className="absolute inset-0 flex flex-col justify-between p-4 bg-gradient-to-t from-black/65 via-black/10 to-white/10">
        <div className="flex items-center justify-between">
          <span className="rounded-full border border-white/30 bg-black/25 px-2 py-0.5 font-mono text-[9px] tracking-widest text-white/90 backdrop-blur-md">
            STEREO · LP
          </span>
          <span className="h-2 w-2 rounded-full bg-white/80 shadow-[0_0_10px_#fff]" />
        </div>
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-white/75 truncate">
            {album.artist}
          </p>
          <h4 className="mt-0.5 text-sm sm:text-base font-bold leading-tight tracking-tight text-white drop-shadow">
            {album.title}
          </h4>
        </div>
      </div>
    </div>
  )
}

const HEADLINE_TOKENS = [
  { text: '让数字流媒体，', highlight: false },
  { text: '重获', highlight: false },
  { text: '黑胶的物理灵魂', highlight: true }
]

export const Hero: React.FC<HeroProps> = ({ onOpenDownload }) => {
  const stageContainerRef = useRef<HTMLDivElement | null>(null)
  const { scrollYProgress } = useScroll({
    target: stageContainerRef,
    offset: ['start end', 'center center']
  })

  const rawRotateX = useTransform(scrollYProgress, [0, 0.85], [18, 0])
  const rawScale = useTransform(scrollYProgress, [0, 0.85], [0.93, 1])
  const rawTranslateY = useTransform(scrollYProgress, [0, 0.85], [34, 0])

  const rotateX = useSpring(rawRotateX, { stiffness: 140, damping: 24, mass: 0.6 })
  const scale = useSpring(rawScale, { stiffness: 140, damping: 24, mass: 0.6 })
  const translateY = useSpring(rawTranslateY, { stiffness: 140, damping: 24, mass: 0.6 })

  // Interactive Mockup State
  const [activeTab, setActiveTab] = useState<MockupTab>('turntable')
  const [albumIdx, setAlbumIdx] = useState(0)
  const [trackIdx, setTrackIdx] = useState(0)
  const [isPlaying, setIsPlaying] = useState(true)
  const [sleeveFlipped, setSleeveFlipped] = useState(false)
  const [lyricIdx, setLyricIdx] = useState(0)
  const [liked, setLiked] = useState(true)
  const [wheelRotation, setWheelRotation] = useState(26)
  const [wheelSpinning, setWheelSpinning] = useState(false)

  const currentAlbum = DEMO_ALBUMS[albumIdx]
  const currentTrack = currentAlbum.tracks[trackIdx] ?? currentAlbum.tracks[0]

  // Live Lyric & Progress Ticker when Playing
  useEffect(() => {
    if (!isPlaying) return
    const timer = window.setInterval(() => {
      setLyricIdx((i) => (i + 1) % currentAlbum.lyrics.length)
    }, 3200)
    return () => window.clearInterval(timer)
  }, [isPlaying, currentAlbum.lyrics.length])

  const handleSelectAlbum = (idx: number) => {
    setAlbumIdx(idx)
    setTrackIdx(0)
    setLyricIdx(0)
    setSleeveFlipped(false)
    setWheelRotation(DEMO_ALBUMS[idx].hueDeg)
  }

  const handleSpinColorWheel = () => {
    if (wheelSpinning) return
    setWheelSpinning(true)
    const nextIdx = (albumIdx + 1 + Math.floor(Math.random() * (DEMO_ALBUMS.length - 1))) % DEMO_ALBUMS.length
    const targetDeg = wheelRotation + 720 + ((DEMO_ALBUMS[nextIdx].hueDeg - (wheelRotation % 360) + 360) % 360)
    setWheelRotation(targetDeg)
    window.setTimeout(() => {
      setAlbumIdx(nextIdx)
      setTrackIdx(0)
      setLyricIdx(0)
      setWheelSpinning(false)
    }, 1100)
  }

  const scrollToStage = () => {
    document.getElementById('hero-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return (
    <section className="relative pt-28 pb-16 sm:pt-36 sm:pb-24 overflow-hidden">
      {/* Architectural Grid + Ambient Top Spotlight */}
      <div className="architectural-grid pointer-events-none absolute inset-0" aria-hidden="true" />
      <div
        className="pointer-events-none absolute left-1/2 top-12 -translate-x-1/2 h-[440px] w-[780px] rounded-full opacity-45 blur-[135px] transition-colors duration-1000"
        style={{
          background: `radial-gradient(circle, ${currentAlbum.primary}55 0%, #F59E0B22 48%, transparent 75%)`
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 mx-auto max-w-[1240px] px-4 sm:px-6">
        {/* Top Shimmer Announcement Badge (No version numbers!) */}
        <div className="flex justify-center">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55 }}
            className="group relative inline-flex items-center gap-2.5 overflow-hidden rounded-full border border-white/[0.12] bg-white/[0.035] px-4 py-1.5 backdrop-blur-xl"
          >
            <span
              className="pointer-events-none absolute inset-y-0 w-20 bg-gradient-to-r from-transparent via-white/20 to-transparent animate-shimmer"
              aria-hidden="true"
            />
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#F97316] opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#F97316]" />
            </span>
            <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-300">
              HIGH-CRAFT VINYL & LIQUID GLASS ENGINE
            </span>
          </motion.div>
        </div>

        {/* Blur-to-Sharp Stagger Reveal Metallic Title */}
        <h1 className="mx-auto mt-7 max-w-4xl text-center text-4xl font-extrabold tracking-tight sm:text-6xl lg:text-[68px] lg:leading-[1.08]">
          {HEADLINE_TOKENS.map((token, idx) => (
            <motion.span
              key={token.text}
              initial={{ opacity: 0, filter: 'blur(16px)', y: 22 }}
              animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
              transition={{
                duration: 0.78,
                delay: 0.12 + idx * 0.14,
                ease: [0.22, 1, 0.36, 1]
              }}
              className={cn(
                'inline-block',
                idx === 0 ? 'block sm:inline' : '',
                token.highlight ? 'text-amber-metallic' : 'text-metallic'
              )}
            >
              {token.text}
            </motion.span>
          ))}
        </h1>

        {/* High-legibility Neutral Grey Subtitle */}
        <motion.p
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.52, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto mt-6 max-w-2xl text-center text-base leading-relaxed text-[#A1A1AA] sm:text-lg"
        >
          专为桌面发烧友打造的次世代拟物黑胶音乐播放器。集齐高透液态玻璃、封面五色流体光影、3D
          CoverFlow 唱片架、四合一声学硬件形态与多音源无损直连，让每一次聆听都值得凝视。
        </motion.p>

        {/* Primary Conic-Beam Magnetic CTA + Interactive Preview Trigger */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.66 }}
          className="mt-9 flex flex-col sm:flex-row items-center justify-center gap-4"
        >
          <MagneticButton conicBeam onClick={onOpenDownload} ariaLabel="下载 Vinyl Windows 桌面版">
            <Download className="h-4 w-4 text-[#FDBA74]" />
            <span>下载 Windows 桌面版</span>
          </MagneticButton>

          <MagneticButton onClick={scrollToStage} ariaLabel="在首屏交互窗口试玩 Vinyl">
            <Sparkles className="h-4 w-4 text-[#F97316]" />
            <span>直接在下方窗口试玩</span>
          </MagneticButton>
        </motion.div>

        {/* Quick Spec Micro-Tags */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.7, delay: 0.82 }}
          className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 font-mono text-[11px] text-zinc-500"
        >
          <span>● QQ音乐 / 网易云 / 酷狗 / 本地 FLAC 聚合</span>
          <span>● 10-Band 母带级 EQ 与双唱盘交叉淡入</span>
          <span>● 后台深度休眠超低内存架构</span>
        </motion.div>

        {/* ========================================================================
            3D Scroll-Flattening Interactive Miniature Vinyl Desktop Window Mockup
           ======================================================================== */}
        <div
          id="hero-stage"
          ref={stageContainerRef}
          className="relative mt-12 sm:mt-16 [perspective:1500px]"
        >
          {/* Floating Liquid Glass Dynamic Island above/top-docked on the Mockup */}
          <motion.div
            initial={{ opacity: 0, y: -14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.9, duration: 0.6 }}
            className="mb-4 flex justify-center"
          >
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              title="点击灵动岛切换播放/暂停"
              className="group relative inline-flex items-center gap-3 rounded-full border border-white/[0.18] bg-white/[0.045] px-4 py-2 shadow-[0_12px_36px_rgba(0,0,0,0.6),inset_0_1px_0.8px_rgba(255,255,255,0.45)] backdrop-blur-xl transition-transform duration-300 hover:scale-[1.03]"
            >
              <div className="h-6 w-6 overflow-hidden rounded-full border border-white/25 flex-shrink-0">
                <ProceduralCover album={currentAlbum} />
              </div>
              <div className="text-left max-w-[210px] sm:max-w-[300px]">
                <p className="truncate text-xs font-medium text-white">
                  {isPlaying ? currentAlbum.lyrics[lyricIdx].zh : currentTrack.title}
                </p>
                <p className="truncate font-mono text-[10px] text-zinc-400">
                  {currentAlbum.artist} · 磁吸灵动岛实时同步
                </p>
              </div>
              <div className="flex items-end gap-[2.5px] h-3.5 pl-1" aria-hidden="true">
                {[0.55, 1, 0.7, 0.9].map((h, i) => (
                  <span
                    key={i}
                    className="w-[2.5px] rounded-full bg-[#F97316] transition-all duration-300"
                    style={{
                      height: isPlaying ? `${Math.round(h * 14)}px` : '4px',
                      opacity: isPlaying ? 0.95 : 0.4
                    }}
                  />
                ))}
              </div>
            </button>
          </motion.div>

          {/* 3D Perspective Stage Wrapper */}
          <motion.div
            style={{
              rotateX,
              scale,
              y: translateY,
              transformStyle: 'preserve-3d'
            }}
            className="relative mx-auto max-w-[1120px] rounded-[26px] border border-white/[0.13] bg-[#090A10]/90 p-1.5 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.22)]"
          >
            {/* Dynamic 5-Color Cover-Extracted Ambient Aura Behind & Inside Window */}
            <div
              className="pointer-events-none absolute -inset-x-10 -bottom-12 h-56 rounded-full opacity-55 blur-[95px] transition-all duration-700"
              style={{
                background: `linear-gradient(90deg, ${currentAlbum.primary}66, ${currentAlbum.secondary}55, ${currentAlbum.tertiary}66)`
              }}
              aria-hidden="true"
            />

            <div className="relative overflow-hidden rounded-[21px] border border-white/[0.07] bg-[#07080D]">
              {/* Live Multi-Color Cover-Extracted Fluid Mesh Canvas Backdrop */}
              <div
                className="pointer-events-none absolute inset-0 opacity-45 transition-all duration-1000"
                style={{
                  background: `
                    radial-gradient(circle at 20% 30%, ${currentAlbum.primary}55 0%, transparent 52%),
                    radial-gradient(circle at 82% 26%, ${currentAlbum.secondary}44 0%, transparent 48%),
                    radial-gradient(circle at 55% 84%, ${currentAlbum.tertiary}88 0%, transparent 62%)
                  `
                }}
                aria-hidden="true"
              />

              {/* Window Top Chrome & Segmented Stage Switcher */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-black/25 px-4 py-3 backdrop-blur-xl">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-white/5">
                    <Disc3 className="h-3.5 w-3.5 text-[#F97316]" />
                  </span>
                  <span className="font-mono text-xs font-semibold tracking-wider text-white/90">
                    VINYL
                  </span>
                  <span className="hidden sm:inline-block rounded-full bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                    可交互实机预览 · 点击封套或切换上方模式
                  </span>
                </div>

                {/* 4-Stage Interactive Segmented Pill */}
                <div className="flex items-center rounded-full border border-white/[0.12] bg-white/[0.04] p-1 backdrop-blur-xl">
                  {(
                    [
                      { id: 'turntable', label: '黑胶舞台', icon: Disc3 },
                      { id: 'coverflow', label: '3D 唱片架', icon: Library },
                      { id: 'colorwheel', label: '黑胶色盘', icon: Palette },
                      { id: 'cinema', label: '宽银幕影院', icon: Film }
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon
                    const active = activeTab === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        className={cn(
                          'relative flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors duration-200',
                          active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="hero-mockup-tab"
                            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                            className="absolute inset-0 rounded-full border border-white/25 bg-white/[0.13] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]"
                          />
                        )}
                        <Icon className="relative z-10 h-3.5 w-3.5" />
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    )
                  })}
                </div>

                {/* Window Controls */}
                <div className="hidden sm:flex items-center gap-1.5 opacity-60" aria-hidden="true">
                  <span className="h-2.5 w-2.5 rounded-full bg-zinc-600" />
                  <span className="h-2.5 w-2.5 rounded-full bg-zinc-600" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#F97316]" />
                </div>
              </div>

              {/* Interactive Mockup Main Viewport */}
              <div className="relative z-10 min-h-[430px] sm:min-h-[480px] p-5 sm:p-8 flex flex-col justify-between">
                <AnimatePresence mode="wait">
                  {activeTab === 'turntable' && (
                    <motion.div
                      key="stage-turntable"
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.97 }}
                      transition={{ duration: 0.28 }}
                      className="my-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center"
                    >
                      {/* Left: Click-to-Flip Album Sleeve & 2-Column Gatefold Liner Notes */}
                      <div className="lg:col-span-5 flex flex-col items-center">
                        <div
                          onClick={() => setSleeveFlipped((f) => !f)}
                          title="点击空白处翻转封面与唱片双列内页"
                          className="group relative h-60 w-60 sm:h-72 sm:w-72 cursor-pointer [perspective:1000px]"
                        >
                          <div
                            className="relative h-full w-full transition-transform duration-700 [transform-style:preserve-3d]"
                            style={{
                              transform: sleeveFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)'
                            }}
                          >
                            {/* Front Sleeve */}
                            <div className="absolute inset-0 overflow-hidden rounded-2xl border border-white/20 shadow-[0_28px_60px_rgba(0,0,0,0.65)] [backface-visibility:hidden]">
                              <ProceduralCover album={currentAlbum} />
                              <div className="absolute bottom-3 right-3 rounded-full border border-white/35 bg-white/10 px-2.5 py-1 text-[10px] font-medium text-white backdrop-blur-md opacity-90 group-hover:bg-white/20 transition">
                                点击翻看内页曲目
                              </div>
                            </div>

                            {/* Back Gatefold 2-Column Liner Notes (No FLAC badge, decorative ★ for liked tracks!) */}
                            <div className="absolute inset-0 flex flex-col justify-between rounded-2xl border border-white/25 bg-[#12131C]/90 p-4 text-left shadow-[0_28px_60px_rgba(0,0,0,0.65)] backdrop-blur-2xl [backface-visibility:hidden] [transform:rotateY(180deg)]">
                              <div>
                                <h4 className="text-sm font-bold text-white truncate">
                                  {currentAlbum.title}
                                </h4>
                                <p className="text-[11px] text-zinc-400 truncate">
                                  {currentAlbum.artist}
                                </p>
                                <div className="mt-2 flex gap-1.5">
                                  <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[9px] text-zinc-300">
                                    {currentAlbum.tracks.length} 曲
                                  </span>
                                  <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[9px] text-zinc-300">
                                    点击曲目插播
                                  </span>
                                </div>
                              </div>

                              <div className="my-2 grid grid-cols-2 gap-1.5">
                                {currentAlbum.tracks.map((t, i) => {
                                  const active = i === trackIdx
                                  return (
                                    <button
                                      key={t.no}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setTrackIdx(i)
                                        setIsPlaying(true)
                                      }}
                                      className={cn(
                                        'flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-[10px] transition',
                                        active
                                          ? 'bg-white/20 text-white font-semibold'
                                          : 'bg-white/[0.04] text-zinc-300 hover:bg-white/10'
                                      )}
                                    >
                                      <span className="flex items-center gap-1 truncate">
                                        {t.liked && (
                                          <Star className="h-2.5 w-2.5 fill-[#FDBA74] text-[#FDBA74] flex-shrink-0" />
                                        )}
                                        <span className="truncate">{t.title}</span>
                                      </span>
                                    </button>
                                  )
                                })}
                              </div>

                              <p className="text-center font-mono text-[9px] text-zinc-500">
                                点击空白处翻回专辑封面
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Right: Spinning Colored Vinyl Platter + Tonearm + Album Switcher */}
                      <div className="lg:col-span-7 flex flex-col items-center lg:items-start gap-5">
                        <div className="flex flex-col sm:flex-row items-center gap-7 w-full">
                          {/* Physical Turntable Platter */}
                          <div className="relative h-56 w-56 sm:h-64 sm:w-64 flex-shrink-0 flex items-center justify-center">
                            <div
                              className={cn(
                                'relative h-full w-full rounded-full border border-white/15 bg-gradient-to-br shadow-[0_24px_60px_rgba(0,0,0,0.75)] flex items-center justify-center',
                                currentAlbum.vinylColor,
                                isPlaying ? 'animate-spin-vinyl' : ''
                              )}
                            >
                              {/* Micro-grooves rings */}
                              <div className="absolute inset-3 rounded-full border border-white/10" />
                              <div className="absolute inset-7 rounded-full border border-white/[0.07]" />
                              <div className="absolute inset-11 rounded-full border border-white/10" />
                              <div className="absolute inset-16 rounded-full border border-white/[0.08]" />
                              {/* Anisotropic Vinyl Specular Sheen */}
                              <div
                                className="pointer-events-none absolute inset-0 rounded-full opacity-35"
                                style={{
                                  background:
                                    'conic-gradient(from 40deg, transparent 0deg, rgba(255,255,255,0.45) 45deg, transparent 95deg, transparent 180deg, rgba(255,255,255,0.35) 225deg, transparent 275deg)'
                                }}
                              />
                              {/* Pressed Center Label */}
                              <div className="relative h-20 w-20 overflow-hidden rounded-full border-2 border-white/30 shadow-inner">
                                <ProceduralCover album={currentAlbum} />
                                <div className="absolute inset-0 m-auto h-3 w-3 rounded-full bg-[#07080D] border border-white/40" />
                              </div>
                            </div>

                            {/* Precision Brushed-Metal Tonearm */}
                            <div
                              onClick={() => setIsPlaying((p) => !p)}
                              title="点击唱臂落针播放 / 抬针暂停"
                              className="absolute -right-2 top-3 z-20 h-36 w-10 origin-top cursor-pointer transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                              style={{
                                transform: isPlaying ? 'rotate(24deg)' : 'rotate(2deg)'
                              }}
                            >
                              <div className="mx-auto h-6 w-6 rounded-full border border-white/30 bg-gradient-to-b from-zinc-200 to-zinc-600 shadow-lg" />
                              <div className="mx-auto -mt-1 h-28 w-1.5 rounded-full bg-gradient-to-b from-zinc-200 via-zinc-400 to-zinc-200 shadow" />
                              <div className="mx-auto -mt-1 h-4 w-3 rounded-sm bg-[#F97316] shadow-[0_0_10px_#F97316]" />
                            </div>
                          </div>

                          {/* Live Track Info + Color-Switching Vinyl Crate */}
                          <div className="flex-1 text-center sm:text-left">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10px] text-[#FDBA74]">
                              {currentAlbum.year}
                            </span>
                            <h3 className="mt-2 text-xl sm:text-2xl font-bold tracking-tight text-white">
                              {currentTrack.title}
                            </h3>
                            <p className="mt-0.5 text-sm text-zinc-300">
                              {currentAlbum.artist} · 《{currentAlbum.title}》
                            </p>

                            {/* Live Karaoke Lyric Strip positioned cleanly between CD & Dock */}
                            <div className="mt-4 rounded-2xl border border-white/[0.09] bg-black/30 px-4 py-3 backdrop-blur-md">
                              <AnimatePresence mode="wait">
                                <motion.div
                                  key={`${albumIdx}-${lyricIdx}`}
                                  initial={{ opacity: 0, y: 6 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -6 }}
                                  transition={{ duration: 0.26 }}
                                >
                                  <p className="text-sm font-semibold text-white">
                                    {currentAlbum.lyrics[lyricIdx].en}
                                  </p>
                                  <p className="mt-0.5 text-xs text-[#FDBA74]/90">
                                    {currentAlbum.lyrics[lyricIdx].zh}
                                  </p>
                                </motion.div>
                              </AnimatePresence>
                            </div>

                            {/* Quick Switch Disc Swatches */}
                            <div className="mt-4">
                              <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-400 mb-2">
                                切换黑胶唱片体验动态流体采色：
                              </p>
                              <div className="flex flex-wrap justify-center sm:justify-start gap-2">
                                {DEMO_ALBUMS.map((alb, idx) => (
                                  <button
                                    key={alb.id}
                                    type="button"
                                    onClick={() => handleSelectAlbum(idx)}
                                    className={cn(
                                      'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition',
                                      idx === albumIdx
                                        ? 'border-white/45 bg-white/15 text-white font-medium shadow'
                                        : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-white'
                                    )}
                                  >
                                    <span
                                      className="h-2.5 w-2.5 rounded-full"
                                      style={{ background: alb.primary }}
                                    />
                                    <span>{alb.hueLabel}</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {activeTab === 'coverflow' && (
                    <motion.div
                      key="stage-coverflow"
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.97 }}
                      transition={{ duration: 0.28 }}
                      className="my-auto flex flex-col items-center py-2"
                    >
                      {/* Editorial Album Title & Artist Above Center Cover */}
                      <div className="mb-5 text-center">
                        <h3 className="text-lg sm:text-xl font-semibold text-white tracking-tight">
                          {currentAlbum.title}
                        </h3>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          <span className="text-zinc-200 underline decoration-white/25 underline-offset-4">
                            {currentAlbum.artist}
                          </span>{' '}
                          · {currentAlbum.tracks.length} 首
                        </p>
                      </div>

                      {/* 3D Perspective CoverFlow Row */}
                      <div className="relative flex h-60 sm:h-64 w-full items-center justify-center [perspective:1100px]">
                        {DEMO_ALBUMS.map((alb, idx) => {
                          const offset = idx - albumIdx
                          const abs = Math.abs(offset)
                          const isCenter = offset === 0
                          const tx = offset * 125
                          const rotY = offset === 0 ? 0 : offset < 0 ? 52 : -52
                          const sc = isCenter ? 1 : Math.max(0.74, 0.88 - abs * 0.06)

                          return (
                            <div
                              key={alb.id}
                              onClick={() => handleSelectAlbum(idx)}
                              style={{
                                transform: `translate3d(${tx}px, 0, ${-abs * 70}px) rotateY(${rotY}deg) scale(${sc})`,
                                zIndex: 20 - abs
                              }}
                              className="group absolute h-44 w-44 sm:h-52 sm:w-52 cursor-pointer transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                            >
                              <div className="relative h-full w-full overflow-hidden rounded-xl border border-white/20 shadow-[0_24px_50px_rgba(0,0,0,0.75)]">
                                <ProceduralCover album={alb} />

                                {/* Level-100 High-Clarity Crystal Liquid Glass Play Button on Center Cover */}
                                {isCenter && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setIsPlaying((p) => !p)
                                    }}
                                    aria-label="播放或暂停当前封面专辑"
                                    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-14 w-14 items-center justify-center rounded-full border border-white/40 text-white transition-transform duration-200 hover:scale-110"
                                    style={{
                                      background:
                                        'linear-gradient(154deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.015) 24%, rgba(255,255,255,0.003) 56%, rgba(255,255,255,0.05) 100%)',
                                      backdropFilter:
                                        'blur(2.8px) saturate(230%) brightness(1.12) contrast(1.06)',
                                      boxShadow:
                                        '0 10px 28px rgba(0,0,0,0.2), inset 0 1.2px 0.8px rgba(255,255,255,0.9), inset 0 -1px 1px rgba(255,255,255,0.4)'
                                    }}
                                  >
                                    {isPlaying ? (
                                      <Pause className="h-5 w-5 fill-current drop-shadow" />
                                    ) : (
                                      <Play className="h-5 w-5 fill-current ml-0.5 drop-shadow" />
                                    )}
                                  </button>
                                )}
                              </div>

                              {/* Obsidian Floor Mirror Reflection */}
                              <div
                                className="pointer-events-none mt-1.5 h-14 w-full overflow-hidden rounded-xl opacity-25 scale-y-[-1]"
                                style={{
                                  maskImage:
                                    'linear-gradient(to top, rgba(0,0,0,0.8) 0%, transparent 100%)',
                                  WebkitMaskImage:
                                    'linear-gradient(to top, rgba(0,0,0,0.8) 0%, transparent 100%)'
                                }}
                                aria-hidden="true"
                              >
                                <ProceduralCover album={alb} />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </motion.div>
                  )}

                  {activeTab === 'colorwheel' && (
                    <motion.div
                      key="stage-colorwheel"
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.97 }}
                      transition={{ duration: 0.28 }}
                      className="my-auto grid grid-cols-1 md:grid-cols-12 gap-6 items-center"
                    >
                      {/* Conic Color Wheel with C1 Smooth Inertia Coasting */}
                      <div className="md:col-span-5 flex flex-col items-center">
                        <div className="relative h-52 w-52 flex items-center justify-center">
                          <div
                            className="h-full w-full rounded-full p-4 shadow-[0_0_50px_rgba(0,0,0,0.6)] transition-transform duration-[1100ms] ease-[cubic-bezier(0.16,1,0.3,1)]"
                            style={{
                              transform: `rotate(${wheelRotation}deg)`,
                              background:
                                'conic-gradient(from 0deg, #ef4444, #f97316, #eab308, #10b981, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)'
                            }}
                          >
                            <div className="h-full w-full rounded-full bg-[#0A0B11]" />
                          </div>
                          {/* Center Hub */}
                          <div className="absolute inset-8 flex flex-col items-center justify-center rounded-full border border-white/15 bg-white/[0.04] backdrop-blur-xl text-center">
                            <span
                              className="h-3 w-3 rounded-full mb-1.5 shadow"
                              style={{ background: currentAlbum.primary }}
                            />
                            <span className="text-sm font-bold text-white">
                              {currentAlbum.hueLabel}
                            </span>
                            <span className="mt-0.5 font-mono text-[10px] text-zinc-400">
                              同色系唱片漫游
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Right Controls + Matching Chroma Cards */}
                      <div className="md:col-span-7 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="font-mono text-[10px] uppercase tracking-widest text-[#FDBA74]">
                              VINYL CHROMA RADIO
                            </p>
                            <h3 className="text-xl font-bold text-white">
                              按专辑封面色彩漫游整座曲库
                            </h3>
                          </div>
                          <button
                            type="button"
                            onClick={handleSpinColorWheel}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#F97316]/45 bg-[#F97316]/20 px-4 py-2 text-xs font-medium text-orange-50 hover:bg-[#F97316]/30 transition"
                          >
                            <Shuffle className="h-3.5 w-3.5 text-[#FDBA74]" />
                            <span>随机色调惯性转盘</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          {[0, 1, 2].map((offset) => {
                            const alb = DEMO_ALBUMS[(albumIdx + offset) % DEMO_ALBUMS.length]
                            return (
                              <motion.div
                                key={`${albumIdx}-${alb.id}`}
                                initial={{ rotateY: -85, opacity: 0 }}
                                animate={{ rotateY: 0, opacity: 1 }}
                                transition={{ duration: 0.45, delay: offset * 0.07 }}
                                onClick={() =>
                                  handleSelectAlbum((albumIdx + offset) % DEMO_ALBUMS.length)
                                }
                                className="cursor-pointer rounded-xl border border-white/10 bg-white/[0.035] p-2 hover:border-white/25 transition"
                              >
                                <div className="aspect-square w-full overflow-hidden rounded-lg">
                                  <ProceduralCover album={alb} />
                                </div>
                                <p className="mt-2 truncate text-xs font-medium text-white">
                                  {alb.title}
                                </p>
                                <p className="truncate text-[10px] text-zinc-400">{alb.artist}</p>
                              </motion.div>
                            )
                          })}
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {activeTab === 'cinema' && (
                    <motion.div
                      key="stage-cinema"
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.97 }}
                      transition={{ duration: 0.28 }}
                      className="my-auto flex flex-col items-center justify-center py-4 text-center"
                    >
                      {/* Centered Cinema Editorial Track Chip (no 24FPS timecode clutter!) */}
                      <div className="mb-6 inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 backdrop-blur-xl">
                        <span className="h-5 w-5 overflow-hidden rounded-md">
                          <ProceduralCover album={currentAlbum} />
                        </span>
                        <span className="text-xs font-medium text-white">{currentTrack.title}</span>
                        <span className="text-xs text-zinc-400">· {currentAlbum.artist}</span>
                      </div>

                      {/* Continuous Elastic Dragging Vertical Lyric Reel */}
                      <div className="space-y-3.5 max-w-2xl">
                        {currentAlbum.lyrics.map((line, idx) => {
                          const active = idx === lyricIdx
                          return (
                            <button
                              key={line.en}
                              type="button"
                              onClick={() => setLyricIdx(idx)}
                              className={cn(
                                'block w-full transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                                active
                                  ? 'scale-100 opacity-100'
                                  : 'scale-95 opacity-30 blur-[0.6px] hover:opacity-60'
                              )}
                            >
                              <p className="text-lg sm:text-2xl font-bold tracking-tight text-white">
                                {line.en}
                              </p>
                              <p className="mt-1 text-xs sm:text-sm text-[#FDBA74]">{line.zh}</p>
                            </button>
                          )
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Bottom High-Clarity Liquid Glass Floating Player Capsule */}
                <div className="mt-6 flex justify-center">
                  <div className="flex w-full max-w-[540px] flex-col gap-2 rounded-2xl border border-white/[0.16] bg-white/[0.045] px-4 py-2.5 shadow-[0_16px_40px_rgba(0,0,0,0.5),inset_0_1px_0.8px_rgba(255,255,255,0.38)] backdrop-blur-2xl">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="h-9 w-9 overflow-hidden rounded-lg border border-white/20 flex-shrink-0">
                          <ProceduralCover album={currentAlbum} />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-white">
                            {currentTrack.title}
                          </p>
                          <p className="truncate text-[11px] text-zinc-400">
                            {currentAlbum.artist}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLiked((v) => !v)}
                          aria-label="收藏喜欢"
                          className="rounded-full p-1.5 text-zinc-300 hover:bg-white/10 transition"
                        >
                          <Heart
                            className={cn(
                              'h-4 w-4 transition',
                              liked ? 'fill-rose-500 text-rose-500' : 'text-zinc-400'
                            )}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleSelectAlbum((albumIdx - 1 + DEMO_ALBUMS.length) % DEMO_ALBUMS.length)
                          }
                          aria-label="上一张唱片"
                          className="rounded-full p-1.5 text-zinc-200 hover:bg-white/10 transition"
                        >
                          <SkipBack className="h-4 w-4 fill-current" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsPlaying((p) => !p)}
                          aria-label="播放或暂停"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-zinc-950 shadow hover:scale-105 transition"
                        >
                          {isPlaying ? (
                            <Pause className="h-4 w-4 fill-current" />
                          ) : (
                            <Play className="h-4 w-4 fill-current ml-0.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectAlbum((albumIdx + 1) % DEMO_ALBUMS.length)}
                          aria-label="下一张唱片"
                          className="rounded-full p-1.5 text-zinc-200 hover:bg-white/10 transition"
                        >
                          <SkipForward className="h-4 w-4 fill-current" />
                        </button>
                        <Volume2 className="hidden sm:block h-4 w-4 text-zinc-400 ml-1" />
                      </div>
                    </div>

                    {/* Sleek Progress Bar */}
                    <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                      <motion.div
                        key={`${albumIdx}-${lyricIdx}-${isPlaying}`}
                        initial={{ width: '24%' }}
                        animate={{ width: isPlaying ? '78%' : '38%' }}
                        transition={{ duration: 3.2, ease: 'linear' }}
                        className="h-full rounded-full bg-gradient-to-r from-[#F97316] to-[#FDBA74]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  )
}
