import React, { useId } from 'react'

interface VinylLogoProps {
  size?: number
  showWordmark?: boolean
  className?: string
}

/**
 * Minimalist Luxury VINYL Brand Mark:
 * Architectural obsidian vinyl disc with subtle micro-grooves, brushed champagne
 * spindle center label, and precision platinum tonearm sweep.
 */
export const VinylLogo: React.FC<VinylLogoProps> = ({
  size = 24,
  showWordmark = true,
  className = ''
}) => {
  const uid = useId().replace(/:/g, '')
  const chassisId = `vl-chassis-${uid}`
  const discId = `vl-disc-${uid}`
  const labelId = `vl-label-${uid}`
  const sheenId = `vl-sheen-${uid}`
  const armId = `vl-arm-${uid}`

  return (
    <span className={`vinyl-brand-lockup ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="vinyl-brand-mark-svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={chassisId} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#20232b" />
            <stop offset="100%" stopColor="#0b0c10" />
          </linearGradient>
          <radialGradient id={discId} cx="46%" cy="52%" r="54%">
            <stop offset="0%" stopColor="#262830" />
            <stop offset="55%" stopColor="#131419" />
            <stop offset="100%" stopColor="#090a0d" />
          </radialGradient>
          <linearGradient id={labelId} x1="22" y1="24" x2="39" y2="42" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f5e3be" />
            <stop offset="55%" stopColor="#d8ba86" />
            <stop offset="100%" stopColor="#b08e5c" />
          </linearGradient>
          <linearGradient id={sheenId} x1="12" y1="14" x2="50" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="rgba(255,255,255,0.42)" />
            <stop offset="45%" stopColor="rgba(255,255,255,0.03)" />
            <stop offset="100%" stopColor="rgba(245,227,190,0.3)" />
          </linearGradient>
          <linearGradient id={armId} x1="49" y1="15" x2="40" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f8f6f2" />
            <stop offset="100%" stopColor="#bfc3cc" />
          </linearGradient>
        </defs>

        {/* Architectural obsidian squircle chassis */}
        <rect
          x="2"
          y="2"
          width="60"
          height="60"
          rx="15"
          fill={`url(#${chassisId})`}
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="1.2"
        />

        {/* Satin obsidian vinyl disc */}
        <circle cx="30.5" cy="33" r="21" fill={`url(#${discId})`} stroke="rgba(255,255,255,0.16)" strokeWidth="0.9" />
        {/* Engraved precision micro-grooves */}
        <circle cx="30.5" cy="33" r="16.8" stroke={`url(#${sheenId})`} strokeWidth="0.7" opacity="0.65" />
        <circle cx="30.5" cy="33" r="13" stroke={`url(#${sheenId})`} strokeWidth="0.6" opacity="0.52" />
        <circle cx="30.5" cy="33" r="9.6" stroke="rgba(245,227,190,0.28)" strokeWidth="0.6" />

        {/* Brushed champagne center label + spindle void */}
        <circle cx="30.5" cy="33" r="7.2" fill={`url(#${labelId})`} />
        <circle cx="30.5" cy="33" r="5.3" stroke="rgba(16,14,12,0.28)" strokeWidth="0.7" />
        <circle cx="30.5" cy="33" r="2.2" fill="#0d0e12" />

        {/* Architectural tonearm pivot & brushed platinum wand */}
        <circle cx="49.5" cy="15.5" r="4.2" fill="#2b2e38" stroke="#e8d2a8" strokeWidth="0.9" />
        <circle cx="49.5" cy="15.5" r="1.6" fill="#e8d2a8" />
        <path
          d="M49.5 16.5 L47.8 33.4 L41.2 41.2"
          stroke={`url(#${armId})`}
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Champagne cartridge tip */}
        <path
          d="M43.1 38.9 L40.6 41.9"
          stroke="#ebd4a6"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </svg>

      {showWordmark && (
        <span className="vinyl-brand-wordmark">
          <span className="vinyl-brand-word">VINYL</span>
          <span className="vinyl-brand-dot" aria-hidden="true" />
        </span>
      )}
    </span>
  )
}
