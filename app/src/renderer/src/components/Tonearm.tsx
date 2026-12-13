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
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(14, 18, 24, 0.84)',
            border: '1px solid rgba(255,255,255,0.18)',
            backdropFilter: 'blur(12px)',
            fontSize: 13,
            fontVariantNumeric: 'tabular-nums',
            color: '#fff',
            whiteSpace: 'nowrap',
            boxShadow: '0 8px 20px rgba(0,0,0,0.35)'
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
            <radialGradient id="plinthMetal" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#77808d" />
              <stop offset="52%" stopColor="#2c323b" />
              <stop offset="100%" stopColor="#12151a" />
            </radialGradient>
            <linearGradient id="bezelRing" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.45)" />
              <stop offset="50%" stopColor="rgba(140,150,164,0.22)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0.65)" />
            </linearGradient>
          </defs>
          {/* Base mounting plate shadow + brushed aluminum housing */}
          <circle
            cx="50"
            cy="50"
            r="46"
            fill="url(#plinthMetal)"
            stroke="url(#bezelRing)"
            strokeWidth="2.2"
            style={{ filter: 'drop-shadow(0 10px 18px rgba(0,0,0,0.52))' }}
          />
          <circle
            cx="50"
            cy="50"
            r="36"
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="1"
          />
          {/* Machined mounting screws */}
          <circle cx="24" cy="24" r="2.2" fill="#9da6b3" opacity="0.65" />
          <circle cx="76" cy="24" r="2.2" fill="#9da6b3" opacity="0.65" />
          <circle cx="24" cy="76" r="2.2" fill="#9da6b3" opacity="0.65" />
          <circle cx="76" cy="76" r="2.2" fill="#9da6b3" opacity="0.65" />

          {/* Precision Anti-Skate Calibration Dial */}
          <g transform="translate(86, 62)">
            <circle
              cx="0"
              cy="0"
              r="11"
              fill="#1c2128"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1.2"
            />
            <circle cx="0" cy="0" r="7.2" fill="#2c333e" stroke="rgba(255,255,255,0.2)" strokeWidth="0.7" />
            <line x1="0" y1="-6.5" x2="0" y2="-2" stroke="#f0c36d" strokeWidth="1.5" strokeLinecap="round" />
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
              <stop offset="0%" stopColor="#5c636e" />
              <stop offset="28%" stopColor="#eef2f7" />
              <stop offset="56%" stopColor="#b4bcc7" />
              <stop offset="84%" stopColor="#69717d" />
              <stop offset="100%" stopColor="#3c424b" />
            </linearGradient>
            <linearGradient id="counterWeightGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#1c2026" />
              <stop offset="32%" stopColor="#4c535f" />
              <stop offset="68%" stopColor="#262b33" />
              <stop offset="100%" stopColor="#101318" />
            </linearGradient>
            <linearGradient id="headshellBody" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#3e4550" />
              <stop offset="48%" stopColor="#1b1f26" />
              <stop offset="100%" stopColor="#0d1014" />
            </linearGradient>
            <radialGradient id="gimbalInner" cx="35%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#89929f" />
              <stop offset="50%" stopColor="#2c323b" />
              <stop offset="100%" stopColor="#12151a" />
            </radialGradient>
            <linearGradient id="goldPin" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#c49a45" />
              <stop offset="50%" stopColor="#f6dd94" />
              <stop offset="100%" stopColor="#9c752b" />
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
            x1="21.5"
            y1="38"
            x2="22.4"
            y2="254"
            stroke="rgba(255,255,255,0.55)"
            strokeWidth="0.9"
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
              stroke="rgba(0,0,0,0.4)"
              strokeWidth="0.8"
            />
            <line x1="-6" y1="0" x2="6" y2="0" stroke="rgba(0,0,0,0.35)" strokeWidth="0.8" />
            {/* Gold-plated tonearm contact ring */}
            <rect x="-5" y="6" width="10" height="3.2" fill="url(#goldPin)" />

            {/* Chamfered Anodized Aluminum Headshell */}
            <path
              d="M -11 9 L 11 9 L 12.5 52 Q 12.5 57 7.5 57 L -7.5 57 Q -12.5 57 -12.5 52 Z"
              fill="url(#headshellBody)"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="0.95"
            />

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
