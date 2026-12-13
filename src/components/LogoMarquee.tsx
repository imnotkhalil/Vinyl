import React, { useEffect, useRef } from 'react'

interface MarqueeItem {
  id: string
  name: string
  tag: string
  svg: React.ReactNode
}

/**
 * 8 High-craft Geometric Vector SVGs combining Lossless Audio Standards
 * & Minimalist Music / Industrial Design Studios (as chosen in interview!)
 */
const MARQUEE_ITEMS: MarqueeItem[] = [
  {
    id: 'flac-lossless',
    name: 'FLAC LOSSLESS',
    tag: '24-BIT / 192KHZ',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <rect x="3" y="6" width="3" height="16" rx="1.5" fill="currentColor" />
        <rect x="8.5" y="3" width="3" height="22" rx="1.5" fill="#F97316" />
        <rect x="14" y="8" width="3" height="12" rx="1.5" fill="currentColor" />
        <rect x="19.5" y="5" width="3" height="18" rx="1.5" fill="currentColor" opacity="0.7" />
      </svg>
    )
  },
  {
    id: 'aura-acoustics',
    name: 'AURA LABS',
    tag: 'DESIGN STUDIO',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <circle cx="14" cy="14" r="10" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="14" cy="14" r="4.5" stroke="#F97316" strokeWidth="1.8" />
      </svg>
    )
  },
  {
    id: 'hires-master',
    name: 'HI-RES MASTER',
    tag: 'BIT-PERFECT STREAM',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <polygon
          points="14,3 25,14 14,25 3,14"
          stroke="currentColor"
          strokeWidth="1.7"
          fill="none"
        />
        <circle cx="14" cy="14" r="3.2" fill="#F97316" />
      </svg>
    )
  },
  {
    id: 'monolith-sound',
    name: 'MONOLITH',
    tag: 'ANALOG COLLECTIVE',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <path d="M5 23L11 5H17L23 23" stroke="currentColor" strokeWidth="1.8" />
        <line x1="8" y1="16" x2="20" y2="16" stroke="#F97316" strokeWidth="1.8" />
      </svg>
    )
  },
  {
    id: 'webgl-optics',
    name: 'WEBGL OPTICS',
    tag: 'LIQUID SHADER',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <circle cx="11" cy="14" r="7" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="17" cy="14" r="7" stroke="#F97316" strokeWidth="1.6" />
      </svg>
    )
  },
  {
    id: 'kinetic-press',
    name: 'KINETIC WAX',
    tag: 'VINYL PRESSING',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <circle cx="14" cy="14" r="10.5" stroke="currentColor" strokeWidth="1.6" strokeDasharray="4 3" />
        <circle cx="14" cy="14" r="5" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="14" cy="14" r="1.8" fill="#F97316" />
      </svg>
    )
  },
  {
    id: 'mastering-dsp',
    name: '10-BAND DSP',
    tag: 'WEBAUDIO ENGINE',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <path
          d="M3 16C6.5 16 7.5 7 11 7C14.5 7 15.5 21 19 21C22.5 21 23 13 25.5 13"
          stroke="#F97316"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    )
  },
  {
    id: 'velvet-room',
    name: 'VELVET ROOM',
    tag: 'LISTENING BAR',
    svg: (
      <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
        <rect x="4" y="4" width="20" height="20" rx="5" stroke="currentColor" strokeWidth="1.6" />
        <path d="M9 10L14 19L19 10" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
]

export const LogoMarquee: React.FC = () => {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const speedRef = useRef({ current: 1, target: 1, offset: 0 })

  // Smooth RAF-driven marquee with velvety deceleration on mouse hover (1.0x -> 0.25x speed)
  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000)
      lastTs = now
      const s = speedRef.current
      s.current += (s.target - s.current) * Math.min(1, dt * 5.5)

      const el = trackRef.current
      if (el) {
        const halfWidth = el.scrollWidth / 2
        if (halfWidth > 0) {
          s.offset = (s.offset + dt * 44 * s.current) % halfWidth
          el.style.transform = `translate3d(${-s.offset.toFixed(2)}px, 0, 0)`
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [])

  const doubled = [...MARQUEE_ITEMS, ...MARQUEE_ITEMS]

  return (
    <section className="relative py-12 border-y border-white/[0.06] bg-white/[0.01]">
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <p className="mb-7 text-center font-mono text-[11px] uppercase tracking-[0.22em] text-zinc-500">
          ENGINEERED FOR AUDIOPHILE STANDARDS & CRAFTED WITH STUDIO PRECISION
        </p>

        <div
          onMouseEnter={() => {
            speedRef.current.target = 0.22
          }}
          onMouseLeave={() => {
            speedRef.current.target = 1
          }}
          className="relative overflow-hidden"
          style={{
            maskImage:
              'linear-gradient(to right, transparent 0%, black 12%, black 88%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to right, transparent 0%, black 12%, black 88%, transparent 100%)'
          }}
        >
          <div ref={trackRef} className="flex w-max items-center gap-6 will-change-transform">
            {doubled.map((item, idx) => (
              <div
                key={`${item.id}-${idx}`}
                className="group flex items-center gap-3.5 rounded-2xl border border-white/[0.07] bg-white/[0.025] px-5 py-3 text-zinc-300 transition-colors duration-300 hover:border-white/[0.18] hover:bg-white/[0.05] hover:text-white"
              >
                <span className="text-zinc-300 transition-transform duration-300 group-hover:scale-110">
                  {item.svg}
                </span>
                <div>
                  <div className="text-xs font-semibold tracking-wider text-zinc-200">
                    {item.name}
                  </div>
                  <div className="font-mono text-[9.5px] tracking-widest text-zinc-500">
                    {item.tag}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
