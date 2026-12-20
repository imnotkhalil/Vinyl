import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Dices,
  Disc3,
  FolderPlus,
  LayoutGrid,
  Loader2,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search
} from 'lucide-react'
import {
  DEFAULT_PALETTE,
  type Album,
  type MusicSource,
  type OnlineSource,
  type PaletteTheme,
  type Playlist,
  type ShelfTab,
  type Track
} from '../../../shared/types'
import { useAppStore, type OpenDetailOrigin } from '../store/useAppStore'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'
import { extractPaletteFromUrl } from '../utils/colorExtractor'
import { CoverArt } from './CoverArt'
import { ColorWheelView, buildColorWheelTheme } from './ColorWheelView'
import { ExploreView } from './ExploreView'
import { VinylLogo } from './VinylLogo'

const WINDOW_RADIUS = 8

const SHELF_TAB_INDEX: Record<ShelfTab, number> = {
  albums: 0,
  playlists: 1,
  colorwheel: 2,
  explore: 3
}

const SOURCE_TITLES: Record<OnlineSource, string> = {
  netease: '网易云音乐',
  qq: 'QQ音乐',
  kugou: '酷狗音乐',
  kugou_lite: '酷狗概念版',
  spotify: 'Spotify',
  qishui: '汽水音乐',
  bodian: '波点音乐',
  apple: 'Apple Music',
  custom: '自定义音源'
}

const COVER_PALETTE_CACHE = new Map<string, PaletteTheme>()

interface CoverFlowItem {
  id: string
  title: string
  subtitle?: string
  meta?: string
  coverUrl?: string
  album?: Album
  playlist?: Playlist
}

function computeCoverSize(vw: number, vh: number): number {
  const byHeight = vh * 0.46
  const byWidth = vw * 0.335
  return Math.round(Math.max(240, Math.min(488, Math.min(byHeight, byWidth))))
}

/** Keeps a uniform crisp URL across side & center states so moving to center NEVER swaps img src or flashes */
function resolveFlowCoverUrl(src?: string): string | undefined {
  if (!src) return undefined
  if (src.includes('y.gtimg.cn/music/photo_new/T002R')) {
    return src.replace(/T002R\d+x\d+M000/, 'T002R800x800M000')
  }
  if (src.includes('music.126.net') && src.includes('?param=')) {
    return src.replace(/\?param=\d+y\d+/, '?param=800y800')
  }
  return src
}

function clampPos(pos: number, count: number): number {
  if (count <= 1) return 0
  return Math.max(0, Math.min(count - 1, pos))
}

interface CoverFlowStageProps {
  isActive: boolean
  sourceKey: string
  items: CoverFlowItem[]
  initialIndex: number
  focusId?: string
  focusNonce?: number
  currentTrack: Track | null
  currentMotionCoverUrl: string | null
  isPlaying: boolean
  playingPlaylistId?: string
  rouletteSignal?: number
  returnFirstSignal?: number
  onRouletteActiveChange?: (active: boolean) => void
  onSaveIndex?: (idx: number) => void
  onFocusItemChange?: (item: CoverFlowItem | null, index: number) => void
  onOpenDetail: (item: CoverFlowItem, origin: OpenDetailOrigin) => void
  onOpenArtist?: (source: MusicSource, artistName: string) => void
  onQuickPlayItem: (item: CoverFlowItem) => Promise<void>
  extraFooterControl?: React.ReactNode
}

const CoverFlowStage: React.FC<CoverFlowStageProps> = ({
  isActive,
  sourceKey,
  items,
  initialIndex,
  focusId,
  focusNonce = 0,
  currentTrack,
  currentMotionCoverUrl,
  isPlaying,
  playingPlaylistId,
  rouletteSignal = 0,
  returnFirstSignal = 0,
  onRouletteActiveChange,
  onSaveIndex,
  onFocusItemChange,
  onOpenDetail,
  onOpenArtist,
  onQuickPlayItem,
  extraFooterControl
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLDivElement | null>(null)
  const cardRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const shadeRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const coverBoxRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const reflectionRefs = useRef<Map<number, HTMLDivElement>>(new Map())

  const [coverSize, setCoverSize] = useState<number>(() =>
    computeCoverSize(window.innerWidth, window.innerHeight)
  )
  const coverSizeRef = useRef(coverSize)
  coverSizeRef.current = coverSize

  const [collapseSnapshot, setCollapseSnapshot] = useState<{
    items: CoverFlowItem[]
    keepCount: number
  } | null>(null)
  const displayItems = collapseSnapshot ? collapseSnapshot.items : items
  const itemsCountRef = useRef(displayItems.length)
  itemsCountRef.current = displayItems.length
  const latestItemsRef = useRef(items)
  latestItemsRef.current = items

  const resolveInitialIdx = useCallback((): number => {
    if (items.length === 0) return 0
    if (focusId) {
      const found = items.findIndex((it) => it.id === focusId)
      if (found >= 0) return found
    }
    if (Number.isFinite(initialIndex) && initialIndex >= 0 && initialIndex < items.length) {
      return Math.round(initialIndex)
    }
    return Math.min(items.length - 1, Math.floor(Math.min(items.length, 5) / 2))
  }, [focusId, initialIndex, items])

  const [activeIdx, setActiveIdx] = useState<number>(() => resolveInitialIdx())
  const activeIdxRef = useRef(activeIdx)
  activeIdxRef.current = activeIdx

  const [quickLoadingId, setQuickLoadingId] = useState<string | null>(null)
  const [hoveredCenter, setHoveredCenter] = useState(false)
  const [scrubberDragging, setScrubberDragging] = useState(false)
  const [rouletteLandedId, setRouletteLandedId] = useState<string | null>(null)

  const motionRef = useRef({
    pos: activeIdx,
    target: activeIdx,
    velocity: 0,
    dragging: false,
    startX: 0,
    lastX: 0,
    startPos: 0,
    moved: false,
    lastMoveTime: 0
  })

  // In-place Cover Flow roulette glide state (sweeps directly along the existing album order!)
  const rouletteRef = useRef({
    active: false,
    startTs: 0,
    durationMs: 2400,
    startPos: 0,
    apexPos: null as number | null,
    splitT: 0.3,
    winnerIdx: 0,
    auraSynced: false
  })
  const lastRouletteWinnerRef = useRef<number>(-1)
  const lastRouletteSignalRef = useRef<number>(rouletteSignal)
  const lastReturnFirstSignalRef = useRef<number>(returnFirstSignal)
  const lastHandledFocusNonceRef = useRef<number>(focusNonce)
  const landedTimerRef = useRef<number | null>(null)

  // Critically-damped 2nd-order 360° spring state for tactile album hover & press tilt (zero glare)
  const tiltRef = useRef({
    tiltedIdx: -1,
    hovered: false,
    pressed: false,
    rx: 0,
    ry: 0,
    sc: 1,
    tx: 0,
    ty: 0,
    vrx: 0,
    vry: 0,
    vsc: 0,
    vtx: 0,
    vty: 0,
    targetRx: 0,
    targetRy: 0,
    targetSc: 1,
    targetTx: 0,
    targetTy: 0
  })

  const cancelRoulette = useCallback(() => {
    if (!rouletteRef.current.active) return
    rouletteRef.current.active = false
    onRouletteActiveChange?.(false)
  }, [onRouletteActiveChange])

  const wheelSnapTimerRef = useRef<number | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const expandTimerRef = useRef<number | null>(null)
  const prevItemsRef = useRef<CoverFlowItem[]>(items)
  const prevItemsLenRef = useRef<number>(items.length)
  const [expandRevealFrom, setExpandRevealFrom] = useState<number | null>(null)
  const [railMorphing, setRailMorphing] = useState(false)
  const foldCollapseRef = useRef({
    active: false,
    finishing: false,
    keepCount: 0,
    startAt: 0,
    durationMs: 560,
    startPos: 0,
    targetPos: 0,
    progress: 0,
    rawProgress: 0
  })

  const layoutCards = useCallback((pos: number) => {
    const size = coverSizeRef.current
    const fc = foldCollapseRef.current
    const count = fc.active ? Math.max(1, fc.keepCount) : itemsCountRef.current
    const keepLast = Math.max(0, fc.keepCount - 1)
    const keepLastZ = Math.round(600 - Math.abs(keepLast - pos) * 22)

    // Update Leica scrubber thumb directly in DOM at 120fps
    if (thumbRef.current && count > 1) {
      const ratio = Math.max(0, Math.min(1, pos / (count - 1)))
      thumbRef.current.style.left = `${(ratio * 100).toFixed(3)}%`
    } else if (thumbRef.current) {
      thumbRef.current.style.left = '50%'
    }

    cardRefs.current.forEach((el, idx) => {
      const isFoldingOut = fc.active && idx >= fc.keepCount

      if (isFoldingOut) {
        // Zero-ghosting accordion fold-tuck:
        // Extra sleeves (#31+) stay locked to their original index relative to startPos (never turning face-forward on #30),
        // fold steeply into the rack (-72deg), compact tightly, and fade cleanly to 0 BEFORE #30 enters center stage!
        const orderFromEdge = Math.max(0, idx - fc.keepCount)
        const stagger = fc.startPos > keepLast ? 0 : Math.min(0.18, orderFromEdge * 0.025)
        const fadeWindow = fc.startPos > keepLast ? 0.38 : 0.62
        const localP = Math.min(1, Math.max(0, (fc.rawProgress - stagger) / fadeWindow))
        const foldEase = 1 - Math.pow(1 - localP, 2.4)

        // Anchor each folding card from its exact pre-collapse slot so frame 0 has ZERO jump
        const dStart = idx - fc.startPos
        const absStart = Math.abs(dStart)
        const signStart = dStart === 0 ? 0 : dStart > 0 ? 1 : -1

        let baseTx: number
        let baseTz: number
        let baseRotY: number
        let baseSc: number
        if (absStart <= 1) {
          const turn = Math.sin(absStart * Math.PI * 0.5)
          baseTx = signStart * size * 0.72 * Math.pow(absStart, 0.85)
          baseTz = -size * 0.42 * (1 - Math.cos(absStart * Math.PI * 0.5))
          baseRotY = -signStart * 63 * turn
          baseSc = 1 - 0.13 * absStart
        } else {
          baseTx = signStart * (size * 0.72 + (absStart - 1) * size * 0.245)
          baseTz = -size * 0.42 - (absStart - 1) * 15
          baseRotY = -signStart * 63
          baseSc = Math.max(0.75, 0.87 - (absStart - 1) * 0.011)
        }

        const baseOpacity =
          absStart <= 6.2 ? 1 : Math.max(0, 1 - (absStart - 6.2) / 1.8)

        // Fold inward like a closing fan/accordion toward the right rack edge, never crossing over #30
        const pullIn =
          fc.startPos > keepLast
            ? size * (0.28 + Math.min(4, Math.abs(dStart)) * 0.08) * foldEase
            : Math.min(baseTx * 0.58, size * (0.34 + orderFromEdge * 0.14)) * foldEase
        const tx = baseTx - pullIn
        const tz = baseTz - (120 + Math.min(8, orderFromEdge) * 12) * foldEase
        const rotY = baseRotY + (-74 - baseRotY) * foldEase
        const sc = baseSc * (1 - 0.18 * foldEase)
        // Reach full 0 opacity smoothly before #25..#30 emerge -> ZERO overlap / ghosting
        const opacity = baseOpacity * Math.max(0, 1 - Math.pow(localP, 1.15))
        const zIndex = Math.min(keepLastZ - 20 - Math.min(40, orderFromEdge), Math.round(400 - absStart * 20))

        el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
        el.style.zIndex = String(zIndex)
        el.style.opacity = opacity.toFixed(3)
        el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'

        const shade = shadeRefs.current.get(idx)
        if (shade) {
          shade.style.opacity = Math.min(0.78, 0.22 + 0.56 * foldEase).toFixed(3)
        }
        return
      }

      const d = idx - pos
      const absD = Math.abs(d)
      const sign = d === 0 ? 0 : d > 0 ? 1 : -1

      let tx: number
      let tz: number
      let rotY: number
      let sc: number

      if (absD <= 1) {
        const turn = Math.sin(absD * Math.PI * 0.5)
        tx = sign * size * 0.72 * Math.pow(absD, 0.85)
        tz = -size * 0.42 * (1 - Math.cos(absD * Math.PI * 0.5))
        rotY = -sign * 63 * turn
        sc = 1 - 0.13 * absD
      } else {
        tx = sign * (size * 0.72 + (absD - 1) * size * 0.245)
        tz = -size * 0.42 - (absD - 1) * 15
        rotY = -sign * 63
        sc = Math.max(0.75, 0.87 - (absD - 1) * 0.011)
      }

      let opacity =
        absD <= 6.2 ? 1 : Math.max(0, 1 - (absD - 6.2) / 1.8)
      if (fc.active && fc.startPos > keepLast) {
        // Reveal #25..#30 cleanly AFTER folding extra sleeves dissolve so left-wing sleeves never ghost over each other
        const arriveAlpha = Math.min(1, Math.max(0, (fc.rawProgress - 0.28) / 0.34))
        opacity *= arriveAlpha
      }
      const zIndex = Math.round(600 - absD * 22)

      el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
      el.style.zIndex = String(zIndex)
      el.style.opacity = opacity.toFixed(3)
      el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'

      const shade = shadeRefs.current.get(idx)
      if (shade) {
        const shadeAlpha =
          absD < 0.04 ? 0 : Math.min(0.58, absD * 0.105 + Math.min(0.24, absD * 0.26))
        shade.style.opacity = shadeAlpha.toFixed(3)
      }
    })
  }, [])

  // Reset / restore position cleanly when switching source or tab, and smoothly animate >30 album expand/collapse
  const lastSourceKeyRef = useRef(sourceKey)
  useLayoutEffect(() => {
    const isSourceSwitch = lastSourceKeyRef.current !== sourceKey
    lastSourceKeyRef.current = sourceKey
    const prevItems = prevItemsRef.current
    const prevLen = prevItemsLenRef.current
    prevItemsRef.current = items
    prevItemsLenRef.current = items.length

    const m = motionRef.current
    const maxIdx = Math.max(0, items.length - 1)

    if (isSourceSwitch) {
      if (expandTimerRef.current) {
        window.clearTimeout(expandTimerRef.current)
        expandTimerRef.current = null
      }
      foldCollapseRef.current.active = false
      foldCollapseRef.current.progress = 0
      setCollapseSnapshot(null)
      setExpandRevealFrom(null)
      setRailMorphing(false)
      const nextIdx = resolveInitialIdx()
      m.pos = nextIdx
      m.target = nextIdx
      m.velocity = 0
      activeIdxRef.current = nextIdx
      setActiveIdx(nextIdx)
      layoutCards(nextIdx)
      onFocusItemChange?.(items[nextIdx] ?? null, nextIdx)
      return
    }

    const curIdx = clampPos(Math.round(m.pos), Math.max(1, prevLen))
    const isExpanding = prevLen > 0 && items.length > prevLen
    const isCollapsing = prevLen > 0 && items.length < prevLen

    if (isExpanding) {
      if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current)
      foldCollapseRef.current.active = false
      foldCollapseRef.current.progress = 0
      setCollapseSnapshot(null)
      setExpandRevealFrom(prevLen)
      setRailMorphing(true)
      expandTimerRef.current = window.setTimeout(() => {
        setExpandRevealFrom(null)
        setRailMorphing(false)
        expandTimerRef.current = null
      }, 880)

      // Keep current position smoothly; if user was sitting right at the 30th album edge,
      // gently spring-glide forward to the 31st album so newly unfolded sleeves sweep into view!
      m.velocity = 0
      if (curIdx >= prevLen - 2) {
        m.target = Math.min(maxIdx, prevLen)
      } else {
        m.target = clampPos(curIdx, items.length)
      }
      layoutCards(m.pos)
      return
    }

    if (isCollapsing) {
      if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current)
      setExpandRevealFrom(null)
      setRailMorphing(true)

      // Keep extra cards mounted during the 3D accordion fold-tuck animation so they fold behind #30 cleanly
      const keepCount = items.length
      const keepLast = Math.max(0, keepCount - 1)
      const startPos = m.pos
      const targetPos = Math.min(startPos, keepLast)
      const durationMs = startPos > keepLast ? 580 : 440

      setCollapseSnapshot({ items: prevItems, keepCount })
      foldCollapseRef.current = {
        active: true,
        finishing: false,
        keepCount,
        startAt: performance.now(),
        durationMs,
        startPos,
        targetPos,
        progress: 0,
        rawProgress: 0
      }
      m.target = targetPos
      m.velocity = 0
      layoutCards(m.pos)
      return
    }

    const nextIdx = m.pos > maxIdx ? resolveInitialIdx() : clampPos(Math.round(m.pos), items.length)
    m.pos = nextIdx
    m.target = nextIdx
    m.velocity = 0
    activeIdxRef.current = nextIdx
    setActiveIdx(nextIdx)
    layoutCards(nextIdx)
    onFocusItemChange?.(items[nextIdx] ?? null, nextIdx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, items.length])

  // Focus explicitly requested album ONLY when focusNonce increments (e.g., capsule "locate playing album" button),
  // NEVER hijacking the user's pre-player scroll position on ordinary Player -> Home returns!
  useEffect(() => {
    if (!isActive || items.length === 0) return
    if (focusNonce === lastHandledFocusNonceRef.current) return
    if (!focusId) {
      lastHandledFocusNonceRef.current = focusNonce
      return
    }
    const idx = items.findIndex((it) => it.id === focusId)
    if (idx < 0) return
    lastHandledFocusNonceRef.current = focusNonce
    cancelRoulette()
    if (idx === activeIdxRef.current) return
    motionRef.current.target = idx
    motionRef.current.velocity = 0
  }, [isActive, focusId, focusNonce, items, cancelRoulette])

  // One-click smooth glide back to the very first album (index 0)
  useEffect(() => {
    if (returnFirstSignal === lastReturnFirstSignalRef.current) return
    if (!isActive || items.length === 0) return
    lastReturnFirstSignalRef.current = returnFirstSignal
    cancelRoulette()
    setHoveredCenter(false)
    motionRef.current.dragging = false
    motionRef.current.velocity = 0
    motionRef.current.target = 0
  }, [returnFirstSignal, isActive, items.length, cancelRoulette])

  // Immediately position any freshly windowed cards before paint (prevents 1-frame flash at origin)
  useLayoutEffect(() => {
    layoutCards(motionRef.current.pos)
  }, [activeIdx, coverSize, items.length, layoutCards])

  // Responsive viewport resize
  useEffect(() => {
    const onResize = () => {
      const next = computeCoverSize(window.innerWidth, window.innerHeight)
      coverSizeRef.current = next
      setCoverSize(next)
      layoutCards(motionRef.current.pos)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [layoutCards])

  // Launch in-place Cover Flow roulette directly along the existing album order
  useEffect(() => {
    if (rouletteSignal === lastRouletteSignalRef.current) return
    lastRouletteSignalRef.current = rouletteSignal
    if (!isActive || items.length <= 1) return

    const n = items.length
    const startPos = motionRef.current.pos
    const curIdx = clampPos(Math.round(startPos), n)

    // Pick a fair random target (never repeating current or immediately previous pick)
    const pool: number[] = []
    for (let i = 0; i < n; i++) {
      if (i !== curIdx && i !== lastRouletteWinnerRef.current) pool.push(i)
    }
    const candidates = pool.length > 0 ? pool : Array.from({ length: n }, (_, i) => i).filter((i) => i !== curIdx)
    const winnerIdx = candidates[Math.floor(Math.random() * candidates.length)] ?? curIdx
    lastRouletteWinnerRef.current = winnerIdx

    // Pre-decode landing neighborhood so covers arriving at center are 100% crisp with zero blank flash
    for (let offset = -6; offset <= 6; offset++) {
      const target = items[winnerIdx + offset]
      const url = resolveFlowCoverUrl(target?.coverUrl)
      if (url) {
        const img = new Image()
        img.src = url
      }
    }

    const directDist = Math.abs(winnerIdx - startPos)
    let apexPos: number | null = null
    let splitT = 0.3
    let durationMs = 2400

    if (directDist < 12 && n >= 6) {
      // Smooth 2-phase sweep along the existing rail when winner happens to sit nearby
      const goRight = startPos < (n - 1) * 0.5
      const farReach = Math.min(n - 1, Math.max(12, Math.round(n * 0.42)))
      const desiredApex = goRight
        ? Math.min(n - 1, Math.max(winnerIdx + 8, Math.round(startPos + farReach)))
        : Math.max(0, Math.min(winnerIdx - 8, Math.round(startPos - farReach)))
      if (Math.abs(desiredApex - startPos) >= 4 && Math.abs(desiredApex - winnerIdx) >= 4) {
        apexPos = desiredApex
        splitT = 0.28
        durationMs = 2550
      } else {
        durationMs = 1900
      }
    } else {
      durationMs = Math.min(2850, Math.max(2150, 2000 + directDist * 16))
    }

    motionRef.current.dragging = false
    motionRef.current.velocity = 0
    setHoveredCenter(false)
    setRouletteLandedId(null)
    if (landedTimerRef.current) {
      window.clearTimeout(landedTimerRef.current)
      landedTimerRef.current = null
    }

    rouletteRef.current = {
      active: true,
      startTs: performance.now(),
      durationMs,
      startPos,
      apexPos,
      splitT,
      winnerIdx,
      auraSynced: false
    }
    onRouletteActiveChange?.(true)
  }, [rouletteSignal, isActive, items, onRouletteActiveChange])

  useEffect(() => {
    if (!isActive) cancelRoulette()
  }, [isActive, cancelRoulette])

  useEffect(() => {
    return () => {
      if (landedTimerRef.current) window.clearTimeout(landedTimerRef.current)
      if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current)
    }
  }, [])

  // Notify parent when active item changes + silently pre-decode upcoming outer wing covers
  useEffect(() => {
    if (!isActive) return
    // During high-speed roulette whip, hold off ambient color extraction until slowing into landing
    if (!rouletteRef.current.active || rouletteRef.current.auraSynced) {
      onFocusItemChange?.(items[activeIdx] ?? null, activeIdx)
    }
    for (const offset of [-WINDOW_RADIUS - 1, -WINDOW_RADIUS - 2, WINDOW_RADIUS + 1, WINDOW_RADIUS + 2]) {
      const target = items[activeIdx + offset]
      const url = resolveFlowCoverUrl(target?.coverUrl)
      if (url) {
        const img = new Image()
        img.src = url
      }
    }
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      onSaveIndex?.(activeIdx)
    }, 180)
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    }
  }, [isActive, activeIdx, items, onFocusItemChange, onSaveIndex])

  // True dt-normalized 120fps Cover Flow spring + in-place roulette + 360° tactile album tilt loop
  useEffect(() => {
    if (!isActive) return
    let rafId = 0
    let lastTs = performance.now()
    let backgrounded = isWindowBackgrounded()

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const clearCardTiltDom = (idx: number) => {
      if (idx < 0) return
      const box = coverBoxRefs.current.get(idx)
      if (box) {
        box.style.transform = ''
        box.style.boxShadow = ''
      }
      const refl = reflectionRefs.current.get(idx)
      if (refl) {
        refl.style.transform = ''
      }
    }

    const tick = (now: number) => {
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const m = motionRef.current
      const r = rouletteRef.current
      const fc = foldCollapseRef.current
      const count = itemsCountRef.current

      if (count > 0) {
        if (fc.active) {
          if (fc.finishing) {
            // Waiting for React to unmount collapseSnapshot: keep extra cards (#31+) locked invisible so ZERO end-of-collapse flash occurs
            fc.rawProgress = 1
            fc.progress = 1
            layoutCards(fc.targetPos)
          } else {
            const rawP = Math.min(1, Math.max(0, (now - fc.startAt) / fc.durationMs))
            const keepLast = Math.max(0, fc.keepCount - 1)
            const camP =
              fc.startPos > keepLast ? Math.min(1, Math.max(0, (rawP - 0.16) / 0.84)) : rawP
            const camEase = 1 - Math.pow(1 - camP, 3.2)
            fc.rawProgress = rawP
            fc.progress = camEase
            const effectiveStart =
              fc.startPos > keepLast ? Math.min(fc.startPos, keepLast + 3.2) : fc.startPos
            m.pos =
              fc.startPos > keepLast
                ? effectiveStart + (fc.targetPos - effectiveStart) * camEase
                : fc.targetPos
            m.target = fc.targetPos
            m.velocity = 0
            layoutCards(m.pos)

            const displayIdx =
              fc.startPos > keepLast && rawP < 0.32
                ? clampPos(Math.round(fc.startPos), count)
                : clampPos(Math.round(m.pos), Math.max(1, fc.keepCount))
            if (displayIdx !== activeIdxRef.current) {
              activeIdxRef.current = displayIdx
              setActiveIdx(displayIdx)
              setHoveredCenter(false)
            }

            if (rawP >= 1) {
              // Keep fc.active = true + fc.finishing = true until React finishes unmounting extra cards in useLayoutEffect!
              fc.finishing = true
              fc.rawProgress = 1
              fc.progress = 1
              const finalIdx = clampPos(Math.round(fc.targetPos), Math.max(1, fc.keepCount))
              m.pos = finalIdx
              m.target = finalIdx
              m.velocity = 0
              activeIdxRef.current = finalIdx
              setActiveIdx(finalIdx)
              layoutCards(finalIdx)
              setCollapseSnapshot(null)
              setRailMorphing(false)
              onFocusItemChange?.(latestItemsRef.current[finalIdx] ?? null, finalIdx)
            }
          }
        } else if (r.active) {
          const progress = Math.min(1, Math.max(0, (now - r.startTs) / r.durationMs))
          let nextPos: number
          if (r.apexPos !== null) {
            if (progress < r.splitT) {
              const u = progress / r.splitT
              // Smooth cubic ease-in-out whip to turnaround apex
              const eased = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
              nextPos = r.startPos + (r.apexPos - r.startPos) * eased
            } else {
              const u = (progress - r.splitT) / (1 - r.splitT)
              // Luxurious quintic deceleration landing cleanly on winnerIdx
              const eased = 1 - Math.pow(1 - u, 4.3)
              nextPos = r.apexPos + (r.winnerIdx - r.apexPos) * eased
            }
          } else {
            const eased = 1 - Math.pow(1 - progress, 4.3)
            nextPos = r.startPos + (r.winnerIdx - r.startPos) * eased
          }

          m.pos = clampPos(nextPos, count)
          m.target = m.pos
          m.velocity = 0
          layoutCards(m.pos)

          const rounded = clampPos(Math.round(m.pos), count)
          if (progress >= 0.78 && !r.auraSynced) {
            r.auraSynced = true
            onFocusItemChange?.(items[r.winnerIdx] ?? null, r.winnerIdx)
          }
          if (rounded !== activeIdxRef.current) {
            activeIdxRef.current = rounded
            setActiveIdx(rounded)
            setHoveredCenter(false)
          }

          if (progress >= 1) {
            r.active = false
            m.pos = clampPos(r.winnerIdx, count)
            m.target = m.pos
            layoutCards(m.pos)
            activeIdxRef.current = m.pos
            setActiveIdx(m.pos)
            onFocusItemChange?.(items[m.pos] ?? null, m.pos)
            onRouletteActiveChange?.(false)
            const landedItem = items[m.pos]
            if (landedItem) {
              setRouletteLandedId(landedItem.id)
              if (landedTimerRef.current) window.clearTimeout(landedTimerRef.current)
              landedTimerRef.current = window.setTimeout(() => {
                setRouletteLandedId(null)
                landedTimerRef.current = null
              }, 820)
            }
          }
        } else {
          if (!m.dragging) {
            if (Math.abs(m.velocity) > 0.015) {
              m.target = clampPos(m.target + m.velocity * dt * 60, count)
              m.velocity *= Math.exp(-6.4 * dt)
              if (Math.abs(m.velocity) <= 0.015) {
                m.velocity = 0
                m.target = clampPos(Math.round(m.target), count)
              }
            }
          }

          const diff = m.target - m.pos
          if (Math.abs(diff) > 0.0004) {
            const stiffness = m.dragging ? 24 : 11.5
            const alpha = 1 - Math.exp(-stiffness * dt)
            m.pos += diff * alpha
            if (Math.abs(m.target - m.pos) < 0.0006 && !m.dragging && m.velocity === 0) {
              m.pos = m.target
            }
            layoutCards(m.pos)

            const rounded = clampPos(Math.round(m.pos), count)
            if (rounded !== activeIdxRef.current) {
              activeIdxRef.current = rounded
              setActiveIdx(rounded)
              setHoveredCenter(false)
            }
          }
        }
      }

      // ---- 360° Tactile Press-Tilt 2nd-Order Spring Physics on Center Album (zero glare) ----
      const t = tiltRef.current
      const curCenterIdx = activeIdxRef.current
      if (t.tiltedIdx !== curCenterIdx || r.active) {
        if (t.tiltedIdx !== curCenterIdx) clearCardTiltDom(t.tiltedIdx)
        t.tiltedIdx = curCenterIdx
        t.hovered = false
        t.pressed = false
        t.rx = 0
        t.ry = 0
        t.sc = 1
        t.tx = 0
        t.ty = 0
        t.vrx = 0
        t.vry = 0
        t.vsc = 0
        t.vtx = 0
        t.vty = 0
        t.targetRx = 0
        t.targetRy = 0
        t.targetSc = 1
        t.targetTx = 0
        t.targetTy = 0
        if (r.active) clearCardTiltDom(curCenterIdx)
      }

      // If user starts swiping Cover Flow, smoothly relax tilt back to flat
      if (m.dragging && m.moved && (t.hovered || t.pressed)) {
        t.hovered = false
        t.pressed = false
        t.targetRx = 0
        t.targetRy = 0
        t.targetSc = 1
        t.targetTx = 0
        t.targetTy = 0
      }

      const isActiveTilt =
        t.hovered ||
        t.pressed ||
        Math.abs(t.rx) > 0.015 ||
        Math.abs(t.ry) > 0.015 ||
        Math.abs(t.sc - 1) > 0.0004 ||
        Math.abs(t.tx) > 0.02 ||
        Math.abs(t.ty) > 0.02 ||
        Math.abs(t.vrx) > 0.02 ||
        Math.abs(t.vry) > 0.02

      if (isActiveTilt) {
        const k = t.pressed ? 270 : t.hovered ? 210 : 155
        const c = t.pressed ? 29 : t.hovered ? 26 : 21
        const stepSpring = (val: number, vel: number, target: number): [number, number] => {
          const acc = (target - val) * k - vel * c
          const nextVel = vel + acc * dt
          return [val + nextVel * dt, nextVel]
        }
        ;[t.rx, t.vrx] = stepSpring(t.rx, t.vrx, t.targetRx)
        ;[t.ry, t.vry] = stepSpring(t.ry, t.vry, t.targetRy)
        ;[t.sc, t.vsc] = stepSpring(t.sc, t.vsc, t.targetSc)
        ;[t.tx, t.vtx] = stepSpring(t.tx, t.vtx, t.targetTx)
        ;[t.ty, t.vty] = stepSpring(t.ty, t.vty, t.targetTy)

        const settled =
          !t.hovered &&
          !t.pressed &&
          Math.abs(t.rx) < 0.02 &&
          Math.abs(t.ry) < 0.02 &&
          Math.abs(t.sc - 1) < 0.0005 &&
          Math.abs(t.tx) < 0.03 &&
          Math.abs(t.ty) < 0.03 &&
          Math.abs(t.vrx) < 0.05 &&
          Math.abs(t.vry) < 0.05

        if (settled) {
          t.rx = 0
          t.ry = 0
          t.sc = 1
          t.tx = 0
          t.ty = 0
          t.vrx = 0
          t.vry = 0
          t.vsc = 0
          t.vtx = 0
          t.vty = 0
          clearCardTiltDom(curCenterIdx)
        } else {
          const box = coverBoxRefs.current.get(curCenterIdx)
          if (box) {
            box.style.transform = `perspective(980px) translate3d(${t.tx.toFixed(2)}px, ${t.ty.toFixed(2)}px, 0) rotateX(${t.rx.toFixed(3)}deg) rotateY(${t.ry.toFixed(3)}deg) scale(${t.sc.toFixed(4)})`
            const shX = (-t.ry * 1.35).toFixed(1)
            const shY = (28 + t.rx * 1.15).toFixed(1)
            box.style.boxShadow = `${shX}px ${shY}px 84px rgba(0, 0, 0, 0.84), 0 8px 26px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.24)`
          }
          const refl = reflectionRefs.current.get(curCenterIdx)
          if (refl) {
            refl.style.transform = `perspective(1100px) translate3d(${(t.tx * 0.55).toFixed(2)}px, ${Math.max(0, -t.rx * 0.42).toFixed(2)}px, 0) rotateY(${(t.ry * 0.46).toFixed(2)}deg)`
          }
        }
      }

      rafId = backgrounded ? 0 : requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (rafId || backgrounded) return
      lastTs = performance.now()
      rafId = requestAnimationFrame(tick)
    }

    const unsubVis = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stopLoop()
      else startLoop()
    })

    startLoop()
    return () => {
      stopLoop()
      unsubVis()
    }
  }, [isActive, items, layoutCards, onFocusItemChange, onRouletteActiveChange])

  // Keyboard navigation (Left / Right / Home / End / Enter)
  useEffect(() => {
    if (!isActive) return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      const count = itemsCountRef.current
      if (count === 0) return

      if (e.key === 'ArrowRight') {
        e.preventDefault()
        cancelRoulette()
        motionRef.current.velocity = 0
        motionRef.current.target = clampPos(Math.round(motionRef.current.target) + 1, count)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        cancelRoulette()
        motionRef.current.velocity = 0
        motionRef.current.target = clampPos(Math.round(motionRef.current.target) - 1, count)
      } else if (e.key === 'Home') {
        e.preventDefault()
        cancelRoulette()
        motionRef.current.velocity = 0
        motionRef.current.target = 0
      } else if (e.key === 'End') {
        e.preventDefault()
        cancelRoulette()
        motionRef.current.velocity = 0
        motionRef.current.target = count - 1
      } else if (e.key === 'Enter') {
        const cur = items[activeIdxRef.current]
        if (!cur) return
        e.preventDefault()
        const box = coverBoxRefs.current.get(activeIdxRef.current)
        const rect = box?.getBoundingClientRect()
        onOpenDetail(cur, {
          palette: cur.coverUrl ? COVER_PALETTE_CACHE.get(cur.coverUrl) : undefined,
          rect: rect
            ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
            : undefined
        })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isActive, items, onOpenDetail])

  // Mouse wheel & trackpad scrubbing with crisp mechanical notch stepping + magnetic snap
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!isActive || items.length <= 1) return
    const dominant = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (Math.abs(dominant) < 1) return

    const m = motionRef.current
    cancelRoulette()
    m.velocity = 0

    // Discrete mouse wheel notch (>= 75px) steps cleanly by 1 album; smooth trackpad glides continuously
    const isDiscreteNotch = Math.abs(e.deltaY) >= 75 && Math.abs(e.deltaX) < 12
    if (isDiscreteNotch) {
      const nextInt = clampPos(Math.round(m.target) + Math.sign(dominant), items.length)
      m.target = nextInt
    } else {
      m.target = clampPos(m.target + dominant / 250, items.length)
      if (wheelSnapTimerRef.current) window.clearTimeout(wheelSnapTimerRef.current)
      wheelSnapTimerRef.current = window.setTimeout(() => {
        m.target = clampPos(Math.round(m.target), itemsCountRef.current)
        wheelSnapTimerRef.current = null
      }, 145)
    }
  }

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isActive || e.button !== 0) return
    const m = motionRef.current
    m.moved = false
    const target = e.target as HTMLElement
    if (target.closest('button') || target.closest('.cf-scrubber-zone')) return

    cancelRoulette()
    m.dragging = true
    m.startX = e.clientX
    m.lastX = e.clientX
    m.startPos = m.pos
    m.target = m.pos
    m.velocity = 0
    m.lastMoveTime = performance.now()
  }

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = motionRef.current
    if (!m.dragging) return
    const dx = e.clientX - m.startX
    if (Math.abs(dx) > 6) m.moved = true

    const now = performance.now()
    const stepPx = m.lastX - e.clientX
    const dtMs = Math.max(8, now - m.lastMoveTime)
    m.lastX = e.clientX
    m.lastMoveTime = now

    const pxPerItem = Math.max(150, coverSizeRef.current * 0.56)
    m.target = clampPos(m.startPos - dx / pxPerItem, itemsCountRef.current)
    m.velocity = Math.max(-0.55, Math.min(0.55, (stepPx / pxPerItem) * (16 / dtMs)))
  }

  const handleStagePointerUp = () => {
    const m = motionRef.current
    if (!m.dragging) return
    m.dragging = false
    if (Math.abs(m.velocity) < 0.04) {
      m.velocity = 0
      m.target = clampPos(Math.round(m.target), itemsCountRef.current)
    }
    if (m.moved) {
      window.setTimeout(() => {
        motionRef.current.moved = false
      }, 0)
    }
  }

  // Leica Precision Rail Scrubbing
  const scrubFromClientX = useCallback((clientX: number) => {
    const rail = railRef.current
    const count = itemsCountRef.current
    if (!rail || count <= 1) return
    const rect = rail.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
    motionRef.current.velocity = 0
    motionRef.current.target = ratio * (count - 1)
  }, [])

  const handleRailPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    cancelRoulette()
    if (items.length <= 1) return
    setScrubberDragging(true)
    scrubFromClientX(e.clientX)
    const onMove = (ev: PointerEvent) => scrubFromClientX(ev.clientX)
    const onUp = () => {
      setScrubberDragging(false)
      motionRef.current.target = clampPos(Math.round(motionRef.current.target), itemsCountRef.current)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const updateCenterTiltTarget = useCallback(
    (idx: number, clientX: number, clientY: number, pressedOverride?: boolean) => {
      if (idx !== activeIdxRef.current) return
      const m = motionRef.current
      if (m.dragging && m.moved) return
      // Measure against the un-tilted parent card frame so orbiting 360° at edges has ZERO wobble jitter
      const cardEl = cardRefs.current.get(idx) ?? coverBoxRefs.current.get(idx)
      if (!cardEl) return
      const rect = cardEl.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return

      const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width) * 2 - 1))
      const ny = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height) * 2 - 1))
      const dist = Math.min(1, Math.hypot(nx, ny))
      const shape = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 0.88)

      const t = tiltRef.current
      t.tiltedIdx = idx
      t.hovered = true
      if (typeof pressedOverride === 'boolean') t.pressed = pressedOverride

      const maxTilt = t.pressed ? 13.5 : 10.5
      // Press-in 360° physics: hovering/pressing any edge or corner pushes THAT side inward smoothly
      t.targetRy = shape(nx) * maxTilt
      t.targetRx = -shape(ny) * maxTilt
      t.targetTx = nx * (t.pressed ? 5.5 : 3.5)
      t.targetTy = ny * (t.pressed ? 5.5 : 3.5)
      t.targetSc = t.pressed ? 0.968 - dist * 0.012 : 0.992 - dist * 0.01
    },
    []
  )

  const relaxCenterTilt = useCallback((idx?: number) => {
    const t = tiltRef.current
    if (idx !== undefined && t.tiltedIdx !== idx) return
    t.hovered = false
    t.pressed = false
    t.targetRx = 0
    t.targetRy = 0
    t.targetSc = 1
    t.targetTx = 0
    t.targetTy = 0
  }, [])

  const handleCardClick = (item: CoverFlowItem, idx: number, e: React.MouseEvent) => {
    e.stopPropagation()
    cancelRoulette()
    if (motionRef.current.moved) return
    if (idx !== activeIdxRef.current) {
      motionRef.current.velocity = 0
      motionRef.current.target = idx
      return
    }
    const rect =
      cardRefs.current.get(idx)?.getBoundingClientRect() ??
      coverBoxRefs.current.get(idx)?.getBoundingClientRect()
    onOpenDetail(item, {
      palette: item.coverUrl ? COVER_PALETTE_CACHE.get(item.coverUrl) : undefined,
      rect: rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
        : undefined
    })
  }

  const handleQuickPlayClick = async (item: CoverFlowItem, e: React.MouseEvent) => {
    e.stopPropagation()
    motionRef.current.moved = false
    setQuickLoadingId(item.id)
    try {
      await onQuickPlayItem(item)
    } finally {
      setQuickLoadingId((cur) => (cur === item.id ? null : cur))
    }
  }

  const startIdx = Math.max(0, activeIdx - WINDOW_RADIUS)
  const endIdx = Math.min(displayItems.length - 1, activeIdx + WINDOW_RADIUS)
  const visibleIndices = useMemo(() => {
    const out: number[] = []
    if (collapseSnapshot) {
      const keepLast = Math.max(0, collapseSnapshot.keepCount - 1)
      const keepStart = Math.max(0, keepLast - 4)
      for (let i = keepStart; i <= keepLast && i < startIdx; i++) out.push(i)
    }
    for (let i = startIdx; i <= endIdx; i++) out.push(i)
    return out
  }, [startIdx, endIdx, collapseSnapshot])

  // Synchronously release foldCollapse ONLY AFTER React has unmounted extra cards from collapseSnapshot
  useLayoutEffect(() => {
    if (!collapseSnapshot && foldCollapseRef.current.finishing) {
      foldCollapseRef.current.active = false
      foldCollapseRef.current.finishing = false
      foldCollapseRef.current.progress = 0
      foldCollapseRef.current.rawProgress = 0
      layoutCards(motionRef.current.pos)
    }
  }, [collapseSnapshot, layoutCards])

  // Synchronously position newly mounted virtual cards BEFORE first paint so they never flash at center
  useLayoutEffect(() => {
    layoutCards(motionRef.current.pos)
  }, [visibleIndices, layoutCards])

  const activeItem = displayItems[activeIdx] ?? items[Math.min(activeIdx, items.length - 1)] ?? null
  const isItemCurrentSource = (item: CoverFlowItem): boolean => {
    if (!currentTrack) return false
    if (item.album) return currentTrack.albumId === item.album.id
    if (item.playlist) return playingPlaylistId === item.playlist.id
    return false
  }

  const padNum = (n: number) => String(n).padStart(2, '0')

  return (
    <div
      ref={stageRef}
      className="cf-stage-root"
      onDragStart={(e) => e.preventDefault()}
      onWheel={handleWheel}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onPointerLeave={handleStagePointerUp}
    >
      {/* Editorial Album Title + Artist positioned cleanly ABOVE the focal cover */}
      {activeItem && (
        <div
          className="cf-top-caption"
          style={{
            top: `calc(49% - ${Math.round(coverSize * 0.5) + 20}px)`
          }}
        >
          <div key={activeItem.id} className="cf-editorial-caption">
            <h1 className="cf-editorial-title">{activeItem.title}</h1>
            <p className="cf-editorial-sub">
              {activeItem.album && onOpenArtist && activeItem.subtitle ? (
                <>
                  {activeItem.subtitle
                    .split(/\s*(?:\/|、)\s*/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((artistName, i, arr) => (
                      <React.Fragment key={`${artistName}-${i}`}>
                        <button
                          type="button"
                          className="cf-editorial-artist-link"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation()
                            onOpenArtist(activeItem.album!.source, artistName)
                          }}
                          title={`查看歌手「${artistName}」主页`}
                        >
                          {artistName}
                        </button>
                        {i < arr.length - 1 && <span className="cf-editorial-sep"> / </span>}
                      </React.Fragment>
                    ))}
                  {activeItem.meta && <span className="cf-editorial-meta"> · {activeItem.meta}</span>}
                </>
              ) : (
                [activeItem.subtitle, activeItem.meta].filter(Boolean).join(' · ')
              )}
            </p>
          </div>
        </div>
      )}

      {/* Razor-thin glass horizon floor plane separating sleeves from reflections */}
      <div
        className="cf-floor-horizon"
        style={{
          top: `calc(49% + ${Math.round(coverSize * 0.5) + 1}px)`
        }}
        aria-hidden="true"
      />

      {/* 3D Perspective Cover Flow Track */}
      <div className="cf-perspective-viewport">
        {visibleIndices.map((idx) => {
          const item = displayItems[idx]
          if (!item) return null
          const isCenter = idx === activeIdx
          const isCurrent = isItemCurrentSource(item)
          const isThisPlaying = isCurrent && isPlaying
          const isQuickLoading = quickLoadingId === item.id
          const crispUrl = resolveFlowCoverUrl(item.coverUrl)
          // Native Apple Music animated cover ONLY for the currently playing album
          const itemMotionUrl =
            isActive && isCurrent && Boolean(item.album) ? currentMotionCoverUrl : null
          const isExpandingNewCard = expandRevealFrom !== null && idx >= expandRevealFrom
          const unfoldDelayMs = isExpandingNewCard ? Math.min(8, idx - expandRevealFrom) * 46 : 0

          return (
            <div
              key={item.id}
              ref={(el) => {
                if (el) cardRefs.current.set(idx, el)
                else cardRefs.current.delete(idx)
              }}
              className={`cf-card-3d ${isCenter ? 'is-center' : ''}`}
              style={
                {
                  width: coverSize,
                  height: coverSize,
                  marginLeft: -coverSize / 2,
                  marginTop: -coverSize / 2,
                  '--cf-unfold-delay': `${unfoldDelayMs}ms`
                } as React.CSSProperties
              }
              onClick={(e) => handleCardClick(item, idx, e)}
              onPointerEnter={(e) => {
                if (isCenter) {
                  setHoveredCenter(true)
                  updateCenterTiltTarget(idx, e.clientX, e.clientY, false)
                }
              }}
              onPointerMove={(e) => {
                if (isCenter) {
                  if (!hoveredCenter) setHoveredCenter(true)
                  updateCenterTiltTarget(idx, e.clientX, e.clientY)
                }
              }}
              onPointerDown={(e) => {
                if (isCenter && e.button === 0) {
                  updateCenterTiltTarget(idx, e.clientX, e.clientY, true)
                }
              }}
              onPointerUp={(e) => {
                if (isCenter) {
                  updateCenterTiltTarget(idx, e.clientX, e.clientY, false)
                }
              }}
              onPointerLeave={() => {
                if (isCenter) {
                  setHoveredCenter(false)
                  relaxCenterTilt(idx)
                }
              }}
              onPointerCancel={() => {
                if (isCenter) {
                  setHoveredCenter(false)
                  relaxCenterTilt(idx)
                }
              }}
            >
              {/* Primary 1:1 Vinyl Sleeve Artwork (constant URL = ZERO flash when pivoting to center!) */}
              <div
                ref={(el) => {
                  if (el) coverBoxRefs.current.set(idx, el)
                  else coverBoxRefs.current.delete(idx)
                }}
                className={`cf-cover-box ${isCenter ? 'is-center' : ''} ${isThisPlaying ? 'is-playing' : ''} ${
                  rouletteLandedId === item.id ? 'is-roulette-landed' : ''
                } ${isExpandingNewCard ? 'is-expand-unfold' : ''}`}
              >
                <CoverArt src={crispUrl} alt={item.title} eager motionUrl={itemMotionUrl} />

                {/* Studio directional shade (darkens angled wing sleeves, illuminates face-forward center) */}
                <div
                  ref={(el) => {
                    if (el) shadeRefs.current.set(idx, el)
                    else shadeRefs.current.delete(idx)
                  }}
                  className="cf-cover-shade"
                />

                {/* Focal Cover Play / Pause Button — reveals ONLY while cursor hovers the album */}
                {isCenter && (
                  <button
                    type="button"
                    className={`cf-center-play ${hoveredCenter || isQuickLoading ? 'is-visible' : ''}`}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      motionRef.current.moved = false
                    }}
                    onClick={(e) => void handleQuickPlayClick(item, e)}
                    title={
                      isThisPlaying
                        ? '暂停播放'
                        : isCurrent
                          ? '继续播放'
                          : '直接播放此专辑'
                    }
                  >
                    {isQuickLoading ? (
                      <Loader2 size={24} className="dock-mini-cover spinning" />
                    ) : isThisPlaying ? (
                      <Pause size={23} fill="currentColor" />
                    ) : (
                      <Play size={24} fill="currentColor" style={{ marginLeft: 3 }} />
                    )}
                  </button>
                )}
              </div>

              {/* Authentic Glossy Obsidian Floor Mirror Reflection (perspective-locked to same 3D plane!) */}
              <div
                ref={(el) => {
                  if (el) reflectionRefs.current.set(idx, el)
                  else reflectionRefs.current.delete(idx)
                }}
                className={`cf-reflection-box ${isExpandingNewCard ? 'is-expand-unfold' : ''}`}
                aria-hidden="true"
              >
                <div className="cf-reflection-flip">
                  <CoverArt src={crispUrl} alt="" eager />
                  {isCenter && (
                    <div
                      className={`cf-reflection-play-echo ${hoveredCenter || isQuickLoading ? 'is-visible' : ''}`}
                    />
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Redesigned Minimalist Bottom-Right Index & Precision Scrubber Dock */}
      {activeItem && (
        <div
          className="cf-corner-dock cf-scrubber-zone"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="cf-corner-count">
            {padNum(activeIdx + 1)}
            <span> / {padNum(items.length)}</span>
          </span>

          <div className="cf-corner-divider" aria-hidden="true" />

          <button
            type="button"
            className="cf-step-arrow"
            disabled={activeIdx <= 0}
            onClick={() => {
              cancelRoulette()
              motionRef.current.velocity = 0
              motionRef.current.target = clampPos(activeIdx - 1, items.length)
            }}
            aria-label="上一张"
          >
            <ChevronLeft size={13} />
          </button>

          <div
            ref={railRef}
            className={`cf-scrubber-rail ${scrubberDragging ? 'is-dragging' : ''}`}
            onPointerDown={handleRailPointerDown}
            role="slider"
            aria-label="浏览专辑进度"
            aria-valuemin={1}
            aria-valuemax={Math.max(1, items.length)}
            aria-valuenow={activeIdx + 1}
          >
            <div className="cf-scrubber-line" />
            <div ref={thumbRef} className={`cf-scrubber-thumb ${railMorphing ? 'is-rail-morphing' : ''}`} />
          </div>

          <button
            type="button"
            className="cf-step-arrow"
            disabled={activeIdx >= items.length - 1}
            onClick={() => {
              cancelRoulette()
              motionRef.current.velocity = 0
              motionRef.current.target = clampPos(activeIdx + 1, items.length)
            }}
            aria-label="下一张"
          >
            <ChevronRight size={13} />
          </button>

          {extraFooterControl && (
            <>
              <div className="cf-corner-divider" aria-hidden="true" />
              {extraFooterControl}
            </>
          )}
        </div>
      )}
    </div>
  )
}

interface RecordShelfProps {
  isVisible?: boolean
}

export const RecordShelf: React.FC<RecordShelfProps> = ({ isVisible = true }) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const space = useAppStore((s) => s.spaces[s.activeSource])
  const localFolders = useAppStore((s) => s.localFolders)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const currentMotionCoverUrl = useAppStore((s) => s.currentMotionCoverUrl)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const playerPalette = useAppStore((s) => s.playerPalette)
  const selectedAlbum = useAppStore((s) => s.selectedAlbum)
  const selectedPlaylist = useAppStore((s) => s.selectedPlaylist)
  const shelfReturnOrigin = useAppStore((s) => s.shelfReturnOrigin)
  const shelfFocusTargetId = useAppStore((s) => s.shelfFocusTargetId)
  const shelfFocusNonce = useAppStore((s) => s.shelfFocusNonce)
  const shelfReturnFirstNonce = useAppStore((s) => s.shelfReturnFirstNonce)
  const clearShelfReturnOrigin = useAppStore((s) => s.clearShelfReturnOrigin)
  const setShelfScrollLeft = useAppStore((s) => s.setShelfScrollLeft)

  const setShelfTab = useAppStore((s) => s.setShelfTab)
  const toggleExpandHiddenAlbums = useAppStore((s) => s.toggleExpandHiddenAlbums)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const openArtist = useAppStore((s) => s.openArtist)
  const openPlaylist = useAppStore((s) => s.openPlaylist)
  const openSearchView = useAppStore((s) => s.openSearchView)
  const openCollageView = useAppStore((s) => s.openCollageView)
  const pickAndAddLocalFolder = useAppStore((s) => s.pickAndAddLocalFolder)
  const refreshSource = useAppStore((s) => s.refreshSource)
  const setAuthModalSource = useAppStore((s) => s.setAuthModalSource)
  const createLocalPlaylist = useAppStore((s) => s.createLocalPlaylist)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const showToast = useAppStore((s) => s.showToast)

  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [creatingPl, setCreatingPl] = useState(false)
  const [shelfQuery, setShelfQuery] = useState('')
  const [albumRouletteSignal, setAlbumRouletteSignal] = useState(0)
  const [albumRouletteActive, setAlbumRouletteActive] = useState(false)
  const [tabPalettes, setTabPalettes] = useState<Record<ShelfTab, PaletteTheme>>(() => ({
    albums: shelfReturnOrigin?.palette ?? (currentTrack ? playerPalette : DEFAULT_PALETTE),
    playlists: {
      ...DEFAULT_PALETTE,
      bgPrimary: '#1e2742',
      bgSecondary: '#12182b',
      bgTertiary: '#090d1a',
      accent: '#7c8cf8',
      meshColors: ['#2c3a66', '#161f3a', '#4a5a9c', '#0d1326', '#7c8cf8']
    },
    colorwheel: buildColorWheelTheme(218, false),
    explore: {
      ...DEFAULT_PALETTE,
      bgPrimary: '#2a2018',
      bgSecondary: '#191310',
      bgTertiary: '#0d0a09',
      accent: '#e0a96d',
      meshColors: ['#443022', '#201713', '#6e4c32', '#120d0b', '#e0a96d']
    }
  }))
  const ambientPalette = tabPalettes[space.shelfTab] ?? tabPalettes.albums
  const [veilPalette, setVeilPalette] = useState<PaletteTheme | null>(
    shelfReturnOrigin?.palette ?? null
  )
  const [leavingTab, setLeavingTab] = useState<ShelfTab | null>(null)
  const [tabDir, setTabDir] = useState<'forward' | 'backward' | null>(null)
  const lastShelfTabRef = useRef<ShelfTab>(space.shelfTab)
  if (lastShelfTabRef.current !== space.shelfTab) {
    const prevTab = lastShelfTabRef.current
    lastShelfTabRef.current = space.shelfTab
    setTabDir(SHELF_TAB_INDEX[space.shelfTab] >= SHELF_TAB_INDEX[prevTab] ? 'forward' : 'backward')
    setLeavingTab(prevTab)
  }
  useEffect(() => {
    if (!leavingTab) return
    const timer = window.setTimeout(() => {
      setLeavingTab(null)
      setTabDir(null)
    }, 430)
    return () => window.clearTimeout(timer)
  }, [leavingTab])
  const isTabMounted = (tab: ShelfTab): boolean => space.shelfTab === tab || leavingTab === tab
  const paneClass = (tab: ShelfTab): string => {
    if (space.shelfTab === tab) {
      if (tabDir === 'forward') return 'shelf-tab-pane is-active is-enter-from-right'
      if (tabDir === 'backward') return 'shelf-tab-pane is-active is-enter-from-left'
      return 'shelf-tab-pane is-active'
    }
    if (leavingTab === tab) {
      return tabDir === 'forward'
        ? 'shelf-tab-pane is-leaving is-exit-to-left'
        : 'shelf-tab-pane is-leaving is-exit-to-right'
    }
    return 'shelf-tab-pane is-off-right'
  }

  const displayedAlbums: Album[] = useMemo(() => {
    const shelf = space.shelf
    if (!shelf) return []
    const allAlbums = [...shelf.visibleAlbums, ...shelf.hiddenAlbums]
    return space.expandedHiddenAlbums ? allAlbums : allAlbums.slice(0, shelf.maxDefaultCount)
  }, [space.shelf, space.expandedHiddenAlbums])

  const albumFlowItems: CoverFlowItem[] = useMemo(
    () =>
      displayedAlbums.map((a) => ({
        id: a.id,
        title: a.title,
        subtitle: a.artist,
        meta: a.year ? String(a.year) : undefined,
        coverUrl: a.coverUrl,
        album: a
      })),
    [displayedAlbums]
  )

  const playlistFlowItems: CoverFlowItem[] = useMemo(
    () =>
      space.playlists.map((p) => ({
        id: p.id,
        title: p.title,
        subtitle: p.creator || '精选歌单',
        meta: p.trackCount > 0 ? `${p.trackCount} 首` : undefined,
        coverUrl: p.coverUrl,
        playlist: p
      })),
    [space.playlists]
  )

  // Independent per-tab ambient palette extraction so each of the 4 tabs keeps its own preserved color
  const latestAuraUrlByTabRef = useRef<{ albums: string | null; playlists: string | null }>({
    albums: null,
    playlists: null
  })
  const updateTabPaletteFromCover = useCallback(
    (tab: 'albums' | 'playlists', item: CoverFlowItem | null) => {
      const url = item?.coverUrl
      if (!url) return
      latestAuraUrlByTabRef.current[tab] = url
      const cached = COVER_PALETTE_CACHE.get(url)
      if (cached) {
        setTabPalettes((prev) => (prev[tab] === cached ? prev : { ...prev, [tab]: cached }))
        return
      }
      void extractPaletteFromUrl(url).then((p) => {
        if (COVER_PALETTE_CACHE.size >= 64 && !COVER_PALETTE_CACHE.has(url)) {
          const oldest = COVER_PALETTE_CACHE.keys().next().value
          if (oldest) COVER_PALETTE_CACHE.delete(oldest)
        }
        COVER_PALETTE_CACHE.set(url, p)
        if (latestAuraUrlByTabRef.current[tab] === url) {
          setTabPalettes((prev) => ({ ...prev, [tab]: p }))
        }
      })
    },
    []
  )
  const handleAlbumFocusItemChange = useCallback(
    (item: CoverFlowItem | null) => updateTabPaletteFromCover('albums', item),
    [updateTabPaletteFromCover]
  )
  const handlePlaylistFocusItemChange = useCallback(
    (item: CoverFlowItem | null) => updateTabPaletteFromCover('playlists', item),
    [updateTabPaletteFromCover]
  )
  const handleColorWheelPaletteChange = useCallback((p: PaletteTheme) => {
    setTabPalettes((prev) => ({ ...prev, colorwheel: p }))
  }, [])
  const handleExplorePaletteChange = useCallback((p: PaletteTheme) => {
    setTabPalettes((prev) => ({ ...prev, explore: p }))
  }, [])

  useEffect(() => {
    if (!shelfReturnOrigin) return
    setVeilPalette(shelfReturnOrigin.palette)
    const timer = setTimeout(() => {
      setVeilPalette(null)
      clearShelfReturnOrigin()
    }, 420)
    return () => clearTimeout(timer)
  }, [shelfReturnOrigin, clearShelfReturnOrigin])

  const handleOpenAlbumItem = useCallback(
    (item: CoverFlowItem, origin: OpenDetailOrigin) => {
      if (item.album) void openAlbum(item.album, origin)
    },
    [openAlbum]
  )

  const handleOpenShelfArtist = useCallback(
    (source: MusicSource, artistName: string) => {
      void openArtist(source, artistName, undefined, ambientPalette)
    },
    [openArtist, ambientPalette]
  )

  const handleOpenPlaylistItem = useCallback(
    (item: CoverFlowItem, origin: OpenDetailOrigin) => {
      if (item.playlist) void openPlaylist(item.playlist, origin)
    },
    [openPlaylist]
  )

  const handleQuickPlayItem = useCallback(
    async (item: CoverFlowItem) => {
      const st = useAppStore.getState()
      if (item.album) {
        if (st.currentTrack && st.currentTrack.albumId === item.album.id) {
          await togglePlayPause()
          return
        }
        let tracks = item.album.tracks
        if ((!tracks || tracks.length === 0) && window.vinylAPI) {
          const full = await window.vinylAPI.getAlbumDetail(
            item.album.source,
            item.album.id,
            item.album
          )
          tracks = full?.tracks
        }
        if (tracks && tracks.length > 0) {
          await playTrackList(tracks, 0, false)
        } else {
          showToast('该专辑暂无可播放曲目')
        }
        return
      }

      if (item.playlist) {
        if (st.currentTrack && st.selectedPlaylist?.id === item.playlist.id) {
          await togglePlayPause()
          return
        }
        let tracks = item.playlist.tracks
        if ((!tracks || tracks.length === 0) && window.vinylAPI) {
          tracks = await window.vinylAPI.getPlaylistTracks(activeSource, item.playlist.id)
        }
        if (tracks && tracks.length > 0) {
          await playTrackList(tracks, 0, false)
        } else {
          showToast('该歌单暂无可播放曲目')
        }
      }
    },
    [activeSource, playTrackList, showToast, togglePlayPause]
  )

  const isLocalEmpty = activeSource === 'local' && localFolders.length === 0
  const isOnlineLoggedOut =
    activeSource !== 'local' && !(authStatuses[activeSource]?.loggedIn ?? false)

  const hiddenCount = space.shelf?.hiddenAlbums.length ?? 0

  return (
    <section className="shelf-scene cf-gallery-scene">
      {/* Vivid Chromatic Gallery Ambient Aura — independent & preserved per tab, seamless top-to-bottom */}
      <div
        className={`cf-ambient-aura ${
          space.shelfTab === 'colorwheel' || space.shelfTab === 'explore' ? 'is-fullbleed' : ''
        }`}
        style={
          {
            '--cf-aura-1': ambientPalette.meshColors?.[0] || ambientPalette.bgPrimary,
            '--cf-aura-2': ambientPalette.meshColors?.[1] || ambientPalette.bgSecondary,
            '--cf-aura-3':
              ambientPalette.accent || ambientPalette.meshColors?.[2] || ambientPalette.bgPrimary
          } as React.CSSProperties
        }
        aria-hidden="true"
      />

      {/* Dissolving ambient color veil carried back from AlbumDetail / Player */}
      {veilPalette && (
        <div
          className="shelf-return-veil"
          style={{
            background: `radial-gradient(circle at 24% 36%, ${veilPalette.bgPrimary} 0%, ${veilPalette.bgSecondary} 56%, ${veilPalette.bgTertiary} 100%)`
          }}
        />
      )}

      {/* Cinema Obsidian Side Vignettes */}
      <div className="cf-edge-vignette cf-edge-left" aria-hidden="true" />
      <div className="cf-edge-vignette cf-edge-right" aria-hidden="true" />

      {/* Standalone Home-Only Brand Mark in Top-Left */}
      <div className="shelf-brand-mark">
        <VinylLogo size={24} showWordmark />
      </div>

      {/* Minimalist Architectural Top Bar */}
      <div className="shelf-header cf-header">
        <div className="shelf-header-side" />

        <div className="shelf-center-stack cf-center-stack">
          {(() => {
            const tabOrder = ['albums', 'playlists', 'colorwheel', 'explore'] as const
            const activeTabIdx = Math.max(0, tabOrder.indexOf(space.shelfTab))
            return (
              <div className="segmented-tabs cf-segmented-tabs is-quad" role="tablist">
                <div
                  className="segmented-tab-indicator is-quad"
                  style={{ transform: `translate3d(${activeTabIdx * 100}%, 0, 0)` }}
                  aria-hidden="true"
                />
                <button
                  role="tab"
                  aria-selected={space.shelfTab === 'albums'}
                  className={`segmented-tab ${space.shelfTab === 'albums' ? 'active' : ''}`}
                  onClick={() => setShelfTab('albums')}
                >
                  专辑
                </button>
                <button
                  role="tab"
                  aria-selected={space.shelfTab === 'playlists'}
                  className={`segmented-tab ${space.shelfTab === 'playlists' ? 'active' : ''}`}
                  onClick={() => setShelfTab('playlists')}
                >
                  歌单
                </button>
                <button
                  role="tab"
                  aria-selected={space.shelfTab === 'colorwheel'}
                  className={`segmented-tab ${space.shelfTab === 'colorwheel' ? 'active' : ''}`}
                  onClick={() => setShelfTab('colorwheel')}
                >
                  色盘
                </button>
                <button
                  role="tab"
                  aria-selected={space.shelfTab === 'explore'}
                  className={`segmented-tab ${space.shelfTab === 'explore' ? 'active' : ''}`}
                  onClick={() => setShelfTab('explore')}
                >
                  探索
                </button>
              </div>
            )
          })()}

          {!isLocalEmpty && !isOnlineLoggedOut && (
            <div
              className={`cf-sub-pills ${space.shelfTab !== 'albums' ? 'is-hidden' : ''}`}
              aria-hidden={space.shelfTab !== 'albums'}
            >
              <button
                className="shelf-collage-btn cf-collage-pill"
                onClick={openCollageView}
                tabIndex={space.shelfTab !== 'albums' ? -1 : 0}
                title="将所有专辑排布成 360° 专辑墙浏览"
              >
                <LayoutGrid size={12} strokeWidth={2} />
                <span>专辑墙</span>
              </button>

              {albumFlowItems.length > 1 && (
                <button
                  type="button"
                  className={`shelf-collage-btn cf-collage-pill ${albumRouletteActive ? 'is-spinning' : ''}`}
                  onClick={() => setAlbumRouletteSignal((n) => n + 1)}
                  tabIndex={space.shelfTab !== 'albums' ? -1 : 0}
                  title="在当前排列的专辑中随机挑选一张"
                >
                  <Dices
                    size={12.5}
                    strokeWidth={2}
                    className={albumRouletteActive ? 'collage-roulette-sparkle' : ''}
                  />
                  <span>{albumRouletteActive ? '挑选中' : '随机选'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Quiet Minimal Utility Cluster (Compact Expanding Search + Ghost Sort & Refresh) */}
        <div className="shelf-header-side shelf-header-right">
          <form
            className="shelf-search-pill cf-search-pill"
            onSubmit={(e) => {
              e.preventDefault()
              const trimmed = shelfQuery.trim()
              openSearchView(trimmed || undefined)
              setShelfQuery('')
            }}
          >
            <Search size={14} strokeWidth={2} className="shelf-search-pill-icon" />
            <input
              value={shelfQuery}
              onChange={(e) => setShelfQuery(e.target.value)}
              placeholder={activeSource === 'local' ? '搜索本地歌曲...' : '搜索...'}
              className="shelf-search-pill-input"
              aria-label="搜索歌曲"
            />
          </form>

          <button
            className="cf-ghost-icon-btn"
            onClick={() => void refreshSource(activeSource)}
            title="刷新当前音源唱片"
          >
            <RefreshCw size={14.5} className={space.loading ? 'dock-mini-cover spinning' : ''} />
          </button>
        </div>
      </div>

      {/* Onboarding / Loading / Luxury 3D Cover Flow Stage */}
      {isLocalEmpty ? (
        <div className="onboarding-wrap">
          <div className="onboarding-card">
            <div className="onboarding-icon">
              <FolderPlus size={30} strokeWidth={1.6} />
            </div>
            <h2 style={{ fontSize: 22, fontWeight: 600, marginBottom: 10 }}>添加你的本地音乐库</h2>
            <p
              style={{
                fontSize: 14,
                lineHeight: 1.65,
                color: 'rgba(255,255,255,0.68)',
                marginBottom: 26
              }}
            >
              选择一个或多个本地音乐文件夹（支持 FLAC / MP3 / WAV / M4A / OGG 及同名 .lrc 歌词），
              自动生成 3D Cover Flow 唱片展台。
            </p>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="primary-pill-btn" onClick={() => void pickAndAddLocalFolder()}>
                <FolderPlus size={16} />
                选择本地音乐文件夹
              </button>
            </div>
          </div>
        </div>
      ) : isOnlineLoggedOut ? (
        <div className="onboarding-wrap">
          <div className="onboarding-card">
            <div className="onboarding-icon">
              <QrCode size={30} strokeWidth={1.6} />
            </div>
            <h2 style={{ fontSize: 22, fontWeight: 600, marginBottom: 10 }}>
              接入 {SOURCE_TITLES[activeSource as OnlineSource]} 个人曲库
            </h2>
            <p
              style={{
                fontSize: 14,
                lineHeight: 1.65,
                color: 'rgba(255,255,255,0.68)',
                marginBottom: 26
              }}
            >
              扫码登录你的个人账号后，将自动聚合你收藏的专辑与「我喜欢的音乐」，
              呈现在镜面 3D 唱片展台中。
            </p>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                className="primary-pill-btn"
                onClick={() => setAuthModalSource(activeSource as OnlineSource)}
              >
                <QrCode size={16} />
                扫码登录 {SOURCE_TITLES[activeSource as OnlineSource]}
              </button>
            </div>
          </div>
        </div>
      ) : space.loading && !space.loaded ? (
        <div className="onboarding-wrap">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
            <Loader2 size={30} className="dock-mini-cover spinning" />
            <span style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.56)', letterSpacing: '0.04em' }}>
              正在陈列唱片展台...
            </span>
          </div>
        </div>
      ) : (
        <div className="shelf-switch-stage">
          {/* Albums Cover Flow Pane */}
          {isTabMounted('albums') && (
            <div className={paneClass('albums')} aria-hidden={space.shelfTab !== 'albums'}>
              {albumFlowItems.length === 0 ? (
                <div className="onboarding-wrap">
                  <div className="onboarding-card">
                    <h3 style={{ fontSize: 18, marginBottom: 8 }}>当前空间暂无可展示的专辑</h3>
                    <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.62)', marginBottom: 20 }}>
                      {activeSource === 'local'
                        ? '所选文件夹中未发现受支持的音频文件，请添加包含音乐的目录。'
                        : '你可以通过右上角搜索任意专辑独立播放，或切换到「歌单」浏览。'}
                    </p>
                    <button className="secondary-pill-btn" onClick={() => openSearchView()}>
                      <Search size={15} />
                      搜索专辑与歌曲
                    </button>
                  </div>
                </div>
              ) : (
                <CoverFlowStage
                  isActive={isVisible && space.shelfTab === 'albums'}
                  sourceKey={`${activeSource}:albums`}
                  items={albumFlowItems}
                  initialIndex={space.scrollLeft}
                  focusId={shelfFocusTargetId ?? undefined}
                  focusNonce={shelfFocusNonce}
                  currentTrack={currentTrack}
                  currentMotionCoverUrl={currentMotionCoverUrl}
                  isPlaying={isPlaying}
                  rouletteSignal={albumRouletteSignal}
                  returnFirstSignal={shelfReturnFirstNonce}
                  onRouletteActiveChange={setAlbumRouletteActive}
                  onSaveIndex={setShelfScrollLeft}
                  onFocusItemChange={handleAlbumFocusItemChange}
                  onOpenDetail={handleOpenAlbumItem}
                  onOpenArtist={handleOpenShelfArtist}
                  onQuickPlayItem={handleQuickPlayItem}
                  extraFooterControl={
                    hiddenCount > 0 ? (
                      <button
                        type="button"
                        className="cf-footer-chip"
                        onClick={toggleExpandHiddenAlbums}
                        title={
                          space.expandedHiddenAlbums
                            ? '收起至前 30 张专辑'
                            : `展开全部隐藏的 ${hiddenCount} 张专辑`
                        }
                      >
                        {space.expandedHiddenAlbums ? '收起' : `+${hiddenCount}`}
                      </button>
                    ) : null
                  }
                />
              )}
            </div>
          )}

          {/* Playlists Cover Flow Pane */}
          {isTabMounted('playlists') && (
            <div className={paneClass('playlists')} aria-hidden={space.shelfTab !== 'playlists'}>
              {playlistFlowItems.length === 0 ? (
                <div className="onboarding-wrap">
                  <div className="onboarding-card">
                    <h3 style={{ fontSize: 18, marginBottom: 8 }}>暂无歌单</h3>
                    <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.62)', marginBottom: 20 }}>
                      {activeSource === 'local'
                        ? '创建一个本地歌单来收藏你最常听的曲目。'
                        : '当前账号下暂未读取到公开歌单。'}
                    </p>
                    {activeSource === 'local' && (
                      <button
                        className="primary-pill-btn"
                        onClick={() => void createLocalPlaylist('我的精选歌单')}
                      >
                        <Plus size={15} />
                        新建本地歌单
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <CoverFlowStage
                  isActive={isVisible && space.shelfTab === 'playlists'}
                  sourceKey={`${activeSource}:playlists`}
                  items={playlistFlowItems}
                  initialIndex={0}
                  focusId={
                    (space.shelfTab === 'playlists' ? shelfReturnOrigin?.itemId : undefined) ??
                    selectedPlaylist?.id
                  }
                  currentTrack={currentTrack}
                  currentMotionCoverUrl={null}
                  isPlaying={isPlaying}
                  playingPlaylistId={selectedPlaylist?.id}
                  onFocusItemChange={handlePlaylistFocusItemChange}
                  onOpenDetail={handleOpenPlaylistItem}
                  onQuickPlayItem={handleQuickPlayItem}
                  extraFooterControl={
                    activeSource === 'local' ? (
                      creatingPl ? (
                        <form
                          className="cf-new-playlist-form"
                          onSubmit={async (e) => {
                            e.preventDefault()
                            if (!newPlaylistName.trim()) {
                              setCreatingPl(false)
                              return
                            }
                            await createLocalPlaylist(newPlaylistName.trim())
                            setNewPlaylistName('')
                            setCreatingPl(false)
                          }}
                        >
                          <input
                            autoFocus
                            value={newPlaylistName}
                            onChange={(e) => setNewPlaylistName(e.target.value)}
                            onBlur={() => {
                              if (!newPlaylistName.trim()) setCreatingPl(false)
                            }}
                            placeholder="输入歌单名后回车..."
                            className="cf-new-playlist-input"
                          />
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="cf-footer-chip"
                          onClick={() => setCreatingPl(true)}
                          title="新建本地歌单"
                        >
                          <Plus size={12} />
                          <span>新建</span>
                        </button>
                      )
                    ) : null
                  }
                />
              )}
            </div>
          )}

          {/* Color Wheel Chroma Radio Pane */}
          {isTabMounted('colorwheel') && (
            <div className={paneClass('colorwheel')} aria-hidden={space.shelfTab !== 'colorwheel'}>
              <ColorWheelView
                isActive={isVisible && space.shelfTab === 'colorwheel'}
                onPaletteChange={handleColorWheelPaletteChange}
              />
            </div>
          )}

          {/* Personalized Account Explore Pane */}
          {isTabMounted('explore') && (
            <div className={paneClass('explore')} aria-hidden={space.shelfTab !== 'explore'}>
              <ExploreView
                isActive={isVisible && space.shelfTab === 'explore'}
                onPaletteChange={handleExplorePaletteChange}
              />
            </div>
          )}
        </div>
      )}
    </section>
  )
}
