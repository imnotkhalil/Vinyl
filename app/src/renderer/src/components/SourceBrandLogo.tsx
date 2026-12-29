import React from 'react'
import type { MusicSource } from '../../../shared/types'
import bodianLogo from '../assets/source-logos/bodian.png'
import kugouLogo from '../assets/source-logos/kugou.png'
import kugouLiteLogo from '../assets/source-logos/kugou_lite.png'
import neteaseLogo from '../assets/source-logos/netease.png'
import qishuiLogo from '../assets/source-logos/qishui.png'
import qqLogo from '../assets/source-logos/qq.png'
import spotifyLogo from '../assets/source-logos/spotify.png'

const PNG_LOGOS: Partial<Record<MusicSource, { src: string; scale?: number; alt: string }>> = {
  qq: { src: qqLogo, alt: 'QQ音乐' },
  // Mac App Store icon includes ~10% transparent squircle margin; scale slightly to match full-bleed iOS icons
  netease: { src: neteaseLogo, scale: 1.24, alt: '网易云音乐' },
  kugou: { src: kugouLogo, alt: '酷狗音乐' },
  kugou_lite: { src: kugouLiteLogo, alt: '酷狗概念版' },
  spotify: { src: spotifyLogo, alt: 'Spotify' },
  qishui: { src: qishuiLogo, alt: '汽水音乐' },
  bodian: { src: bodianLogo, alt: '波点音乐' }
}

interface SourceBrandLogoProps {
  source: MusicSource
  size?: number
  shape?: 'squircle' | 'circle'
  className?: string
}

/**
 * Renders the latest official brand app logo for each music source (bundled locally for 0ms offline crispness),
 * plus official crimson-red vector Apple Music icon and tailored Hi-Fi icons for Custom & Local sources.
 */
export const SourceBrandLogo: React.FC<SourceBrandLogoProps> = ({
  source,
  size = 28,
  shape = 'squircle',
  className = ''
}) => {
  const radius = shape === 'circle' ? '50%' : `${Math.max(4, Math.round(size * 0.24))}px`
  const baseStyle: React.CSSProperties = {
    width: size,
    height: size,
    borderRadius: radius,
    overflow: 'hidden',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    position: 'relative',
    userSelect: 'none'
  }

  const png = PNG_LOGOS[source]
  if (png) {
    return (
      <span className={`source-brand-logo ${className}`} style={baseStyle}>
        <img
          src={png.src}
          alt={png.alt}
          draggable={false}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            transform: png.scale ? `scale(${png.scale})` : undefined
          }}
        />
      </span>
    )
  }

  if (source === 'apple') {
    const gradId = `am-logo-grad-${size}-${shape}`
    return (
      <span className={`source-brand-logo ${className}`} style={baseStyle}>
        <svg viewBox="0 0 64 64" width={size} height={size} aria-label="Apple Music">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FC5C74" />
              <stop offset="100%" stopColor="#FA233B" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" fill={`url(#${gradId})`} />
          <path
            fill="#FFFFFF"
            d="M46.2 14.2c0-.9-.7-1.5-1.6-1.3l-19.1 3.9c-1 .2-1.7 1.1-1.7 2.1v21.8c0 1.4-.9 2.3-2.4 2.6l-1.9.4c-2.6.5-4.8 2.4-4.8 5.2 0 2.9 2.4 4.8 5.4 4.8 3.6 0 6.5-2.6 6.5-6.6V28.3c0-.8.5-1.4 1.3-1.6l14.6-3c.8-.2 1.4.3 1.4 1.1v12.5c0 1.4-.9 2.3-2.4 2.6l-1.9.4c-2.6.5-4.8 2.4-4.8 5.2 0 2.9 2.4 4.8 5.4 4.8 3.6 0 6.5-2.6 6.5-6.6V14.2z"
          />
        </svg>
      </span>
    )
  }

  if (source === 'custom') {
    const gradId = `custom-logo-grad-${size}-${shape}`
    return (
      <span className={`source-brand-logo ${className}`} style={baseStyle}>
        <svg viewBox="0 0 64 64" width={size} height={size} aria-label="自定义音源">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FBBF24" />
              <stop offset="100%" stopColor="#D97706" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" fill={`url(#${gradId})`} />
          <rect x="16" y="27" width="4.8" height="10" rx="2.4" fill="#FFFFFF" opacity="0.88" />
          <rect x="23.6" y="20" width="4.8" height="24" rx="2.4" fill="#FFFFFF" />
          <rect x="31.2" y="15" width="4.8" height="34" rx="2.4" fill="#FFFFFF" />
          <rect x="38.8" y="22" width="4.8" height="20" rx="2.4" fill="#FFFFFF" />
          <rect x="46.4" y="27" width="4.8" height="10" rx="2.4" fill="#FFFFFF" opacity="0.88" />
        </svg>
      </span>
    )
  }

  // Local Hi-Fi vinyl emblem
  const gradId = `local-logo-grad-${size}-${shape}`
  return (
    <span className={`source-brand-logo ${className}`} style={baseStyle}>
      <svg viewBox="0 0 64 64" width={size} height={size} aria-label="本地音乐">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#E4C698" />
            <stop offset="100%" stopColor="#9E7A4C" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" fill={`url(#${gradId})`} />
        <circle cx="32" cy="32" r="20" fill="#171411" />
        <circle cx="32" cy="32" r="15.5" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1.2" />
        <circle cx="32" cy="32" r="11.5" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />
        <circle cx="32" cy="32" r="6.8" fill="#E4C698" />
        <circle cx="32" cy="32" r="2.2" fill="#171411" />
      </svg>
    </span>
  )
}
