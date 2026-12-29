import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlignHorizontalJustifyCenter,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Monitor,
  Moon,
  MoveHorizontal,
  MoveVertical,
  Play,
  RefreshCw,
  Sparkles,
  Sun,
  X
} from 'lucide-react'
import type {
  AudioQuality,
  CacheStats,
  CollageDriftDirection,
  GlassColorMode,
  ThemeMode,
  UpdateCheckResult,
  UpdateDownloadProgress
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import {
  BUTTON_MATERIAL_TIERS,
  GLASS_COLOR_MODES,
  GLASS_TINT_PRESETS,
  clampMaterialLevel,
  computeButtonMaterialVars,
  resolveButtonMaterialLevel,
  resolveButtonMaterialTier
} from '../utils/buttonMaterial'
import { formatBytes } from '../utils/formatTime'

const THEME_OPTIONS: Array<{ id: ThemeMode; label: string; desc: string }> = [
  { id: 'dark', label: '暗色', desc: '深邃曜石沉浸观感' },
  { id: 'light', label: '浅色', desc: '通透明亮画廊质感' },
  { id: 'system', label: '跟随系统', desc: '自动同步系统外观' }
]

const QUALITY_OPTIONS: Array<{ id: AudioQuality; label: string; desc: string }> = [
  { id: 'standard', label: '标准', desc: '128 kbps' },
  { id: 'high', label: '极高', desc: '320 kbps' },
  { id: 'lossless', label: '无损', desc: 'FLAC' },
  { id: 'hires', label: 'Hi-Res', desc: '母带高解析' }
]

function shortcut(value: string): string {
  if (!window.vinylAPI?.isMac) return value
  return value
    .replace('CommandOrControl+', '⌘')
    .replace('Control+', '⌃')
    .replace('Command+', '⌘')
    .replace('Alt+', '⌥')
    .replace('Space', '空格')
    .replace('Right', '→')
    .replace('Left', '←')
}

type SettingsCategory = 'appearance' | 'playback' | 'visual' | 'desktop' | 'about'

const SETTINGS_CATEGORIES: Array<{ id: SettingsCategory; label: string }> = [
  { id: 'appearance', label: '外观' },
  { id: 'playback', label: '播放' },
  { id: 'visual', label: '画面' },
  { id: 'desktop', label: '桌面' },
  { id: 'about', label: '关于' }
]

const SETTINGS_CATEGORY_KEY = 'vinyl_settings_category_v1'
const SETTINGS_SCROLL_KEY = 'vinyl_settings_scroll_top_v1'
const SETTINGS_SCROLL_MAP_KEY = 'vinyl_settings_scroll_map_v1'
let rememberedSettingsCategory: SettingsCategory | null = null
let rememberedSettingsScrollMap: Partial<Record<SettingsCategory, number>> | null = null

function readSavedSettingsCategory(): SettingsCategory {
  if (rememberedSettingsCategory) return rememberedSettingsCategory
  try {
    const raw = window.localStorage.getItem(SETTINGS_CATEGORY_KEY) as SettingsCategory | null
    if (raw && SETTINGS_CATEGORIES.some((c) => c.id === raw)) {
      rememberedSettingsCategory = raw
      return raw
    }
  } catch {
    // ignore storage errors
  }
  return 'appearance'
}

function saveSettingsCategory(cat: SettingsCategory): void {
  rememberedSettingsCategory = cat
  try {
    window.localStorage.setItem(SETTINGS_CATEGORY_KEY, cat)
  } catch {
    // ignore storage errors
  }
}

function readSavedSettingsScrollMap(): Partial<Record<SettingsCategory, number>> {
  if (rememberedSettingsScrollMap) return rememberedSettingsScrollMap
  const map: Partial<Record<SettingsCategory, number>> = {}
  try {
    const rawMap = window.localStorage.getItem(SETTINGS_SCROLL_MAP_KEY)
    if (rawMap) {
      const parsed = JSON.parse(rawMap) as Record<string, unknown>
      for (const c of SETTINGS_CATEGORIES) {
        const v = Number(parsed[c.id])
        if (Number.isFinite(v) && v > 0) map[c.id] = v
      }
    } else {
      const legacy = Number(window.localStorage.getItem(SETTINGS_SCROLL_KEY) ?? 0)
      if (Number.isFinite(legacy) && legacy > 0) map.appearance = legacy
    }
  } catch {
    // ignore storage errors
  }
  rememberedSettingsScrollMap = map
  return map
}

function saveSettingsScrollTop(cat: SettingsCategory, top: number): void {
  const safeTop = Math.max(0, Math.round(top))
  const map = readSavedSettingsScrollMap()
  map[cat] = safeTop
  rememberedSettingsScrollMap = map
  try {
    window.localStorage.setItem(SETTINGS_SCROLL_MAP_KEY, JSON.stringify(map))
    window.localStorage.setItem(SETTINGS_SCROLL_KEY, String(safeTop))
  } catch {
    // ignore storage errors
  }
}

export const SettingsDrawer: React.FC = () => {
  const show = useAppStore((s) => s.showSettings)
  const settingsFocusVersionSeq = useAppStore((s) => s.settingsFocusVersionSeq)
  const settings = useAppStore((s) => s.settings)

  const setShowSettings = useAppStore((s) => s.setShowSettings)
  const setAvailableUpdate = useAppStore((s) => s.setAvailableUpdate)
  const setAudioQuality = useAppStore((s) => s.setAudioQuality)
  const previewSettings = useAppStore((s) => s.previewSettings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const showToast = useAppStore((s) => s.showToast)

  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null)
  const [appInfo, setAppInfo] = useState<{
    version: string
    electron: string
    chrome: string
    platform: string
  } | null>(null)
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckResult | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null)
  const [downloadedPath, setDownloadedPath] = useState<string | null>(null)
  const [showReleaseNotes, setShowReleaseNotes] = useState(false)
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(() =>
    readSavedSettingsCategory()
  )
  const [mounted, setMounted] = useState(show)
  const [visible, setVisible] = useState(false)
  const materialSaveTimerRef = useRef<number | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const scrollSaveTimerRef = useRef<number | null>(null)
  const versionSectionRef = useRef<HTMLElement | null>(null)
  const lastFocusedSeqRef = useRef(0)

  const handleSelectCategory = (next: SettingsCategory) => {
    if (next === activeCategory) return
    if (scrollContainerRef.current) {
      saveSettingsScrollTop(activeCategory, scrollContainerRef.current.scrollTop)
    }
    setActiveCategory(next)
    saveSettingsCategory(next)
  }

  useEffect(() => {
    return () => {
      if (materialSaveTimerRef.current) {
        window.clearTimeout(materialSaveTimerRef.current)
      }
      if (scrollSaveTimerRef.current) {
        window.clearTimeout(scrollSaveTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (show) {
      setMounted(true)
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true))
      })
      return () => cancelAnimationFrame(raf1)
    } else {
      if (scrollContainerRef.current) {
        saveSettingsScrollTop(activeCategory, scrollContainerRef.current.scrollTop)
      }
      setVisible(false)
      const timer = setTimeout(() => setMounted(false), 320)
      return () => clearTimeout(timer)
    }
  }, [show, activeCategory])

  // Restore last scroll position per category upon opening or switching category
  useLayoutEffect(() => {
    if (!mounted || !show) return
    if (settingsFocusVersionSeq > lastFocusedSeqRef.current) return
    const targetTop = readSavedSettingsScrollMap()[activeCategory] ?? 0
    const el = scrollContainerRef.current
    if (el) el.scrollTop = targetTop
    const raf = requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = targetTop
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [mounted, show, activeCategory, settingsFocusVersionSeq])

  const handleDrawerScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop
    const map = readSavedSettingsScrollMap()
    map[activeCategory] = Math.max(0, Math.round(top))
    if (scrollSaveTimerRef.current) window.clearTimeout(scrollSaveTimerRef.current)
    scrollSaveTimerRef.current = window.setTimeout(() => {
      scrollSaveTimerRef.current = null
      saveSettingsScrollTop(activeCategory, top)
    }, 120)
  }

  useEffect(() => {
    if (!show || !window.vinylAPI) return
    void window.vinylAPI.getCacheStats().then(setCacheStats)
    void window.vinylAPI.getAppVersionInfo?.().then(setAppInfo)

    let cancelled = false
    const unsub = window.vinylAPI.onUpdateDownloadProgress?.((ev) => {
      if (cancelled) return
      setUpdateProgress(ev)
      if (ev.phase === 'completed' && ev.filePath) {
        setDownloadedPath(ev.filePath)
      } else if (ev.phase === 'cancelled' || ev.phase === 'error') {
        setDownloadedPath(null)
      }
    })

    void window.vinylAPI.getUpdateState?.().then((state) => {
      if (cancelled || !state) return
      if (state.check) setUpdateCheck(state.check)
      if (state.progress) setUpdateProgress(state.progress)
      if (state.downloadedFilePath) setDownloadedPath(state.downloadedFilePath)
      if (!state.check) {
        setCheckingUpdate(true)
        void window.vinylAPI
          .checkForUpdates?.(false)
          .then((res) => {
            if (!cancelled && res) {
              setUpdateCheck(res)
              setAvailableUpdate(res)
            }
          })
          .finally(() => {
            if (!cancelled) setCheckingUpdate(false)
          })
      } else {
        setAvailableUpdate(state.check)
      }
    })

    return () => {
      cancelled = true
      unsub?.()
    }
  }, [show, setAvailableUpdate])

  useEffect(() => {
    if (!show || !visible || settingsFocusVersionSeq <= lastFocusedSeqRef.current) return
    lastFocusedSeqRef.current = settingsFocusVersionSeq
    setActiveCategory('about')
    saveSettingsCategory('about')
    const timer = window.setTimeout(() => {
      versionSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [show, visible, settingsFocusVersionSeq])

  const handleCheckUpdate = async (force = true) => {
    if (!window.vinylAPI?.checkForUpdates || checkingUpdate) return
    setCheckingUpdate(true)
    try {
      const res = await window.vinylAPI.checkForUpdates(force)
      setUpdateCheck(res)
      setAvailableUpdate(res)
      if (res.status === 'up-to-date' && force) {
        showToast(`当前已是最新版本 v${res.currentVersion}`)
      } else if (res.status === 'available') {
        showToast(`发现新版本 v${res.latestVersion}`)
      } else if (res.status === 'error' && res.error) {
        showToast(res.error)
      }
    } finally {
      setCheckingUpdate(false)
    }
  }

  const handleDownloadUpdate = async () => {
    if (!window.vinylAPI?.downloadUpdate) return
    setDownloadedPath(null)
    const res = await window.vinylAPI.downloadUpdate('auto')
    if (res.ok && res.filePath) {
      setDownloadedPath(res.filePath)
      showToast('新版本下载完成，点击即可安装')
    } else if (res.cancelled) {
      showToast('已取消更新下载')
    } else if (res.error) {
      showToast(res.error)
    }
  }

  const handleInstallUpdate = async () => {
    if (!window.vinylAPI?.installDownloadedUpdate) return
    const res = await window.vinylAPI.installDownloadedUpdate()
    if (!res.ok && res.error) {
      showToast(res.error)
    }
  }

  if (!mounted) return null

  const handleClearCache = async () => {
    if (!window.vinylAPI) return
    const next = await window.vinylAPI.clearCache()
    setCacheStats(next)
    showToast('封面与歌词本地缓存已清空')
  }

  const activeCatIndex = Math.max(
    0,
    SETTINGS_CATEGORIES.findIndex((c) => c.id === activeCategory)
  )
  const hasAvailableUpdate = updateCheck?.status === 'available'

  return (
    <div
      className={`drawer-backdrop settings-drawer-backdrop ${visible ? 'open' : ''}`}
      onClick={() => setShowSettings(false)}
    >
      <div className={`settings-drawer ${visible ? 'open' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="settings-drawer-head">
          <div className="settings-drawer-title-row">
            <h2 className="settings-drawer-heading">设置与偏好</h2>
            <button
              className="glass-circle-btn settings-close-btn"
              onClick={() => setShowSettings(false)}
              title="关闭设置"
              aria-label="关闭设置"
            >
              <X size={15} />
            </button>
          </div>

          <div className="settings-cat-tabs" role="tablist" aria-label="设置分类">
            <div
              className="settings-cat-indicator"
              style={{ transform: `translate3d(${activeCatIndex * 100}%, 0, 0)` }}
              aria-hidden="true"
            />
            {SETTINGS_CATEGORIES.map((cat) => {
              const active = cat.id === activeCategory
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`settings-cat-tab ${active ? 'active' : ''}`}
                  onClick={() => handleSelectCategory(cat.id)}
                >
                  <span>{cat.label}</span>
                  {cat.id === 'about' && hasAvailableUpdate && (
                    <span className="settings-cat-dot" aria-hidden="true" />
                  )}
                </button>
              )
            })}
          </div>
        </div>

        <div
          ref={scrollContainerRef}
          className="settings-drawer-scroll"
          onScroll={handleDrawerScroll}
        >
        <div key={activeCategory} className="settings-cat-pane">
        {/* 0. Global Appearance Theme (Dark / Light / Follow System) */}
        {activeCategory === 'appearance' && (
        <section>
          {(() => {
            const themeMode: ThemeMode = settings.themeMode ?? 'dark'
            const sysLight =
              typeof window !== 'undefined' &&
              typeof window.matchMedia === 'function' &&
              window.matchMedia('(prefers-color-scheme: light)').matches
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">外观主题</h4>
                  {themeMode === 'system' && (
                    <span className="settings-pill-badge">
                      当前系统：{sysLight ? '浅色' : '暗色'}
                    </span>
                  )}
                </div>
                <div className="settings-theme-grid">
                  {THEME_OPTIONS.map((opt) => {
                    const active = themeMode === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`settings-theme-btn ${active ? 'active' : ''}`}
                        onClick={() => void updateSettings({ themeMode: opt.id })}
                        title={opt.desc}
                      >
                        {opt.id === 'dark' ? (
                          <Moon size={15} />
                        ) : opt.id === 'light' ? (
                          <Sun size={15} />
                        ) : (
                          <Monitor size={15} />
                        )}
                        <span>{opt.label}</span>
                      </button>
                    )
                  })}
                </div>
              </>
            )
          })()}
        </section>
        )}

        {/* 3. Custom Online Audio Quality */}
        {activeCategory === 'playback' && (
        <section>
          <h4 className="settings-section-title" style={{ marginBottom: 10 }}>
            自定义在线播放音质（权限不足时自动向下兼容）
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {QUALITY_OPTIONS.map((q) => {
              const active = settings.audioQuality === q.id
              return (
                <button
                  key={q.id}
                  onClick={() => void setAudioQuality(q.id)}
                  className={`settings-opt-card ${active ? 'active' : ''}`}
                >
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{q.label}</div>
                  <div className="settings-sub-meta">{q.desc}</div>
                </button>
              )
            })}
          </div>
        </section>
        )}

        {/* 4.2 Global Button & Liquid Glass Material (0..100 + Color Mode) */}
        {activeCategory === 'appearance' && (
        <section>
          {(() => {
            const level = resolveButtonMaterialLevel(settings)
            const activeTier = resolveButtonMaterialTier(level)
            const glassColorMode: GlassColorMode = settings.glassColorMode ?? 'ambient'
            const glassTintColor = settings.glassTintColor ?? '#4f9cf9'
            const resolvedTheme: 'dark' | 'light' =
              document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
            const previewStyle = computeButtonMaterialVars(level, {
              colorMode: glassColorMode,
              tintColor: glassTintColor,
              resolvedTheme
            })
            const activeColorMeta =
              GLASS_COLOR_MODES.find((m) => m.id === glassColorMode) ?? GLASS_COLOR_MODES[1]

            const applyMaterialLevel = (nextRaw: number, immediatePersist: boolean) => {
              const clamped = clampMaterialLevel(nextRaw)
              const tier = resolveButtonMaterialTier(clamped)
              const patch = { buttonMaterialLevel: clamped, buttonMaterial: tier.id }
              if (materialSaveTimerRef.current) {
                window.clearTimeout(materialSaveTimerRef.current)
                materialSaveTimerRef.current = null
              }
              if (immediatePersist) {
                void updateSettings(patch)
              } else {
                previewSettings(patch)
                materialSaveTimerRef.current = window.setTimeout(() => {
                  materialSaveTimerRef.current = null
                  void updateSettings(patch)
                }, 140)
              }
            }

            const applyTintColor = (nextHex: string, immediatePersist: boolean) => {
              const patch = { glassColorMode: 'tinted' as GlassColorMode, glassTintColor: nextHex }
              if (materialSaveTimerRef.current) {
                window.clearTimeout(materialSaveTimerRef.current)
                materialSaveTimerRef.current = null
              }
              if (immediatePersist) {
                void updateSettings(patch)
              } else {
                previewSettings(patch)
                materialSaveTimerRef.current = window.setTimeout(() => {
                  materialSaveTimerRef.current = null
                  void updateSettings(patch)
                }, 140)
              }
            }

            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">全局按钮与液态玻璃材质</h4>
                  <span className="settings-pill-badge">
                    {activeTier.label} · {level}
                  </span>
                </div>

                <div className="btn-mat-panel">
                  {/* Live Optical Swatch Stage */}
                  <div
                    className="btn-mat-preview-stage"
                    data-btn-material={activeTier.id}
                    data-glass-color={glassColorMode}
                    style={previewStyle}
                  >
                    <div className="btn-mat-orb orb-a" aria-hidden="true" />
                    <div className="btn-mat-orb orb-b" aria-hidden="true" />
                    <div className="btn-mat-orb orb-c" aria-hidden="true" />
                    <div className="btn-mat-grid-lines" aria-hidden="true" />
                    <div className="btn-mat-preview-row">
                      <button
                        type="button"
                        className="glass-circle-btn btn-mat-sample-circle"
                        title="悬停或按压体验液态玻璃折射与水滴回弹"
                      >
                        <Sparkles size={15} />
                      </button>
                      <button
                        type="button"
                        className="shelf-collage-btn btn-mat-sample-pill"
                        title="悬停或按压体验液态玻璃折射与水滴回弹"
                      >
                        专辑墙
                      </button>
                      <button
                        type="button"
                        className="detail-action-pill btn-mat-sample-play"
                        title="悬停或按压体验液态玻璃折射与水滴回弹"
                      >
                        <Play size={12} fill="currentColor" />
                        <span>播放</span>
                      </button>
                    </div>
                  </div>

                  {/* Continuous 0-100 Material Slider (Opaque -> High-Clarity Glass) */}
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>0 · 不透实体</span>
                      <span>高透玻璃 · 100</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={level}
                      onChange={(e) => applyMaterialLevel(Number(e.target.value), false)}
                      onPointerUp={(e) =>
                        applyMaterialLevel(Number((e.target as HTMLInputElement).value), true)
                      }
                      onKeyUp={(e) =>
                        applyMaterialLevel(Number((e.target as HTMLInputElement).value), true)
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label="全局按钮材质档位（0-100）"
                    />
                  </div>

                  {/* 5 Quick Preset Chips (0 / 25 / 50 / 75 / 100) */}
                  <div className="btn-mat-tier-grid">
                    {BUTTON_MATERIAL_TIERS.map((tier) => {
                      const isSel = tier.id === activeTier.id
                      return (
                        <button
                          key={tier.id}
                          type="button"
                          className={`btn-mat-tier-chip ${isSel ? 'active' : ''}`}
                          onClick={() => applyMaterialLevel(tier.level, true)}
                          title={`${tier.desc}（档位 ${tier.level}）`}
                        >
                          {tier.short}
                        </button>
                      )
                    })}
                  </div>

                  {/* Liquid Glass Color Transmission Mode (Pure Clear vs Ambient Refract vs Custom Tint) */}
                  <div className="btn-mat-color-block">
                    <div className="btn-mat-color-head">
                      <span>玻璃透色模式</span>
                      <span className="btn-mat-color-cur">{activeColorMeta.label}</span>
                    </div>
                    <div className="btn-mat-color-grid">
                      {GLASS_COLOR_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`btn-mat-tier-chip ${glassColorMode === m.id ? 'active' : ''}`}
                          onClick={() => void updateSettings({ glassColorMode: m.id })}
                          title={m.desc}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {glassColorMode === 'tinted' && (
                      <div className="btn-mat-tint-row">
                        {GLASS_TINT_PRESETS.map((swatch) => {
                          const isCur = glassTintColor.toLowerCase() === swatch.hex.toLowerCase()
                          return (
                            <button
                              key={swatch.hex}
                              type="button"
                              className={`btn-mat-swatch ${isCur ? 'active' : ''}`}
                              style={{ background: swatch.hex }}
                              onClick={() => applyTintColor(swatch.hex, true)}
                              title={swatch.label}
                              aria-label={`玻璃色调：${swatch.label}`}
                            />
                          )
                        })}
                        <label
                          className="btn-mat-swatch-custom"
                          title="自定义玻璃着色"
                          style={{ borderColor: glassTintColor }}
                        >
                          <span style={{ background: glassTintColor }} />
                          <input
                            type="color"
                            value={glassTintColor}
                            onChange={(e) => applyTintColor(e.target.value, false)}
                            onBlur={(e) => applyTintColor(e.target.value, true)}
                            aria-label="自定义玻璃着色"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )
          })()}
        </section>
        )}

        {/* 4.45 Album / Playlist Detail & Search Play Auto-Jump Behavior */}
        {activeCategory === 'playback' && (
        <section>
          {(() => {
            const autoOpen = settings.detailPlayAutoOpenPlayer !== false
            const jumpOptions = [
              { id: true, label: '直接跳转播放界面' },
              { id: false, label: '留在当前界面' }
            ] as const
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">选歌、搜索与歌手页点击播放跳转</h4>
                  <span className="settings-pill-badge">
                    {autoOpen ? '自动进入播放页' : '保持在当前页'}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 8
                    }}
                  >
                    {jumpOptions.map((opt) => {
                      const active = autoOpen === opt.id
                      return (
                        <button
                          key={String(opt.id)}
                          type="button"
                          onClick={() =>
                            void updateSettings({ detailPlayAutoOpenPlayer: opt.id })
                          }
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>
        )}


        {/* 4.46 Cloud Play History Sync (NetEase Cloud Music scrobble + Apple Music native MusicKit) */}
        {activeCategory === 'playback' && (
        <section>
          {(() => {
            const syncEnabled = settings.cloudPlayHistorySync !== false
            const syncOptions = [
              { id: true, label: '同步至账号记录' },
              { id: false, label: '仅保存在本地' }
            ] as const
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">听歌记录云端同步</h4>
                  <span className="settings-pill-badge">
                    {syncEnabled ? '已开启（网易云 · AM）' : '已关闭'}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div
                    className="btn-mat-tier-grid"
                    style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
                  >
                    {syncOptions.map((opt) => {
                      const active = syncEnabled === opt.id
                      return (
                        <button
                          key={String(opt.id)}
                          type="button"
                          onClick={() =>
                            void updateSettings({ cloudPlayHistorySync: opt.id })
                          }
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                  <p className="settings-hint" style={{ marginTop: 8, marginBottom: 0 }}>
                    网易云音乐播满 30 秒（或过半）自动上报打卡，同步「最近播放」「听歌排行」与听歌量；Apple
                    Music 通过官方 MusicKit 播放引擎自动原生同步至账号与 Replay。
                  </p>
                </div>
              </>
            )
          })()}
        </section>
        )}

        {/* 4.5 Player Lyrics Display Settings */}
        {activeCategory === 'visual' && (
        <section>
          <h4 className="settings-section-title" style={{ marginBottom: 10 }}>
            播放页歌词显示
          </h4>
          <div className="settings-group-box">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>专辑与唱盘下方实时歌词</span>
              <input
                type="checkbox"
                checked={settings.showStageLyrics}
                onChange={(e) => void updateSettings({ showStageLyrics: e.target.checked })}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>外语歌词自动中文翻译</span>
              <input
                type="checkbox"
                checked={settings.showLyricTranslation}
                onChange={(e) => void updateSettings({ showLyricTranslation: e.target.checked })}
              />
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                <span>分栏全屏歌词大小</span>
                <span style={{ fontSize: 12, opacity: 0.72, fontVariantNumeric: 'tabular-nums' }}>
                  {Math.round((settings.splitLyricsFontScale ?? 1) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.35}
                step={0.01}
                value={Math.min(1.35, Math.max(0.75, settings.splitLyricsFontScale ?? 1))}
                onChange={(e) =>
                  previewSettings({ splitLyricsFontScale: Number(e.target.value) })
                }
                onPointerUp={(e) =>
                  void updateSettings({
                    splitLyricsFontScale: Number((e.target as HTMLInputElement).value)
                  })
                }
                onKeyUp={(e) =>
                  void updateSettings({
                    splitLyricsFontScale: Number((e.target as HTMLInputElement).value)
                  })
                }
                className="btn-mat-range"
                aria-label="分栏全屏歌词大小"
              />
            </div>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>固定展开播放页底部控制胶囊</span>
              <input
                type="checkbox"
                checked={settings.pinPlayerDockExpanded}
                onChange={(e) => void updateSettings({ pinPlayerDockExpanded: e.target.checked })}
              />
            </label>
          </div>
        </section>
        )}

        {/* 4.55 Album Wall Background Auto-Scroll Direction & Speed (0–100 aligned scale) */}
        {activeCategory === 'visual' && (
        <section>
          {(() => {
            const rawSpeed = settings.collageDriftSpeed ?? 50
            const speedLevel = Math.max(0, Math.min(100, Math.round(rawSpeed)))
            const driftDirection: CollageDriftDirection =
              settings.collageDriftDirection === 'vertical' ? 'vertical' : 'horizontal'
            const speedPresets = [
              { label: '静止', value: 0 },
              { label: '微风', value: 25 },
              { label: '标准', value: 50 },
              { label: '轻快', value: 75 },
              { label: '极速', value: 100 }
            ]
            const nearestPreset = speedPresets.reduce((best, item) =>
              Math.abs(item.value - speedLevel) < Math.abs(best.value - speedLevel) ? item : best
            )
            const directionOptions: Array<{
              id: CollageDriftDirection
              label: string
              icon: React.ReactNode
            }> = [
              { id: 'horizontal', label: '平行滚动', icon: <MoveHorizontal size={14} /> },
              { id: 'vertical', label: '上下滚动', icon: <MoveVertical size={14} /> }
            ]
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">专辑墙背景滚动</h4>
                  <span className="settings-pill-badge">
                    {speedLevel === 0
                      ? '静止 · 0'
                      : `${driftDirection === 'vertical' ? '上下' : '平行'} · ${nearestPreset.label} ${speedLevel}`}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 8,
                      marginBottom: 10
                    }}
                  >
                    {directionOptions.map((opt) => {
                      const active = driftDirection === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void updateSettings({ collageDriftDirection: opt.id })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6,
                            padding: '8px 10px'
                          }}
                          title={
                            opt.id === 'vertical'
                              ? '切换为由下向上垂直滚动'
                              : '切换为从左向右平行滚动'
                          }
                        >
                          {opt.icon}
                          <span>{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>0 · 静止</span>
                      <span>极速 · 100</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={speedLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value)
                        previewSettings({ collageDriftSpeed: val })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          collageDriftSpeed: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          collageDriftSpeed: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label="专辑墙背景滚动速度（0-100）"
                    />
                  </div>
                  <div className="btn-mat-tier-grid">
                    {speedPresets.map((preset) => {
                      const active =
                        speedLevel === preset.value ||
                        (preset.value > 0 && nearestPreset.value === preset.value && speedLevel > 0)
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => void updateSettings({ collageDriftSpeed: preset.value })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                          title={`滚动速度 ${preset.value}`}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>
        )}


        {/* 4.58 Album Wall Idle Mouse Cursor Auto-Hide */}
        {activeCategory === 'visual' && (
        <section>
          {(() => {
            const autoHideEnabled = settings.collageCursorAutoHide !== false
            const hideSec = Math.max(1, Math.min(13, Math.round(settings.collageCursorHideSec ?? 4)))
            const hidePresets = [1, 4, 7, 10, 13]
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">专辑墙自动隐藏鼠标光标</h4>
                  <span className="settings-pill-badge">
                    {autoHideEnabled ? `${hideSec} 秒后隐藏` : '已关闭'}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <label
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 13
                    }}
                  >
                    <span>静置一段时间后自动隐藏光标</span>
                    <input
                      type="checkbox"
                      checked={autoHideEnabled}
                      onChange={(e) =>
                        void updateSettings({ collageCursorAutoHide: e.target.checked })
                      }
                    />
                  </label>
                  <div
                    className="btn-mat-slider-wrap"
                    style={{ opacity: autoHideEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    <div className="btn-mat-slider-ends">
                      <span>1 秒</span>
                      <span>13 秒</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={13}
                      step={1}
                      disabled={!autoHideEnabled}
                      value={hideSec}
                      onChange={(e) => {
                        previewSettings({ collageCursorHideSec: Number(e.target.value) })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          collageCursorHideSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          collageCursorHideSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label="专辑墙自动隐藏鼠标光标延迟（秒）"
                    />
                  </div>
                  <div
                    className="btn-mat-tier-grid"
                    style={{ opacity: autoHideEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    {hidePresets.map((sec) => {
                      const active = autoHideEnabled && hideSec === sec
                      return (
                        <button
                          key={sec}
                          type="button"
                          disabled={!autoHideEnabled}
                          onClick={() => void updateSettings({ collageCursorHideSec: sec })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {sec} 秒
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>
        )}


        {/* 4.59 Dynamic Island Floating Bar, Size (50%-120%) & Lyric Font Weight — Unified Card */}
        {activeCategory === 'desktop' && (
        <section>
          {(() => {
            const islandEnabled = Boolean(settings.dynamicIslandEnabled)
            const islandScale = Math.max(
              50,
              Math.min(120, Math.round(settings.dynamicIslandScale ?? 100))
            )
            const scalePresets = [50, 70, 85, 100, 120]
            // Piecewise-linear mapping [50,70,85,100,120] <-> [0,250,500,750,1000] so every preset chip aligns dead-center
            const scaleToSliderPos = (pct: number): number => {
              for (let i = 0; i < scalePresets.length - 1; i++) {
                const a = scalePresets[i]
                const b = scalePresets[i + 1]
                if (pct <= b) {
                  return Math.round((i + (pct - a) / (b - a)) * 250)
                }
              }
              return 1000
            }
            const sliderPosToScale = (pos: number): number => {
              const clamped = Math.max(0, Math.min(1000, pos))
              const seg = Math.min(scalePresets.length - 2, Math.floor(clamped / 250))
              const t = (clamped - seg * 250) / 250
              return Math.round(
                scalePresets[seg] + t * (scalePresets[seg + 1] - scalePresets[seg])
              )
            }

            const weight = Math.max(
              300,
              Math.min(700, Math.round((settings.lyricFontWeight ?? 600) / 100) * 100)
            )
            const weightPresets = [
              { label: '细体', value: 300 },
              { label: '常规', value: 400 },
              { label: '中等', value: 500 },
              { label: '半粗', value: 600 },
              { label: '粗体', value: 700 }
            ]
            const activeWeightLabel =
              weightPresets.find((p) => p.value === weight)?.label ?? `${weight}`

            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">桌面灵动岛与歌词</h4>
                  <span className="settings-pill-badge">
                    {islandEnabled ? `${islandScale}%` : '已关闭'} · {activeWeightLabel}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <label
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 13
                    }}
                  >
                    <span>屏幕顶部「灵动岛」悬浮条（最小化可用）</span>
                    <input
                      type="checkbox"
                      checked={islandEnabled}
                      onChange={(e) =>
                        void updateSettings({ dynamicIslandEnabled: e.target.checked })
                      }
                    />
                  </label>
                  <div
                    className="btn-mat-slider-wrap"
                    style={{ opacity: islandEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    <div className="btn-mat-slider-ends">
                      <span>小 · 50%</span>
                      <span>大 · 120%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1000}
                      step={1}
                      disabled={!islandEnabled}
                      value={scaleToSliderPos(islandScale)}
                      onChange={(e) => {
                        const val = sliderPosToScale(Number(e.target.value))
                        previewSettings({ dynamicIslandScale: val })
                        window.vinylAPI?.previewIslandScale(val)
                      }}
                      onPointerUp={(e) => {
                        const val = sliderPosToScale(Number((e.target as HTMLInputElement).value))
                        void updateSettings({ dynamicIslandScale: val })
                      }}
                      onKeyUp={(e) => {
                        const val = sliderPosToScale(Number((e.target as HTMLInputElement).value))
                        void updateSettings({ dynamicIslandScale: val })
                      }}
                      className="btn-mat-range is-aligned-5"
                      aria-label="桌面灵动岛缩放大小（50%-120%）"
                    />
                  </div>
                  <div
                    className="btn-mat-tier-grid"
                    style={{ opacity: islandEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    {scalePresets.map((pct) => {
                      const active = islandEnabled && islandScale === pct
                      return (
                        <button
                          key={pct}
                          type="button"
                          disabled={!islandEnabled}
                          onClick={() => {
                            window.vinylAPI?.previewIslandScale(pct)
                            void updateSettings({ dynamicIslandScale: pct })
                          }}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {pct}%
                        </button>
                      )
                    })}
                  </div>

                  <div
                    className="settings-inline-action-row"
                    style={{ opacity: islandEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    <span className="settings-inline-action-label">外观皮肤</span>
                    <div className="settings-skin-pills">
                      {(
                        [
                          { id: 'classic', label: '经典灵动岛' },
                          { id: 'vinyl-peek', label: '半圆黑胶' },
                          { id: 'ribbon', label: '玻璃丝带' }
                        ] as const
                      ).map((skin) => {
                        const active = (settings.dynamicIslandSkin ?? 'classic') === skin.id
                        return (
                          <button
                            key={skin.id}
                            type="button"
                            disabled={!islandEnabled}
                            className={`settings-skin-pill ${active ? 'active' : ''}`}
                            onClick={() => void updateSettings({ dynamicIslandSkin: skin.id })}
                          >
                            {skin.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div
                    className="settings-inline-action-row"
                    style={{ opacity: islandEnabled ? 1 : 0.45, transition: 'opacity 0.18s ease' }}
                  >
                    <span className="settings-inline-action-label">位置归位</span>
                    <button
                      type="button"
                      disabled={!islandEnabled}
                      className="settings-inline-action-btn"
                      onClick={() => {
                        void window.vinylAPI?.centerDynamicIsland().then((ok) => {
                          if (ok) showToast('灵动岛已一键居中到屏幕顶部')
                        })
                      }}
                    >
                      <AlignHorizontalJustifyCenter size={13} />
                      <span>一键居中</span>
                    </button>
                  </div>

                  <div className="settings-panel-divider" />

                  <div className="settings-sub-head">
                    <span>歌词字体粗细</span>
                    <span className="settings-sub-value">
                      {activeWeightLabel} · {weight}
                    </span>
                  </div>
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>细体 · 300</span>
                      <span>粗体 · 700</span>
                    </div>
                    <input
                      type="range"
                      min={300}
                      max={700}
                      step={100}
                      value={weight}
                      onChange={(e) => {
                        const val = Number(e.target.value)
                        previewSettings({ lyricFontWeight: val })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          lyricFontWeight: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          lyricFontWeight: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label="歌词字体粗细（300-700）"
                    />
                  </div>
                  <div className="btn-mat-tier-grid">
                    {weightPresets.map((preset) => {
                      const active = weight === preset.value
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => void updateSettings({ lyricFontWeight: preset.value })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                          style={{ fontWeight: preset.value }}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>
        )}


        {/* 4.6 Player Corner Buttons Idle Auto-Hide Delay */}
        {activeCategory === 'visual' && (
        <section>
          {(() => {
            const rawSec = Number(settings.zenAutoFadeSec ?? 3)
            const fadeSec = Math.max(0, Math.min(12, Math.round(rawSec)))
            const fadePresets = [
              { label: '常驻', value: 0 },
              { label: '3 秒', value: 3 },
              { label: '6 秒', value: 6 },
              { label: '9 秒', value: 9 },
              { label: '12 秒', value: 12 }
            ]
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">播放页按钮自动隐藏时间</h4>
                  <span className="settings-pill-badge">
                    {fadeSec <= 0 ? '常驻显示' : `${fadeSec} 秒后隐藏`}
                  </span>
                </div>
                <div className="btn-mat-panel">
                  <div className="btn-mat-slider-wrap">
                    <div className="btn-mat-slider-ends">
                      <span>0 · 常驻</span>
                      <span>12 秒</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={1}
                      value={fadeSec}
                      onChange={(e) => {
                        previewSettings({ zenAutoFadeSec: Number(e.target.value) })
                      }}
                      onPointerUp={(e) =>
                        void updateSettings({
                          zenAutoFadeSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      onKeyUp={(e) =>
                        void updateSettings({
                          zenAutoFadeSec: Number((e.target as HTMLInputElement).value)
                        })
                      }
                      className="btn-mat-range is-aligned-5"
                      aria-label="播放页四周按钮静置自动隐藏时间（秒）"
                    />
                  </div>
                  <div className="btn-mat-tier-grid">
                    {fadePresets.map((preset) => {
                      const active = fadeSec === preset.value
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => void updateSettings({ zenAutoFadeSec: preset.value })}
                          className={`btn-mat-tier-chip ${active ? 'active' : ''}`}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </section>
        )}


        {/* 4.65 Gallery Depth Clock Screensaver Idle Auto-Enter */}
        {activeCategory === 'visual' && (
        <section>
          {(() => {
            const idleSec = Math.max(0, Math.round(settings.clockScreensaverIdleSec ?? 0))
            const presets = [
              { label: '仅手动', value: 0 },
              { label: '1 分钟', value: 60 },
              { label: '3 分钟', value: 180 },
              { label: '5 分钟', value: 300 }
            ]
            const activeLabel =
              presets.find((p) => p.value === idleSec)?.label ?? `${idleSec} 秒`
            return (
              <>
                <div className="settings-section-head">
                  <h4 className="settings-section-title">景深大时钟待机屏保</h4>
                  <span className="settings-pill-badge">{activeLabel}</span>
                </div>
                <div className="btn-mat-panel">
                  <div className="settings-sub-head" style={{ marginBottom: 4 }}>
                    <span>播放页无操作自动进入屏保</span>
                    <span className="settings-sub-value">外观工坊内也可一键进入</span>
                  </div>
                  <div className="btn-mat-tier-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                    {presets.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => void updateSettings({ clockScreensaverIdleSec: p.value })}
                        className={`btn-mat-tier-chip ${idleSec === p.value ? 'active' : ''}`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )
          })()}
        </section>
        )}

        {/* 5. Vinyl Analog SFX */}
        {activeCategory === 'playback' && (
        <section>
          <h4 className="settings-section-title" style={{ marginBottom: 10 }}>
            拟物黑胶音效
          </h4>
          <div className="settings-group-box">
            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>轻微黑胶炒豆底噪</span>
              <input
                type="checkbox"
                checked={settings.sfx.crackleEnabled}
                onChange={(e) =>
                  void updateSettings({ sfx: { ...settings.sfx, crackleEnabled: e.target.checked } })
                }
              />
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.sfx.crackleVolume}
              disabled={!settings.sfx.crackleEnabled}
              onChange={(e) =>
                void updateSettings({
                  sfx: { ...settings.sfx, crackleVolume: Number(e.target.value) }
                })
              }
            />
            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>唱臂落针咔嗒声</span>
              <input
                type="checkbox"
                checked={settings.sfx.needleDropEnabled}
                onChange={(e) =>
                  void updateSettings({
                    sfx: { ...settings.sfx, needleDropEnabled: e.target.checked }
                  })
                }
              />
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.sfx.needleDropVolume}
              disabled={!settings.sfx.needleDropEnabled}
              onChange={(e) =>
                void updateSettings({
                  sfx: { ...settings.sfx, needleDropVolume: Number(e.target.value) }
                })
              }
            />
          </div>
        </section>
        )}

        {/* 6. Desktop & Tray & Cache */}
        {activeCategory === 'desktop' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h4 className="settings-section-title">桌面行为与缓存</h4>

          <label className="settings-list-card" style={{ fontSize: 13 }}>
            <span>
              {window.vinylAPI?.isMac
                ? '关闭主窗口后继续在后台运行（⌘Q 退出）'
                : '关闭窗口时最小化到系统托盘'}
            </span>
            <input
              type="checkbox"
              checked={settings.minimizeToTray}
              onChange={(e) => void updateSettings({ minimizeToTray: e.target.checked })}
            />
          </label>

          {window.vinylAPI?.isMac && (
            <label className="settings-list-card" style={{ fontSize: 13 }}>
              <div>
                <div>为本地音乐联网匹配动态封面和翻译</div>
                <div className="settings-sub-meta" style={{ marginTop: 4 }}>
                  开启后会向 Apple 查询歌曲、专辑和歌手信息，并将待翻译的歌词发送给 Google。
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings.localOnlineLookup)}
                onChange={(e) => void updateSettings({ localOnlineLookup: e.target.checked })}
              />
            </label>
          )}

          <div className="settings-group-box settings-hotkey-box">
            <div>全局播放/暂停：{shortcut(settings.hotkeys.playPause)}</div>
            <div>
              全局下一曲 / 上一曲：{shortcut(settings.hotkeys.nextTrack)} /{' '}
              {shortcut(settings.hotkeys.prevTrack)}
            </div>
          </div>

          <div className="settings-list-card">
            <div style={{ fontSize: 12 }}>
              <div>封面与歌词本地缓存</div>
              <div className="settings-sub-meta" style={{ marginTop: 2 }}>
                {cacheStats
                  ? `${cacheStats.coverCount} 张封面 · ${cacheStats.lyricCount} 份歌词 · ${formatBytes(cacheStats.totalBytes)}`
                  : '统计中...'}
              </div>
            </div>
            <button
              className="secondary-pill-btn"
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => void handleClearCache()}
            >
              清空缓存
            </button>
          </div>
        </section>
        )}

        {/* 7. About & Version Info */}
        {activeCategory === 'about' && (
        <section ref={versionSectionRef} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h4 className="settings-section-title">版本信息</h4>
          <div className="settings-list-card settings-version-card">
            <div className="settings-version-top">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 650, letterSpacing: '0.01em' }}>
                  Vinyl 黑胶桌面播放器
                </div>
                <div className="settings-sub-meta">原作 @imnotkhalil · macOS 移植 @lil-finger</div>
                <div className="settings-sub-meta">
                  {appInfo
                    ? `Electron ${appInfo.electron} · Chromium ${appInfo.chrome}`
                    : '桌面级沉浸黑胶音乐客户端'}
                </div>
              </div>
              <div className="settings-version-actions">
                <span className="settings-version-pill">
                  v{appInfo?.version ?? '1.4.7'}
                </span>
                {updateCheck?.status === 'available' ? (
                  <button
                    type="button"
                    className="settings-update-badge-btn"
                    onClick={() => void handleCheckUpdate(true)}
                    disabled={checkingUpdate}
                    title="发现新版本，点击重新检查"
                  >
                    <Sparkles size={11} />
                    <span>新版本 v{updateCheck.latestVersion}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="settings-update-check-btn"
                    onClick={() => void handleCheckUpdate(true)}
                    disabled={checkingUpdate}
                    title="检查 GitHub 最新版本"
                  >
                    {checkingUpdate ? (
                      <>
                        <RefreshCw size={11} className="spin" />
                        <span>检查中</span>
                      </>
                    ) : updateCheck?.status === 'up-to-date' ? (
                      <>
                        <Check size={11} />
                        <span>已是最新</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw size={11} />
                        <span>检查更新</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {updateCheck?.status === 'available' && (
              <div className="settings-update-panel">
                <div className="settings-update-meta-row">
                  <span className="settings-update-summary">
                    可更新至 v{updateCheck.latestVersion}
                    {updateCheck.asset?.size ? ` · ${formatBytes(updateCheck.asset.size)}` : ''}
                    {updateCheck.asset
                      ? updateCheck.asset.runtimeKind === 'portable'
                        ? ' · 便携版'
                        : ' · 安装版'
                      : ''}
                  </span>
                  <div className="settings-update-links">
                    {updateCheck.releaseNotes && (
                      <button
                        type="button"
                        className="settings-update-text-link"
                        onClick={() => setShowReleaseNotes((v) => !v)}
                      >
                        {showReleaseNotes ? '收起日志' : '更新日志'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="settings-update-text-link"
                      onClick={() => void window.vinylAPI?.openReleasePage?.()}
                      title="在浏览器打开 GitHub Release 页面"
                    >
                      <span>GitHub</span>
                      <ExternalLink size={10} />
                    </button>
                  </div>
                </div>

                {showReleaseNotes && updateCheck.releaseNotes && (
                  <div className="settings-update-notes">{updateCheck.releaseNotes}</div>
                )}

                {updateProgress &&
                (updateProgress.phase === 'connecting' ||
                  updateProgress.phase === 'fallback' ||
                  updateProgress.phase === 'downloading') ? (
                  <div className="settings-update-downloading">
                    <div className="settings-update-progress-head">
                      <span>
                        {updateProgress.phase === 'downloading'
                          ? `${updateProgress.route === 'direct' ? 'GitHub 直连' : '加速通道'} · ${updateProgress.percent}%`
                          : updateProgress.message || '正在连接下载通道…'}
                      </span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {updateProgress.bytesPerSecond > 0
                          ? `${formatBytes(updateProgress.bytesPerSecond)}/s`
                          : updateProgress.totalBytes > 0
                            ? `${formatBytes(updateProgress.transferredBytes)} / ${formatBytes(updateProgress.totalBytes)}`
                            : ''}
                      </span>
                    </div>
                    <div className="settings-update-progress-track">
                      <div
                        className={`settings-update-progress-fill ${
                          updateProgress.phase !== 'downloading' ? 'is-indeterminate' : ''
                        }`}
                        style={{
                          width:
                            updateProgress.phase === 'downloading'
                              ? `${Math.max(2, updateProgress.percent)}%`
                              : '36%'
                        }}
                      />
                    </div>
                    <div className="settings-update-btn-row">
                      <span className="settings-sub-meta">
                        {updateProgress.totalBytes > 0
                          ? `${formatBytes(updateProgress.transferredBytes)} / ${formatBytes(updateProgress.totalBytes)}`
                          : '正在准备安装包…'}
                      </span>
                      <button
                        type="button"
                        className="secondary-pill-btn"
                        style={{ padding: '4px 10px', fontSize: 11.5 }}
                        onClick={() => void window.vinylAPI?.cancelUpdateDownload?.()}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : downloadedPath ? (
                  <div className="settings-update-btn-row">
                    <button
                      type="button"
                      className="primary-pill-btn"
                      style={{ flex: 1, padding: '7px 12px', fontSize: 12 }}
                      onClick={() => void handleInstallUpdate()}
                    >
                      <Download size={13} />
                      <span>
                        {updateCheck.asset?.runtimeKind === 'portable'
                          ? '打开新版本'
                          : '立即安装并重启'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="secondary-pill-btn"
                      style={{ padding: '7px 11px', fontSize: 12 }}
                      onClick={() => void window.vinylAPI?.revealDownloadedUpdate?.()}
                      title="打开安装包所在目录"
                    >
                      <FolderOpen size={13} />
                    </button>
                  </div>
                ) : (
                  <div className="settings-update-btn-row">
                    {updateCheck.asset ? (
                      <button
                        type="button"
                        className="primary-pill-btn"
                        style={{ flex: 1, padding: '7px 12px', fontSize: 12 }}
                        onClick={() => void handleDownloadUpdate()}
                      >
                        <Download size={13} />
                        <span>直接下载最新版本</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="primary-pill-btn"
                        style={{ flex: 1, padding: '7px 12px', fontSize: 12 }}
                        onClick={() => void window.vinylAPI?.openReleasePage?.()}
                      >
                        <ExternalLink size={13} />
                        <span>前往 GitHub 下载</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {updateCheck?.status === 'error' && (
              <div className="settings-update-error-row">
                <span className="settings-sub-meta" style={{ flex: 1 }}>
                  {updateCheck.error || '暂时无法检查更新'}
                </span>
                <button
                  type="button"
                  className="settings-update-text-link"
                  onClick={() => void window.vinylAPI?.openReleasePage?.()}
                >
                  <span>GitHub</span>
                  <ExternalLink size={10} />
                </button>
              </div>
            )}
          </div>
        </section>
        )}
        </div>
        </div>
      </div>
    </div>
  )
}
