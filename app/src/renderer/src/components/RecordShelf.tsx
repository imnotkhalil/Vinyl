import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Dices,
  Disc3,
  FolderPlus,
  LayoutGrid,
  Loader2,
  Palette,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  X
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
import { extractAlbumChroma, getCachedAlbumChroma } from '../utils/albumChroma'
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
  sortKey?: string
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
  sortKey = 'default',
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
  const [reorderSnapshot, setReorderSnapshot] = useState<CoverFlowItem[] | null>(null)
  const displayItems = collapseSnapshot
    ? collapseSnapshot.items
    : reorderSnapshot ?? items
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
  const wakeLoopRef = useRef<() => void>(() => {})
  const prevItemsRef = useRef<CoverFlowItem[]>(items)
  const prevItemsLenRef = useRef<number>(items.length)
  const [expandRevealFrom, setExpandRevealFrom] = useState<number | null>(null)
  const [railMorphing, setRailMorphing] = useState(false)
  const foldCollapseRef = useRef({
    active: false,
    finishing: false,
    inPlace: false,
    keepCount: 0,
    prevCount: 0,
    startAt: 0,
    tuckMs: 380,
    startPos: 0,
    targetPos: 0,
    tuckProgress: 0,
    rawProgress: 0,
    auraSynced: false
  })

  const reorderAnimRef = useRef({
    active: false,
    phase: 'out' as 'out' | 'in',
    startAt: 0,
    outMs: 220,
    inMs: 360,
    progress: 0,
    fromPos: 0,
    toPos: 0
  })

  const computeCoverPose = useCallback((d: number, size: number) => {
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

    const opacity = absD <= 6.2 ? 1 : Math.max(0, 1 - (absD - 6.2) / 1.8)
    const zIndex = Math.round(600 - absD * 22)
    return { absD, tx, tz, rotY, sc, opacity, zIndex }
  }, [])

  const layoutCards = useCallback((pos: number) => {
    const size = coverSizeRef.current
    const fc = foldCollapseRef.current
    const keepLast = Math.max(0, fc.keepCount - 1)
    const effectiveCount = fc.active
      ? Math.max(1, fc.prevCount + (fc.keepCount - fc.prevCount) * fc.tuckProgress)
      : itemsCountRef.current

    // Update Leica scrubber thumb directly in DOM at 120fps
    if (thumbRef.current && effectiveCount > 1) {
      const ratio = fc.active && fc.inPlace
        ? Math.max(
            0,
            Math.min(
              1,
              (fc.startPos / Math.max(1, fc.prevCount - 1)) * (1 - fc.tuckProgress) +
                1 * fc.tuckProgress
            )
          )
        : Math.max(0, Math.min(1, pos / (effectiveCount - 1)))
      thumbRef.current.style.left = `${(ratio * 100).toFixed(3)}%`
    } else if (thumbRef.current) {
      thumbRef.current.style.left = '50%'
    }

    // Direct in-place collapse when user is past #30 (zero long rewind across dozens of albums):
    // Side albums around the current album fold directly into the current center album, then #30 & its left wing unfurl cleanly.
    if (fc.active && fc.inPlace) {
      const p = fc.rawProgress
      const curIdx = Math.round(fc.startPos)
      const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)
      const easeOut = (u: number) => 1 - Math.pow(1 - u, 3)
      const tuck1 = easeInOut(Math.min(1, Math.max(0, p / 0.56)))
      const reveal2 = easeOut(Math.min(1, Math.max(0, (p - 0.4) / 0.6)))
      const smoothP = easeInOut(p)

      cardRefs.current.forEach((el, idx) => {
        const shade = shadeRefs.current.get(idx)
        const refl = reflectionRefs.current.get(idx)

        if (idx >= fc.keepCount) {
          const base = computeCoverPose(idx - fc.startPos, size)
          if (idx === curIdx) {
            // Current focal album stays grounded at center while neighbors tuck behind it, then slips behind #30
            const settle = Math.min(1, p / 0.44)
            const dissolve = Math.min(1, Math.max(0, (p - 0.44) / 0.26))
            const tz = -14 * settle - 40 * dissolve
            const sc = 1 - 0.04 * settle - 0.08 * dissolve
            const opacity = Math.max(0, 1 - dissolve)
            const zIndex = p < 0.44 ? 600 : 550

            el.style.transform = `translate3d(0px, 0, ${tz.toFixed(2)}px) rotateY(0deg) scale(${sc.toFixed(4)})`
            el.style.zIndex = String(zIndex)
            el.style.opacity = opacity.toFixed(3)
            el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'
            if (shade) shade.style.opacity = (0.35 * dissolve).toFixed(3)
            if (refl) refl.style.opacity = Math.max(0, 1 - Math.min(1, p / 0.58)).toFixed(3)
            return
          }

          // Extra wing sleeves around current album tuck directly behind current center album
          const orderFromCur = Math.min(14, Math.abs(idx - curIdx))
          const tx = base.tx * (1 - tuck1)
          const tz = base.tz + (-20 - orderFromCur * 3 - base.tz) * tuck1
          const rotY = base.rotY * (1 - tuck1)
          const sc = base.sc + (0.9 - base.sc) * tuck1
          const zIndex = 580 - orderFromCur * 6
          const tuckAlpha = tuck1 < 0.66 ? 1 : Math.max(0, 1 - (tuck1 - 0.66) / 0.34)
          const opacity = base.opacity * tuckAlpha

          el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
          el.style.zIndex = String(zIndex)
          el.style.opacity = opacity.toFixed(3)
          el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'
          if (shade) {
            const baseShade =
              base.absD < 0.04 ? 0 : Math.min(0.58, base.absD * 0.105 + Math.min(0.24, base.absD * 0.26))
            shade.style.opacity = Math.min(0.84, baseShade + (0.82 - baseShade) * tuck1).toFixed(3)
          }
          if (refl) refl.style.opacity = Math.max(0, 1 - tuck1 / 0.58).toFixed(3)
          return
        }

        // Kept sleeves (#1..#30): if already visible on the left wing, glide smoothly to destination;
        // otherwise remain hidden until extra sleeves tuck away, then unfurl cleanly from behind #30.
        const startBase = computeCoverPose(idx - fc.startPos, size)
        const dest = computeCoverPose(idx - keepLast, size)
        if (startBase.opacity > 0.01) {
          const tx = startBase.tx + (dest.tx - startBase.tx) * smoothP
          const tz = startBase.tz + (dest.tz - startBase.tz) * smoothP
          const rotY = startBase.rotY + (dest.rotY - startBase.rotY) * smoothP
          const sc = startBase.sc + (dest.sc - startBase.sc) * smoothP
          const opacity = startBase.opacity + (dest.opacity - startBase.opacity) * smoothP
          const zIndex = idx === keepLast && p >= 0.44 ? 600 : Math.round(startBase.zIndex + (dest.zIndex - startBase.zIndex) * smoothP)

          el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
          el.style.zIndex = String(zIndex)
          el.style.opacity = opacity.toFixed(3)
          el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'
          if (shade) {
            const s0 = startBase.absD < 0.04 ? 0 : Math.min(0.58, startBase.absD * 0.105 + Math.min(0.24, startBase.absD * 0.26))
            const s1 = dest.absD < 0.04 ? 0 : Math.min(0.58, dest.absD * 0.105 + Math.min(0.24, dest.absD * 0.26))
            shade.style.opacity = (s0 + (s1 - s0) * smoothP).toFixed(3)
          }
          if (refl && refl.style.opacity !== '') refl.style.opacity = ''
          return
        }

        if (p <= 0.4) {
          el.style.opacity = '0'
          el.style.visibility = 'hidden'
          el.style.zIndex = '480'
          if (refl) refl.style.opacity = '0'
          return
        }

        if (idx === keepLast) {
          const tz = -22 * (1 - reveal2)
          const sc = 0.94 + 0.06 * reveal2
          const opacity = Math.min(1, (p - 0.4) / 0.24)
          el.style.transform = `translate3d(0px, 0, ${tz.toFixed(2)}px) rotateY(0deg) scale(${sc.toFixed(4)})`
          el.style.zIndex = '600'
          el.style.opacity = opacity.toFixed(3)
          el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'
          if (shade) shade.style.opacity = '0'
          if (refl) refl.style.opacity = opacity.toFixed(3)
          return
        }

        const tx = dest.tx * reveal2
        const tz = -24 + (dest.tz + 24) * reveal2
        const rotY = dest.rotY * reveal2
        const sc = 0.9 + (dest.sc - 0.9) * reveal2
        const alpha = Math.min(1, Math.max(0, (p - 0.48) / 0.3))
        const opacity = dest.opacity * alpha

        el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
        el.style.zIndex = String(dest.zIndex)
        el.style.opacity = opacity.toFixed(3)
        el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'
        if (shade) {
          const shadeAlpha =
            dest.absD < 0.04 ? 0 : Math.min(0.58, dest.absD * 0.105 + Math.min(0.24, dest.absD * 0.26))
          shade.style.opacity = shadeAlpha.toFixed(3)
        }
        if (refl) refl.style.opacity = alpha.toFixed(3)
      })
      return
    }

    const lastPose = fc.active ? computeCoverPose(keepLast - pos, size) : null
    const ra = reorderAnimRef.current

    if (!fc.active && ra.active) {
      const u = ra.progress
      cardRefs.current.forEach((el, idx) => {
        const base = computeCoverPose(idx - pos, size)
        const shade = shadeRefs.current.get(idx)
        const refl = reflectionRefs.current.get(idx)

        if (ra.phase === 'out') {
          const delay = Math.min(0.22, base.absD * 0.032)
          const local = Math.min(1, Math.max(0, (u - delay) / Math.max(0.2, 1 - delay)))
          const ease = local * local * (3 - 2 * local)
          const tx = base.tx * (1 - 0.28 * ease)
          const tz = base.tz - 76 * ease
          const rotY = base.rotY * (1 + 0.14 * ease)
          const sc = base.sc * (1 - 0.09 * ease)
          const opacity = base.opacity * (1 - ease)

          el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
          el.style.zIndex = String(base.zIndex)
          el.style.opacity = opacity.toFixed(3)
          el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'
          if (shade) {
            const baseShade =
              base.absD < 0.04 ? 0 : Math.min(0.58, base.absD * 0.105 + Math.min(0.24, base.absD * 0.26))
            shade.style.opacity = Math.min(0.75, baseShade + 0.32 * ease).toFixed(3)
          }
          if (refl) refl.style.opacity = Math.max(0, 1 - ease * 1.15).toFixed(3)
          return
        }

        // Phase 'in': center album leads first, outer spectrum sleeves fan outward in a silky 3D ripple wave
        const delay = Math.min(0.26, base.absD * 0.042)
        const local = Math.min(1, Math.max(0, (u - delay) / Math.max(0.2, 1 - delay)))
        const ease = 1 - Math.pow(1 - local, 3.2)
        const tx = base.tx * (0.68 + 0.32 * ease)
        const tz = base.tz - 68 * (1 - ease)
        const rotY = base.rotY * (1.14 - 0.14 * ease)
        const sc = base.sc * (0.91 + 0.09 * ease)
        const opacity = base.opacity * Math.min(1, local * 1.35)

        el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
        el.style.zIndex = String(base.zIndex)
        el.style.opacity = opacity.toFixed(3)
        el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'
        if (shade) {
          const baseShade =
            base.absD < 0.04 ? 0 : Math.min(0.58, base.absD * 0.105 + Math.min(0.24, base.absD * 0.26))
          shade.style.opacity = (baseShade + 0.24 * (1 - ease)).toFixed(3)
        }
        if (refl) refl.style.opacity = Math.min(1, local * 1.25).toFixed(3)
      })
      return
    }

    cardRefs.current.forEach((el, idx) => {
      const base = computeCoverPose(idx - pos, size)
      const isFoldingOut = fc.active && idx >= fc.keepCount && lastPose !== null && fc.tuckProgress > 0

      if (isFoldingOut && lastPose) {
        // True physical 3D accordion tuck behind opaque sleeve #30:
        // Extra sleeves (#31+) glide smoothly behind #30 in strict back-to-front order (zero crossfade/ghosting),
        // darken naturally into #30's shadow, and dissolve only once fully occluded behind #30's cover.
        const t = fc.tuckProgress
        const orderDepth = Math.min(18, idx - keepLast)
        const tx = base.tx + (lastPose.tx - base.tx) * t
        const tz = base.tz + (lastPose.tz - 20 - orderDepth * 2.5 - base.tz) * t
        const rotY = base.rotY + (lastPose.rotY - base.rotY) * t
        const sc = base.sc + (lastPose.sc * 0.91 - base.sc) * t
        const zIndex = Math.min(base.zIndex, lastPose.zIndex - 1 - orderDepth)
        const tuckAlpha = t < 0.72 ? 1 : Math.max(0, 1 - (t - 0.72) / 0.28)
        const opacity = base.opacity * tuckAlpha

        el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, ${tz.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(4)})`
        el.style.zIndex = String(zIndex)
        el.style.opacity = opacity.toFixed(3)
        el.style.visibility = opacity <= 0.002 ? 'hidden' : 'visible'

        const shade = shadeRefs.current.get(idx)
        if (shade) {
          const baseShade =
            base.absD < 0.04 ? 0 : Math.min(0.58, base.absD * 0.105 + Math.min(0.24, base.absD * 0.26))
          shade.style.opacity = Math.min(0.84, baseShade + (0.82 - baseShade) * t).toFixed(3)
        }
        const refl = reflectionRefs.current.get(idx)
        if (refl) {
          refl.style.opacity = Math.max(0, 1 - t / 0.65).toFixed(3)
        }
        return
      }

      el.style.transform = `translate3d(${base.tx.toFixed(2)}px, 0, ${base.tz.toFixed(2)}px) rotateY(${base.rotY.toFixed(2)}deg) scale(${base.sc.toFixed(4)})`
      el.style.zIndex = String(base.zIndex)
      el.style.opacity = base.opacity.toFixed(3)
      el.style.visibility = base.opacity <= 0.002 ? 'hidden' : 'visible'

      const shade = shadeRefs.current.get(idx)
      if (shade) {
        const shadeAlpha =
          base.absD < 0.04 ? 0 : Math.min(0.58, base.absD * 0.105 + Math.min(0.24, base.absD * 0.26))
        shade.style.opacity = shadeAlpha.toFixed(3)
      }
      const refl = reflectionRefs.current.get(idx)
      if (refl && refl.style.opacity !== '') {
        refl.style.opacity = ''
      }
    })
  }, [computeCoverPose])

  // Reset / restore position cleanly when switching source or tab, and smoothly animate sort switches & >30 album expand/collapse
  const lastSourceKeyRef = useRef(sourceKey)
  const lastSortKeyRef = useRef(sortKey)
  useLayoutEffect(() => {
    const isSourceSwitch = lastSourceKeyRef.current !== sourceKey
    const isSortSwitch = !isSourceSwitch && lastSortKeyRef.current !== sortKey
    lastSourceKeyRef.current = sourceKey
    lastSortKeyRef.current = sortKey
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
      foldCollapseRef.current.finishing = false
      foldCollapseRef.current.tuckProgress = 0
      reorderAnimRef.current.active = false
      reorderAnimRef.current.progress = 0
      setCollapseSnapshot(null)
      setReorderSnapshot(null)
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

    if (isSortSwitch && prevItems.length > 0 && items.length > 0) {
      if (expandTimerRef.current) {
        window.clearTimeout(expandTimerRef.current)
        expandTimerRef.current = null
      }
      foldCollapseRef.current.active = false
      foldCollapseRef.current.finishing = false
      foldCollapseRef.current.tuckProgress = 0
      setCollapseSnapshot(null)
      setExpandRevealFrom(null)
      setHoveredCenter(false)

      // Pre-decode the incoming first 8 covers so Phase 2 fan-out arrives 100% crisp with zero pop-in
      for (let i = 0; i < Math.min(8, items.length); i++) {
        const url = resolveFlowCoverUrl(items[i]?.coverUrl)
        if (url) {
          const img = new Image()
          img.src = url
        }
      }

      setRailMorphing(true)
      setReorderSnapshot(prevItems)
      reorderAnimRef.current = {
        active: true,
        phase: 'out',
        startAt: performance.now(),
        outMs: 220,
        inMs: 360,
        progress: 0,
        fromPos: m.pos,
        toPos: 0
      }
      m.dragging = false
      m.velocity = 0
      m.target = m.pos
      layoutCards(m.pos)
      wakeLoopRef.current()
      return
    }

    const curIdx = clampPos(Math.round(m.pos), Math.max(1, prevLen))
    const isExpanding = prevLen > 0 && items.length > prevLen
    const isCollapsing = prevLen > 0 && items.length < prevLen

    if (isExpanding) {
      if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current)
      foldCollapseRef.current.active = false
      foldCollapseRef.current.finishing = false
      foldCollapseRef.current.tuckProgress = 0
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
      wakeLoopRef.current()
      return
    }

    if (isCollapsing) {
      if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current)
      setExpandRevealFrom(null)

      const keepCount = items.length
      const keepLast = Math.max(0, keepCount - 1)
      const startPos = m.pos
      const targetPos = Math.min(startPos, keepLast)
      const hasVisibleExtras = startPos + WINDOW_RADIUS >= keepCount

      if (!hasVisibleExtras) {
        // Extra sleeves (#31+) are completely offscreen to the right; no visual tuck needed
        foldCollapseRef.current.active = false
        foldCollapseRef.current.finishing = false
        foldCollapseRef.current.tuckProgress = 0
        setCollapseSnapshot(null)
        setRailMorphing(true)
        expandTimerRef.current = window.setTimeout(() => {
          setRailMorphing(false)
          expandTimerRef.current = null
        }, 420)
        m.target = targetPos
        m.velocity = 0
        layoutCards(m.pos)
        return
      }

      // Pre-decode landing neighborhood around #30 so covers unfurling at center are 100% crisp
      for (let i = Math.max(0, keepLast - 6); i <= keepLast; i++) {
        const url = resolveFlowCoverUrl(items[i]?.coverUrl)
        if (url) {
          const img = new Image()
          img.src = url
        }
      }

      // Direct in-place collapse when past #30 (no jumping through dozens of intermediate albums);
      // when already within #1..#30, right-wing extra sleeves (#31+) tuck straight behind #30.
      const inPlace = startPos > keepLast + 0.01
      const tuckMs = inPlace ? 480 : 380

      setRailMorphing(true)
      setHoveredCenter(false)
      setCollapseSnapshot({ items: prevItems, keepCount })
      foldCollapseRef.current = {
        active: true,
        finishing: false,
        inPlace,
        keepCount,
        prevCount: prevLen,
        startAt: performance.now(),
        tuckMs,
        startPos,
        targetPos,
        tuckProgress: 0,
        rawProgress: 0,
        auraSynced: false
      }
      m.dragging = false
      m.target = targetPos
      m.velocity = 0
      layoutCards(m.pos)
      wakeLoopRef.current()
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
  }, [sourceKey, sortKey, items.length])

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
    wakeLoopRef.current()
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
    wakeLoopRef.current()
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
    wakeLoopRef.current()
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
    // During high-speed roulette whip, collapse rewind, or sort transition, hold off ambient color extraction until midpoint
    if (
      (!rouletteRef.current.active || rouletteRef.current.auraSynced) &&
      !foldCollapseRef.current.active &&
      !reorderAnimRef.current.active
    ) {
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
    let idleFrames = 0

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
      const ra = reorderAnimRef.current
      const count = itemsCountRef.current

      if (count > 0) {
        if (fc.active) {
          if (fc.finishing) {
            // Waiting for React to unmount collapseSnapshot: keep extra cards (#31+) locked invisible so ZERO end-of-collapse flash occurs
            fc.rawProgress = 1
            fc.tuckProgress = 1
            layoutCards(fc.targetPos)
          } else {
            const elapsed = Math.max(0, now - fc.startAt)
            const rawP = Math.min(1, elapsed / Math.max(1, fc.tuckMs))
            fc.rawProgress = rawP
            fc.tuckProgress =
              rawP < 0.5 ? 4 * rawP * rawP * rawP : 1 - Math.pow(-2 * rawP + 2, 3) / 2

            if (fc.inPlace) {
              // Stay anchored in-place at startPos during tuck, switching focus cleanly once #30 steps forward
              m.pos = rawP >= 0.44 ? fc.targetPos : fc.startPos
              if (rawP >= 0.44 && !fc.auraSynced) {
                fc.auraSynced = true
                const targetIdx = clampPos(Math.round(fc.targetPos), Math.max(1, fc.keepCount))
                if (targetIdx !== activeIdxRef.current) {
                  activeIdxRef.current = targetIdx
                  setActiveIdx(targetIdx)
                  setHoveredCenter(false)
                }
                onFocusItemChange?.(latestItemsRef.current[targetIdx] ?? null, targetIdx)
              }
            } else {
              m.pos = fc.targetPos
            }

            m.target = fc.targetPos
            m.velocity = 0
            layoutCards(m.pos)

            if (rawP >= 1) {
              // Keep fc.active = true + fc.finishing = true until React finishes unmounting extra cards in useLayoutEffect!
              fc.finishing = true
              fc.rawProgress = 1
              fc.tuckProgress = 1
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
        } else if (ra.active) {
          const elapsed = Math.max(0, now - ra.startAt)
          if (ra.phase === 'out') {
            const u = Math.min(1, elapsed / Math.max(1, ra.outMs))
            ra.progress = u
            layoutCards(ra.fromPos)
            if (u >= 1) {
              ra.phase = 'in'
              ra.startAt = now
              ra.progress = 0
              m.pos = ra.toPos
              m.target = ra.toPos
              m.velocity = 0
              activeIdxRef.current = ra.toPos
              setActiveIdx(ra.toPos)
              setReorderSnapshot(null)
              onFocusItemChange?.(latestItemsRef.current[ra.toPos] ?? null, ra.toPos)
              layoutCards(ra.toPos)
            }
          } else {
            const u = Math.min(1, elapsed / Math.max(1, ra.inMs))
            ra.progress = u
            layoutCards(ra.toPos)
            if (u >= 1) {
              ra.active = false
              ra.progress = 0
              setRailMorphing(false)
              layoutCards(ra.toPos)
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

      const isMotionBusy =
        fc.active ||
        ra.active ||
        r.active ||
        m.dragging ||
        Math.abs(m.velocity) > 0.0015 ||
        Math.abs(m.target - m.pos) > 0.0005 ||
        isActiveTilt

      if (isMotionBusy) {
        idleFrames = 0
        rafId = backgrounded ? 0 : requestAnimationFrame(tick)
      } else {
        idleFrames += 1
        // Sleep rAF completely after 8 settled frames (~0% idle CPU/GPU on Home gallery!)
        rafId = !backgrounded && idleFrames < 8 ? requestAnimationFrame(tick) : 0
      }
    }

    const startLoop = () => {
      idleFrames = 0
      if (rafId || backgrounded) return
      lastTs = performance.now()
      rafId = requestAnimationFrame(tick)
    }

    wakeLoopRef.current = startLoop

    const unsubVis = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stopLoop()
      else startLoop()
    })

    startLoop()
    return () => {
      wakeLoopRef.current = () => {}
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
        wakeLoopRef.current()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        cancelRoulette()
        motionRef.current.velocity = 0
        motionRef.current.target = clampPos(Math.round(motionRef.current.target) - 1, count)
        wakeLoopRef.current()
      } else if (e.key === 'Home') {
        e.preventDefault()
        cancelRoulette()
        motionRef.current.velocity = 0
        motionRef.current.target = 0
        wakeLoopRef.current()
      } else if (e.key === 'End') {
        e.preventDefault()
        cancelRoulette()
        motionRef.current.velocity = 0
        motionRef.current.target = count - 1
        wakeLoopRef.current()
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
        wakeLoopRef.current()
        wheelSnapTimerRef.current = null
      }, 145)
    }
    wakeLoopRef.current()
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
    wakeLoopRef.current()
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
    wakeLoopRef.current()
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
      wakeLoopRef.current()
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
      wakeLoopRef.current()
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
    wakeLoopRef.current()
  }, [])

  const handleCardClick = (item: CoverFlowItem, idx: number, e: React.MouseEvent) => {
    e.stopPropagation()
    cancelRoulette()
    if (motionRef.current.moved) return
    if (idx !== activeIdxRef.current) {
      motionRef.current.velocity = 0
      motionRef.current.target = idx
      wakeLoopRef.current()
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
      const keepStart = Math.max(0, keepLast - WINDOW_RADIUS)
      const originCenter = Math.round(foldCollapseRef.current.startPos)
      const originStart = Math.max(0, originCenter - WINDOW_RADIUS)
      const originEnd = Math.min(displayItems.length - 1, originCenter + WINDOW_RADIUS)
      const seen = new Set<number>()
      for (let i = keepStart; i <= keepLast; i++) {
        seen.add(i)
        out.push(i)
      }
      for (let i = originStart; i <= originEnd; i++) {
        if (!seen.has(i)) {
          seen.add(i)
          out.push(i)
        }
      }
      for (let i = startIdx; i <= endIdx; i++) {
        if (!seen.has(i)) {
          seen.add(i)
          out.push(i)
        }
      }
      return out
    }
    for (let i = startIdx; i <= endIdx; i++) out.push(i)
    return out
  }, [startIdx, endIdx, collapseSnapshot, displayItems.length])

  // Synchronously release foldCollapse ONLY AFTER React has unmounted extra cards from collapseSnapshot
  useLayoutEffect(() => {
    if (!collapseSnapshot && foldCollapseRef.current.finishing) {
      foldCollapseRef.current.active = false
      foldCollapseRef.current.finishing = false
      foldCollapseRef.current.inPlace = false
      foldCollapseRef.current.tuckProgress = 0
      foldCollapseRef.current.rawProgress = 0
      layoutCards(motionRef.current.pos)
    }
  }, [collapseSnapshot, layoutCards])

  // Synchronously position newly mounted virtual cards BEFORE first paint so they never flash at center
  useLayoutEffect(() => {
    layoutCards(motionRef.current.pos)
  }, [visibleIndices, reorderSnapshot, layoutCards])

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
  const openCalendarView = useAppStore((s) => s.openCalendarView)
  const pickAndAddLocalFolder = useAppStore((s) => s.pickAndAddLocalFolder)
  const refreshSource = useAppStore((s) => s.refreshSource)
  const setAuthModalSource = useAppStore((s) => s.setAuthModalSource)
  const createLocalPlaylist = useAppStore((s) => s.createLocalPlaylist)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const showToast = useAppStore((s) => s.showToast)
  const availableUpdate = useAppStore((s) => s.availableUpdate)
  const updateBannerDismissed = useAppStore((s) => s.updateBannerDismissed)
  const openSettingsAtVersion = useAppStore((s) => s.openSettingsAtVersion)
  const dismissUpdateBanner = useAppStore((s) => s.dismissUpdateBanner)

  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [creatingPl, setCreatingPl] = useState(false)
  const [shelfQuery, setShelfQuery] = useState('')
  const [albumRouletteSignal, setAlbumRouletteSignal] = useState(0)
  const [albumRouletteActive, setAlbumRouletteActive] = useState(false)
  const [sortAlbumsByColor, setSortAlbumsByColor] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('vinyl_shelf_sort_by_color_v1') === '1'
    } catch {
      return false
    }
  })
  const [chromaSortTick, setChromaSortTick] = useState(0)
  const [chromaSorting, setChromaSorting] = useState(false)

  const handleToggleColorSort = () => {
    const next = !sortAlbumsByColor
    const hasHidden = (space.shelf?.hiddenAlbums.length ?? 0) > 0
    setSortAlbumsByColor(next)
    try {
      window.localStorage.setItem('vinyl_shelf_sort_by_color_v1', next ? '1' : '0')
    } catch {
      // ignore
    }
    if (next) {
      // Rainbow color sort expands ALL albums by default so the entire library forms one continuous spectrum
      if (hasHidden && !space.expandedHiddenAlbums) {
        toggleExpandHiddenAlbums()
      }
      if (space.shelfTab !== 'albums') {
        setShelfTab('albums')
      }
      showToast('已展开全部专辑并按封面色彩光谱排列')
    } else {
      // Restoring default order collapses cleanly back to the default 30 albums
      if (hasHidden && space.expandedHiddenAlbums) {
        toggleExpandHiddenAlbums()
      }
      showToast('已恢复默认顺序（30 张专辑）')
    }
  }

  // If color sort was persisted ON across app restart or source switch, keep all albums expanded automatically
  useEffect(() => {
    const hasHidden = (space.shelf?.hiddenAlbums.length ?? 0) > 0
    if (sortAlbumsByColor && hasHidden && !space.expandedHiddenAlbums) {
      toggleExpandHiddenAlbums()
    }
  }, [sortAlbumsByColor, activeSource, space.shelf?.hiddenAlbums.length, space.expandedHiddenAlbums, toggleExpandHiddenAlbums])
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
    setLeavingTab(prevTab === space.shelfTab ? null : prevTab)
  }
  useEffect(() => {
    if (!leavingTab) return
    const timer = window.setTimeout(() => {
      setLeavingTab(null)
      setTabDir(null)
    }, 190)
    return () => window.clearTimeout(timer)
  }, [leavingTab, space.shelfTab])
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

  const rawDisplayedAlbums: Album[] = useMemo(() => {
    const shelf = space.shelf
    if (!shelf) return []
    const allAlbums = [...shelf.visibleAlbums, ...shelf.hiddenAlbums]
    return sortAlbumsByColor || space.expandedHiddenAlbums
      ? allAlbums
      : allAlbums.slice(0, shelf.maxDefaultCount)
  }, [space.shelf, space.expandedHiddenAlbums, sortAlbumsByColor])

  // When Rainbow Color Sort is enabled, extract any uncached album cover chromas in small non-blocking batches
  useEffect(() => {
    if (!sortAlbumsByColor || rawDisplayedAlbums.length === 0) {
      setChromaSorting(false)
      return
    }
    const missing = rawDisplayedAlbums.filter(
      (a) => Boolean(a.coverUrl) && !getCachedAlbumChroma(a.coverUrl)
    )
    if (missing.length === 0) {
      setChromaSorting(false)
      return
    }
    let cancelled = false
    setChromaSorting(true)
    const run = async () => {
      const batchSize = 6
      for (let i = 0; i < missing.length; i += batchSize) {
        if (cancelled) return
        const chunk = missing.slice(i, i + batchSize)
        await Promise.all(chunk.map((a) => extractAlbumChroma(a.coverUrl).catch(() => null)))
        if (!cancelled) {
          setChromaSortTick((n) => n + 1)
        }
      }
      if (!cancelled) setChromaSorting(false)
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [sortAlbumsByColor, rawDisplayedAlbums])

  const displayedAlbums: Album[] = useMemo(() => {
    if (!sortAlbumsByColor) return rawDisplayedAlbums
    // Rainbow spectrum order: chromatic hues 0°..360° (red -> orange -> yellow -> green -> cyan -> blue -> violet -> rose),
    // followed by monochrome covers sorted bright-to-dark, then any covers without artwork.
    return [...rawDisplayedAlbums].sort((a, b) => {
      const ca = getCachedAlbumChroma(a.coverUrl)
      const cb = getCachedAlbumChroma(b.coverUrl)
      if (!ca && !cb) return 0
      if (!ca) return 1
      if (!cb) return -1
      if (ca.isMono !== cb.isMono) return ca.isMono ? 1 : -1
      if (ca.isMono && cb.isMono) return cb.light - ca.light
      const bucketA = Math.floor(ca.hue / 10)
      const bucketB = Math.floor(cb.hue / 10)
      if (bucketA !== bucketB) return bucketA - bucketB
      if (Math.abs(ca.hue - cb.hue) > 1.5) return ca.hue - cb.hue
      return cb.light - ca.light
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawDisplayedAlbums, sortAlbumsByColor, chromaSortTick])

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

  const isScrollTab = space.shelfTab === 'colorwheel' || space.shelfTab === 'explore'

  return (
    <section
      className={`shelf-scene cf-gallery-scene ${isScrollTab ? 'is-scroll-tab' : ''}`}
    >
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

      {/* Standalone Home-Only Brand Mark in Top-Left (click to open Listening Calendar) + Optional New-Version Prompt Pill */}
      <div className="shelf-brand-mark">
        <button
          type="button"
          className="shelf-brand-trigger"
          onClick={() => openCalendarView()}
          title="查看听歌时光日历与使用时长"
          aria-label="打开听歌时光日历"
        >
          <VinylLogo size={24} showWordmark />
        </button>
        {availableUpdate?.status === 'available' && !updateBannerDismissed && (
          <div className="shelf-update-pill">
            <button
              type="button"
              className="shelf-update-pill-main"
              onClick={() => openSettingsAtVersion()}
              title={`发现新版本 v${availableUpdate.latestVersion}，点击前往下载更新`}
            >
              <span className="shelf-update-dot" aria-hidden="true" />
              <span>有新版本 v{availableUpdate.latestVersion}</span>
              <ArrowUpRight size={12} className="shelf-update-arrow" />
            </button>
            <button
              type="button"
              className="shelf-update-pill-close"
              onClick={(e) => {
                e.stopPropagation()
                dismissUpdateBanner()
              }}
              aria-label="暂时关闭更新提示"
              title="暂时关闭"
            >
              <X size={11} />
            </button>
          </div>
        )}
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
            type="button"
            className={`cf-ghost-icon-btn ${sortAlbumsByColor ? 'is-color-sort-active' : ''}`}
            onClick={handleToggleColorSort}
            aria-pressed={sortAlbumsByColor}
            title={
              sortAlbumsByColor
                ? '当前按封面色彩光谱排列专辑（点击恢复默认顺序）'
                : '按封面色彩光谱排列专辑'
            }
          >
            {chromaSorting ? (
              <Loader2 size={14.5} className="dock-mini-cover spinning" />
            ) : (
              <Palette size={14.5} />
            )}
          </button>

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
          <div className="crystal-shelf-skeleton" aria-busy="true" aria-label="正在陈列唱片展台">
            <div className="crystal-shelf-sk-stage">
              <div className="crystal-shelf-sk-sleeve is-left crystal-sk" />
              <div className="crystal-shelf-sk-sleeve is-center crystal-sk" />
              <div className="crystal-shelf-sk-sleeve is-right crystal-sk" />
            </div>
            <div className="crystal-shelf-sk-caption">
              <div className="crystal-sk crystal-sk-bar is-title" />
              <div className="crystal-sk crystal-sk-bar is-sub" />
            </div>
            <span className="crystal-shelf-sk-label">正在陈列唱片展台...</span>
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
                    <div className="onboarding-icon" aria-hidden="true">
                      <Disc3 size={28} strokeWidth={1.6} />
                    </div>
                    <h3 className="onboarding-title">当前空间暂无可展示的专辑</h3>
                    <p className="onboarding-desc">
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
                  sortKey={sortAlbumsByColor ? 'color' : 'default'}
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
                    <div className="onboarding-icon" aria-hidden="true">
                      <LayoutGrid size={26} strokeWidth={1.6} />
                    </div>
                    <h3 className="onboarding-title">暂无歌单</h3>
                    <p className="onboarding-desc">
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
