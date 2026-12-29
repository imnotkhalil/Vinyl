import React, { useEffect, useMemo, useRef } from 'react'
import type { PaletteTheme, Track, VinylMaterial } from '../../../shared/types'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'
import { CoverArt } from './CoverArt'

interface VinylDiscProps {
  track: Track | null
  isPlaying: boolean
  material: VinylMaterial
  palette: PaletteTheme
  onClickDisc?: () => void
  compact?: boolean
  /** Optional HD album cover replacing the dark center record label (used by desktop MiniWidget) */
  centerCoverUrl?: string | null
  /** Disable outer rectangular box-shadow when wrapped in a transparent drop-shadow shell */
  frameless?: boolean
  /** Current LP side ('A' or 'B') printed on the center label */
  sideLabel?: 'A' | 'B'
  /** Triggers 3D Y-axis 180-degree vinyl flip animation */
  isFlipping?: boolean
}

interface GrooveSpec {
  r: number
  isTrackBreak: boolean
  opacity: number
}

// Precompute authentic LP track-band micro-grooves + shiny track breaks + dead-wax run-out
function buildGrooveSpecs(): GrooveSpec[] {
  const trackBreakRadii = [171, 152, 134, 114, 96]
  const grooves: GrooveSpec[] = []
  for (let r = 84; r <= 192.5; r += 1.05) {
    const nearBreak = trackBreakRadii.some((br) => Math.abs(r - br) < 1.35)
    if (nearBreak) {
      if (trackBreakRadii.some((br) => Math.abs(r - br) < 0.55)) {
        grooves.push({ r, isTrackBreak: true, opacity: 0.9 })
      }
      continue
    }
    // Subtle organic groove modulation simulating real dynamic music waveforms cut into lacquer
    const mod = 0.45 + 0.55 * Math.abs(Math.sin(r * 1.93) * Math.cos(r * 0.47))
    grooves.push({ r, isTrackBreak: false, opacity: mod })
  }
  return grooves
}

const GROOVE_SPECS = buildGrooveSpecs()

const VinylDiscInner: React.FC<VinylDiscProps> = ({
  track,
  isPlaying,
  material,
  palette,
  onClickDisc,
  compact = false,
  centerCoverUrl = null,
  frameless = false,
  sideLabel = 'A',
  isFlipping = false
}) => {
  const rotorRef = useRef<HTMLDivElement | null>(null)
  const angleRef = useRef(0)
  const omegaRef = useRef(0) // deg/s, 33.33 RPM = 198 deg/s
  const playingRef = useRef(isPlaying)
  playingRef.current = isPlaying
  const wakeRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()
    let backgrounded = isWindowBackgrounded()

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const tick = (now: number) => {
      rafId = 0
      if (backgrounded) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const targetOmega = playingRef.current ? 105 : 0
      const response = playingRef.current ? 2.2 : 1.6
      omegaRef.current += (targetOmega - omegaRef.current) * Math.min(1, response * dt)
      if (Math.abs(omegaRef.current) < 0.08 && !playingRef.current) {
        omegaRef.current = 0
      }

      if (omegaRef.current > 0) {
        angleRef.current = (angleRef.current + omegaRef.current * dt) % 360
        if (rotorRef.current) {
          rotorRef.current.style.transform = `rotate(${angleRef.current.toFixed(2)}deg)`
        }
      }

      // Stop RAF completely once disc has coasted to rest while paused (0% idle CPU/GPU!)
      if (playingRef.current || omegaRef.current > 0) {
        rafId = requestAnimationFrame(tick)
      }
    }

    const startLoop = () => {
      if (rafId || backgrounded) return
      if (!playingRef.current && omegaRef.current <= 0) return
      lastTs = performance.now()
      rafId = requestAnimationFrame(tick)
    }

    wakeRef.current = startLoop

    const unsubVis = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stopLoop()
      else startLoop()
    })

    startLoop()
    return () => {
      wakeRef.current = null
      stopLoop()
      unsubVis()
    }
  }, [])

  useEffect(() => {
    if (isPlaying) {
      wakeRef.current?.()
    }
  }, [isPlaying])

  const isCdCrystal = material === 'frosted'
  const isClassic = material === 'classic'
  const isSplatter = material === 'splatter'
  const isPicture = material === 'picture'
  const isHolographic = material === 'holographic'
  const [mc0, mc1, mc2, mc3, mc4] = palette.meshColors

  const discSurfaceStyle: React.CSSProperties = isClassic
    ? {
        background:
          'radial-gradient(circle at 50% 50%, #101216 0%, #171b22 36%, #0d1014 58%, #181c24 80%, #0b0d11 96%, #1f242c 100%)'
      }
    : isCdCrystal
      ? {
          background:
            'radial-gradient(circle at 50% 50%, rgba(242,247,255,0.22) 0%, rgba(215,226,242,0.26) 44%, rgba(240,245,255,0.34) 76%, rgba(255,255,255,0.44) 98%)',
          backdropFilter: 'blur(12px) saturate(165%)'
        }
      : isPicture
        ? {
            background:
              'radial-gradient(circle at 50% 50%, #181c24 0%, #101319 92%, rgba(255,255,255,0.38) 100%)'
          }
        : isHolographic
          ? {
              background:
                'radial-gradient(circle at 50% 50%, #242938 0%, #171b26 42%, #293042 74%, #141821 96%, rgba(255,255,255,0.52) 100%)'
            }
          : isSplatter
            ? {
                background: `radial-gradient(circle at 50% 50%, ${mc1}e8 0%, ${mc0}dd 56%, ${mc3}e8 94%, rgba(255,255,255,0.46) 100%)`,
                backdropFilter: 'blur(8px) saturate(155%)'
              }
            : {
                background: `radial-gradient(circle at 50% 50%, ${palette.vinylTint}f2 0%, ${palette.vinylTint}cc 48%, ${palette.vinylTint}e6 78%, ${palette.vinylTint}f7 96%, rgba(255,255,255,0.45) 100%)`,
                backdropFilter: 'blur(5px)'
              }

  const splatterLayerStyle: React.CSSProperties | undefined = isSplatter
    ? {
        position: 'absolute',
        inset: 0,
        borderRadius: '50%',
        pointerEvents: 'none',
        background: [
          `radial-gradient(circle at 24% 26%, ${mc4}e6 0%, ${mc4}55 24%, transparent 50%)`,
          `radial-gradient(circle at 77% 28%, ${mc2}e0 0%, ${mc2}48 26%, transparent 52%)`,
          `radial-gradient(circle at 72% 76%, ${mc3}e0 0%, ${mc3}50 24%, transparent 48%)`,
          `radial-gradient(circle at 26% 74%, ${palette.accent}d9 0%, ${palette.accent}42 24%, transparent 48%)`,
          `radial-gradient(circle at 50% 50%, ${mc1}88 0%, transparent 44%, rgba(255,255,255,0.14) 68%, rgba(0,0,0,0.2) 100%)`,
          `conic-gradient(from 18deg, ${mc0}f0 0deg, ${mc2}eb 58deg, ${mc4}f0 116deg, ${mc1}ea 178deg, ${mc3}ed 238deg, ${palette.accent}e8 296deg, ${mc0}f0 360deg)`
        ].join(', ')
      }
    : undefined

  const grooveColor = isClassic || isCdCrystal || isPicture || isHolographic
    ? '255, 255, 255'
    : isSplatter
      ? '18, 22, 32'
      : '14, 22, 34'

  const grooveBaseAlpha = isClassic
    ? 0.085
    : isPicture
      ? 0.145
      : isHolographic
        ? 0.19
        : isCdCrystal
          ? 0.14
          : isSplatter
            ? 0.165
            : 0.14

  const strobeDots = useMemo(() => {
    const dots: Array<{ x: number; y: number }> = []
    const count = 72
    for (let i = 0; i < count; i++) {
      const rad = (i / count) * Math.PI * 2
      dots.push({
        x: 200 + Math.cos(rad) * 197.8,
        y: 200 + Math.sin(rad) * 197.8
      })
    }
    return dots
  }, [])

  return (
    <div
      onClick={onClickDisc}
      className={isFlipping ? 'vinyl-disc-flipping' : undefined}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        borderRadius: '50%',
        cursor: onClickDisc ? 'pointer' : 'default',
        padding: compact ? 2 : 5,
        // Machined CNC aluminum turntable platter collar underneath the record
        background:
          'linear-gradient(135deg, rgba(226,232,240,0.46) 0%, rgba(92,102,116,0.52) 48%, rgba(26,30,36,0.78) 100%)',
        boxShadow: frameless
          ? 'inset 0 1px 2px rgba(255,255,255,0.55)'
          : '0 32px 72px rgba(0,0,0,0.54), 0 8px 22px rgba(0,0,0,0.34), inset 0 1px 2px rgba(255,255,255,0.55)'
      }}
    >
      {/* Inner Record Disc */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          borderRadius: '50%',
          overflow: 'hidden',
          ...discSurfaceStyle
        }}
      >
        {/* Rotating Platter Layer: Multicolor Marble Wax + Strobe Rim + Micro-Grooves + Pressed Paper Label */}
        <div
          ref={rotorRef}
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            willChange: 'transform'
          }}
        >
          {isPicture && track?.coverUrl && (
            <div
              style={{
                position: 'absolute',
                inset: '2.2%',
                borderRadius: '50%',
                overflow: 'hidden',
                pointerEvents: 'none',
                boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.22)'
              }}
            >
              <CoverArt src={track.coverUrl} alt={track.title} highRes eager />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: '50%',
                  background:
                    'radial-gradient(circle at 50% 50%, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.04) 68%, rgba(0,0,0,0.34) 100%)'
                }}
              />
            </div>
          )}
          {isHolographic && (
            <>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: '50%',
                  pointerEvents: 'none',
                  background:
                    'conic-gradient(from 0deg, rgba(255,112,184,0.42) 0deg, rgba(255,214,102,0.4) 55deg, rgba(94,255,204,0.44) 115deg, rgba(96,178,255,0.48) 178deg, rgba(186,120,255,0.46) 242deg, rgba(255,122,162,0.44) 305deg, rgba(255,112,184,0.42) 360deg)',
                  mixBlendMode: 'screen'
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: '50%',
                  pointerEvents: 'none',
                  background:
                    'repeating-radial-gradient(circle at 50% 50%, rgba(255,255,255,0.16) 0px, rgba(120,220,255,0.06) 2px, rgba(255,130,220,0.08) 4px, transparent 6px)',
                  mixBlendMode: 'overlay'
                }}
              />
            </>
          )}
          {isSplatter && (
            <>
              <div style={splatterLayerStyle} />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: '50%',
                  pointerEvents: 'none',
                  background: `conic-gradient(from -45deg, transparent 0deg, ${mc4}44 38deg, transparent 84deg, ${mc2}40 148deg, transparent 198deg, ${palette.vinylTint}4a 262deg, transparent 322deg, transparent 360deg)`,
                  mixBlendMode: 'overlay'
                }}
              />
            </>
          )}
          <svg
            viewBox="0 0 400 400"
            width="100%"
            height="100%"
            style={{ position: 'relative', display: 'block' }}
          >
            <defs>
              <radialGradient id="labelPaperGrad" cx="38%" cy="32%" r="72%">
                <stop offset="0%" stopColor={palette.vinylLabelBg} stopOpacity="1" />
                <stop offset="72%" stopColor={palette.vinylLabelBg} stopOpacity="0.94" />
                <stop offset="100%" stopColor="#0f141c" stopOpacity="0.45" />
              </radialGradient>
              <radialGradient id="cdClampRing" cx="50%" cy="50%" r="50%">
                <stop offset="68%" stopColor="rgba(255,255,255,0.38)" />
                <stop offset="86%" stopColor="rgba(255,255,255,0.12)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0.48)" />
              </radialGradient>
            </defs>

            {/* Precision Platter Outer Strobe Dots (classic Technics/Hi-Fi signature) */}
            {!compact &&
              strobeDots.map((d, idx) => (
                <circle
                  key={idx}
                  cx={d.x}
                  cy={d.y}
                  r={idx % 2 === 0 ? 0.9 : 0.55}
                  fill="rgba(255,255,255,0.28)"
                />
              ))}

            {/* Outer Lead-In Beveled Lip */}
            <circle
              cx="200"
              cy="200"
              r="194.2"
              fill="none"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.2"
            />

            {/* High-Density LP Micro-Grooves & Glossy Track-Break Bands */}
            {GROOVE_SPECS.map((g, idx) => (
              <circle
                key={idx}
                cx="200"
                cy="200"
                r={g.r}
                fill="none"
                stroke={
                  g.isTrackBreak
                    ? 'rgba(255,255,255,0.22)'
                    : `rgba(${grooveColor}, ${(grooveBaseAlpha * g.opacity).toFixed(3)})`
                }
                strokeWidth={g.isTrackBreak ? 1.15 : 0.58}
              />
            ))}

            {/* Glossy Dead-Wax Run-Out Area with Etched Matrix Engraving Ring */}
            <circle
              cx="200"
              cy="200"
              r="79.5"
              fill="none"
              stroke="rgba(255,255,255,0.16)"
              strokeWidth="0.8"
            />
            <circle
              cx="200"
              cy="200"
              r="74.2"
              fill="none"
              stroke="rgba(255,255,255,0.24)"
              strokeWidth="0.6"
              strokeDasharray="18 6 4 6"
            />

            {/* CD Polycarbonate Inner Clamping Hub (only in Crystal CD mode) */}
            {isCdCrystal && (
              <>
                <circle
                  cx="200"
                  cy="200"
                  r="82"
                  fill="none"
                  stroke="rgba(255,255,255,0.44)"
                  strokeWidth="1.4"
                />
                <circle cx="200" cy="200" r="76" fill="url(#cdClampRing)" opacity="0.55" />
                <circle
                  cx="200"
                  cy="200"
                  r="70.5"
                  fill="none"
                  stroke="rgba(255,255,255,0.52)"
                  strokeWidth="0.9"
                  strokeDasharray="5 3"
                />
              </>
            )}

            {/* Printed Paper Center Label with Embossed Pressing Ring (omitted on full-bleed Picture Disc!) */}
            {!isPicture ? (
              <>
                <circle cx="200" cy="200" r="67" fill={palette.vinylLabelBg} />
                <circle cx="200" cy="200" r="67" fill="url(#labelPaperGrad)" opacity="0.55" />
                <circle
                  cx="200"
                  cy="200"
                  r="63.5"
                  fill="none"
                  stroke="rgba(255,255,255,0.34)"
                  strokeWidth="0.85"
                />
              </>
            ) : (
              <circle
                cx="200"
                cy="200"
                r="66"
                fill="none"
                stroke="rgba(255,255,255,0.36)"
                strokeWidth="1"
              />
            )}
            {/* Embossed pressing ring indentation (authentic 180g vinyl detail) */}
            <circle
              cx="200"
              cy="200"
              r="34"
              fill="none"
              stroke="rgba(0,0,0,0.22)"
              strokeWidth="1.4"
            />
            <circle
              cx="200"
              cy="200"
              r="33.2"
              fill="none"
              stroke="rgba(255,255,255,0.2)"
              strokeWidth="0.6"
            />

            {!compact && !centerCoverUrl && !isPicture && (
              <>
                <text
                  x="200"
                  y="151"
                  textAnchor="middle"
                  fill="rgba(255,255,255,0.68)"
                  fontSize="6.2"
                  letterSpacing="1.6"
                >
                  {isCdCrystal ? 'COMPACT DISC · DIGITAL AUDIO' : `SIDE ${sideLabel} · 33⅓ RPM · STEREO`}
                </text>
                <line
                  x1="164"
                  y1="158"
                  x2="236"
                  y2="158"
                  stroke="rgba(255,255,255,0.24)"
                  strokeWidth="0.6"
                />
                <text
                  x="200"
                  y="181"
                  textAnchor="middle"
                  fill={palette.vinylLabelText}
                  fontSize="11.2"
                  fontWeight="600"
                >
                  {(track?.title ?? 'Vinyl').slice(0, 18)}
                </text>
                <text
                  x="200"
                  y="224"
                  textAnchor="middle"
                  fill="rgba(255,255,255,0.88)"
                  fontSize="9.2"
                  fontWeight="400"
                >
                  {(track?.artist ?? '').slice(0, 20)}
                </text>
                <line
                  x1="172"
                  y1="238"
                  x2="228"
                  y2="238"
                  stroke="rgba(255,255,255,0.2)"
                  strokeWidth="0.6"
                />
                <text
                  x="200"
                  y="249"
                  textAnchor="middle"
                  fill="rgba(255,255,255,0.56)"
                  fontSize="5.8"
                  letterSpacing="1.4"
                >
                  {isCdCrystal ? 'MASTERING EDITION · PCM' : '180G AUDIOPHILE PRESSING'}
                </text>
              </>
            )}
          </svg>

          {/* Optional HD Album Cover seamlessly replacing the dark center label */}
          {centerCoverUrl && (
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: '34%',
                height: '34%',
                transform: 'translate(-50%, -50%)',
                borderRadius: '50%',
                overflow: 'hidden',
                pointerEvents: 'none',
                boxShadow:
                  'inset 0 0 0 1px rgba(255,255,255,0.22), inset 0 0 12px rgba(0,0,0,0.28)'
              }}
            >
              <CoverArt src={centerCoverUrl} alt={track?.title ?? 'Album'} highRes eager />
              {/* Subtle vinyl pressing ring indentation blended onto the cover label */}
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: '50.5%',
                  height: '50.5%',
                  transform: 'translate(-50%, -50%)',
                  borderRadius: '50%',
                  border: '1px solid rgba(0,0,0,0.24)',
                  boxShadow: 'inset 0 0 0 0.6px rgba(255,255,255,0.2)',
                  pointerEvents: 'none'
                }}
              />
            </div>
          )}
        </div>

        {/* Stationary Layer 1: Broad Studio Key-Light Anisotropic Hourglass Sheen */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            pointerEvents: 'none',
            background: isClassic
              ? 'conic-gradient(from -34deg, transparent 0deg, rgba(255,255,255,0.06) 10deg, rgba(255,255,255,0.28) 26deg, rgba(255,255,255,0.07) 42deg, transparent 60deg, transparent 148deg, rgba(255,255,255,0.05) 162deg, rgba(255,255,255,0.22) 198deg, rgba(255,255,255,0.05) 216deg, transparent 236deg, transparent 360deg)'
              : isHolographic
                ? 'conic-gradient(from -28deg, transparent 0deg, rgba(92,236,255,0.48) 16deg, rgba(255,255,255,0.72) 28deg, rgba(255,112,216,0.46) 44deg, rgba(255,232,110,0.38) 58deg, transparent 78deg, transparent 148deg, rgba(110,255,196,0.44) 172deg, rgba(255,255,255,0.68) 194deg, rgba(162,130,255,0.48) 214deg, transparent 240deg, transparent 360deg)'
                : isCdCrystal
                  ? 'conic-gradient(from -24deg, transparent 0deg, rgba(120,220,255,0.34) 16deg, rgba(255,255,255,0.58) 30deg, rgba(255,140,220,0.3) 44deg, rgba(255,235,140,0.24) 56deg, transparent 74deg, transparent 152deg, rgba(130,255,210,0.28) 174deg, rgba(255,255,255,0.5) 196deg, rgba(165,160,255,0.32) 214deg, transparent 238deg, transparent 360deg)'
                  : 'conic-gradient(from -30deg, transparent 0deg, rgba(255,255,255,0.12) 12deg, rgba(255,255,255,0.46) 27deg, rgba(255,255,255,0.1) 46deg, transparent 66deg, transparent 150deg, rgba(255,255,255,0.08) 166deg, rgba(255,255,255,0.36) 198deg, rgba(255,255,255,0.08) 218deg, transparent 242deg, transparent 360deg)',
            mixBlendMode: 'screen'
          }}
        />

        {/* Dynamic Dual-Angle Breathing Groove Shimmer (subtly glides while spinning) */}
        <div
          className={`vinyl-dynamic-sheen ${isPlaying ? 'is-playing' : ''}`}
          aria-hidden="true"
        />

        {/* Stationary Layer 2: Razor-Sharp Grazing Specular Glint + Micro Diffraction */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            pointerEvents: 'none',
            background: isCdCrystal
              ? 'conic-gradient(from 42deg, transparent 0deg, rgba(255,210,130,0.22) 10deg, rgba(130,225,255,0.26) 22deg, transparent 36deg, transparent 222deg, rgba(255,140,210,0.22) 236deg, rgba(150,255,220,0.22) 248deg, transparent 262deg, transparent 360deg)'
              : 'conic-gradient(from -22deg, transparent 0deg, rgba(200,230,255,0.18) 20deg, rgba(255,255,255,0.32) 23deg, rgba(255,215,235,0.12) 27deg, transparent 34deg, transparent 194deg, rgba(255,255,255,0.22) 201deg, transparent 210deg, transparent 360deg)',
            mixBlendMode: 'screen'
          }}
        />

        {/* Subtle Inner Depth Vignette & Bevel Edge Highlight */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            pointerEvents: 'none',
            boxShadow:
              'inset 0 2px 6px rgba(255,255,255,0.44), inset 0 -5px 14px rgba(0,0,0,0.34), inset 0 0 24px rgba(0,0,0,0.16)'
          }}
        />

        {/* CNC-Machined Brushed Steel Center Spindle */}
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: compact ? 12 : 18,
            height: compact ? 12 : 18,
            transform: 'translate(-50%, -50%)',
            borderRadius: '50%',
            background: 'radial-gradient(circle at 50% 50%, #161a20 0%, #242a33 65%, rgba(255,255,255,0.3) 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 2px 6px rgba(0,0,0,0.6), inset 0 1px 1px rgba(255,255,255,0.35)',
            pointerEvents: 'none'
          }}
        >
          <div
            style={{
              width: compact ? 7 : 10,
              height: compact ? 7 : 10,
              borderRadius: '50%',
              background: 'radial-gradient(circle at 32% 30%, #ffffff 0%, #c8d1dc 38%, #67707d 74%, #252b33 100%)',
              boxShadow: '0 1px 3px rgba(0,0,0,0.65)'
            }}
          />
        </div>
      </div>
    </div>
  )
}

export const VinylDisc = React.memo(
  VinylDiscInner,
  (prev, next) =>
    prev.track?.id === next.track?.id &&
    prev.track?.title === next.track?.title &&
    prev.track?.artist === next.track?.artist &&
    prev.track?.coverUrl === next.track?.coverUrl &&
    prev.isPlaying === next.isPlaying &&
    prev.material === next.material &&
    prev.palette.vinylTint === next.palette.vinylTint &&
    prev.palette.accent === next.palette.accent &&
    prev.palette.bgPrimary === next.palette.bgPrimary &&
    prev.sideLabel === next.sideLabel &&
    prev.isFlipping === next.isFlipping &&
    prev.compact === next.compact &&
    prev.centerCoverUrl === next.centerCoverUrl &&
    prev.frameless === next.frameless
)
