import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Palette, Play, Shuffle, Sparkles } from 'lucide-react'
import { DEFAULT_PALETTE, type Album, type PaletteTheme, type Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import {
  describeHueMood,
  extractAlbumChroma,
  getCachedAlbumChroma,
  sortAlbumsByChroma,
  type AlbumChroma
} from '../utils/albumChroma'
import { CoverArt } from './CoverArt'

interface ColorWheelViewProps {
  isActive: boolean
  onPaletteChange?: (palette: PaletteTheme) => void
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100
  const ln = l / 100
  const c = (1 - Math.abs(2 * ln - 1)) * sn
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = ln - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

export function buildColorWheelTheme(hue: number, mono: boolean): PaletteTheme {
  if (mono) {
    return {
      ...DEFAULT_PALETTE,
      bgPrimary: '#242933',
      bgSecondary: '#171b22',
      bgTertiary: '#0d1016',
      accent: '#cbd5e1',
      meshColors: ['#363e4d', '#1c212b', '#525d70', '#11141b', '#cbd5e1']
    }
  }
  const h1 = ((hue % 360) + 360) % 360
  const h2 = (h1 + 26) % 360
  const h3 = (h1 + 340) % 360
  const c0 = hslToHex(h1, 68, 38)
  const c1 = hslToHex(h2, 62, 26)
  const c2 = hslToHex(h3, 74, 46)
  const c3 = hslToHex(h1, 56, 15)
  const accent = hslToHex(h1, 82, 58)
  return {
    ...DEFAULT_PALETTE,
    bgPrimary: c0,
    bgSecondary: c1,
    bgTertiary: c3,
    accent,
    meshColors: [c0, c1, c2, c3, accent]
  }
}

const MOOD_PRESETS: Array<{ label: string; hue: number; mono?: boolean; swatch: string }> = [
  { label: '绯红', hue: 356, swatch: '#e5484d' },
  { label: '暖橘', hue: 26, swatch: '#f76b15' },
  { label: '琥珀', hue: 48, swatch: '#f5b82e' },
  { label: '松林', hue: 138, swatch: '#30a46c' },
  { label: '海盐', hue: 186, swatch: '#12a594' },
  { label: '深海', hue: 218, swatch: '#3b82f6' },
  { label: '午夜', hue: 262, swatch: '#7c5cff' },
  { label: '玫瑰', hue: 318, swatch: '#e54699' },
  { label: '黑白', hue: 0, mono: true, swatch: 'linear-gradient(135deg, #f8fafc 0%, #334155 100%)' }
]

interface ColorWheelAlbumGridProps {
  matchedAlbums: Array<{ album: Album; chroma: AlbumChroma }>
  allAlbumsCount: number
  analyzing: boolean
  flipRevealing: boolean
  onOpenAlbum: (album: Album) => void
  onPlayAlbum: (album: Album, e: React.MouseEvent) => void
}

const ColorWheelAlbumGrid = React.memo<ColorWheelAlbumGridProps>(
  ({ matchedAlbums, allAlbumsCount, analyzing, flipRevealing, onOpenAlbum, onPlayAlbum }) => {
    return (
      <section className="cw-grid-section">
        <div className="cw-grid-header">
          <h3>
            <Sparkles size={14} />
            <span>同色系唱片</span>
            <span className="cw-grid-count">{matchedAlbums.length}</span>
          </h3>
        </div>

        {matchedAlbums.length === 0 && analyzing ? (
          <div className="cw-skeleton-grid" aria-busy="true" aria-label="正在提取唱片封面主色调">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="cw-skeleton-card">
                <div className="cw-skeleton-cover crystal-sk" />
                <div className="crystal-sk crystal-sk-bar is-row-title" />
                <div className="crystal-sk crystal-sk-bar is-row-sub" />
              </div>
            ))}
          </div>
        ) : matchedAlbums.length === 0 ? (
          <div className="cw-empty-card">
            <div className="onboarding-icon is-compact" aria-hidden="true">
              <Palette size={22} strokeWidth={1.6} />
            </div>
            <p>
              {allAlbumsCount === 0
                ? '当前音源暂无专辑，请先登录或添加本地曲库'
                : '这个色相附近暂时没有唱片，拖动色环或点上方色块试试'}
            </p>
          </div>
        ) : (
          <div className="cw-album-grid">
            {matchedAlbums.map(({ album, chroma }, idx) => {
              const shouldFlip = flipRevealing && idx < 24
              return (
                <div
                  key={album.id}
                  className={`cw-album-card ${shouldFlip ? 'is-flip-reveal' : ''}`}
                  style={
                    shouldFlip
                      ? ({ '--cw-flip-delay': `${Math.min(idx, 12) * 20}ms` } as React.CSSProperties)
                      : undefined
                  }
                  onClick={() => onOpenAlbum(album)}
                >
                  <div className="cw-album-cover">
                    <CoverArt src={album.coverUrl} alt={album.title} thumb />
                    <button
                      type="button"
                      className="cw-album-play-fab"
                      onClick={(e) => onPlayAlbum(album, e)}
                      title={`立即播放《${album.title}》`}
                      aria-label={`播放 ${album.title}`}
                    >
                      <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                    </button>
                    <span
                      className="cw-album-color-badge"
                      style={{ background: chroma.hex }}
                      title={`封面主色 ${chroma.hex}`}
                    />
                  </div>
                  <div className="cw-album-title" title={album.title}>
                    {album.title}
                  </div>
                  <div className="cw-album-artist" title={album.artist}>
                    {album.artist}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    )
  }
)
ColorWheelAlbumGrid.displayName = 'ColorWheelAlbumGrid'

interface AuraPalette {
  primary: string
  secondary: string
  cardTint: string
}

function buildAuraPalette(hue: number, mono: boolean): AuraPalette {
  if (mono) {
    return {
      primary: 'rgba(226, 232, 240, 0.24)',
      secondary: 'rgba(148, 163, 184, 0.14)',
      cardTint: 'rgba(226, 232, 240, 0.14)'
    }
  }
  return {
    primary: `hsla(${hue}, 84%, 56%, 0.34)`,
    secondary: `hsla(${(hue + 28) % 360}, 78%, 48%, 0.18)`,
    cardTint: `hsla(${hue}, 82%, 54%, 0.24)`
  }
}

// Preserve user's selected ColorWheel hue & mono state across shelf tab switches
let persistedWheelState: { hue: number; mono: boolean } = { hue: 218, mono: false }

export const ColorWheelView: React.FC<ColorWheelViewProps> = ({
  isActive,
  onPaletteChange
}) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const space = useAppStore((s) => s.spaces[s.activeSource])
  const openAlbum = useAppStore((s) => s.openAlbum)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const showToast = useAppStore((s) => s.showToast)

  const [selectedHue, setSelectedHue] = useState<number>(() => persistedWheelState.hue)
  const [displayHue, setDisplayHue] = useState<number>(() => persistedWheelState.hue)
  const [monoMode, setMonoMode] = useState<boolean>(() => persistedWheelState.mono)
  const [chromaMap, setChromaMap] = useState<Record<string, AlbumChroma>>({})
  const [analyzing, setAnalyzing] = useState(false)
  const [startingRadio, setStartingRadio] = useState(false)
  const [rouletteSpinning, setRouletteSpinning] = useState(false)
  const [rouletteLanded, setRouletteLanded] = useState(false)
  const [flipRevealing, setFlipRevealing] = useState(false)
  const [isDraggingWheel, setIsDraggingWheel] = useState(false)
  const [auraTransition, setAuraTransition] = useState<{
    prev: AuraPalette
    curr: AuraPalette
    seq: number
  }>(() => {
    const init = buildAuraPalette(218, false)
    return { prev: init, curr: init, seq: 0 }
  })
  const wheelRef = useRef<HTMLDivElement | null>(null)
  const orbitRef = useRef<HTMLDivElement | null>(null)
  const knobRef = useRef<HTMLDivElement | null>(null)
  const trailRef = useRef<HTMLDivElement | null>(null)
  const hubDotRef = useRef<HTMLSpanElement | null>(null)
  const hubTitleRef = useRef<HTMLDivElement | null>(null)
  const titleRef = useRef<HTMLHeadingElement | null>(null)
  const subtitleRef = useRef<HTMLParagraphElement | null>(null)
  const liveAngleRef = useRef<number>(218)
  const lastMoodNameRef = useRef<string>('')
  const draggingRef = useRef(false)
  const spinRafRef = useRef<number>(0)
  const landedTimerRef = useRef<number | null>(null)
  const flipTimerRef = useRef<number | null>(null)

  const stopRouletteSpin = useCallback(() => {
    if (spinRafRef.current) {
      cancelAnimationFrame(spinRafRef.current)
      spinRafRef.current = 0
    }
    setRouletteSpinning(false)
  }, [])

  useEffect(() => {
    return () => {
      if (spinRafRef.current) cancelAnimationFrame(spinRafRef.current)
      if (landedTimerRef.current) window.clearTimeout(landedTimerRef.current)
      if (flipTimerRef.current) window.clearTimeout(flipTimerRef.current)
    }
  }, [])

  const allAlbums = useMemo(() => {
    const shelf = space.shelf
    if (!shelf) return [] as Album[]
    const normText = (v: string | undefined): string =>
      (v ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    const normCover = (url: string | undefined): string =>
      (url ?? '')
        .trim()
        .split('?')[0]
        .replace(/\/\d+x\d+[^/]*\.(jpg|jpeg|png|webp)$/i, '/artwork')
        .toLowerCase()

    const seenIds = new Set<string>()
    const seenTitleArtist = new Set<string>()
    const seenTitleCover = new Set<string>()
    const deduped: Album[] = []

    for (const alb of [...shelf.visibleAlbums, ...shelf.hiddenAlbums]) {
      if (!alb.coverUrl) continue
      const nt = normText(alb.title)
      const na = normText(alb.artist)
      const nc = normCover(alb.coverUrl)
      const taKey = nt && na ? `${nt}::${na}` : ''
      const tcKey = nt && nc ? `${nt}::${nc}` : ''

      if (seenIds.has(alb.id)) continue
      if (taKey && seenTitleArtist.has(taKey)) continue
      if (tcKey && seenTitleCover.has(tcKey)) continue

      seenIds.add(alb.id)
      if (taKey) seenTitleArtist.add(taKey)
      if (tcKey) seenTitleCover.add(tcKey)
      deduped.push(alb)
    }

    return deduped
  }, [space.shelf])

  // Progressively analyze album cover hues (cached instantly in localStorage on repeat visits)
  useEffect(() => {
    if (!isActive || allAlbums.length === 0) return
    let cancelled = false

    const initial: Record<string, AlbumChroma> = {}
    const pending: Album[] = []
    for (const alb of allAlbums) {
      const hit = getCachedAlbumChroma(alb.coverUrl)
      if (hit) initial[alb.id] = hit
      else pending.push(alb)
    }

    if (Object.keys(initial).length > 0) {
      setChromaMap((prev) => ({ ...prev, ...initial }))
    }

    if (pending.length === 0) {
      setAnalyzing(false)
      return
    }

    setAnalyzing(true)
    const run = async () => {
      const batchSize = 5
      for (let i = 0; i < pending.length; i += batchSize) {
        if (cancelled) return
        const chunk = pending.slice(i, i + batchSize)
        const results = await Promise.all(
          chunk.map(async (alb) => ({ id: alb.id, chroma: await extractAlbumChroma(alb.coverUrl) }))
        )
        if (cancelled) return
        const patch: Record<string, AlbumChroma> = {}
        for (const r of results) {
          if (r.chroma) patch[r.id] = r.chroma
        }
        if (Object.keys(patch).length > 0) {
          setChromaMap((prev) => ({ ...prev, ...patch }))
        }
      }
      if (!cancelled) setAnalyzing(false)
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [isActive, allAlbums, activeSource])

  const updateHueFromPointer = useCallback((clientX: number, clientY: number) => {
    const el = wheelRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const dx = clientX - cx
    const dy = clientY - cy
    // Angle where 0deg is at top (12 o'clock) matching CSS conic-gradient(from 0deg, ...)
    const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360
    const cur = liveAngleRef.current
    const curNorm = ((cur % 360) + 360) % 360
    let delta = deg - curNorm
    if (delta > 180) delta -= 360
    if (delta < -180) delta += 360
    const nextAngle = cur + delta
    setMonoMode(false)
    const rounded = Math.round(deg) % 360
    liveAngleRef.current = nextAngle
    setSelectedHue(rounded)
    setDisplayHue(nextAngle)
  }, [])

  const handleWheelPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (target.closest('.cw-hub')) return
    stopRouletteSpin()
    e.currentTarget.setPointerCapture(e.pointerId)
    draggingRef.current = true
    setIsDraggingWheel(true)
    updateHueFromPointer(e.clientX, e.clientY)
  }

  const handleWheelPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    updateHueFromPointer(e.clientX, e.clientY)
  }

  const handleWheelPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) {
      draggingRef.current = false
      setIsDraggingWheel(false)
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    }
  }

  // Smooth mouse-wheel hue dial rotation when hovering anywhere over the color wheel
  const wheelPendingRafRef = useRef<number>(0)
  useEffect(() => {
    const el = wheelRef.current
    if (!el) return
    const onNativeWheel = (e: WheelEvent) => {
      const rawDelta =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX)
          ? e.deltaMode === 1
            ? e.deltaY * 32
            : e.deltaY
          : e.deltaMode === 1
            ? e.deltaX * 32
            : e.deltaX
      if (Math.abs(rawDelta) < 0.5) return
      e.preventDefault()
      e.stopPropagation()

      stopRouletteSpin()
      const stepDeg = Math.max(-24, Math.min(24, rawDelta * 0.14))
      const nextAngle = liveAngleRef.current + stepDeg
      const normHue = ((Math.round(nextAngle) % 360) + 360) % 360
      liveAngleRef.current = nextAngle

      // Immediate GPU transform + live tint update for zero-lag dial feel
      if (orbitRef.current) {
        orbitRef.current.style.transform = `rotate(${nextAngle.toFixed(2)}deg)`
      }
      const liveColor = `hsl(${normHue}, 82%, 58%)`
      if (knobRef.current) knobRef.current.style.background = liveColor
      if (hubDotRef.current) hubDotRef.current.style.background = liveColor

      if (!wheelPendingRafRef.current) {
        wheelPendingRafRef.current = requestAnimationFrame(() => {
          wheelPendingRafRef.current = 0
          const committedAngle = liveAngleRef.current
          const committedHue = ((Math.round(committedAngle) % 360) + 360) % 360
          setMonoMode(false)
          setDisplayHue(committedAngle)
          setSelectedHue(committedHue)
        })
      }
    }

    el.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onNativeWheel)
      if (wheelPendingRafRef.current) {
        cancelAnimationFrame(wheelPendingRafRef.current)
        wheelPendingRafRef.current = 0
      }
    }
  }, [stopRouletteSpin])

  const matchedAlbums = useMemo(
    () => sortAlbumsByChroma(allAlbums, chromaMap, selectedHue, monoMode),
    [allAlbums, chromaMap, selectedHue, monoMode]
  )

  // Compute small hue dots around the ring to preview where user's albums cluster!
  const wheelDots = useMemo(() => {
    const dots: Array<{ id: string; angle: number; hex: string }> = []
    for (const alb of allAlbums) {
      const ch = chromaMap[alb.id]
      if (!ch || ch.isMono) continue
      dots.push({ id: alb.id, angle: ch.hue, hex: ch.hex })
      if (dots.length >= 64) break
    }
    return dots
  }, [allAlbums, chromaMap])

  const moodInfo = useMemo(() => describeHueMood(selectedHue, monoMode), [selectedHue, monoMode])
  const activeColorCss = monoMode ? '#94a3b8' : `hsl(${selectedHue}, 82%, 58%)`

  // Keep imperative GPU refs in exact sync with React state whenever not spinning
  useEffect(() => {
    if (rouletteSpinning) return
    if (orbitRef.current) orbitRef.current.style.transform = `rotate(${displayHue.toFixed(2)}deg)`
    if (knobRef.current) knobRef.current.style.background = activeColorCss
    if (hubDotRef.current) hubDotRef.current.style.background = activeColorCss
    if (hubTitleRef.current) hubTitleRef.current.textContent = moodInfo.name
    if (titleRef.current) titleRef.current.textContent = moodInfo.name
    if (subtitleRef.current) subtitleRef.current.textContent = moodInfo.mood
  }, [rouletteSpinning, displayHue, activeColorCss, moodInfo])
  // Smooth 2-layer GPU opacity cross-fade whenever the selected hue or mono mode changes
  useEffect(() => {
    persistedWheelState = { hue: selectedHue, mono: monoMode }
    const next = buildAuraPalette(selectedHue, monoMode)
    onPaletteChange?.(buildColorWheelTheme(selectedHue, monoMode))
    setAuraTransition((prevState) => {
      if (
        prevState.curr.primary === next.primary &&
        prevState.curr.cardTint === next.cardTint
      ) {
        return prevState
      }
      // During live pointer dragging update immediately; on preset click / roulette land cross-fade smoothly
      if (draggingRef.current) {
        return { prev: next, curr: next, seq: prevState.seq }
      }
      return {
        prev: prevState.curr,
        curr: next,
        seq: prevState.seq + 1
      }
    })
  }, [selectedHue, monoMode, onPaletteChange])

  const handlePlayAllMatchedAlbums = async () => {
    if (matchedAlbums.length === 0 || startingRadio || !window.vinylAPI) return
    setStartingRadio(true)
    try {
      const targetAlbums = matchedAlbums.map((m) => m.album)
      const resolvedMap = new Map<string, Album>()
      const missingAlbums: Album[] = []

      for (const alb of targetAlbums) {
        if (alb.tracks && alb.tracks.length > 0) {
          resolvedMap.set(alb.id, alb)
        } else {
          missingAlbums.push(alb)
        }
      }

      // Fetch tracklists only for explicitly collected albums not yet populated in memory
      const chunkSize = 8
      for (let start = 0; start < missingAlbums.length; start += chunkSize) {
        const chunk = missingAlbums.slice(start, start + chunkSize)
        const fetched = await Promise.all(
          chunk.map(async (alb) => {
            const detail = await window.vinylAPI
              .getAlbumDetail(alb.source, alb.id, alb)
              .catch(() => null)
            return detail ?? alb
          })
        )
        for (const alb of fetched) {
          resolvedMap.set(alb.id, alb)
        }
      }

      const collected: Track[] = []
      const seen = new Set<string>()
      for (const alb of targetAlbums) {
        const full = resolvedMap.get(alb.id) ?? alb
        for (const t of full.tracks ?? []) {
          const k = `${t.source}:${t.id}`
          if (seen.has(k)) continue
          seen.add(k)
          collected.push(t)
        }
      }

      if (collected.length === 0) {
        showToast('未能读取到当前同色系唱片的曲目')
        return
      }

      await playTrackList(collected, 0, true)
      showToast(`已播放「${moodInfo.name}」全部 ${targetAlbums.length} 张同色系唱片 · 共 ${collected.length} 首`)
    } finally {
      setStartingRadio(false)
    }
  }

  const handleOpenAlbum = useCallback(
    (album: Album) => {
      void openAlbum(album)
    },
    [openAlbum]
  )

  const handlePlaySingleAlbum = useCallback(
    async (album: Album, e: React.MouseEvent) => {
      e.stopPropagation()
      if (!window.vinylAPI) return
      const detail =
        album.tracks && album.tracks.length > 0
          ? album
          : await window.vinylAPI.getAlbumDetail(album.source, album.id, album).catch(() => null)
      const tracks = detail?.tracks ?? []
      if (tracks.length > 0) {
        await playTrackList(tracks, 0, true)
      } else {
        void openAlbum(album)
      }
    },
    [openAlbum, playTrackList]
  )

  const handleRandomHue = () => {
    const chromatic = allAlbums
      .map((a) => chromaMap[a.id])
      .filter((c): c is AlbumChroma => Boolean(c && !c.isMono))
    if (chromatic.length === 0) return

    // Prefer a hue clearly distinct (>= 35deg away) from the current angle so every spin feels fresh
    const distinct = chromatic.filter((c) => {
      const diff = Math.abs(c.hue - selectedHue)
      return Math.min(diff, 360 - diff) >= 35
    })
    const pool = distinct.length > 0 ? distinct : chromatic
    const pick = pool[Math.floor(Math.random() * pool.length)]

    stopRouletteSpin()
    if (landedTimerRef.current) {
      window.clearTimeout(landedTimerRef.current)
      landedTimerRef.current = null
    }
    if (flipTimerRef.current) {
      window.clearTimeout(flipTimerRef.current)
      flipTimerRef.current = null
    }
    setRouletteLanded(false)
    setFlipRevealing(false)
    setMonoMode(false)
    setRouletteSpinning(true)

    // Keep cumulative angle continuous so `.cw-wheel-orbit` NEVER rewinds backwards when stopping!
    const startAngle = liveAngleRef.current
    const startNorm = ((startAngle % 360) + 360) % 360
    // Pure physical inertia coast-down (C1-smooth flick launch + long strictly monotonic friction decay, zero overshoot/recoil)
    const laps = 2
    const forwardDelta = (((pick.hue - startNorm) % 360) + 360) % 360
    const totalSweep = laps * 360 + forwardDelta
    const finalAngle = startAngle + totalSweep
    const totalDurationMs = Math.round(3150 + (totalSweep / 360) * 185)

    // Smooth acceleration for first 8% of duration, then pure viscous-bearing inertia decay (exponent = 2.75) to v = 0
    const accelRatio = 0.08
    const decayExp = 2.75
    const areaAccel = (2 * accelRatio) / Math.PI
    const areaCoast = (1 - accelRatio) / (decayExp + 1)
    const totalArea = areaAccel + areaCoast

    lastMoodNameRef.current = ''
    const startTs = performance.now()

    const tick = (now: number) => {
      const elapsed = now - startTs
      const t = Math.min(1, elapsed / totalDurationMs)

      let progress: number
      let velocityRatio: number
      if (t <= accelRatio) {
        const u = t / accelRatio
        progress = (areaAccel * (1 - Math.cos((Math.PI * u) / 2))) / totalArea
        velocityRatio = Math.sin((Math.PI * u) / 2)
      } else {
        const u = (t - accelRatio) / (1 - accelRatio)
        const inv = 1 - u
        progress = (areaAccel + areaCoast * (1 - Math.pow(inv, decayExp + 1))) / totalArea
        velocityRatio = Math.pow(inv, decayExp)
      }

      const currentAngle = startAngle + totalSweep * progress
      const normHue = ((currentAngle % 360) + 360) % 360
      liveAngleRef.current = currentAngle

      // Direct GPU-composited transform updates — zero per-frame React re-renders or album-grid layout thrashing
      const rotCss = `rotate(${currentAngle.toFixed(3)}deg)`
      if (orbitRef.current) orbitRef.current.style.transform = rotCss
      if (trailRef.current) {
        trailRef.current.style.transform = rotCss
        trailRef.current.style.opacity = String(Math.min(1, velocityRatio * 1.45).toFixed(3))
      }
      const liveColor = `hsl(${normHue.toFixed(1)}, 82%, 58%)`
      if (knobRef.current) knobRef.current.style.background = liveColor
      if (hubDotRef.current) hubDotRef.current.style.background = liveColor

      // Update mood label directly in DOM only when crossing into a new mood bucket (zero React renders during spin!)
      const mood = describeHueMood(Math.round(normHue) % 360, false)
      if (mood.name !== lastMoodNameRef.current) {
        lastMoodNameRef.current = mood.name
        if (hubTitleRef.current) hubTitleRef.current.textContent = mood.name
        if (titleRef.current) titleRef.current.textContent = mood.name
        if (subtitleRef.current) subtitleRef.current.textContent = mood.mood
      }

      if (t < 1) {
        spinRafRef.current = requestAnimationFrame(tick)
      } else {
        spinRafRef.current = 0
        liveAngleRef.current = finalAngle
        if (orbitRef.current) orbitRef.current.style.transform = `rotate(${finalAngle.toFixed(3)}deg)`
        if (trailRef.current) trailRef.current.style.opacity = '0'
        setDisplayHue(finalAngle)
        setSelectedHue(pick.hue)
        setRouletteSpinning(false)
        setRouletteLanded(true)
        setFlipRevealing(true)
        landedTimerRef.current = window.setTimeout(() => {
          setRouletteLanded(false)
          landedTimerRef.current = null
        }, 680)
        flipTimerRef.current = window.setTimeout(() => {
          setFlipRevealing(false)
          flipTimerRef.current = null
        }, 950)
      }
    }

    spinRafRef.current = requestAnimationFrame(tick)
  }

  // Memoize wheel dots JSX so mood label updates never touch the 64 dot elements
  const wheelDotNodes = useMemo(
    () =>
      wheelDots.map((d) => {
        const rad = ((d.angle - 90) * Math.PI) / 180
        const x = 124 + Math.cos(rad) * 102
        const y = 124 + Math.sin(rad) * 102
        return (
          <span
            key={d.id}
            className="cw-album-dot"
            style={{ left: x, top: y, background: d.hex }}
            aria-hidden="true"
          />
        )
      }),
    [wheelDots]
  )

  const makeCardTintBg = (p: AuraPalette) =>
    `radial-gradient(ellipse 85% 115% at 18% 50%, ${p.cardTint}, transparent 72%)`

  return (
    <div className="cw-scroll-stage">
      <div className="cw-inner">
        {/* Hero Interactive Liquid Glass Hue Wheel */}
        <section className="cw-hero-card">
          {/* 2-layer GPU opacity cross-fade inside the hero color board */}
          <div
            className="cw-hero-tint-layer"
            style={{ background: makeCardTintBg(auraTransition.prev) }}
            aria-hidden="true"
          />
          <div
            key={auraTransition.seq}
            className={`cw-hero-tint-layer ${auraTransition.seq > 0 ? 'is-entering' : ''}`}
            style={{ background: makeCardTintBg(auraTransition.curr) }}
            aria-hidden="true"
          />
          <div className="cw-wheel-column">
            <div
              ref={wheelRef}
              className={`cw-wheel ${monoMode ? 'is-mono' : ''} ${
                rouletteSpinning ? 'is-spinning' : ''
              } ${rouletteLanded ? 'is-landed' : ''}`}
              onPointerDown={handleWheelPointerDown}
              onPointerMove={handleWheelPointerMove}
              onPointerUp={handleWheelPointerUp}
              role="slider"
              aria-label="选择封面色相"
              aria-valuemin={0}
              aria-valuemax={359}
              aria-valuenow={selectedHue}
            >
              <div className="cw-wheel-ring" />
              <div className="cw-wheel-glass-gloss" />
              {rouletteSpinning && !monoMode && (
                <div
                  ref={trailRef}
                  className="cw-wheel-roulette-trail"
                  style={{ transform: `rotate(${displayHue.toFixed(2)}deg)`, opacity: 0 }}
                  aria-hidden="true"
                />
              )}

              {/* Subtle dots showing where user's real albums live around the hue ring */}
              {wheelDotNodes}

              {!monoMode && (
                <div
                  ref={orbitRef}
                  className={`cw-wheel-orbit ${rouletteSpinning || isDraggingWheel ? 'is-live' : ''}`}
                  style={{ transform: `rotate(${displayHue.toFixed(2)}deg)` }}
                  aria-hidden="true"
                >
                  <div
                    ref={knobRef}
                    className={`cw-wheel-knob ${rouletteSpinning ? 'is-spinning' : ''} ${
                      isDraggingWheel ? 'is-dragging' : ''
                    } ${rouletteLanded ? 'is-landed' : ''}`}
                    style={{ background: activeColorCss }}
                  />
                </div>
              )}

              {/* Center Liquid Glass Hub */}
              <div className={`cw-hub ${rouletteLanded ? 'is-landed' : ''}`}>
                <span ref={hubDotRef} className="cw-hub-dot" style={{ background: activeColorCss }} />
                <div ref={hubTitleRef} className="cw-hub-title">
                  {moodInfo.name}
                </div>
                <div className="cw-hub-count">
                  {matchedAlbums.length > 0
                    ? `${matchedAlbums.length} 张同色调专辑`
                    : analyzing
                      ? '正在采色...'
                      : '拖动换个色相'}
                </div>
              </div>
            </div>
          </div>

          <div className="cw-controls-column">
            <div className="cw-kicker-row">
              <Palette size={14} />
              <span>黑胶色盘电台 · 按封面色彩漫游曲库</span>
              {analyzing && (
                <span className="cw-analyzing-pill">
                  <Loader2 size={11} className="spin-icon" /> 采色中
                </span>
              )}
            </div>

            <h2 ref={titleRef} className="cw-title">
              {moodInfo.name}
            </h2>
            <p ref={subtitleRef} className="cw-subtitle">
              {moodInfo.mood}
            </p>

            {/* Quick Mood Swatch Pills */}
            <div className="cw-preset-row">
              {MOOD_PRESETS.map((p) => {
                const active = p.mono
                  ? monoMode
                  : !monoMode && Math.min(Math.abs(selectedHue - p.hue), 360 - Math.abs(selectedHue - p.hue)) <= 18
                return (
                  <button
                    key={p.label}
                    type="button"
                    className={`cw-preset-chip ${active ? 'active' : ''}`}
                    onClick={() => {
                      stopRouletteSpin()
                      if (p.mono) setMonoMode(true)
                      else {
                        setMonoMode(false)
                        // Shortest angular path so preset clicks glide cleanly around the wheel
                        const cur = liveAngleRef.current
                        const curNorm = ((cur % 360) + 360) % 360
                        let delta = p.hue - curNorm
                        if (delta > 180) delta -= 360
                        if (delta < -180) delta += 360
                        const nextAngle = cur + delta
                        liveAngleRef.current = nextAngle
                        setSelectedHue(p.hue)
                        setDisplayHue(nextAngle)
                      }
                    }}
                  >
                    <span className="cw-preset-swatch" style={{ background: p.swatch }} />
                    <span>{p.label}</span>
                  </button>
                )
              })}
            </div>

            {/* Action Buttons */}
            <div className="cw-action-row">
              <button
                type="button"
                className="cw-radio-btn"
                disabled={matchedAlbums.length === 0 || startingRadio}
                onClick={() => void handlePlayAllMatchedAlbums()}
              >
                {startingRadio ? (
                  <Loader2 size={15} className="spin-icon" />
                ) : (
                  <Play size={14} fill="currentColor" />
                )}
                <span>{startingRadio ? '正在载入全部唱片...' : '播放全部同色系唱片'}</span>
              </button>

              <button
                type="button"
                className={`cw-secondary-btn ${rouletteSpinning ? 'is-spinning' : ''}`}
                onClick={handleRandomHue}
                disabled={allAlbums.length === 0}
                title="转动色盘抽取一个曲库里的随机色调"
              >
                <Shuffle size={14} className={rouletteSpinning ? 'spin-icon' : ''} />
                <span>{rouletteSpinning ? '转盘抽取中...' : '随机色调'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Matching Chroma Albums Grid (memoized so roulette spin never re-renders album cards) */}
        <ColorWheelAlbumGrid
          matchedAlbums={matchedAlbums}
          allAlbumsCount={allAlbums.length}
          analyzing={analyzing}
          flipRevealing={flipRevealing}
          onOpenAlbum={handleOpenAlbum}
          onPlayAlbum={handlePlaySingleAlbum}
        />
      </div>
    </div>
  )
}
