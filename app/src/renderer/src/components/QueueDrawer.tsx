import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

export const QueueDrawer: React.FC = () => {
  const show = useAppStore((s) => s.showQueueDrawer)
  const queue = useAppStore((s) => s.queue)
  const queueIndex = useAppStore((s) => s.queueIndex)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)
  const playTrackList = useAppStore((s) => s.playTrackList)

  const [mounted, setMounted] = useState(show)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (show) {
      setMounted(true)
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true))
      })
      return () => cancelAnimationFrame(raf1)
    } else {
      setVisible(false)
      const timer = setTimeout(() => setMounted(false), 320)
      return () => clearTimeout(timer)
    }
  }, [show])

  if (!mounted) return null

  return (
    <div
      className={`drawer-backdrop queue-drawer-backdrop ${visible ? 'open' : ''}`}
      onClick={() => setShowQueueDrawer(false)}
    >
      <div
        className={`queue-drawer ${visible ? 'open' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="queue-drawer-header">
          <div>
            <h3 className="queue-drawer-title">播放队列</h3>
            <span className="queue-drawer-sub">共 {queue.length} 首曲目</span>
          </div>
          <button
            className="glass-circle-btn queue-close-btn"
            onClick={() => setShowQueueDrawer(false)}
            title="关闭播放队列"
          >
            <X size={15} />
          </button>
        </div>

        {queue.length === 0 ? (
          <div className="queue-drawer-empty">播放队列为空</div>
        ) : (
          <div className="queue-drawer-list">
            {queue.map((track, idx) => {
              const active = idx === queueIndex
              return (
                <button
                  key={`${track.id}-${idx}`}
                  className={`queue-item-row ${active ? 'active' : ''}`}
                  onClick={() => void playTrackList(queue, idx, false)}
                >
                  <div className="queue-item-cover">
                    <CoverArt src={track.coverUrl} alt={track.title} thumb />
                  </div>
                  <div className="queue-item-meta">
                    <div className="queue-item-title">{track.title}</div>
                    <div className="queue-item-artist">{track.artist}</div>
                  </div>
                  <span className="queue-item-dur">{formatDuration(track.duration)}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
