import React, { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  CheckCircle2,
  Clock,
  Compass,
  Disc3,
  FolderSync,
  Headphones,
  Radio,
  Sliders,
  Sparkles
} from 'lucide-react'
import { cn } from '../lib/utils'

interface WorkflowStep {
  id: string
  stepNo: string
  title: string
  subtitle: string
  badge: string
  icon: React.ComponentType<{ className?: string }>
  metrics: string[]
}

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    id: 'sync-library',
    stepNo: '01',
    title: '多源曲库直连与封面五色采色',
    subtitle:
      '扫码同步在线收藏歌单与专辑，或一键挂载本地无损音乐目录。引擎自动为每张专辑聚类提取 5 组高对比色彩基因。',
    badge: 'MULTI-SOURCE ENGINE',
    icon: FolderSync,
    metrics: ['QQ音乐 / 网易云 / 酷狗双向喜欢同步', '本地 FLAC / WAV / M4A 秒级增量扫描', '远端像素聚类 5 色流体网格提取']
  },
  {
    id: 'browse-crate',
    stepNo: '02',
    title: '3D 唱片架、专辑墙与色盘漫游',
    subtitle:
      '在 120fps 镜面 CoverFlow 翻阅收藏，点击歌手名丝滑直达歌手主页；或拨动黑胶色盘，按心情色调连播整组同色系唱片。',
    badge: 'SPATIAL DISCOVERY',
    icon: Compass,
    metrics: ['360° 专辑墙支持平行/上下无极漂移', 'C¹ 连续物理惯性缓冲色盘抽选', '高透晶体玻璃封面一键快播']
  },
  {
    id: 'needle-dsp',
    stepNo: '03',
    title: '落针播放、双列内页与 10 段母带调音',
    subtitle:
      '轻点唱片空白处即可 3D 翻看双列专辑曲目内页并插播单曲。内置 10 段均衡器、电子管暖声预设与双唱盘交叉淡入淡出。',
    badge: 'ANALOG & DSP',
    icon: Sliders,
    metrics: ['选歌页支持自定义「直达播放页 / 留在本页」', '双列曲目内页五角星喜欢标记', '可选轻微黑胶落针与炒豆拟物声效']
  },
  {
    id: 'ambient-companion',
    stepNo: '04',
    title: '磁吸桌面灵动岛与景深大时钟待机',
    subtitle:
      '切入其他工作软件时，顶部磁吸灵动岛实时滚动逐字歌词；闲置时化身 12 材质景深遮挡大时钟画报，最小化后自动深度休眠释放内存。',
    badge: 'DESKTOP COMPANION',
    icon: Clock,
    metrics: ['拉至屏幕顶端自动磁吸贴合与一键居中', '屏保时钟与歌词字号 70%–160% 自由缩放', '最小化/托盘独立进程拆包与显存秒级回收']
  }
]

export const InteractiveWorkflow: React.FC = () => {
  const [activeId, setActiveId] = useState<string>(WORKFLOW_STEPS[0].id)
  const currentStep = WORKFLOW_STEPS.find((s) => s.id === activeId) ?? WORKFLOW_STEPS[0]

  return (
    <section id="workflow" className="relative py-24 sm:py-32 border-t border-white/[0.06]">
      <div className="dot-matrix-bg pointer-events-none absolute inset-0 opacity-45" aria-hidden="true" />

      <div className="relative z-10 mx-auto max-w-[1240px] px-4 sm:px-6">
        {/* Heading */}
        <div className="max-w-2xl">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] px-3.5 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-[#FDBA74]">
            <Radio className="h-3.5 w-3.5 text-[#F97316]" />
            END-TO-END LISTENING RITUAL
          </span>
          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-metallic sm:text-5xl">
            从寻碟、落针到桌面伴侣的完整仪式
          </h2>
          <p className="mt-4 text-base text-[#A1A1AA]">
            点击左侧任意环节，感受 Vinyl 如何将繁琐的多平台听歌流程打磨成一气呵成的感官享受。
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Step Selector with Framer Motion layoutId Sliding Capsule */}
          <div className="lg:col-span-5 flex flex-col gap-3">
            {WORKFLOW_STEPS.map((step) => {
              const Icon = step.icon
              const active = step.id === activeId
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => setActiveId(step.id)}
                  className={cn(
                    'group relative rounded-2xl p-5 text-left transition-colors duration-200 focus:outline-none',
                    active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  {/* Shared Layout Sliding Highlight Pill */}
                  {active ? (
                    <motion.div
                      layoutId="workflow-active-capsule"
                      transition={{ type: 'spring', stiffness: 340, damping: 30 }}
                      className="absolute inset-0 rounded-2xl border border-[#F97316]/45 bg-gradient-to-br from-white/[0.07] via-white/[0.03] to-[#F97316]/[0.08] shadow-[0_16px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.2)]"
                    />
                  ) : (
                    <div className="absolute inset-0 rounded-2xl border border-white/[0.06] bg-white/[0.018] transition-colors group-hover:border-white/[0.12] group-hover:bg-white/[0.03]" />
                  )}

                  <div className="relative z-10 flex items-start gap-4">
                    <div
                      className={cn(
                        'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border transition-colors',
                        active
                          ? 'border-[#F97316]/50 bg-[#F97316]/20 text-[#FDBA74]'
                          : 'border-white/10 bg-white/[0.04] text-zinc-400'
                      )}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#F97316]">
                          {step.stepNo}
                        </span>
                        <span className="font-mono text-[10px] tracking-widest text-zinc-500">
                          {step.badge}
                        </span>
                      </div>
                      <h3 className="mt-1 text-base sm:text-lg font-bold tracking-tight">
                        {step.title}
                      </h3>
                      <p className="mt-1.5 text-xs sm:text-sm leading-relaxed text-[#A1A1AA]">
                        {step.subtitle}
                      </p>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Right Dynamic Stage with AnimatePresence Depth-of-Field Zoom Transition */}
          <div className="lg:col-span-7 flex">
            <div className="relative w-full overflow-hidden rounded-[28px] border border-white/[0.1] bg-[#07080D] p-6 sm:p-9 flex flex-col justify-between shadow-[0_32px_90px_rgba(0,0,0,0.75)]">
              <div
                className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-[#F97316]/18 blur-[100px]"
                aria-hidden="true"
              />

              <AnimatePresence mode="wait">
                <motion.div
                  key={currentStep.id}
                  initial={{ opacity: 0, scale: 0.94, filter: 'blur(10px)' }}
                  animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, scale: 1.03, filter: 'blur(8px)' }}
                  transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-10 flex h-full flex-col justify-between gap-8"
                >
                  {/* Stage Header */}
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
                    <div className="flex items-center gap-2.5">
                      <Sparkles className="h-4 w-4 text-[#F97316]" />
                      <span className="font-mono text-xs uppercase tracking-widest text-zinc-300">
                        STEP {currentStep.stepNo} · {currentStep.badge}
                      </span>
                    </div>
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
                      60/120 FPS GPU COMPOSITED
                    </span>
                  </div>

                  {/* Step-Specific Live UI Showcase */}
                  {currentStep.id === 'sync-library' && (
                    <div className="my-auto space-y-4">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {[
                          { name: 'QQ音乐', count: '收藏曲库直连', dot: '#10B981' },
                          { name: '网易云音乐', count: '红心歌单同步', dot: '#EF4444' },
                          { name: '酷狗音乐', count: '在线曲库聚合', dot: '#38BDF8' },
                          { name: '本地 FLAC', count: '24-Bit 零损', dot: '#F97316' }
                        ].map((src) => (
                          <div
                            key={src.name}
                            className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ background: src.dot }}
                              />
                              <span className="text-xs font-semibold text-white">{src.name}</span>
                            </div>
                            <div className="mt-2 font-mono text-[11px] text-zinc-400">
                              {src.count}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* 5-Color Palette Extraction Visualization */}
                      <div className="rounded-2xl border border-white/10 bg-black/35 p-4">
                        <div className="flex items-center justify-between text-xs text-zinc-300 mb-3">
                          <span>实时封面像素 5 色聚类网格（Fluid Mesh Swatches）</span>
                          <span className="font-mono text-[10px] text-[#FDBA74]">WebGL Uniforms</span>
                        </div>
                        <div className="grid grid-cols-5 gap-2.5">
                          {['#F97316', '#7C2D12', '#FDBA74', '#FB7185', '#F59E0B'].map((hex) => (
                            <div key={hex} className="space-y-1.5 text-center">
                              <div
                                className="h-12 w-full rounded-xl border border-white/20 shadow-inner"
                                style={{ background: hex }}
                              />
                              <span className="block font-mono text-[10px] text-zinc-400">
                                {hex}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {currentStep.id === 'browse-crate' && (
                    <div className="my-auto flex flex-col items-center justify-center gap-5 py-2">
                      <div className="flex items-center gap-4">
                        {[
                          { title: '橙月', color: 'from-amber-600 to-stone-900', rot: 'rotate-[-8deg] scale-90 opacity-65' },
                          { title: '未来 · Wonderland', color: 'from-emerald-400 via-teal-600 to-cyan-950', rot: 'scale-105 z-10' },
                          { title: 'Stefanie', color: 'from-rose-500 to-zinc-900', rot: 'rotate-[8deg] scale-90 opacity-65' }
                        ].map((c) => (
                          <div
                            key={c.title}
                            className={cn(
                              'relative h-36 w-36 sm:h-40 sm:w-40 rounded-2xl border border-white/20 bg-gradient-to-br p-3.5 shadow-2xl flex flex-col justify-between transition-all',
                              c.color,
                              c.rot
                            )}
                          >
                            <span className="font-mono text-[9px] text-white/75">COVERFLOW 3D</span>
                            <div>
                              <p className="text-xs font-bold text-white">{c.title}</p>
                              <p className="text-[10px] text-white/75">点击歌手直达主页 →</p>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="rounded-full border border-white/15 bg-white/[0.05] px-4 py-1.5 font-mono text-xs text-zinc-300">
                        支持滚轮惯性滑动 · 随机抽碟 · 360° 专辑墙全屏漫游
                      </div>
                    </div>
                  )}

                  {currentStep.id === 'needle-dsp' && (
                    <div className="my-auto space-y-4">
                      <div className="rounded-2xl border border-white/10 bg-black/40 p-5">
                        <div className="flex items-center justify-between mb-4">
                          <div className="flex items-center gap-2">
                            <Headphones className="h-4 w-4 text-[#F97316]" />
                            <span className="text-sm font-semibold text-white">
                              10-Band 母带均衡器 · 电子管暖声预设
                            </span>
                          </div>
                          <span className="rounded-full bg-[#F97316]/20 px-2.5 py-0.5 font-mono text-[10px] text-[#FDBA74]">
                            TUBE WARMTH
                          </span>
                        </div>
                        <div className="grid grid-cols-10 gap-2 items-end h-28 pt-2">
                          {[
                            { f: '31', v: 72 },
                            { f: '62', v: 82 },
                            { f: '125', v: 68 },
                            { f: '250', v: 54 },
                            { f: '500', v: 48 },
                            { f: '1k', v: 58 },
                            { f: '2k', v: 66 },
                            { f: '4k', v: 74 },
                            { f: '8k', v: 79 },
                            { f: '16k', v: 70 }
                          ].map((b) => (
                            <div key={b.f} className="flex flex-col items-center gap-2 h-full justify-end">
                              <div className="relative w-2 flex-1 rounded-full bg-white/10 flex items-end">
                                <motion.div
                                  initial={{ height: 0 }}
                                  animate={{ height: `${b.v}%` }}
                                  transition={{ duration: 0.5 }}
                                  className="w-full rounded-full bg-gradient-to-t from-[#F97316] to-[#FDBA74]"
                                />
                              </div>
                              <span className="font-mono text-[9px] text-zinc-500">{b.f}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {currentStep.id === 'ambient-companion' && (
                    <div className="my-auto flex flex-col items-center justify-center gap-4 py-2">
                      {/* Docked Dynamic Island Pill Demo */}
                      <div className="flex items-center gap-3 rounded-b-2xl rounded-t-md border border-white/20 bg-white/[0.06] px-5 py-2.5 shadow-2xl backdrop-blur-2xl">
                        <Disc3 className="h-4 w-4 text-[#F97316] animate-spin-vinyl" />
                        <span className="text-xs font-medium text-white">
                          顶部磁吸灵动岛 · 跨应用实时悬浮逐字歌词
                        </span>
                      </div>

                      {/* StandBy Depth Clock Card */}
                      <div className="w-full rounded-2xl border border-white/10 bg-gradient-to-br from-orange-950/30 via-black to-zinc-950 p-5 text-center">
                        <p className="font-mono text-[10px] tracking-[0.2em] text-zinc-400">
                          12月13日 · 周日
                        </p>
                        <div
                          className="mt-1 text-5xl sm:text-6xl font-extrabold tracking-tighter"
                          style={{
                            color: 'transparent',
                            WebkitTextStroke: '1.6px rgba(253,186,116,0.85)'
                          }}
                        >
                          22:08
                        </div>
                        <p className="mt-2 text-xs text-zinc-300">
                          “在唱针抵达尾声前，再多停留片刻”
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Bottom Verified Highlights */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-white/[0.07]">
                    {currentStep.metrics.map((m) => (
                      <div key={m} className="flex items-center gap-2 text-xs text-zinc-300">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#F97316] flex-shrink-0" />
                        <span className="truncate">{m}</span>
                      </div>
                    ))}
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
