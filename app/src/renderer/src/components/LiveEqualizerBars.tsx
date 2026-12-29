import React from 'react'

interface LiveEqualizerBarsProps {
  playing: boolean
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Pure-CSS 60fps 3-bar breathing equalizer (GPU scaleY only, zero JS timers).
 * Syncs tint to --crystal-accent and gently rests when paused.
 */
export const LiveEqualizerBars: React.FC<LiveEqualizerBarsProps> = ({
  playing,
  size = 'md',
  className = ''
}) => {
  return (
    <span
      className={`live-eq-bars is-${size} ${playing ? 'is-playing' : 'is-paused'} ${className}`.trim()}
      aria-hidden="true"
    >
      <i className="live-eq-bar b1" />
      <i className="live-eq-bar b2" />
      <i className="live-eq-bar b3" />
    </span>
  )
}
