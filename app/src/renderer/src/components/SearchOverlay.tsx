import React, { useEffect, useRef, useState } from 'react'
import { Disc3, Music2, Play, Search, X } from 'lucide-react'
import type { MusicSource, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'
import { LiveEqualizerBars } from './LiveEqualizerBars'

function splitSearchArtists(
  artistText: string,
  singerMids?: string
): Array<{ name: string; mid?: string }> {
  const midMap = new Map<string, string>()
  if (singerMids) {
    for (const pair of singerMids.split('|')) {
      const idx = pair.lastIndexOf(':')
      if (idx > 0) {
        const n = pair.slice(0, idx).trim()
        const m = pair.slice(idx + 1).trim()
        if (n && m) midMap.set(n.toLowerCase(), m)
      }
    }
  }
  const parts = (artistText || '')
    .split(/\s*(?:\/|&|、|,|，|feat\.?|ft\.?)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length === 0) return []
  return parts.map((name) => ({ name, mid: midMap.get(name.toLowerCase()) }))
}

function getTrackArtists(track: Track): Array<{ name: string; mid?: string }> {
  const list = splitSearchArtists(track.artist, track.extra?.singerMids)
  if (list.length === 1 && !list[0].mid && track.extra?.artistId) {
    list[0].mid = track.extra.artistId
  }
  return list
}

const SOURCE_LABELS: Record<MusicSource, string> = {
  local: '本地音乐',
  netease: '网易云',
  qq: 'QQ音乐',
  kugou: '酷狗',
  kugou_lite: '酷狗概念版',
  spotify: 'Spotify',
  qishui: '汽水音乐',
  bodian: '波点音乐',
  apple: 'Apple Music',
  custom: '自定义音源'
}

type SearchTab = 'tracks' | 'albums'

const SEARCH_TABS: Array<{ id: SearchTab; label: string; icon: React.ReactNode }> = [
  { id: 'tracks', label: '单曲', icon: <Music2 size={14} /> },
  { id: 'albums', label: '专辑', icon: <Disc3 size={14} /> }
]

export const SearchOverlay: React.FC = () => {
  const activeSource = useAppStore((s) => s.activeSource)
  const searchKeyword = useAppStore((s) => s.searchKeyword)
  const searchResult = useAppStore((s) => s.searchResult)
  const searchLoading = useAppStore((s) => s.searchLoading)
  const palette = useAppStore((s) => s.playerPalette)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)

  const runSearch = useAppStore((s) => s.runSearch)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const openArtist = useAppStore((s) => s.openArtist)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const goBack = useAppStore((s) => s.goBack)
  const detailAutoOpenPlayer = useAppStore((s) => s.settings.detailPlayAutoOpenPlayer !== false)

  const [input, setInput] = useState(searchKeyword)
  const [tab, setTab] = useState<SearchTab>('tracks')
  const [activeIdx, setActiveIdx] = useState<number>(-1)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Array<HTMLDivElement | null>>([])

  const tracks = searchResult?.tracks ?? []
  const albums = searchResult?.albums ?? []

  useEffect(() => {
    setInput(searchKeyword)
  }, [searchKeyword])

  useEffect(() => {
    setActiveIdx(-1)
    itemRefs.current = []
  }, [tab, searchResult, activeSource])

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [activeSource])

  // Spotlight keyboard navigation: Tab cycles panes, ↑/↓ selects result, Enter opens/plays
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().activeView !== 'search') return
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        setTab((cur) => (cur === 'tracks' ? 'albums' : 'tracks'))
        return
      }
      if (searchLoading || !searchResult) return
      const count = tab === 'tracks' ? tracks.length : albums.length
      if (count === 0) return

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx((prev) => {
          const next = prev < 0 ? 0 : (prev + 1) % count
          requestAnimationFrame(() =>
            itemRefs.current[next]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          )
          return next
        })
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx((prev) => {
          const next = prev <= 0 ? count - 1 : prev - 1
          requestAnimationFrame(() =>
            itemRefs.current[next]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          )
          return next
        })
        return
      }
      if (e.key === 'Enter' && activeIdx >= 0 && activeIdx < count) {
        e.preventDefault()
        if (tab === 'tracks') {
          void playTrackList(tracks, activeIdx, detailAutoOpenPlayer)
        } else {
          void openAlbum(albums[activeIdx])
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    activeIdx,
    albums,
    detailAutoOpenPlayer,
    openAlbum,
    playTrackList,
    searchLoading,
    searchResult,
    tab,
    tracks
  ])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim()) return
    setActiveIdx(-1)
    void runSearch(input.trim())
  }

  const tabIndex = tab === 'tracks' ? 0 : 1

  const counts: Record<SearchTab, number> = {
    tracks: tracks.length,
    albums: albums.length
  }

  return (
    <section
      className="vsearch-scene"
      style={
        {
          '--vs-glow-a': palette.meshColors[0],
          '--vs-glow-b': palette.meshColors[2],
          '--vs-accent': palette.accent
        } as React.CSSProperties
      }
    >
      {/* Luminous Smoked-Obsidian Ambient Aurora Backdrop */}
      <div className="vsearch-aurora vsearch-aurora-a" aria-hidden="true" />
      <div className="vsearch-aurora vsearch-aurora-b" aria-hidden="true" />

      <div className="vsearch-shell">
        {/* Command-Palette Floating Glass Search Header */}
        <form className="vsearch-bar" onSubmit={handleSubmit}>
          <Search size={18} className="vsearch-bar-icon" />
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              setActiveIdx(-1)
            }}
            placeholder={`在 ${SOURCE_LABELS[activeSource]} 探索单曲与黑胶专辑...`}
            className="vsearch-input"
            aria-label="搜索关键词"
          />
          {input && (
            <button
              type="button"
              className="vsearch-clear-btn"
              onClick={() => {
                setInput('')
                inputRef.current?.focus()
              }}
              title="清空输入"
            >
              <X size={14} />
            </button>
          )}
          <span className="vsearch-source-chip">{SOURCE_LABELS[activeSource]}</span>
          <button
            type="button"
            className="vsearch-esc-chip"
            onClick={goBack}
            title="返回唱片架 (Esc)"
          >
            ESC
          </button>
        </form>

        {/* Elastic Liquid-Glass 3-Category Segmented Switcher */}
        <div className="vsearch-tabs-bar">
          <div className="vsearch-segmented" role="tablist">
            <div
              className="vsearch-tab-slider"
              style={{ transform: `translate3d(${tabIndex * 100}%, 0, 0)` }}
              aria-hidden="true"
            />
            {SEARCH_TABS.map((t) => {
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={active}
                  className={`vsearch-tab-btn ${active ? 'active' : ''}`}
                  onClick={() => setTab(t.id)}
                >
                  {t.icon}
                  <span>{t.label}</span>
                  {searchResult && (
                    <span className="vsearch-tab-count">{counts[t.id]}</span>
                  )}
                </button>
              )
            })}
          </div>
          <span className="vsearch-tab-hint">↑↓ 选择 · Enter 播放 · Tab 切换</span>
        </div>

        {/* 2-Pane Smooth Sliding Results Stage */}
        <div className="vsearch-stage">
          {searchLoading ? (
            <div className="vsearch-skeleton-wrap" aria-busy="true" aria-label="正在检索曲库">
              {tab === 'albums' ? (
                <div className="cw-skeleton-grid">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="cw-skeleton-card">
                      <div className="crystal-sk cw-skeleton-cover" />
                      <div className="crystal-sk" style={{ width: '74%', height: 12 }} />
                      <div className="crystal-sk" style={{ width: '48%', height: 10 }} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="crystal-sk-rows">
                  {Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className="vsearch-sk-row">
                      <div className="crystal-sk" style={{ width: 20, height: 11 }} />
                      <div className="crystal-sk crystal-sk-thumb" />
                      <div className="crystal-sk-row-lines">
                        <div
                          className="crystal-sk"
                          style={{ width: `${46 + ((i * 15) % 36)}%`, height: 13 }}
                        />
                        <div
                          className="crystal-sk"
                          style={{ width: `${28 + ((i * 11) % 28)}%`, height: 10 }}
                        />
                      </div>
                      <div className="crystal-sk" style={{ width: 34, height: 11 }} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : !searchResult ? (
            <div className="vsearch-idle-state">
              <div className="vsearch-idle-disc">
                <Disc3 size={34} strokeWidth={1.35} />
              </div>
              <h4>输入关键词，回车即刻探索</h4>
              <p>支持在「{SOURCE_LABELS[activeSource]}」空间检索单曲与完整专辑</p>
            </div>
          ) : (
            <div className="vsearch-panes-viewport">
              <div
                className="vsearch-panes-track"
                style={{ transform: `translate3d(-${tabIndex * 50}%, 0, 0)` }}
              >
                {/* Pane 1: Single Tracks (Luminous Frosted List) */}
                <div className="vsearch-pane" aria-hidden={tab !== 'tracks'}>
                  {tracks.length === 0 ? (
                    <div className="vsearch-empty-pane">未找到相关单曲</div>
                  ) : (
                    <div className="vsearch-track-list">
                      {tracks.map((track, idx) => {
                        const trackArtists = getTrackArtists(track)
                        const isCurrent =
                          currentTrack?.id === track.id && currentTrack?.source === track.source
                        const isFocused = tab === 'tracks' && idx === activeIdx
                        return (
                          <div
                            key={`${track.id}-${idx}`}
                            ref={(el) => {
                              if (tab === 'tracks') itemRefs.current[idx] = el
                            }}
                            role="button"
                            tabIndex={0}
                            className={`vsearch-track-row ${isCurrent ? 'is-current' : ''} ${
                              isFocused ? 'is-kb-focus' : ''
                            }`}
                            onMouseEnter={() => setActiveIdx(idx)}
                            onClick={() => void playTrackList(tracks, idx, detailAutoOpenPlayer)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                void playTrackList(tracks, idx, detailAutoOpenPlayer)
                              }
                            }}
                          >
                            <span className="vsearch-track-num">
                              {isCurrent ? (
                                <LiveEqualizerBars playing={isPlaying} size="sm" />
                              ) : (
                                String(idx + 1).padStart(2, '0')
                              )}
                            </span>
                            <div className="vsearch-track-cover">
                              <CoverArt src={track.coverUrl} alt={track.title} thumb />
                              <div className="vsearch-track-play">
                                <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                              </div>
                            </div>
                            <div className="vsearch-track-info">
                              <div className="vsearch-track-title">{track.title}</div>
                              <div className="vsearch-track-sub">
                                <span className="vsearch-artist-wrap">
                                  {trackArtists.length > 0 ? (
                                    trackArtists.map((art, aIdx) => (
                                      <React.Fragment key={`${art.name}-${aIdx}`}>
                                        <button
                                          type="button"
                                          className="vsearch-artist-link"
                                          onClick={(e) => {
                                            e.stopPropagation()
                                            void openArtist(track.source, art.name, art.mid, palette)
                                          }}
                                          title={`查看歌手 ${art.name}`}
                                        >
                                          {art.name}
                                        </button>
                                        {aIdx < trackArtists.length - 1 && (
                                          <span className="vsearch-artist-sep"> / </span>
                                        )}
                                      </React.Fragment>
                                    ))
                                  ) : (
                                    <span>{track.artist}</span>
                                  )}
                                </span>
                                {track.albumTitle && (
                                  <span className="vsearch-album-pill">{track.albumTitle}</span>
                                )}
                              </div>
                            </div>
                            <span className="vsearch-track-dur">
                              {formatDuration(track.duration)}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Pane 2: Albums (Tactile Vinyl-Sleeve Gallery Grid) */}
                <div className="vsearch-pane" aria-hidden={tab !== 'albums'}>
                  {albums.length === 0 ? (
                    <div className="vsearch-empty-pane">未找到相关专辑</div>
                  ) : (
                    <div className="vsearch-album-grid">
                      {albums.map((album, idx) => {
                        const albumArtists = splitSearchArtists(album.artist)
                        const isFocused = tab === 'albums' && idx === activeIdx
                        return (
                          <div
                            key={`${album.id}-${idx}`}
                            ref={(el) => {
                              if (tab === 'albums') itemRefs.current[idx] = el
                            }}
                            role="button"
                            tabIndex={0}
                            className={`vsearch-album-card ${isFocused ? 'is-kb-focus' : ''}`}
                            onMouseEnter={() => setActiveIdx(idx)}
                            onClick={() => void openAlbum(album)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                void openAlbum(album)
                              }
                            }}
                          >
                            <div className="vsearch-album-sleeve-wrap">
                              <div className="vsearch-album-vinyl-peek" aria-hidden="true" />
                              <div className="vsearch-album-cover">
                                <CoverArt src={album.coverUrl} alt={album.title} thumb />
                              </div>
                            </div>
                            <div className="vsearch-album-title">{album.title}</div>
                            <div className="vsearch-album-sub">
                              <span className="vsearch-artist-wrap">
                                {albumArtists.length > 0 ? (
                                  albumArtists.map((art, aIdx) => (
                                    <React.Fragment key={`${art.name}-${aIdx}`}>
                                      <button
                                        type="button"
                                        className="vsearch-artist-link"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          void openArtist(album.source, art.name, undefined, palette)
                                        }}
                                        title={`查看歌手 ${art.name}`}
                                      >
                                        {art.name}
                                      </button>
                                      {aIdx < albumArtists.length - 1 && (
                                        <span className="vsearch-artist-sep"> / </span>
                                      )}
                                    </React.Fragment>
                                  ))
                                ) : (
                                  <span>{album.artist}</span>
                                )}
                              </span>
                              {album.year ? <span>· {album.year}</span> : null}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
