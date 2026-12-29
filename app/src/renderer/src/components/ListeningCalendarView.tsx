import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Disc3,
  Flame,
  Grid2X2,
  Loader2,
  Music2,
  Play,
  Sparkles
} from 'lucide-react'
import type {
  Album,
  ListeningCalendarSummary,
  ListeningDayDetail,
  ListeningDaySummary
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { CoverArt } from './CoverArt'
import { LiveEqualizerBars } from './LiveEqualizerBars'
import { SourceBrandLogo } from './SourceBrandLogo'
import { SOURCE_META } from './SourceSwitcherBar'

type CalendarDisplayMode = 'cover' | 'heat' | 'year'

interface HeatColorPreset {
  id: string
  label: string
  hex: string
}

const HEAT_COLOR_STORAGE_KEY = 'vinyl_calendar_heat_color_v1'

const HEAT_COLOR_PRESETS: HeatColorPreset[] = [
  { id: 'silver', label: '冰川银辉', hex: '#e2e8f0' },
  { id: 'ocean', label: '深海蔚蓝', hex: '#38bdf8' },
  { id: 'emerald', label: '翡翠森林', hex: '#34d399' },
  { id: 'violet', label: '紫罗兰霓', hex: '#a78bfa' },
  { id: 'rose', label: '玫瑰晚霞', hex: '#fb7185' },
  { id: 'coral', label: '炽热珊瑚', hex: '#fb923c' },
  { id: 'amber', label: '琥珀鎏金', hex: '#f5ca7a' }
]

function normalizeHexColor(input: string): string {
  const cleaned = input.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toLowerCase()
  return HEAT_COLOR_PRESETS[0].hex
}

function hexToRgbTriplet(hex: string): string {
  const norm = normalizeHexColor(hex)
  const r = Number.parseInt(norm.slice(1, 3), 16)
  const g = Number.parseInt(norm.slice(3, 5), 16)
  const b = Number.parseInt(norm.slice(5, 7), 16)
  return `${r}, ${g}, ${b}`
}

function readStoredHeatColor(): string {
  try {
    const raw = window.localStorage.getItem(HEAT_COLOR_STORAGE_KEY)
    if (raw) return normalizeHexColor(raw)
  } catch {
    // ignore storage failures
  }
  return HEAT_COLOR_PRESETS[0].hex
}

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']
const WEEKDAY_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function toDateKey(y: number, mZeroBased: number, d: number): string {
  return `${y}-${String(mZeroBased + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function getTodayDateKey(): string {
  const now = new Date()
  return toDateKey(now.getFullYear(), now.getMonth(), now.getDate())
}

function parseDateKey(key: string): { year: number; month: number; day: number; weekday: number } {
  const [y, m, d] = key.split('-').map((n) => Number(n))
  const dt = new Date(y, (m || 1) - 1, d || 1)
  return {
    year: dt.getFullYear(),
    month: dt.getMonth(),
    day: dt.getDate(),
    weekday: dt.getDay()
  }
}

function formatCompactDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  if (s <= 0) return '0m'
  if (s < 60) return `${s}s`
  const totalMin = Math.floor(s / 60)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

function formatReadableDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  if (s <= 0) return '0 分钟'
  if (s < 60) return `${s} 秒`
  const totalMin = Math.floor(s / 60)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m} 分钟`
  if (m === 0) return `${h} 小时`
  return `${h} 小时 ${m} 分钟`
}

function formatTrackDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  if (s < 60) return `${s} 秒`
  const m = Math.floor(s / 60)
  const rem = s % 60
  if (m >= 60) {
    const h = Math.floor(m / 60)
    const mm = m % 60
    return `${h}h ${mm}m`
  }
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`
}

function resolveHeatLevel(sec: number, maxSec: number): 0 | 1 | 2 | 3 | 4 {
  if (sec <= 0) return 0
  // Hybrid absolute + relative thresholds so even light listening days show pleasing contrast
  const ref = Math.max(maxSec, 3600)
  const ratio = sec / ref
  if (sec >= 5400 || ratio >= 0.72) return 4
  if (sec >= 2400 || ratio >= 0.42) return 3
  if (sec >= 600 || ratio >= 0.16) return 2
  return 1
}

interface CalendarGridCell {
  dateKey: string
  dayNum: number
  inCurrentMonth: boolean
  isToday: boolean
  isFuture: boolean
}

function buildMonthCells(year: number, month: number, todayKey: string): CalendarGridCell[] {
  const firstOfMonth = new Date(year, month, 1)
  // Monday = 0 .. Sunday = 6
  const startOffset = (firstOfMonth.getDay() + 6) % 7
  const startDate = new Date(year, month, 1 - startOffset)
  const cells: CalendarGridCell[] = []
  for (let i = 0; i < 42; i++) {
    const dt = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i)
    const dateKey = toDateKey(dt.getFullYear(), dt.getMonth(), dt.getDate())
    cells.push({
      dateKey,
      dayNum: dt.getDate(),
      inCurrentMonth: dt.getMonth() === month,
      isToday: dateKey === todayKey,
      isFuture: dateKey > todayKey
    })
  }
  return cells
}

interface YearWeekColumn {
  weekIndex: number
  monthLabel?: string
  days: Array<{
    dateKey: string
    inYear: boolean
    isToday: boolean
    isFuture: boolean
  }>
}

function buildYearWeeks(year: number, todayKey: string): YearWeekColumn[] {
  const jan1 = new Date(year, 0, 1)
  const dec31 = new Date(year, 11, 31)
  const startOffset = (jan1.getDay() + 6) % 7
  const cursor = new Date(year, 0, 1 - startOffset)
  const weeks: YearWeekColumn[] = []
  let seenMonths = new Set<number>()
  let weekIdx = 0

  while (cursor <= dec31 || weeks.length < 52) {
    const days: YearWeekColumn['days'] = []
    let monthLabel: string | undefined
    for (let d = 0; d < 7; d++) {
      const dt = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + d)
      const inYear = dt.getFullYear() === year
      const dateKey = toDateKey(dt.getFullYear(), dt.getMonth(), dt.getDate())
      if (inYear && dt.getDate() <= 7 && !seenMonths.has(dt.getMonth())) {
        seenMonths.add(dt.getMonth())
        monthLabel = `${dt.getMonth() + 1}月`
      }
      days.push({
        dateKey,
        inYear,
        isToday: dateKey === todayKey,
        isFuture: dateKey > todayKey
      })
    }
    weeks.push({ weekIndex: weekIdx++, monthLabel, days })
    cursor.setDate(cursor.getDate() + 7)
    if (cursor.getFullYear() > year && cursor.getDay() === 1) break
    if (weekIdx > 54) break
  }
  return weeks
}

interface ListeningCalendarViewProps {
  isVisible: boolean
}

export const ListeningCalendarView: React.FC<ListeningCalendarViewProps> = ({ isVisible }) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const space = useAppStore((s) => s.spaces[s.activeSource])
  const detailAutoOpenPlayer = useAppStore((s) => s.settings.detailPlayAutoOpenPlayer !== false)

  const openAlbum = useAppStore((s) => s.openAlbum)
  const playTrackList = useAppStore((s) => s.playTrackList)

  const todayKey = getTodayDateKey()
  const todayParsed = parseDateKey(todayKey)

  const [displayMode, setDisplayMode] = useState<CalendarDisplayMode>('cover')
  const [heatColorHex, setHeatColorHex] = useState<string>(() => readStoredHeatColor())
  const [viewYear, setViewYear] = useState(todayParsed.year)
  const [viewMonth, setViewMonth] = useState(todayParsed.month)
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey)
  const [hoveredYearDay, setHoveredYearDay] = useState<string | null>(null)

  const handleSelectHeatColor = useCallback((hex: string) => {
    const next = normalizeHexColor(hex)
    setHeatColorHex(next)
    try {
      window.localStorage.setItem(HEAT_COLOR_STORAGE_KEY, next)
    } catch {
      // ignore storage failures
    }
  }, [])

  const heatColorRgb = useMemo(() => hexToRgbTriplet(heatColorHex), [heatColorHex])
  const isCustomHeatColor = useMemo(
    () => !HEAT_COLOR_PRESETS.some((p) => p.hex.toLowerCase() === heatColorHex.toLowerCase()),
    [heatColorHex]
  )

  const [summary, setSummary] = useState<ListeningCalendarSummary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(true)
  const [dayDetail, setDayDetail] = useState<ListeningDayDetail | null>(null)
  const [dayLoading, setDayLoading] = useState(false)

  const sourceMeta = SOURCE_META[activeSource]

  const fetchSummary = useCallback(async (silent = false) => {
    if (!window.vinylAPI) return
    if (!silent) setSummaryLoading(true)
    try {
      const data = await window.vinylAPI.getListeningCalendar(activeSource)
      setSummary(data)
    } catch {
      // ignore
    } finally {
      if (!silent) setSummaryLoading(false)
    }
  }, [activeSource])

  const fetchDay = useCallback(
    async (dateKey: string, silent = false) => {
      if (!window.vinylAPI) return
      if (!silent) setDayLoading(true)
      try {
        const detail = await window.vinylAPI.getListeningDayDetail(activeSource, dateKey)
        setDayDetail(detail)
      } catch {
        // ignore
      } finally {
        if (!silent) setDayLoading(false)
      }
    },
    [activeSource]
  )

  useEffect(() => {
    if (!isVisible) return
    void fetchSummary(false)
    void fetchDay(selectedDateKey, false)
  }, [isVisible, activeSource, fetchSummary, fetchDay, selectedDateKey])

  // Gently refresh live stats while playing so today's duration updates in real time
  useEffect(() => {
    if (!isVisible || !isPlaying) return
    const timer = window.setInterval(() => {
      void fetchSummary(true)
      if (selectedDateKey === getTodayDateKey()) {
        void fetchDay(selectedDateKey, true)
      }
    }, 12_000)
    return () => window.clearInterval(timer)
  }, [isVisible, isPlaying, selectedDateKey, fetchSummary, fetchDay])

  const dayMap = useMemo(() => {
    const map = new Map<string, ListeningDaySummary>()
    if (summary) {
      for (const d of summary.days) {
        map.set(d.dateKey, d)
      }
    }
    return map
  }, [summary])

  const monthCells = useMemo(
    () => buildMonthCells(viewYear, viewMonth, todayKey),
    [viewYear, viewMonth, todayKey]
  )

  const yearWeeks = useMemo(() => buildYearWeeks(viewYear, todayKey), [viewYear, todayKey])

  const monthStats = useMemo(() => {
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`
    let totalSec = 0
    let activeDays = 0
    let maxSec = 0
    for (const [k, v] of dayMap.entries()) {
      if (k.startsWith(prefix)) {
        totalSec += v.listenedSec
        if (v.listenedSec > 0) activeDays += 1
        if (v.listenedSec > maxSec) maxSec = v.listenedSec
      }
    }
    return { totalSec, activeDays, maxSec }
  }, [dayMap, viewYear, viewMonth])

  const yearStats = useMemo(() => {
    const prefix = `${viewYear}-`
    let totalSec = 0
    let activeDays = 0
    let maxSec = 0
    const monthlyTotals = new Array<number>(12).fill(0)
    for (const [k, v] of dayMap.entries()) {
      if (k.startsWith(prefix)) {
        totalSec += v.listenedSec
        if (v.listenedSec > 0) activeDays += 1
        if (v.listenedSec > maxSec) maxSec = v.listenedSec
        const mIdx = Number(k.slice(5, 7)) - 1
        if (mIdx >= 0 && mIdx < 12) monthlyTotals[mIdx] += v.listenedSec
      }
    }
    const maxMonthSec = Math.max(1, ...monthlyTotals)
    return { totalSec, activeDays, maxSec, monthlyTotals, maxMonthSec }
  }, [dayMap, viewYear])

  const handlePrevPeriod = () => {
    if (displayMode === 'year') {
      setViewYear((y) => y - 1)
      return
    }
    if (viewMonth === 0) {
      setViewYear((y) => y - 1)
      setViewMonth(11)
    } else {
      setViewMonth((m) => m - 1)
    }
  }

  const handleNextPeriod = () => {
    if (displayMode === 'year') {
      setViewYear((y) => y + 1)
      return
    }
    if (viewMonth === 11) {
      setViewYear((y) => y + 1)
      setViewMonth(0)
    } else {
      setViewMonth((m) => m + 1)
    }
  }

  const handleJumpToday = () => {
    const nowKey = getTodayDateKey()
    const p = parseDateKey(nowKey)
    setViewYear(p.year)
    setViewMonth(p.month)
    setSelectedDateKey(nowKey)
  }

  const handleSelectDay = (dateKey: string) => {
    setSelectedDateKey(dateKey)
    const p = parseDateKey(dateKey)
    if (displayMode !== 'year' && (p.year !== viewYear || p.month !== viewMonth)) {
      setViewYear(p.year)
      setViewMonth(p.month)
    }
  }

  const handleOpenTopAlbum = () => {
    const topAlb = dayDetail?.topAlbum
    if (!topAlb) return
    const existing = [
      ...(space.shelf?.visibleAlbums ?? []),
      ...(space.shelf?.hiddenAlbums ?? [])
    ].find((a) => a.id === topAlb.id)

    const fallbackAlbum: Album = existing ?? {
      id: topAlb.id,
      source: activeSource,
      title: topAlb.title,
      artist: topAlb.artist,
      coverUrl: topAlb.coverUrl,
      trackCount: topAlb.trackCount,
      totalPlayCount: 0,
      collectedTrackCount: topAlb.trackCount
    }
    void openAlbum(fallbackAlbum)
  }

  const handlePlayTopAlbumDayTracks = () => {
    const topAlb = dayDetail?.topAlbum
    if (!topAlb || !dayDetail) return
    const matching = dayDetail.tracks
      .filter((t) => t.track.albumId === topAlb.id || t.track.albumTitle === topAlb.title)
      .map((t) => t.track)
    const list = matching.length > 0 ? matching : dayDetail.tracks.map((t) => t.track)
    if (list.length > 0) {
      void playTrackList(list, 0, detailAutoOpenPlayer)
    }
  }

  const selectedParsed = parseDateKey(selectedDateKey)
  const selectedIsToday = selectedDateKey === todayKey
  const selectedSummary = dayMap.get(selectedDateKey)
  const hoveredYearSummary = hoveredYearDay ? dayMap.get(hoveredYearDay) : null

  return (
    <section
      className="vcal-scene"
      style={
        {
          '--vcal-glow': sourceMeta.glowColor,
          '--vcal-ring': sourceMeta.ringColor,
          '--vcal-heat-hex': heatColorHex,
          '--vcal-heat-rgb': heatColorRgb
        } as React.CSSProperties
      }
    >
      <div className="vcal-aurora vcal-aurora-a" aria-hidden="true" />
      <div className="vcal-aurora vcal-aurora-b" aria-hidden="true" />

      <div className="vcal-scroll-shell">
        <div className="vcal-container">
          {/* Header Row */}
          <header className="vcal-header">
            <div className="vcal-title-block">
              <SourceBrandLogo source={activeSource} size={34} shape="squircle" />
              <div>
                <h1 className="vcal-title">听歌时光日历</h1>
                <div className="vcal-subtitle">
                  <span>{sourceMeta.label}</span>
                  <span className="vcal-dot">·</span>
                  <span>仅记录真实播放时长 · 按当前音源独立统计</span>
                </div>
              </div>
            </div>

            {/* 3-Way Liquid Glass Display Switcher */}
            <div className="segmented-tabs vcal-mode-tabs" role="tablist" aria-label="日历显示模式">
              <div
                className="segmented-tab-indicator vcal-mode-indicator"
                style={{
                  transform: `translate3d(${
                    (displayMode === 'cover' ? 0 : displayMode === 'heat' ? 1 : 2) * 100
                  }%, 0, 0)`
                }}
                aria-hidden="true"
              />
              <button
                type="button"
                role="tab"
                aria-selected={displayMode === 'cover'}
                className={`segmented-tab ${displayMode === 'cover' ? 'active' : ''}`}
                onClick={() => setDisplayMode('cover')}
              >
                <Disc3 size={14} />
                <span>唱片月历</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={displayMode === 'heat'}
                className={`segmented-tab ${displayMode === 'heat' ? 'active' : ''}`}
                onClick={() => setDisplayMode('heat')}
              >
                <Grid2X2 size={14} />
                <span>玻璃热力</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={displayMode === 'year'}
                className={`segmented-tab ${displayMode === 'year' ? 'active' : ''}`}
                onClick={() => setDisplayMode('year')}
              >
                <Calendar size={14} />
                <span>年度 365 天</span>
              </button>
            </div>
          </header>

          {/* 4 KPI Glass Summary Cards */}
          <div className="vcal-kpi-grid">
            <div className="vcal-kpi-card">
              <div className="vcal-kpi-label">
                <Clock size={13} />
                <span>累计听歌时长</span>
              </div>
              <div className="vcal-kpi-value">
                {summaryLoading && !summary ? (
                  <span className="crystal-sk crystal-sk-kpi" />
                ) : (
                  formatReadableDuration(summary?.totalListenedSec ?? 0)
                )}
              </div>
              <div className="vcal-kpi-meta">{sourceMeta.label} 全部历史累计</div>
            </div>

            <div className="vcal-kpi-card">
              <div className="vcal-kpi-label">
                <Sparkles size={13} />
                <span>{displayMode === 'year' ? `${viewYear} 年累计` : `${viewMonth + 1} 月累计`}</span>
              </div>
              <div className="vcal-kpi-value">
                {summaryLoading && !summary ? (
                  <span className="crystal-sk crystal-sk-kpi" />
                ) : (
                  formatReadableDuration(
                    displayMode === 'year' ? yearStats.totalSec : monthStats.totalSec
                  )
                )}
              </div>
              <div className="vcal-kpi-meta">
                {displayMode === 'year'
                  ? `今年共听歌 ${yearStats.activeDays} 天`
                  : `本月共听歌 ${monthStats.activeDays} 天`}
              </div>
            </div>

            <div className="vcal-kpi-card">
              <div className="vcal-kpi-label">
                <Flame size={13} />
                <span>连续听歌天数</span>
              </div>
              <div className="vcal-kpi-value">
                {summaryLoading && !summary ? (
                  <span className="crystal-sk crystal-sk-kpi is-short" />
                ) : (
                  <>
                    {summary?.currentStreak ?? 0} <small>天</small>
                  </>
                )}
              </div>
              <div className="vcal-kpi-meta">历史最长连续 {summary?.longestStreak ?? 0} 天</div>
            </div>

            <div className="vcal-kpi-card">
              <div className="vcal-kpi-label">
                <Music2 size={13} />
                <span>累计活跃天数</span>
              </div>
              <div className="vcal-kpi-value">
                {summaryLoading && !summary ? (
                  <span className="crystal-sk crystal-sk-kpi is-short" />
                ) : (
                  <>
                    {summary?.activeDays ?? 0} <small>天</small>
                  </>
                )}
              </div>
              <div className="vcal-kpi-meta">
                今日已听 {formatCompactDuration(dayMap.get(todayKey)?.listenedSec ?? 0)}
              </div>
            </div>
          </div>

          {/* Main Split Workspace: Calendar Canvas (Left) + Daily Archive Panel (Right) */}
          <div className="vcal-main-grid">
            {/* Left: Calendar Stage */}
            <div className="vcal-calendar-card">
              <div className="vcal-cal-toolbar">
                <div className="vcal-cal-nav">
                  <button
                    type="button"
                    className="glass-circle-btn vcal-nav-btn"
                    onClick={handlePrevPeriod}
                    aria-label={displayMode === 'year' ? '上一年' : '上个月'}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <div className="vcal-period-label">
                    {displayMode === 'year'
                      ? `${viewYear} 年`
                      : `${viewYear} 年 ${viewMonth + 1} 月`}
                  </div>
                  <button
                    type="button"
                    className="glass-circle-btn vcal-nav-btn"
                    onClick={handleNextPeriod}
                    aria-label={displayMode === 'year' ? '下一年' : '下个月'}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>

                <div className="vcal-toolbar-right">
                  {summaryLoading && <Loader2 size={14} className="vcal-spin" />}
                  {(displayMode === 'heat' || displayMode === 'year') && (
                    <div className="vcal-heat-palette" role="group" aria-label="热力图配色">
                      {HEAT_COLOR_PRESETS.map((preset) => {
                        const active = preset.hex.toLowerCase() === heatColorHex.toLowerCase()
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={`vcal-heat-swatch ${active ? 'is-active' : ''}`}
                            style={{ '--swatch-color': preset.hex } as React.CSSProperties}
                            onClick={() => handleSelectHeatColor(preset.hex)}
                            title={`${preset.label}（玻璃热力与年度同步）`}
                            aria-label={`热力图配色：${preset.label}`}
                            aria-pressed={active}
                          />
                        )
                      })}
                      <label
                        className={`vcal-heat-swatch is-custom ${isCustomHeatColor ? 'is-active' : ''}`}
                        style={
                          isCustomHeatColor
                            ? ({ '--swatch-color': heatColorHex } as React.CSSProperties)
                            : undefined
                        }
                        title="自定义热力图颜色（玻璃热力与年度同步）"
                      >
                        <input
                          type="color"
                          className="vcal-heat-color-input"
                          value={heatColorHex}
                          onChange={(e) => handleSelectHeatColor(e.target.value)}
                          aria-label="自定义热力图颜色"
                        />
                      </label>
                    </div>
                  )}
                  <button
                    type="button"
                    className="secondary-pill-btn vcal-today-btn"
                    onClick={handleJumpToday}
                  >
                    回到今天
                  </button>
                </div>
              </div>

              {displayMode !== 'year' ? (
                <>
                  <div className="vcal-weekdays">
                    {WEEKDAY_LABELS.map((wd) => (
                      <span key={wd}>{wd}</span>
                    ))}
                  </div>

                  <div className={`vcal-month-grid is-${displayMode}`}>
                    {monthCells.map((cell) => {
                      const info = dayMap.get(cell.dateKey)
                      const sec = info?.listenedSec ?? 0
                      const hasData = sec > 0
                      const heatLevel = resolveHeatLevel(sec, monthStats.maxSec)
                      const isSelected = cell.dateKey === selectedDateKey

                      return (
                        <button
                          key={cell.dateKey}
                          type="button"
                          className={`vcal-day-cell ${cell.inCurrentMonth ? '' : 'is-outside'} ${
                            cell.isToday ? 'is-today' : ''
                          } ${isSelected ? 'is-selected' : ''} ${
                            hasData ? 'has-data' : ''
                          } ${cell.isFuture ? 'is-future' : ''} heat-${heatLevel}`}
                          onClick={() => handleSelectDay(cell.dateKey)}
                          title={
                            hasData
                              ? `${cell.dateKey} · 听歌 ${formatReadableDuration(sec)}${
                                  info?.topAlbumTitle ? ` · ${info.topAlbumTitle}` : ''
                                }`
                              : cell.dateKey
                          }
                        >
                          {displayMode === 'cover' && hasData && info?.topCoverUrl && (
                            <div className="vcal-day-cover-bg" aria-hidden="true">
                              <CoverArt src={info.topCoverUrl} alt={info.topAlbumTitle ?? ''} thumb />
                              <div className="vcal-day-cover-scrim" />
                            </div>
                          )}

                          <div className="vcal-day-top">
                            <span className="vcal-day-num">{cell.dayNum}</span>
                            {cell.isToday && <span className="vcal-today-dot" title="今天" />}
                          </div>

                          <div className="vcal-day-bottom">
                            {hasData ? (
                              <span className="vcal-day-dur">{formatCompactDuration(sec)}</span>
                            ) : null}
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  {displayMode === 'heat' && (
                    <div className="vcal-year-legend vcal-heat-month-legend">
                      <span>少</span>
                      <i className="vcal-legend-dot heat-0" />
                      <i className="vcal-legend-dot heat-1" />
                      <i className="vcal-legend-dot heat-2" />
                      <i className="vcal-legend-dot heat-3" />
                      <i className="vcal-legend-dot heat-4" />
                      <span>多</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="vcal-year-stage">
                  <div className="vcal-year-hover-bar">
                    {hoveredYearDay ? (
                      <>
                        <span className="vcal-year-hover-date">{hoveredYearDay}</span>
                        <span>
                          {hoveredYearSummary
                            ? `${formatReadableDuration(hoveredYearSummary.listenedSec)} · ${
                                hoveredYearSummary.trackCount
                              } 首${
                                hoveredYearSummary.topAlbumTitle
                                  ? ` · 《${hoveredYearSummary.topAlbumTitle}》`
                                  : ''
                              }`
                            : '暂无听歌记录'}
                        </span>
                      </>
                    ) : (
                      <span>点击任意一天查看当日听歌档案 · 双击跳转至该月玻璃热力</span>
                    )}
                  </div>

                  <div className="vcal-year-scroll">
                    <div className="vcal-year-months">
                      {yearWeeks.map((wk) => (
                        <span key={wk.weekIndex} className="vcal-year-month-col">
                          {wk.monthLabel ?? ''}
                        </span>
                      ))}
                    </div>
                    <div className="vcal-year-grid">
                      {yearWeeks.map((wk) => (
                        <div key={wk.weekIndex} className="vcal-year-week-col">
                          {wk.days.map((d) => {
                            const info = d.inYear ? dayMap.get(d.dateKey) : undefined
                            const sec = info?.listenedSec ?? 0
                            const heatLevel = d.inYear ? resolveHeatLevel(sec, yearStats.maxSec) : 0
                            const isSelected = d.inYear && d.dateKey === selectedDateKey
                            return (
                              <button
                                key={d.dateKey}
                                type="button"
                                disabled={!d.inYear}
                                className={`vcal-year-cell ${d.inYear ? '' : 'is-empty'} ${
                                  d.isToday ? 'is-today' : ''
                                } ${isSelected ? 'is-selected' : ''} heat-${heatLevel}`}
                                onMouseEnter={() => d.inYear && setHoveredYearDay(d.dateKey)}
                                onMouseLeave={() => setHoveredYearDay(null)}
                                onClick={() => d.inYear && handleSelectDay(d.dateKey)}
                                onDoubleClick={() => {
                                  if (!d.inYear) return
                                  const p = parseDateKey(d.dateKey)
                                  setViewYear(p.year)
                                  setViewMonth(p.month)
                                  setSelectedDateKey(d.dateKey)
                                  setDisplayMode('heat')
                                }}
                                aria-label={d.dateKey}
                              />
                            )
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="vcal-year-legend">
                    <span>少</span>
                    <i className="vcal-legend-dot heat-0" />
                    <i className="vcal-legend-dot heat-1" />
                    <i className="vcal-legend-dot heat-2" />
                    <i className="vcal-legend-dot heat-3" />
                    <i className="vcal-legend-dot heat-4" />
                    <span>多</span>
                  </div>

                  {/* 12-Month Rhythm Bars */}
                  <div className="vcal-year-bars">
                    {yearStats.monthlyTotals.map((mSec, mIdx) => {
                      const pct = mSec > 0 ? Math.max(8, Math.round((mSec / yearStats.maxMonthSec) * 100)) : 4
                      return (
                        <button
                          key={mIdx}
                          type="button"
                          className="vcal-year-bar-item"
                          onClick={() => {
                            setViewMonth(mIdx)
                            setDisplayMode('heat')
                          }}
                          title={`${viewYear}年${mIdx + 1}月 · ${formatReadableDuration(mSec)}`}
                        >
                          <div className="vcal-year-bar-track">
                            <div
                              className={`vcal-year-bar-fill ${mSec > 0 ? 'has-data' : ''}`}
                              style={{ height: `${pct}%` }}
                            />
                          </div>
                          <span className="vcal-year-bar-label">{mIdx + 1}月</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Selected Day Listening Archive */}
            <aside className="vcal-detail-card">
              <div className="vcal-detail-head">
                <div>
                  <div className="vcal-detail-date">
                    {selectedParsed.month + 1} 月 {selectedParsed.day} 日
                    <span className="vcal-detail-weekday">
                      {WEEKDAY_FULL[selectedParsed.weekday]}
                    </span>
                    {selectedIsToday && <span className="vcal-detail-today-chip">今日</span>}
                  </div>
                  <div className="vcal-detail-sub">
                    {dayDetail && dayDetail.listenedSec > 0
                      ? `共聆听 ${formatReadableDuration(dayDetail.listenedSec)} · ${dayDetail.trackCount} 首歌曲`
                      : selectedSummary && selectedSummary.listenedSec > 0
                        ? `共聆听 ${formatReadableDuration(selectedSummary.listenedSec)} · ${selectedSummary.trackCount} 首歌曲`
                        : '暂无听歌时长记录'}
                  </div>
                </div>
                {dayLoading && <Loader2 size={15} className="vcal-spin" />}
              </div>

              {dayDetail && dayDetail.tracks.length > 0 ? (
                <>
                  {/* Top Album Hero Card */}
                  {dayDetail.topAlbum && (
                    <div className="vcal-top-album-card">
                      <button
                        type="button"
                        className="vcal-top-album-cover"
                        onClick={handleOpenTopAlbum}
                        title={`打开专辑「${dayDetail.topAlbum.title}」`}
                      >
                        <CoverArt
                          src={dayDetail.topAlbum.coverUrl}
                          alt={dayDetail.topAlbum.title}
                          thumb
                        />
                      </button>
                      <div className="vcal-top-album-info">
                        <div className="vcal-top-album-kicker">当日最常听专辑</div>
                        <button
                          type="button"
                          className="vcal-top-album-title"
                          onClick={handleOpenTopAlbum}
                          title={dayDetail.topAlbum.title}
                        >
                          {dayDetail.topAlbum.title}
                        </button>
                        <div className="vcal-top-album-meta">
                          <span>{dayDetail.topAlbum.artist}</span>
                          <span>·</span>
                          <span>{formatCompactDuration(dayDetail.topAlbum.listenedSec)}</span>
                        </div>
                        <div className="vcal-top-album-actions">
                          <button
                            type="button"
                            className="secondary-pill-btn vcal-mini-action"
                            onClick={handlePlayTopAlbumDayTracks}
                          >
                            <Play size={12} fill="currentColor" />
                            <span>播放</span>
                          </button>
                          <button
                            type="button"
                            className="secondary-pill-btn vcal-mini-action"
                            onClick={handleOpenTopAlbum}
                          >
                            <Disc3 size={12} />
                            <span>查看专辑</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Track List for Selected Day */}
                  <div className="vcal-track-section-head">
                    <span>当日听歌明细</span>
                    <span>{dayDetail.tracks.length} 首</span>
                  </div>

                  <div className="vcal-track-list">
                    {dayDetail.tracks.map((item, idx) => {
                      const isCur =
                        currentTrack?.id === item.track.id &&
                        currentTrack?.source === item.track.source
                      return (
                        <button
                          key={`${item.track.id}-${idx}`}
                          type="button"
                          className={`vcal-track-row ${isCur ? 'is-active' : ''}`}
                          onClick={() =>
                            void playTrackList(
                              dayDetail.tracks.map((x) => x.track),
                              idx,
                              detailAutoOpenPlayer
                            )
                          }
                        >
                          <div className="vcal-track-thumb">
                            <CoverArt src={item.track.coverUrl} alt={item.track.title} thumb />
                          </div>
                          <div className="vcal-track-main">
                            <div className="vcal-track-title">{item.track.title}</div>
                            <div className="vcal-track-sub">
                              {item.track.artist}
                              {item.track.albumTitle ? ` · ${item.track.albumTitle}` : ''}
                            </div>
                          </div>
                          {isCur && (
                            <LiveEqualizerBars playing={isPlaying} size="sm" className="vcal-track-eq" />
                          )}
                          <div className="vcal-track-dur">
                            {formatTrackDuration(item.listenedSec)}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </>
              ) : (
                <div className="vcal-empty-day">
                  <div className="vcal-empty-disc">
                    <Disc3 size={34} strokeWidth={1.4} />
                  </div>
                  <div className="vcal-empty-title">这一天唱片机安静地休息着</div>
                  <div className="vcal-empty-hint">
                    在「{sourceMeta.label}」播放任意歌曲后，这里会自动记录你每一分钟的聆听时光。
                  </div>
                </div>
              )}
            </aside>
          </div>
        </div>
      </div>
    </section>
  )
}
