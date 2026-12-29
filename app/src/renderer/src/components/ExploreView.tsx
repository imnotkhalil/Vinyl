import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Compass,
  Heart,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Shuffle,
  Star
} from 'lucide-react'
import type { PaletteTheme, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { extractPaletteFromUrl } from '../utils/colorExtractor'
import { CoverArt } from './CoverArt'
import { LiveEqualizerBars } from './LiveEqualizerBars'

interface ExploreViewProps {
  isActive: boolean
  onPaletteChange?: (palette: PaletteTheme) => void
}

function formatSec(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '--:--'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export const ExploreView: React.FC<ExploreViewProps> = ({
  isActive,
  onPaletteChange
}) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const space = useAppStore((s) => s.spaces[s.activeSource])
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const guessRadioMode = useAppStore((s) => s.guessRadioMode)
  const guessMoreLoading = useAppStore((s) => s.guessMoreLoading)

  const loadExploreFeed = useAppStore((s) => s.loadExploreFeed)
  const loadMoreGuessYouLike = useAppStore((s) => s.loadMoreGuessYouLike)
  const startGuessYouLikeRadio = useAppStore((s) => s.startGuessYouLikeRadio)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const toggleFavoriteTrack = useAppStore((s) => s.toggleFavoriteTrack)
  const openArtist = useAppStore((s) => s.openArtist)
  const openAlbum = useAppStore((s) => s.openAlbum)

  const [expandDaily30, setExpandDaily30] = useState(false)
  const [guessExhausted, setGuessExhausted] = useState(false)

  const feed = space.exploreFeed
  const loading = space.exploreLoading
  const lastPaletteCoverRef = useRef<string | null>(null)
  const guessScrollRef = useRef<HTMLDivElement | null>(null)
  const guessSentinelRef = useRef<HTMLDivElement | null>(null)
  const lastAutoLoadTsRef = useRef<number>(0)
  const autoLoadingRef = useRef<boolean>(false)
  const pretoppedFeedKeyRef = useRef<string | null>(null)

  useEffect(() => {
    setGuessExhausted(false)
    pretoppedFeedKeyRef.current = null
  }, [activeSource, feed?.generatedAt])

  const triggerAutoLoadGuess = useCallback(async () => {
    if (autoLoadingRef.current || guessMoreLoading || guessExhausted) return
    if (!feed || feed.guessYouLike.length >= 120) return
    const now = Date.now()
    if (now - lastAutoLoadTsRef.current < 1200) return
    lastAutoLoadTsRef.current = now
    autoLoadingRef.current = true
    try {
      const added = await loadMoreGuessYouLike(guessRadioMode)
      if (!added || added.length === 0) {
        setGuessExhausted(true)
      }
    } finally {
      autoLoadingRef.current = false
    }
  }, [feed, guessExhausted, guessMoreLoading, guessRadioMode, loadMoreGuessYouLike])

  useEffect(() => {
    if (isActive && !feed && !loading) {
      void loadExploreFeed(activeSource, false)
    }
  }, [isActive, activeSource, feed, loading, loadExploreFeed])

  // Auto top-up one batch on entry if initial guess list is short, so user never has to click manually
  useEffect(() => {
    if (!isActive || !feed || loading || guessMoreLoading || guessExhausted) return
    const key = `${activeSource}::${feed.generatedAt}`
    if (pretoppedFeedKeyRef.current === key) return
    if (feed.guessYouLike.length > 0 && feed.guessYouLike.length < 18) {
      pretoppedFeedKeyRef.current = key
      void triggerAutoLoadGuess()
    }
  }, [
    isActive,
    activeSource,
    feed,
    loading,
    guessMoreLoading,
    guessExhausted,
    triggerAutoLoadGuess
  ])

  // Infinite scroll auto-loader inside the Guess You Like list
  useEffect(() => {
    if (!isActive || !feed || guessExhausted) return
    const root = guessScrollRef.current
    const sentinel = guessSentinelRef.current
    if (!root || !sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void triggerAutoLoadGuess()
        }
      },
      { root, rootMargin: '0px 0px 140px 0px', threshold: 0.01 }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [isActive, feed, feed?.guessYouLike.length, guessExhausted, triggerAutoLoadGuess])

  useEffect(() => {
    if (!feed || !onPaletteChange) return
    const heroCover =
      feed.guessYouLike.find((t) => t.coverUrl)?.coverUrl ??
      feed.daily30.find((t) => t.coverUrl)?.coverUrl ??
      feed.top30Days.find((t) => t.coverUrl)?.coverUrl
    if (!heroCover || heroCover === lastPaletteCoverRef.current) return
    lastPaletteCoverRef.current = heroCover
    let cancelled = false
    void extractPaletteFromUrl(heroCover).then((p) => {
      if (!cancelled) onPaletteChange(p)
    })
    return () => {
      cancelled = true
    }
  }, [feed, onPaletteChange])

  const handlePlayRow = (list: Track[], index: number, isGuessRadio = false) => {
    const target = list[index]
    if (!target) return
    if (currentTrack?.id === target.id && currentTrack?.source === target.source) {
      void togglePlayPause()
      return
    }
    if (isGuessRadio) {
      void startGuessYouLikeRadio(index)
      return
    }
    void playTrackList(list, index, false)
  }

  const handleShufflePlay = (list: Track[]) => {
    if (list.length === 0) return
    const copy = [...list]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = copy[i]
      copy[i] = copy[j]
      copy[j] = tmp
    }
    void playTrackList(copy, 0, false)
  }

  if (loading && !feed) {
    return (
      <div className="explore-scroll-stage">
        <div className="explore-container crystal-explore-skeleton" aria-busy="true">
          <div className="crystal-explore-sk-hero">
            <div className="crystal-sk crystal-sk-bar is-eyebrow" />
            <div className="crystal-sk crystal-sk-bar is-heading" />
            <div className="crystal-sk crystal-sk-bar is-sub-wide" />
          </div>
          <div className="explore-bento-grid">
            {[0, 1].map((cardIdx) => (
              <div key={cardIdx} className="explore-glass-card crystal-sk-card">
                <div className="crystal-sk-card-head">
                  <div className="crystal-sk crystal-sk-bar is-badge" />
                  <div className="crystal-sk crystal-sk-bar is-card-title" />
                </div>
                <div className="crystal-sk-rows">
                  {[0, 1, 2, 3, 4].map((rowIdx) => (
                    <div key={rowIdx} className="crystal-sk-row">
                      <div className="crystal-sk crystal-sk-thumb" />
                      <div className="crystal-sk-row-lines">
                        <div className="crystal-sk crystal-sk-bar is-row-title" />
                        <div className="crystal-sk crystal-sk-bar is-row-sub" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="crystal-explore-sk-foot">
            <Loader2 size={14} className="dock-mini-cover spinning" />
            <span>正在同步猜你喜欢电台 · 每日 30 首 · 近 30 天重播榜</span>
          </div>
        </div>
      </div>
    )
  }

  if (
    !feed ||
    (feed.guessYouLike.length === 0 &&
      feed.daily30.length === 0 &&
      feed.top30Days.length === 0 &&
      feed.similarTracks.length === 0)
  ) {
    return (
      <div className="explore-loading-wrap">
        <div className="onboarding-card crystal-empty-card">
          <div className="onboarding-icon" aria-hidden="true">
            <Compass size={28} strokeWidth={1.6} />
          </div>
          <h3 className="onboarding-title">暂无个性化探索数据</h3>
          <p className="onboarding-desc">
            请先登录你的音乐账号或播放几首歌曲，探索页将自动为你同步专属推荐。
          </p>
          <button
            type="button"
            className="secondary-pill-btn"
            onClick={() => void loadExploreFeed(activeSource, true)}
          >
            <RefreshCw size={14} />
            重新加载推荐
          </button>
        </div>
      </div>
    )
  }

  const visibleDaily = expandDaily30 ? feed.daily30 : feed.daily30.slice(0, 10)
  const guessMosaic = feed.guessYouLike.slice(0, 4)

  const renderTrackRow = (
    t: Track,
    idx: number,
    list: Track[],
    options?: { rank?: number; showPlayCount?: boolean; isGuessRadio?: boolean }
  ) => {
    const isCurrent = currentTrack?.id === t.id && currentTrack?.source === t.source
    const isRowPlaying = isCurrent && isPlaying
    const singerEntries: Array<{ name: string; mid?: string }> = []
    const singerMap = new Map<string, string>()
    for (const pair of (t.extra?.singerMids ?? '').split('|')) {
      const sep = pair.lastIndexOf(':')
      if (sep > 0) {
        const name = pair.slice(0, sep).trim()
        const mid = pair.slice(sep + 1).trim()
        if (name) {
          singerMap.set(name.toLowerCase(), mid)
          singerEntries.push({ name, mid: mid || undefined })
        }
      }
    }
    const artists: Array<{ name: string; mid?: string }> =
      singerEntries.length > 1
        ? singerEntries
        : (t.artist || '')
            .split(/\s*(?:\/|、|，|,\s+)\s*/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((name) => ({ name, mid: singerMap.get(name.toLowerCase()) }))
    const displayArtists =
      artists.length > 0 ? artists : [{ name: t.artist || '未知歌手', mid: undefined }]

    return (
      <div
        key={`${t.source}-${t.id}-${idx}`}
        className={`explore-track-row ${isCurrent ? 'is-current' : ''}`}
        onClick={() => handlePlayRow(list, idx, options?.isGuessRadio)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handlePlayRow(list, idx, options?.isGuessRadio)
          }
        }}
      >
        {options?.rank !== undefined && (
          <span className={`explore-rank-num ${options.rank <= 3 ? 'is-top' : ''}`}>
            {isCurrent ? (
              <LiveEqualizerBars playing={isPlaying} size="sm" />
            ) : (
              String(options.rank).padStart(2, '0')
            )}
          </span>
        )}
        <div className="explore-track-cover">
          <CoverArt src={t.coverUrl} alt={t.title} thumb />
          <div className="explore-track-play-badge">
            {isRowPlaying ? (
              <Pause size={12} fill="currentColor" />
            ) : (
              <Play size={12} fill="currentColor" />
            )}
          </div>
        </div>
        <div className="explore-track-meta">
          <div className="explore-track-title">{t.title}</div>
          <div className="explore-track-sub">
            {displayArtists.map((art, aIdx) => (
              <React.Fragment key={`${art.name}-${aIdx}`}>
                <button
                  type="button"
                  className="explore-artist-link"
                  onClick={(e) => {
                    e.stopPropagation()
                    void openArtist(t.source, art.name, art.mid)
                  }}
                  title={`查看歌手 ${art.name}`}
                >
                  {art.name}
                </button>
                {aIdx < displayArtists.length - 1 && (
                  <span className="explore-artist-sep"> / </span>
                )}
              </React.Fragment>
            ))}
            {t.albumTitle && t.albumTitle !== '未知专辑' && (
              <>
                <span className="explore-track-album"> · </span>
                <button
                  type="button"
                  className="explore-artist-link explore-track-album"
                  onClick={(e) => {
                    e.stopPropagation()
                    const sp = useAppStore.getState().spaces[t.source]
                    const existing = [
                      ...(sp?.shelf?.visibleAlbums ?? []),
                      ...(sp?.shelf?.hiddenAlbums ?? [])
                    ].find((a) => a.id === t.albumId)
                    void openAlbum(
                      existing ?? {
                        id: t.albumId,
                        source: t.source,
                        title: t.albumTitle,
                        artist: t.artist,
                        coverUrl: t.coverUrl,
                        year: t.year,
                        trackCount: 0,
                        totalPlayCount: 0,
                        collectedTrackCount: 0
                      }
                    )
                  }}
                  title={`查看专辑《${t.albumTitle}》`}
                >
                  {t.albumTitle}
                </button>
              </>
            )}
          </div>
        </div>
        {options?.rank === undefined && isCurrent && (
          <LiveEqualizerBars playing={isPlaying} size="sm" className="explore-row-eq" />
        )}
        {options?.showPlayCount && (t.playCount ?? 0) > 0 && (
          <span className="explore-play-pill">{t.playCount} 次</span>
        )}
        <span className="explore-track-dur">{formatSec(t.duration)}</span>
        {t.source === 'apple' && (
          <button
            type="button"
            className={`explore-heart-btn explore-star-btn ${t.favorited ? 'is-favorited' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              void toggleFavoriteTrack(t)
            }}
            title={
              t.favorited
                ? '已喜爱（同步于 Apple Music「喜爱的歌曲」，点击取消）'
                : '喜爱并同步至 Apple Music「喜爱的歌曲」'
            }
            aria-label="Apple Music 喜爱"
          >
            <Star size={14} fill={t.favorited ? 'currentColor' : 'none'} />
          </button>
        )}
        <button
          type="button"
          className={`explore-heart-btn ${t.liked ? 'is-liked' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            void toggleLikeTrack(t)
          }}
          title={
            t.source === 'apple'
              ? t.liked
                ? '已在 Apple Music 资料库（点击移出）'
                : '同步添加到 Apple Music 资料库'
              : t.liked
                ? '取消喜欢'
                : '喜欢并同步到账号'
          }
        >
          <Heart size={14} fill={t.liked ? 'currentColor' : 'none'} />
        </button>
      </div>
    )
  }

  return (
    <div className="explore-scroll-stage">
      <div className="explore-container">
        {/* Top Taste Profile Header */}
        <header className="explore-hero-header">
          <div className="explore-hero-copy">
            <h1 className="explore-main-title">探索你的声音品味</h1>
          </div>
        </header>

        {/* Dual Featured Bento Row: 持续猜你喜欢电台 + 每日推荐 30 首 */}
        <section className="explore-bento-grid">
          {/* Card 1: Endless Official Account Guess You Like Radio */}
          <div className="explore-glass-card explore-guess-card">
            <div className="explore-card-head">
              <div className="explore-card-title-group">
                <h2 className="explore-card-heading">猜你喜欢</h2>
              </div>
              <div className="explore-card-actions">
                <button
                  type="button"
                  className="explore-action-btn primary"
                  onClick={() => void startGuessYouLikeRadio(0)}
                  disabled={feed.guessYouLike.length === 0}
                  title="开启持续电台播放，播到末尾自动续播新推荐"
                >
                  <Play size={13} fill="currentColor" />
                  <span>持续播放</span>
                </button>
              </div>
            </div>

            {guessMosaic.length > 0 && (
              <div className="explore-mosaic-strip">
                {guessMosaic.map((t, i) => (
                  <button
                    key={`mosaic-${t.id}-${i}`}
                    type="button"
                    className="explore-mosaic-tile"
                    onClick={() => handlePlayRow(feed.guessYouLike, i, true)}
                    title={`${t.title} · ${t.artist}`}
                  >
                    <CoverArt src={t.coverUrl} alt={t.title} thumb />
                    <div className="explore-mosaic-overlay">
                      <Play size={16} fill="currentColor" />
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div
              ref={guessScrollRef}
              className="explore-track-list explore-guess-scroll"
              onScroll={(e) => {
                const el = e.currentTarget
                if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
                  void triggerAutoLoadGuess()
                }
              }}
            >
              {feed.guessYouLike.map((t, i) =>
                renderTrackRow(t, i, feed.guessYouLike, { isGuessRadio: true })
              )}
              <div ref={guessSentinelRef} style={{ height: 1, flexShrink: 0 }} aria-hidden="true" />
            </div>

            <div
              className="explore-expand-btn"
              style={{ cursor: 'default', opacity: 0.72 }}
            >
              {guessMoreLoading ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Loader2 size={13} className="dock-mini-cover spinning" />
                  正在自动为你添加新推荐...
                </span>
              ) : (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  已加载 {feed.guessYouLike.length} 首 · 聆听几首歌曲后将自动补充新歌
                </span>
              )}
            </div>
          </div>

          {/* Card 2: Official Daily 30 Songs */}
          <div className="explore-glass-card explore-daily-card">
            <div className="explore-card-head">
              <div className="explore-card-title-group">
                <h2 className="explore-card-heading">每日推荐 30 首</h2>
              </div>
              <div className="explore-card-actions">
                <button
                  type="button"
                  className="explore-action-btn primary"
                  onClick={() => void playTrackList(feed.daily30, 0, false)}
                  disabled={feed.daily30.length === 0}
                >
                  <Play size={13} fill="currentColor" />
                  <span>播放 30 首</span>
                </button>
                <button
                  type="button"
                  className="explore-action-btn"
                  onClick={() => handleShufflePlay(feed.daily30)}
                  disabled={feed.daily30.length === 0}
                  title="随机播放每日 30 首"
                >
                  <Shuffle size={13} />
                </button>
              </div>
            </div>

            <div className="explore-track-list">
              {visibleDaily.map((t, i) =>
                renderTrackRow(t, i, feed.daily30, { rank: i + 1 })
              )}
            </div>

            {feed.daily30.length > 10 && (
              <button
                type="button"
                className="explore-expand-btn"
                onClick={() => setExpandDaily30((v) => !v)}
              >
                {expandDaily30 ? '收起列表' : `展开全部 ${feed.daily30.length} 首每日推荐`}
              </button>
            )}
          </div>
        </section>

        {/* Section 3: 近 30 天听得最多的歌曲 */}
        {feed.top30Days.length > 0 && (
          <section className="explore-section">
            <div className="explore-section-head">
              <div className="explore-section-titles">
                <h2 className="explore-section-heading">近 30 天听得最多的歌曲</h2>
              </div>
              <button
                type="button"
                className="explore-action-btn"
                onClick={() => void playTrackList(feed.top30Days, 0, false)}
              >
                <Play size={13} fill="currentColor" />
                <span>连播榜单</span>
              </button>
            </div>

            <div className="explore-two-col-grid">
              {feed.top30Days
                .slice(0, 12)
                .map((t, i) =>
                  renderTrackRow(t, i, feed.top30Days, { rank: i + 1, showPlayCount: true })
                )}
            </div>
          </section>
        )}

        {/* Section 4: 智能相近风格与歌手 · 发现新歌 */}
        {feed.similarTracks.length > 0 && (
          <section className="explore-section">
            <div className="explore-section-head">
              <div className="explore-section-titles">
                <h2 className="explore-section-heading">也许正合你胃口的宝藏单曲</h2>
              </div>
              <button
                type="button"
                className="explore-action-btn"
                onClick={() => void playTrackList(feed.similarTracks, 0, false)}
              >
                <Play size={13} fill="currentColor" />
                <span>播放发现列表</span>
              </button>
            </div>

            <div className="explore-two-col-grid">
              {feed.similarTracks
                .slice(0, 14)
                .map((t, i) => renderTrackRow(t, i, feed.similarTracks))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
