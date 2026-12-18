import React, { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Copy, Minus, Square, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

interface LaunchSplashProps {
  onEntered: () => void
}

/**
 * Luxury Vinyl Launch Ceremony:
 * Choreographed precision vinyl disc + tonearm reveal -> V I N Y L editorial wordmark ->
 * Liquid Glass "点击进入" gate (while the main library & Explore feed silently warm up underneath).
 */
export const LaunchSplash: React.FC<LaunchSplashProps> = ({ onEntered }) => {
  const isMaximized = useAppStore((s) => s.isMaximized)
  const [phase, setPhase] = useState<'intro' | 'ready' | 'exiting'>('intro')

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPhase((cur) => (cur === 'intro' ? 'ready' : cur))
    }, 980)
    return () => window.clearTimeout(t)
  }, [])

  const handleEnter = useCallback(() => {
    if (phase !== 'ready') return
    setPhase('exiting')
    window.setTimeout(() => {
      onEntered()
    }, 520)
  }, [onEntered, phase])

  useEffect(() => {
    if (phase !== 'ready') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault()
        handleEnter()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleEnter, phase])

  return (
    <div
      className={`launch-splash-overlay is-${phase}`}
      role="dialog"
      aria-modal="true"
      aria-label="Vinyl 启动画面"
    >
      {/* Top draggable handle strip with Minimize / Maximize / Close window controls */}
      <div className="launch-splash-dragbar">
        {!window.vinylAPI?.isMac && (
          <div className="launch-splash-win-ctrls">
            <button
              type="button"
              className="tb-icon-btn"
              onClick={() => void window.vinylAPI?.minimizeWindow()}
              title="最小化"
              aria-label="最小化"
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className="tb-icon-btn"
              onClick={() => void window.vinylAPI?.maximizeWindow()}
              title={isMaximized ? '向下还原' : '最大化'}
              aria-label={isMaximized ? '向下还原' : '最大化'}
            >
              {isMaximized ? <Copy size={12} /> : <Square size={12} />}
            </button>
            <button
              type="button"
              className="tb-icon-btn close"
              onClick={() => void window.vinylAPI?.closeWindow()}
              title="关闭"
              aria-label="关闭"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Subtle ambient champagne-gold glow + radiating concentric LP groove rings */}
      <div className="launch-splash-aura" aria-hidden="true" />
      <div className="launch-splash-rings" aria-hidden="true">
        <span className="launch-ring r1" />
        <span className="launch-ring r2" />
        <span className="launch-ring r3" />
      </div>

      <div className="launch-splash-stage">
        {/* Precision-Machined Vinyl Disc & Minimal Gold Tonearm Emblem */}
        <div className="launch-disc-assembly">
          <div className="launch-disc-rotor">
            <svg viewBox="0 0 180 180" className="launch-disc-svg" aria-hidden="true">
              <defs>
                <radialGradient id="launchObsidian" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#1e222b" />
                  <stop offset="42%" stopColor="#111319" />
                  <stop offset="76%" stopColor="#191d25" />
                  <stop offset="96%" stopColor="#0b0d12" />
                  <stop offset="100%" stopColor="#2a303c" />
                </radialGradient>
                <linearGradient id="launchGold" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#f5e3be" />
                  <stop offset="48%" stopColor="#d8b982" />
                  <stop offset="100%" stopColor="#a6844f" />
                </linearGradient>
                <linearGradient id="launchSheen" x1="12%" y1="8%" x2="88%" y2="92%">
                  <stop offset="0%" stopColor="rgba(255,255,255,0)" />
                  <stop offset="38%" stopColor="rgba(255,255,255,0.03)" />
                  <stop offset="48%" stopColor="rgba(255,255,255,0.28)" />
                  <stop offset="54%" stopColor="rgba(255,255,255,0.05)" />
                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                </linearGradient>
              </defs>

              <circle cx="90" cy="90" r="86" fill="url(#launchObsidian)" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
              {[78, 72, 66, 60, 54, 48, 42].map((r) => (
                <circle
                  key={r}
                  cx="90"
                  cy="90"
                  r={r}
                  fill="none"
                  stroke="rgba(255,255,255,0.075)"
                  strokeWidth="0.7"
                />
              ))}
              <circle cx="90" cy="90" r="57" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="0.9" />
              <circle cx="90" cy="90" r="85.5" fill="url(#launchSheen)" />
              <circle cx="90" cy="90" r="29" fill="url(#launchGold)" />
              <circle cx="90" cy="90" r="26" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="0.7" />
              <circle cx="90" cy="90" r="11" fill="none" stroke="rgba(20,16,10,0.22)" strokeWidth="0.9" />
              <circle cx="90" cy="90" r="4.2" fill="#0d0f14" stroke="rgba(255,255,255,0.35)" strokeWidth="0.8" />
            </svg>
          </div>

          {/* Minimalist Articulated Gold Stylus Descending Onto the Record */}
          <svg viewBox="0 0 80 140" className="launch-tonearm-svg" aria-hidden="true">
            <defs>
              <linearGradient id="launchArmGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#f3e1bc" />
                <stop offset="55%" stopColor="#cfb07a" />
                <stop offset="100%" stopColor="#8d6e3f" />
              </linearGradient>
            </defs>
            <circle cx="56" cy="22" r="12" fill="rgba(22,25,33,0.9)" stroke="url(#launchArmGrad)" strokeWidth="1.6" />
            <circle cx="56" cy="22" r="4.5" fill="url(#launchArmGrad)" />
            <path
              d="M56 26 L48 92 L26 116"
              fill="none"
              stroke="url(#launchArmGrad)"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <rect
              x="16"
              y="112"
              width="14"
              height="7"
              rx="2.5"
              transform="rotate(-42 23 115)"
              fill="#f3e1bc"
            />
          </svg>
        </div>

        {/* Brand Wordmark */}
        <div className="launch-brand-block">
          <h1 className="launch-wordmark">VINYL</h1>
          <div className="launch-divider" aria-hidden="true" />
          <p className="launch-tagline">ANALOG SOUL · HIGH-FIDELITY AUDIO</p>
        </div>

        {/* Liquid Glass Entrance Trigger (appears after intro choreography) */}
        <div className="launch-enter-slot">
          <button
            type="button"
            className="launch-enter-btn"
            onClick={handleEnter}
            disabled={phase !== 'ready'}
            tabIndex={phase === 'ready' ? 0 : -1}
          >
            <span>点击进入</span>
            <ArrowRight size={15} strokeWidth={2} className="launch-enter-arrow" />
          </button>
        </div>
      </div>
    </div>
  )
}
