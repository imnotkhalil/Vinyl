import React, { useEffect, useRef, useState } from 'react'
import { Disc3, Music2, Play, Search, X } from 'lucide-react'
import type { MusicSource, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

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

  const runSearch = useAppStore((s) => s.runSearch)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const openArtist = useAppStore((s) => s.openArtist)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const goBack = useAppStore((s) => s.goBack)
  const detailAutoOpenPlayer = useAppStore((s) => s.settings.detailPlayAutoOpenPlayer !== false)

  const [input, setInput] = useState(searchKeyword)
  const [tab, setTab] = useState<SearchTab>('tracks')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setInput(searchKeyword)
  }, [searchKeyword])

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [activeSource])

  // Keyboard Tab shortcut to smoothly cycle between Tracks & Albums (only while Search is top-most)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().activeView !== 'search') return
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        setTab((cur) => (cur === 'tracks' ? 'albums' : 'tracks'))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim()) return
    void runSearch(input.trim())
  }

  const tracks = searchResult?.tracks ?? []
  const albums = searchResult?.albums ?? []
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
            onChange={(e) => setInput(e.target.value)}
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
          <span className="vsearch-tab-hint">按 Tab 键切换分类</span>
        </div>

        {/* 3-Pane Smooth Sliding Results Stage */}
        <div className="vsearch-stage">
          {searchLoading ? (
            <div className="vsearch-skeleton-wrap">
              <div className="vsearch-loading-badge">
                <Disc3 size={18} className="dock-mini-cover spinning" />
                <span>正在检索 {SOURCE_LABELS[activeSource]} 曲库...</span>
              </div>
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="vsearch-skeleton-row"
                  style={{ animationDelay: `${i * 75}ms` }}
                />
              ))}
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
                        return (
                          <div
                            key={`${track.id}-${idx}`}
                            role="button"
                            tabIndex={0}
                            className="vsearch-track-row"
                            onClick={() => void playTrackList(tracks, idx, detailAutoOpenPlayer)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                void playTrackList(tracks, idx, detailAutoOpenPlayer)
                              }
                            }}
                          >
                            <span className="vsearch-track-num">
                              {String(idx + 1).padStart(2, '0')}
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
                        return (
                          <div
                            key={`${album.id}-${idx}`}
                            role="button"
                            tabIndex={0}
                            className="vsearch-album-card"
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
