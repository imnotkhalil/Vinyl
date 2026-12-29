import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Dices,
  FolderPlus,
  Heart,
  ListPlus,
  ListStart,
  Play,
  Search,
  Shuffle,
  Star,
  X
} from 'lucide-react'
import type { BackdropStyle, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatDurationPrime } from '../utils/formatTime'
import { CoverArt } from './CoverArt'
import { FluidBackdrop } from './FluidBackdrop'
import { LiveEqualizerBars } from './LiveEqualizerBars'

interface AlbumDetailProps {
  skipReveal?: boolean
}

export const AlbumDetail: React.FC<AlbumDetailProps> = ({ skipReveal = false }) => {
  const activeView = useAppStore((s) => s.activeView)
  const selectedAlbum = useAppStore((s) => s.selectedAlbum)
  const selectedAlbumLoading = useAppStore((s) => s.selectedAlbumLoading)
  const selectedPlaylist = useAppStore((s) => s.selectedPlaylist)
  const selectedPlaylistTracks = useAppStore((s) => s.selectedPlaylistTracks)
  const selectedPlaylistLoading = useAppStore((s) => s.selectedPlaylistLoading)
  const palette = useAppStore((s) => s.detailPalette)
  const transitionOrigin = useAppStore((s) => s.detailTransitionOrigin)
  const clearDetailTransitionOrigin = useAppStore((s) => s.clearDetailTransitionOrigin)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const currentMotionCoverUrl = useAppStore((s) => s.currentMotionCoverUrl)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const backdropStyle: BackdropStyle = useAppStore((s) => s.settings.backdropStyle ?? 'liquid')
  const detailAutoOpenPlayer = useAppStore((s) => s.settings.detailPlayAutoOpenPlayer !== false)

  const playTrackList = useAppStore((s) => s.playTrackList)
  const playTrackNext = useAppStore((s) => s.playTrackNext)
  const addTrackToQueue = useAppStore((s) => s.addTrackToQueue)
  const openPlaylistPicker = useAppStore((s) => s.openPlaylistPicker)
  const startCrossAlbumHop = useAppStore((s) => s.startCrossAlbumHop)
  const crossAlbumHop = useAppStore((s) => s.crossAlbumHop)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const toggleFavoriteTrack = useAppStore((s) => s.toggleFavoriteTrack)
  const toggleCollectAlbum = useAppStore((s) => s.toggleCollectAlbum)
  const openArtist = useAppStore((s) => s.openArtist)

  const sleeveRef = useRef<HTMLDivElement | null>(null)
  const [playlistQuery, setPlaylistQuery] = useState('')
  const detailKey = activeView === 'playlistDetail' ? selectedPlaylist?.id : selectedAlbum?.id
  const [isReturningFromPlayer] = useState(() => transitionOrigin?.mode === 'flat')

  useEffect(() => {
    setPlaylistQuery('')
  }, [detailKey])

  // Shared-element FLIP morph from either 3D shelf sleeve or flat VinylPlayer sleeve
  useLayoutEffect(() => {
    const el = sleeveRef.current
    if (!el) return

    if (transitionOrigin) {
      const target = el.getBoundingClientRect()
      const dx = transitionOrigin.left + transitionOrigin.width / 2 - (target.left + target.width / 2)
      const dy = transitionOrigin.top + transitionOrigin.height / 2 - (target.top + target.height / 2)
      const scale = Math.max(0.42, Math.min(1.45, transitionOrigin.height / Math.max(1, target.height)))
      const isFlat = transitionOrigin.mode === 'flat' || transitionOrigin.mode === 'collage'

      el.style.transition = 'none'
      el.style.transform = isFlat
        ? `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
        : `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)}) perspective(1200px) rotateY(32deg)`
      el.style.opacity = isFlat ? '1' : '0.92'
      void el.offsetWidth

      const raf = requestAnimationFrame(() => {
        el.style.transition =
          'transform 620ms cubic-bezier(0.16, 1, 0.3, 1), opacity 400ms ease, box-shadow 620ms cubic-bezier(0.16, 1, 0.3, 1)'
        el.style.transform = isFlat
          ? 'translate3d(0, 0, 0) scale(1)'
          : 'translate3d(0, 0, 0) scale(1) perspective(1200px) rotateY(0deg)'
        el.style.opacity = '1'
      })
      clearDetailTransitionOrigin()
      return () => cancelAnimationFrame(raf)
    }

    if (skipReveal) {
      el.style.transition = 'none'
      el.style.transform = 'translate3d(0, 0, 0) scale(1)'
      el.style.opacity = '1'
      return
    }

    // Gentle fallback reveal when opened from Search or Back navigation
    el.style.transition = 'none'
    el.style.transform = 'translate3d(0, 14px, 0) scale(0.96)'
    el.style.opacity = '0'
    void el.offsetWidth
    const raf = requestAnimationFrame(() => {
      el.style.transition = 'transform 520ms cubic-bezier(0.16, 1, 0.3, 1), opacity 420ms ease'
      el.style.transform = 'translate3d(0, 0, 0) scale(1)'
      el.style.opacity = '1'
    })
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailKey])

  const isPlaylist = activeView === 'playlistDetail'
  const title = isPlaylist ? selectedPlaylist?.title ?? '' : selectedAlbum?.title ?? ''
  const subtitle = isPlaylist
    ? selectedPlaylist?.creator || '歌单'
    : selectedAlbum?.artist ?? ''
  const coverUrl = isPlaylist ? selectedPlaylist?.coverUrl : selectedAlbum?.coverUrl
  const tracks: Track[] = isPlaylist ? selectedPlaylistTracks : selectedAlbum?.tracks ?? []
  const loading = isPlaylist ? selectedPlaylistLoading : selectedAlbumLoading
  const normalizedQuery = isPlaylist ? playlistQuery.trim().toLowerCase() : ''

  const filteredEntries = useMemo(() => {
    const entries = tracks.map((track, origIdx) => ({ track, origIdx }))
    if (!normalizedQuery) return entries
    return entries.filter(({ track }) => {
      const hay = `${track.title} ${track.artist} ${track.albumTitle}`.toLowerCase()
      return hay.includes(normalizedQuery)
    })
  }, [tracks, normalizedQuery])

  const metaLine = isPlaylist
    ? `${tracks.length} 首曲目`
    : [
        selectedAlbum?.genre,
        selectedAlbum?.year,
        selectedAlbum && selectedAlbum.totalPlayCount > 0
          ? `累计播放 ${selectedAlbum.totalPlayCount} 次`
          : `${tracks.length} 首曲目`
      ]
        .filter(Boolean)
        .join(' · ')

  const textColor = '#f5f8fc'
  const subTextColor = 'rgba(245, 248, 252, 0.78)'

  const handleShufflePlay = () => {
    if (tracks.length === 0) return
    const shuffled = [...tracks].sort(() => Math.random() - 0.5)
    void playTrackList(shuffled, 0, detailAutoOpenPlayer)
  }

  return (
    <section
      className={`detail-scene ${isReturningFromPlayer ? 'from-player' : ''}`}
      style={{
        color: textColor,
        background: `radial-gradient(circle at 24% 36%, ${palette.meshColors[0] || palette.bgPrimary} 0%, ${palette.meshColors[1] || palette.bgSecondary} 56%, ${palette.bgTertiary} 100%)`
      }}
    >
      {/* Multi-color fluid ambient canvas extracted directly from the album cover */}
      <FluidBackdrop
        colors={palette.meshColors}
        isPlaying={isPlaying}
        styleMode={backdropStyle}
      />
      <div className="detail-backdrop-scrim" aria-hidden="true" />

      <div className="detail-body">
        {/* Left Album Cover Sleeve (FLIP morph target — native motion cover ONLY if currently playing album) */}
        <div ref={sleeveRef} className="detail-sleeve">
          <CoverArt
            src={coverUrl}
            alt={title}
            highRes
            motionUrl={
              !isPlaylist && selectedAlbum?.id && currentTrack?.albumId === selectedAlbum.id
                ? currentMotionCoverUrl
                : null
            }
          />
        </div>

        {/* Right Info + Play / Shuffle + Tracklist */}
        <div className={`detail-right ${isReturningFromPlayer ? 'from-player' : ''}`}>
          <div style={{ textAlign: 'center', marginBottom: 4 }}>
            <h1
              style={{
                fontSize: 28,
                fontWeight: 700,
                letterSpacing: '-0.01em',
                lineHeight: 1.22,
                marginBottom: 6
              }}
            >
              {title}
            </h1>
            {!isPlaylist && selectedAlbum ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexWrap: 'wrap',
                  gap: 6,
                  fontSize: 16,
                  fontWeight: 500,
                  color: subTextColor
                }}
              >
                {subtitle
                  .split(/\s*(?:\/|、)\s*/)
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map((artistName, i, arr) => (
                    <React.Fragment key={`${artistName}-${i}`}>
                      <button
                        type="button"
                        className="detail-artist-link"
                        style={{ color: subTextColor }}
                        onClick={() => void openArtist(selectedAlbum.source, artistName)}
                        title={`查看歌手「${artistName}」主页`}
                      >
                        {artistName}
                      </button>
                      {i < arr.length - 1 && <span style={{ opacity: 0.45 }}>/</span>}
                    </React.Fragment>
                  ))}
              </div>
            ) : (
              <div style={{ fontSize: 16, fontWeight: 500, color: subTextColor }}>{subtitle}</div>
            )}
            {metaLine && (
              <div style={{ fontSize: 13, marginTop: 6, color: subTextColor, opacity: 0.85 }}>
                {metaLine}
              </div>
            )}
          </div>

          <div className="detail-actions">
            <button
              className="detail-action-pill"
              onClick={() => void playTrackList(tracks, 0, detailAutoOpenPlayer)}
              disabled={tracks.length === 0}
            >
              <Play size={15} fill="currentColor" />
              播放
            </button>
            <button
              className="detail-action-pill"
              onClick={handleShufflePlay}
              disabled={tracks.length === 0}
            >
              <Shuffle size={15} />
              随机播放
            </button>
            {!isPlaylist && selectedAlbum && (
              <button
                className={`detail-action-pill ${crossAlbumHop ? 'active-hop' : ''}`}
                onClick={() =>
                  void startCrossAlbumHop(selectedAlbum, tracks, detailAutoOpenPlayer)
                }
                disabled={tracks.length === 0}
                title="从本专辑播放一首后，自动随机切换下一张专辑播放一首"
              >
                <Dices size={15} />
                跨专辑漫游
              </button>
            )}
            {!isPlaylist &&
              selectedAlbum &&
              (selectedAlbum.source === 'qq' || selectedAlbum.source === 'netease') && (
                <button
                  className={`detail-action-pill detail-collect-pill ${
                    selectedAlbum.isExplicitlyCollected ? 'is-collected' : ''
                  }`}
                  onClick={() => void toggleCollectAlbum(selectedAlbum)}
                  title={
                    selectedAlbum.isExplicitlyCollected
                      ? '已收藏该专辑（点击取消收藏并同步账号）'
                      : '收藏该专辑并同步到我的音乐账号'
                  }
                >
                  <Heart
                    size={15}
                    fill={selectedAlbum.isExplicitlyCollected ? '#f43f5e' : 'none'}
                    color={selectedAlbum.isExplicitlyCollected ? '#f43f5e' : 'currentColor'}
                  />
                  {selectedAlbum.isExplicitlyCollected ? '已收藏' : '收藏'}
                </button>
              )}
          </div>

          {isPlaylist && !loading && tracks.length > 0 && (
            <div className="playlist-search-bar">
              <Search size={14} className="playlist-search-icon" />
              <input
                type="text"
                value={playlistQuery}
                onChange={(e) => setPlaylistQuery(e.target.value)}
                placeholder="搜索歌单内的歌曲、歌手或专辑..."
                className="playlist-search-input"
                aria-label="搜索歌单曲目"
              />
              {normalizedQuery && (
                <span className="playlist-search-count">
                  {filteredEntries.length} / {tracks.length}
                </span>
              )}
              {playlistQuery && (
                <button
                  type="button"
                  className="playlist-search-clear"
                  onClick={() => setPlaylistQuery('')}
                  title="清空搜索"
                  aria-label="清空搜索"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          {loading ? (
            <div className="crystal-detail-skeleton" aria-busy="true" aria-label="正在加载曲目列表">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="crystal-detail-sk-row">
                  <div className="crystal-sk" style={{ width: 22, height: 12 }} />
                  <div className="crystal-detail-sk-main">
                    <div
                      className="crystal-sk"
                      style={{ width: `${54 + ((i * 13) % 30)}%`, height: 14 }}
                    />
                    {isPlaylist && (
                      <div
                        className="crystal-sk"
                        style={{ width: `${32 + ((i * 11) % 24)}%`, height: 10 }}
                      />
                    )}
                  </div>
                  <div className="crystal-sk" style={{ width: 34, height: 12 }} />
                </div>
              ))}
            </div>
          ) : tracks.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: subTextColor,
                fontSize: 14
              }}
            >
              暂无曲目
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="playlist-search-empty">
              <span>未在当前歌单中找到与「{playlistQuery.trim()}」匹配的歌曲</span>
              <button
                type="button"
                className="detail-action-pill playlist-search-reset"
                onClick={() => setPlaylistQuery('')}
              >
                清空搜索
              </button>
            </div>
          ) : (
            <div className="tracklist-scroll">
              {filteredEntries.map(({ track, origIdx }) => {
                const active = currentTrack?.id === track.id && currentTrack?.source === track.source
                return (
                  <div
                    key={`${track.id}-${origIdx}`}
                    className={`track-row ${isPlaylist ? 'is-playlist-row' : ''} ${
                      active ? 'playing' : ''
                    }`}
                    onClick={() => void playTrackList(tracks, origIdx, detailAutoOpenPlayer)}
                  >
                    <span className="track-row-num" style={{ color: subTextColor }}>
                      {active ? (
                        <LiveEqualizerBars playing={isPlaying} size="md" />
                      ) : (
                        String(track.trackNo ?? origIdx + 1).padStart(2, '0')
                      )}
                    </span>

                    {isPlaylist && (
                      <div className="detail-track-cover">
                        <CoverArt src={track.coverUrl} alt={track.title} thumb />
                      </div>
                    )}

                    <div style={{ minWidth: 0 }}>
                      <div
                        className="track-row-title"
                        style={{
                          fontWeight: active ? 600 : 500
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {track.title}
                        </span>
                      </div>
                      {isPlaylist && (
                        <div
                          style={{
                            fontSize: 12,
                            color: subTextColor,
                            marginTop: 2,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {track.artist} · {track.albumTitle}
                        </div>
                      )}
                    </div>

                    <div className="detail-track-actions">
                      <button
                        type="button"
                        className="detail-track-action-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          playTrackNext(track)
                        }}
                        title="下一首播放"
                        aria-label={`下一首播放 ${track.title}`}
                        style={{ color: subTextColor }}
                      >
                        <ListStart size={14} />
                      </button>
                      <button
                        type="button"
                        className="detail-track-action-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          addTrackToQueue(track)
                        }}
                        title="添加到播放队列"
                        aria-label={`将 ${track.title} 添加到播放队列`}
                        style={{ color: subTextColor }}
                      >
                        <ListPlus size={14} />
                      </button>
                      <button
                        type="button"
                        className="detail-track-action-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          openPlaylistPicker(track)
                        }}
                        title="添加到歌单"
                        aria-label={`将 ${track.title} 添加到歌单`}
                        style={{ color: subTextColor }}
                      >
                        <FolderPlus size={14} />
                      </button>
                      <button
                        type="button"
                        className={`detail-track-heart ${track.liked ? 'is-liked' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void toggleLikeTrack(track)
                        }}
                        title={
                          track.source === 'apple'
                            ? track.liked
                              ? '已在 Apple Music 资料库（点击移出）'
                              : '同步添加到 Apple Music 资料库'
                            : track.liked
                              ? '已收藏到账号「我喜欢」（点击取消收藏）'
                              : '喜欢并同步收藏到我的音乐账号'
                        }
                        style={{
                          color: track.liked ? '#f43f5e' : subTextColor
                        }}
                      >
                        <Heart size={14} fill={track.liked ? 'currentColor' : 'none'} />
                      </button>
                      {track.source === 'apple' && (
                        <button
                          type="button"
                          className={`detail-track-heart ${track.favorited ? 'is-liked' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            void toggleFavoriteTrack(track)
                          }}
                          title={
                            track.favorited
                              ? '已喜爱（同步于 Apple Music「喜爱的歌曲」，点击取消）'
                              : '喜爱并同步至 Apple Music「喜爱的歌曲」歌单'
                          }
                          aria-label={`喜爱 ${track.title}`}
                          style={{
                            color: track.favorited ? '#fa2d48' : subTextColor
                          }}
                        >
                          <Star size={14} fill={track.favorited ? 'currentColor' : 'none'} />
                        </button>
                      )}
                    </div>

                    <span
                      style={{
                        fontSize: 13,
                        fontVariantNumeric: 'tabular-nums',
                        color: subTextColor
                      }}
                    >
                      {formatDurationPrime(track.duration)}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
