import React, { useEffect, useMemo, useState } from 'react'
import { Loader2, Play, Star } from 'lucide-react'
import type { Album, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'

interface SleeveLinerNotesProps {
  active: boolean
  isDarkText: boolean
  onFlipFront: () => void
}

export const SleeveLinerNotes: React.FC<SleeveLinerNotesProps> = ({
  active,
  isDarkText,
  onFlipFront
}) => {
  const currentTrack = useAppStore((s) => s.currentTrack)
  const queue = useAppStore((s) => s.queue)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const playInsertedTrack = useAppStore((s) => s.playInsertedTrack)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)

  const [albumDetail, setAlbumDetail] = useState<Album | null>(null)
  const [loading, setLoading] = useState(false)

  const albumKey = currentTrack ? `${currentTrack.source}::${currentTrack.albumId}` : ''

  useEffect(() => {
    if (!active || !currentTrack || !window.vinylAPI) return
    let cancelled = false

    const sp = useAppStore.getState().spaces[currentTrack.source]
    const cachedShelfAlbum = [
      ...(sp?.shelf?.visibleAlbums ?? []),
      ...(sp?.shelf?.hiddenAlbums ?? [])
    ].find((a) => a.id === currentTrack.albumId)

    // Always request full album detail so ALL tracks of the album are shown (not just collected subset)
    if (cachedShelfAlbum) {
      setAlbumDetail(cachedShelfAlbum)
    }
    setLoading(true)
    void window.vinylAPI
      .getAlbumDetail(currentTrack.source, currentTrack.albumId, cachedShelfAlbum)
      .then((res) => {
        if (!cancelled) {
          setAlbumDetail(res ?? cachedShelfAlbum ?? null)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAlbumDetail(cachedShelfAlbum ?? null)
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [active, albumKey, currentTrack?.albumId, currentTrack?.source])

  // Overlay live liked state from currentTrack & queue so decorative stars stay 100% in sync immediately
  const liveLikedMap = useMemo(() => {
    const map = new Map<string, boolean>()
    for (const q of queue) {
      map.set(`${q.source}:${q.id}`, Boolean(q.liked))
    }
    if (currentTrack) {
      map.set(`${currentTrack.source}:${currentTrack.id}`, Boolean(currentTrack.liked))
    }
    return map
  }, [queue, currentTrack])

  const tracks: Track[] = useMemo(() => {
    const base =
      albumDetail?.tracks && albumDetail.tracks.length > 0
        ? albumDetail.tracks
        : currentTrack
          ? (() => {
              const sameAlbum = queue.filter(
                (t) => t.source === currentTrack.source && t.albumId === currentTrack.albumId
              )
              return sameAlbum.length > 0 ? sameAlbum : [currentTrack]
            })()
          : []
    return base.map((t) => {
      const k = `${t.source}:${t.id}`
      return liveLikedMap.has(k) ? { ...t, liked: liveLikedMap.get(k) } : t
    })
  }, [albumDetail, currentTrack, queue, liveLikedMap])

  const totalSec = useMemo(
    () => tracks.reduce((acc, t) => acc + (Number.isFinite(t.duration) ? t.duration : 0), 0),
    [tracks]
  )

  const year = albumDetail?.year ?? currentTrack?.year
  const genre = albumDetail?.genre ?? currentTrack?.genre

  const handleRowClick = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation()
    const target = tracks[idx]
    if (!target) return
    if (currentTrack && currentTrack.id === target.id && currentTrack.source === target.source) {
      void togglePlayPause()
      return
    }
    void playInsertedTrack(target)
  }

  return (
    <div
      className={`liner-notes-panel ${isDarkText ? 'is-dark-ink' : ''}`}
      onClick={onFlipFront}
      title="点击空白处翻回专辑封面"
    >
      {/* Clean Gatefold Liner Header (no eyebrow label; clicking blank header flips back to cover) */}
      <div className="liner-head">
        <div className="liner-title-line">
          <div className="liner-album-title" title={albumDetail?.title ?? currentTrack?.albumTitle}>
            {albumDetail?.title ?? currentTrack?.albumTitle ?? '未知专辑'}
          </div>
        </div>
        <div className="liner-album-artist">
          {albumDetail?.artist ?? currentTrack?.artist ?? '未知艺术家'}
        </div>

        <div className="liner-specs-row">
          {year && <span className="liner-spec-chip">{year}</span>}
          {genre && <span className="liner-spec-chip">{genre}</span>}
          <span className="liner-spec-chip">{tracks.length} 曲</span>
          {totalSec > 0 && <span className="liner-spec-chip">{formatDuration(totalSec)}</span>}
        </div>
      </div>

      {/* Full Album Tracklist in Crisp 2-Column Grid */}
      <div className="liner-tracklist is-two-col">
        {loading && tracks.length <= 1 ? (
          <div className="liner-loading">
            <Loader2 size={16} className="spin-icon" />
            <span>正在翻开专辑内页曲目...</span>
          </div>
        ) : (
          tracks.map((t, idx) => {
            const isCurrent =
              Boolean(currentTrack) &&
              currentTrack!.id === t.id &&
              currentTrack!.source === t.source
            return (
              <button
                key={`${t.source}-${t.id}-${idx}`}
                type="button"
                className={`liner-track-row ${isCurrent ? 'is-current' : ''}`}
                onClick={(e) => handleRowClick(e, idx)}
                title={`${t.title}${t.duration > 0 ? ` · ${formatDuration(t.duration)}` : ''}`}
              >
                <span className="liner-track-no">
                  {t.liked ? (
                    <Star
                      size={11}
                      fill="currentColor"
                      className="liner-liked-star"
                      aria-label="已喜欢"
                    />
                  ) : isCurrent && isPlaying ? (
                    <span className="liner-eq-bars" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    String(idx + 1).padStart(2, '0')
                  )}
                </span>
                <span className="liner-track-main">
                  <span className="liner-track-name">{t.title}</span>
                </span>
                <span className="liner-track-dur">
                  {isCurrent ? (
                    isPlaying ? (
                      <span className="liner-eq-bars" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <Play size={10} fill="currentColor" />
                    )
                  ) : t.duration > 0 ? (
                    formatDuration(t.duration)
                  ) : (
                    ''
                  )}
                </span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
