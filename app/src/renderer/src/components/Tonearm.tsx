import React, { useRef, useState } from 'react'
import { formatDuration } from '../utils/formatTime'

interface TonearmProps {
  isPlaying: boolean
  currentTime: number
  duration: number
  onTogglePlay: () => void
  onSeek: (timeSec: number) => void
}

const REST_ANGLE = -22 // parked off the vinyl
const OUTER_GROOVE_ANGLE = 4 // progress = 0
const INNER_GROOVE_ANGLE = 25.5 // progress = 1

export const Tonearm: React.FC<TonearmProps> = ({
  isPlaying,
  currentTime,
  duration,
  onTogglePlay,
  onSeek
}) => {
  const pivotRef = useRef<HTMLDivElement | null>(null)
  const [dragging, setDragging] = useState(false)
  const [dragProgress, setDragProgress] = useState<number | null>(null)
  const pointerStartRef = useRef<{ x: number; y: number; moved: boolean }>({
    x: 0,
    y: 0,
    moved: false
  })

  const ratio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0
  const activeRatio = dragProgress ?? ratio

  const angle = dragging
    ? OUTER_GROOVE_ANGLE + activeRatio * (INNER_GROOVE_ANGLE - OUTER_GROOVE_ANGLE)
    : isPlaying
      ? OUTER_GROOVE_ANGLE + ratio * (INNER_GROOVE_ANGLE - OUTER_GROOVE_ANGLE)
      : REST_ANGLE

  const computeProgressFromPointer = (clientX: number, clientY: number): number => {
    const pivotEl = pivotRef.current
    if (!pivotEl) return ratio
    const rect = pivotEl.getBoundingClientRect()
    const px = rect.left + rect.width * 0.5
    const py = rect.top + rect.height * 0.5
    const dx = clientX - px
    const dy = Math.max(20, clientY - py)
    const degFromDown = (Math.atan2(-dx, dy) * 180) / Math.PI
    const normalized = (degFromDown - OUTER_GROOVE_ANGLE) / (INNER_GROOVE_ANGLE - OUTER_GROOVE_ANGLE)
    return Math.max(0, Math.min(1, normalized))
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    pointerStartRef.current = { x: e.clientX, y: e.clientY, moved: false }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const dist = Math.hypot(
      e.clientX - pointerStartRef.current.x,
      e.clientY - pointerStartRef.current.y
    )
    if (dist > 6) {
      pointerStartRef.current.moved = true
      setDragging(true)
      setDragProgress(computeProgressFromPointer(e.clientX, e.clientY))
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (pointerStartRef.current.moved && dragProgress !== null && duration > 0) {
      onSeek(dragProgress * duration)
    } else {
      onTogglePlay()
    }
    setDragging(false)
    setDragProgress(null)
  }

  return (
    <div
      style={{
        position: 'absolute',
        right: '-8.5%',
        top: '-2%',
        width: '27%',
        height: '92%',
        zIndex: 25,
        pointerEvents: 'none'
      }}
    >
      {/* Floating Seek Tooltip while dragging tonearm */}
      {dragging && dragProgress !== null && duration > 0 && (
        <div
          style={{
            position: 'absolute',
            right: '70%',
            top: '56%',
            padding: '5px 13px',
            borderRadius: 999,
            background: 'rgba(14, 18, 26, 0.86)',
            border: '1px solid rgba(255,255,255,0.24)',
            backdropFilter: 'blur(18px) saturate(180%)',
            WebkitBackdropFilter: 'blur(18px) saturate(180%)',
            fontSize: 12.5,
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
            fontFeatureSettings: "'tnum' 1, 'cv02', 'cv03', 'cv04', 'cv11'",
            color: '#f8fafc',
            whiteSpace: 'nowrap',
            boxShadow:
              '0 10px 26px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.34)'
          }}
        >
          {formatDuration(dragProgress * duration)} / {formatDuration(duration)}
        </div>
      )}

      {/* Stationary Machined Base Collar & Anti-Skate Dial (doesn't rotate with the arm) */}
      <div
        style={{
          position: 'absolute',
          top: '3.6%',
          right: '14.5%',
          width: '60%',
          aspectRatio: '1 / 1',
          pointerEvents: 'none'
        }}
      >
        <svg viewBox="0 0 100 100" width="100%" height="100%" style={{ overflow: 'visible' }}>
          <defs>
            <radialGradient id="plinthMetal" cx="34%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#94a3b8" />
              <stop offset="46%" stopColor="#333c48" />
              <stop offset="86%" stopColor="#161a22" />
              <stop offset="100%" stopColor="#0d1016" />
            </radialGradient>
            <linearGradient id="bezelRing" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(248,250,252,0.72)" />
              <stop offset="45%" stopColor="rgba(148,163,184,0.28)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0.72)" />
            </linearGradient>
          </defs>
          {/* Base mounting plate shadow + brushed titanium housing */}
          <circle
            cx="50"
            cy="50"
            r="46"
            fill="url(#plinthMetal)"
            stroke="url(#bezelRing)"
            strokeWidth="2.2"
            style={{ filter: 'drop-shadow(0 12px 22px rgba(0,0,0,0.56))' }}
          />
          <circle
            cx="50"
            cy="50"
            r="36"
            fill="none"
            stroke="rgba(241,245,249,0.2)"
            strokeWidth="1"
          />
          <circle
            cx="50"
            cy="50"
            r="42.5"
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="0.7"
          />
          {/* Machined mounting screws */}
          <circle cx="24" cy="24" r="2.2" fill="#cbd5e1" opacity="0.74" />
          <circle cx="76" cy="24" r="2.2" fill="#cbd5e1" opacity="0.74" />
          <circle cx="24" cy="76" r="2.2" fill="#cbd5e1" opacity="0.74" />
          <circle cx="76" cy="76" r="2.2" fill="#cbd5e1" opacity="0.74" />

          {/* Precision Anti-Skate Calibration Dial */}
          <g transform="translate(86, 62)">
            <circle
              cx="0"
              cy="0"
              r="11"
              fill="#191e27"
              stroke="rgba(241,245,249,0.34)"
              strokeWidth="1.2"
            />
            <circle cx="0" cy="0" r="7.2" fill="#2c3543" stroke="rgba(255,255,255,0.22)" strokeWidth="0.7" />
            <line x1="0" y1="-6.5" x2="0" y2="-2" stroke="#e2e8f0" strokeWidth="1.5" strokeLinecap="round" />
          </g>
        </svg>
      </div>

      {/* Rotating Gimbal Yoke + Counterweight + Tapered Titanium Wand + Audiophile Headshell */}
      <div
        ref={pivotRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        title="点击抬针暂停 / 落针播放；按住拖动唱臂调节播放进度"
        style={{
          position: 'absolute',
          top: '7.2%',
          right: '23%',
          width: '43%',
          aspectRatio: '1 / 1',
          pointerEvents: 'auto',
          cursor: dragging ? 'grabbing' : 'grab',
          transformOrigin: '50% 50%',
          transform: `rotate(${angle.toFixed(2)}deg)`,
          transition: dragging ? 'none' : 'transform 0.65s cubic-bezier(0.22, 1, 0.36, 1)'
        }}
      >
        <svg
          viewBox="-40 -50 130 390"
          style={{
            position: 'absolute',
            left: '-83.3%',
            top: '-104.1%',
            width: '270.8%',
            height: '812.5%',
            overflow: 'visible',
            filter: 'drop-shadow(12px 18px 16px rgba(0,0,0,0.48))'
          }}
        >
          <defs>
            <linearGradient id="armTitanium" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#4c5563" />
              <stop offset="26%" stopColor="#f8fafc" />
              <stop offset="52%" stopColor="#cbd5e1" />
              <stop offset="80%" stopColor="#707b8c" />
              <stop offset="100%" stopColor="#323944" />
            </linearGradient>
            <linearGradient id="counterWeightGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#171b22" />
              <stop offset="32%" stopColor="#525c6b" />
              <stop offset="68%" stopColor="#262d37" />
              <stop offset="100%" stopColor="#0f1218" />
            </linearGradient>
            <linearGradient id="headshellBody" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#475161" />
              <stop offset="46%" stopColor="#1c212a" />
              <stop offset="100%" stopColor="#0b0e14" />
            </linearGradient>
            <radialGradient id="gimbalInner" cx="35%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#9aa5b5" />
              <stop offset="50%" stopColor="#2f3642" />
              <stop offset="100%" stopColor="#11141b" />
            </radialGradient>
            <linearGradient id="platinumPin" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#94a3b8" />
              <stop offset="48%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#64748b" />
            </linearGradient>
          </defs>

          {/* Rear Stub Shaft */}
          <rect x="21" y="-36" width="6" height="44" rx="2" fill="url(#armTitanium)" />

          {/* Knurled Weighted Counterweight with Tracking-Force Scale Ring */}
          <rect
            x="9.5"
            y="-32"
            width="29"
            height="34"
            rx="5"
            fill="url(#counterWeightGrad)"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="0.9"
          />
          {/* Knurling micro-grooves */}
          <line x1="11" y1="-25" x2="37" y2="-25" stroke="rgba(255,255,255,0.16)" strokeWidth="0.8" />
          <line x1="11" y1="-21" x2="37" y2="-21" stroke="rgba(0,0,0,0.35)" strokeWidth="0.8" />
          {/* Silver calibrated force ring */}
          <rect x="10.5" y="-12" width="27" height="7" rx="1.5" fill="url(#armTitanium)" />
          <line x1="16" y1="-11" x2="16" y2="-6" stroke="#1b1f26" strokeWidth="1" />
          <line x1="24" y1="-11" x2="24" y2="-6" stroke="#c43b3b" strokeWidth="1.2" />
          <line x1="32" y1="-11" x2="32" y2="-6" stroke="#1b1f26" strokeWidth="1" />

          {/* Gimbal Pivot Yoke Assembly */}
          <circle
            cx="24"
            cy="24"
            r="22"
            fill="url(#gimbalInner)"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1.2"
          />
          <rect
            x="10"
            y="14"
            width="28"
            height="20"
            rx="5"
            fill="url(#counterWeightGrad)"
            stroke="rgba(255,255,255,0.2)"
            strokeWidth="0.9"
          />
          {/* Top precision bearing cap */}
          <circle
            cx="24"
            cy="24"
            r="8.5"
            fill="url(#armTitanium)"
            stroke="rgba(0,0,0,0.45)"
            strokeWidth="1"
          />
          <circle cx="24" cy="24" r="3" fill="#1b2026" />

          {/* Tapered Brushed Titanium Tonearm Wand */}
          <path
            d="M 19.8 34 L 28.2 34 L 26.8 258 L 21.2 258 Z"
            fill="url(#armTitanium)"
          />
            {/* Subtle specular wire highlight along left edge of wand */}
          <line
            x1="21.4"
            y1="38"
            x2="22.3"
            y2="254"
            stroke="rgba(255,255,255,0.72)"
            strokeWidth="1.05"
          />
          <line
            x1="26.5"
            y1="38"
            x2="25.6"
            y2="254"
            stroke="rgba(15,23,42,0.42)"
            strokeWidth="0.7"
          />

          {/* Angled Audiophile Headshell & Cartridge */}
          <g transform="translate(24, 258) rotate(19)">
            {/* Knurled Bayonet Locking Collar */}
            <rect
              x="-6.5"
              y="-5"
              width="13"
              height="11"
              rx="2"
              fill="url(#armTitanium)"
              stroke="rgba(0,0,0,0.42)"
              strokeWidth="0.8"
            />
            <line x1="-6" y1="0" x2="6" y2="0" stroke="rgba(0,0,0,0.35)" strokeWidth="0.8" />
            {/* Brushed platinum tonearm contact ring */}
            <rect x="-5" y="6" width="10" height="3.2" fill="url(#platinumPin)" />

            {/* Chamfered Anodized Aluminum Headshell */}
            <path
              d="M -11 9 L 11 9 L 12.5 52 Q 12.5 57 7.5 57 L -7.5 57 Q -12.5 57 -12.5 52 Z"
              fill="url(#headshellBody)"
              stroke="rgba(241,245,249,0.34)"
              strokeWidth="0.95"
            />
            {/* Optical bevel top highlight on headshell */}
            <line x1="-9.5" y1="11.2" x2="9.5" y2="11.2" stroke="rgba(255,255,255,0.28)" strokeWidth="0.8" strokeLinecap="round" />

            {/* Precision Weight-Reduction Ventilation Slots */}
            <rect x="-7.5" y="16" width="5" height="16" rx="2.5" fill="#090b0f" stroke="rgba(255,255,255,0.12)" strokeWidth="0.6" />
            <rect x="2.5" y="16" width="5" height="16" rx="2.5" fill="#090b0f" stroke="rgba(255,255,255,0.12)" strokeWidth="0.6" />

            {/* Cartridge Mounting Screws */}
            <circle cx="-5.5" cy="39" r="2.2" fill="url(#armTitanium)" />
            <circle cx="5.5" cy="39" r="2.2" fill="url(#armTitanium)" />

            {/* Sculpted Curved Finger-Lift Lever */}
            <path
              d="M 11 22 Q 25 23 23 36"
              fill="none"
              stroke="url(#armTitanium)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />

            {/* Cartridge Nose & Ruby-Tipped Stylus Cantilever */}
            <rect x="-6.5" y="45" width="13" height="9" rx="2" fill="#232933" stroke="rgba(255,255,255,0.16)" strokeWidth="0.7" />
            <line x1="0" y1="54" x2="0" y2="61" stroke="#d8e0ea" strokeWidth="1.4" strokeLinecap="round" />
            <circle cx="0" cy="61.5" r="2" fill="#f472b6" opacity="0.9" />
          </g>
        </svg>
      </div>
    </div>
  )
}
