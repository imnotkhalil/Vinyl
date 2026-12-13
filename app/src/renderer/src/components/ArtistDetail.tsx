import React, { useMemo, useState } from 'react'
import { Disc3, Heart, Loader2, Play, Shuffle, User2 } from 'lucide-react'
import type { Album, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatDurationPrime } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

export const ArtistDetail: React.FC = () => {
  const artistDetail = useAppStore((s) => s.selectedArtist)
  const loading = useAppStore((s) => s.selectedArtistLoading)
  const palette = useAppStore((s) => s.artistPalette)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)

  const playTrackList = useAppStore((s) => s.playTrackList)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)

  const [bioExpanded, setBioExpanded] = useState(false)
  const [tracksExpanded, setTracksExpanded] = useState(false)

  const hotTracks: Track[] = artistDetail?.hotTracks ?? []
  const albums: Album[] = artistDetail?.albums ?? []

  // Group discography strictly by release year (newest year first, undated albums at end)
  const yearGroups = useMemo(() => {
    const groups = new Map<string, Album[]>()
    for (const album of albums) {
      const key = album.year && album.year > 1900 ? String(album.year) : '其他年份'
      const list = groups.get(key)
      if (list) list.push(album)
      else groups.set(key, [album])
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === '其他年份') return 1
      if (b === '其他年份') return -1
      return Number(b) - Number(a)
    })
  }, [albums])

  const visibleTracks = tracksExpanded ? hotTracks : hotTracks.slice(0, 10)
  const bioText = artistDetail?.bio?.trim() || '暂无更多歌手详细介绍。'
  const isLongBio = bioText.length > 130 || bioText.includes('\n')

  const handlePlayAll = () => {
    if (hotTracks.length === 0) return
    void playTrackList(hotTracks, 0, true)
  }

  const handleShufflePlay = () => {
    if (hotTracks.length === 0) return
    const shuffled = [...hotTracks].sort(() => Math.random() - 0.5)
    void playTrackList(shuffled, 0, true)
  }

  const handleOpenAlbumCard = (album: Album, el: HTMLElement | null) => {
    const rect = el?.getBoundingClientRect()
    void openAlbum(album, {
      rect: rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
        : undefined
    })
  }

  const handleJumpTrackAlbum = (track: Track) => {
    if (!track.albumId || /^(未知专辑|unknown album)$/i.test(track.albumTitle)) return
    const existing = albums.find((a) => a.id === track.albumId)
    void openAlbum(
      existing ?? {
        id: track.albumId,
        source: track.source,
        title: track.albumTitle,
        artist: track.artist,
        coverUrl: track.coverUrl,
        year: track.year,
        trackCount: 0,
        totalPlayCount: 0,
        collectedTrackCount: 0
      }
    )
  }

  return (
    <section
      className="artist-scene"
      style={
        {
          '--artist-bg-primary': palette.bgPrimary,
          '--artist-bg-secondary': palette.bgSecondary
        } as React.CSSProperties
      }
    >
      <div className="artist-scroll-shell">
        <div className="artist-content">
          {/* Hero Artist Header & Bio */}
          <header className="artist-hero">
            <div className="artist-avatar-ring">
              {artistDetail?.avatarUrl ? (
                <CoverArt src={artistDetail.avatarUrl} alt={artistDetail.name} highRes />
              ) : (
                <div className="artist-avatar-fallback">
                  <User2 size={46} strokeWidth={1.4} />
                </div>
              )}
            </div>

            <div className="artist-hero-meta">
              <div className="artist-eyebrow">ARTIST · 歌手主页</div>
              <h1 className="artist-name">{artistDetail?.name ?? '加载中...'}</h1>

              {!loading && (
                <div className="artist-stats-line">
                  <span>{hotTracks.length} 首热门单曲</span>
                  <span className="artist-dot">·</span>
                  <span>{albums.length} 张发行专辑</span>
                </div>
              )}

              <div className="artist-hero-actions">
                <button
                  type="button"
                  className="artist-btn-primary"
                  disabled={hotTracks.length === 0}
                  onClick={handlePlayAll}
                >
                  <Play size={15} fill="currentColor" />
                  <span>播放热门单曲</span>
                </button>
                <button
                  type="button"
                  className="artist-btn-ghost"
                  disabled={hotTracks.length === 0}
                  onClick={handleShufflePlay}
                >
                  <Shuffle size={14} />
                  <span>随机播放</span>
                </button>
              </div>
            </div>
          </header>

          {loading ? (
            <div className="artist-loading-box">
              <Loader2 size={28} className="dock-mini-cover spinning" />
              <span>正在加载歌手简介、热门单曲与发行专辑...</span>
            </div>
          ) : (
            <>
              {/* Section 1: 歌手简介 */}
              <section className="artist-section">
                <div className="artist-section-head">
                  <h2>歌手简介</h2>
                </div>
                <div className="artist-bio-card">
                  <p className={`artist-bio-text ${bioExpanded ? 'is-expanded' : ''}`}>
                    {bioText}
                  </p>
                  {isLongBio && (
                    <button
                      type="button"
                      className="artist-bio-toggle"
                      onClick={() => setBioExpanded((v) => !v)}
                    >
                      {bioExpanded ? '收起简介' : '展开全部简介'}
                    </button>
                  )}
                </div>
              </section>

              {/* Section 2: 热门单曲（按热度播放量） */}
              <section className="artist-section">
                <div className="artist-section-head">
                  <h2>热门单曲</h2>
                  <span className="artist-section-badge">按热度排序</span>
                </div>

                {hotTracks.length === 0 ? (
                  <div className="artist-empty-hint">暂无可展示的热门单曲</div>
                ) : (
                  <>
                    <div className="artist-track-list">
                      {visibleTracks.map((track, idx) => {
                        const isCur = currentTrack?.id === track.id
                        return (
                          <div
                            key={`${track.id}-${idx}`}
                            className={`artist-track-row ${isCur ? 'is-active' : ''}`}
                            onClick={() => void playTrackList(hotTracks, idx, true)}
                          >
                            <span className="artist-track-rank">
                              {isCur && isPlaying ? (
                                <span className="cf-eq-bars playing" aria-hidden="true">
                                  <i />
                                  <i />
                                  <i />
                                </span>
                              ) : (
                                String(idx + 1).padStart(2, '0')
                              )}
                            </span>

                            <div className="artist-track-thumb">
                              <CoverArt src={track.coverUrl} alt={track.title} thumb />
                            </div>

                            <div className="artist-track-main">
                              <div className="artist-track-title">{track.title}</div>
                              <div className="artist-track-sub">
                                <span>{track.artist}</span>
                                {track.albumTitle &&
                                  !/^(未知专辑|unknown album)$/i.test(track.albumTitle) && (
                                    <>
                                      <span className="artist-dot">·</span>
                                      <button
                                        type="button"
                                        className="artist-inline-album-btn"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          handleJumpTrackAlbum(track)
                                        }}
                                      >
                                        {track.albumTitle}
                                      </button>
                                    </>
                                  )}
                              </div>
                            </div>

                            {track.playCount && track.playCount > 0 ? (
                              <span className="artist-track-plays">{track.playCount} 次</span>
                            ) : null}

                            <span className="artist-track-dur">
                              {formatDurationPrime(track.duration)}
                            </span>

                            <button
                              type="button"
                              className={`artist-track-like ${track.liked ? 'liked' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                void toggleLikeTrack(track)
                              }}
                              title={track.liked ? '取消喜欢' : '喜欢'}
                            >
                              <Heart size={14} fill={track.liked ? 'currentColor' : 'none'} />
                            </button>
                          </div>
                        )
                      })}
                    </div>

                    {hotTracks.length > 10 && (
                      <div className="artist-expand-wrap">
                        <button
                          type="button"
                          className="artist-expand-btn"
                          onClick={() => setTracksExpanded((v) => !v)}
                        >
                          {tracksExpanded
                            ? '收起热门单曲'
                            : `展开全部热门单曲（共 ${hotTracks.length} 首）`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* Section 3: 发行专辑（按发行年份降序归类） */}
              <section className="artist-section">
                <div className="artist-section-head">
                  <h2>发行专辑</h2>
                  <span className="artist-section-badge">按年份发行</span>
                </div>

                {yearGroups.length === 0 ? (
                  <div className="artist-empty-hint">暂无可展示的专辑记录</div>
                ) : (
                  <div className="artist-year-timeline">
                    {yearGroups.map(([yearLabel, groupAlbums]) => (
                      <div key={yearLabel} className="artist-year-block">
                        <div className="artist-year-header">
                          <span className="artist-year-label">{yearLabel}</span>
                          <span className="artist-year-line" aria-hidden="true" />
                          <span className="artist-year-count">{groupAlbums.length} 张</span>
                        </div>

                        <div className="artist-album-grid">
                          {groupAlbums.map((alb) => (
                            <button
                              key={alb.id}
                              type="button"
                              className="artist-album-card"
                              onClick={(e) =>
                                handleOpenAlbumCard(
                                  alb,
                                  e.currentTarget.querySelector('.artist-album-cover')
                                )
                              }
                            >
                              <div className="artist-album-cover">
                                <CoverArt src={alb.coverUrl} alt={alb.title} thumb />
                                <div className="artist-album-hover-badge" aria-hidden="true">
                                  <Disc3 size={16} />
                                </div>
                              </div>
                              <div className="artist-album-title">{alb.title}</div>
                              <div className="artist-album-meta">
                                {[
                                  alb.releaseDate || (alb.year ? String(alb.year) : ''),
                                  alb.genre
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || `${alb.trackCount || ''} 首`}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
