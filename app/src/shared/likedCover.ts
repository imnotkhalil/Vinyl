/**
 * Museum-grade bespoke 1024x1024 SVG artwork for the user's "我喜欢 / Liked Songs" playlist:
 * Deep obsidian-velvet burgundy vinyl pressing with fine concentric micro-grooves,
 * diagonal studio light sheen, and a sculpted translucent ruby-crystal glass heart centerpiece.
 */
const LIKED_COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <!-- Deep luxury velvet burgundy-obsidian canvas -->
    <radialGradient id="bgBase" cx="46%" cy="38%" r="72%">
      <stop offset="0%" stop-color="#5d132e"/>
      <stop offset="36%" stop-color="#2c0b1b"/>
      <stop offset="74%" stop-color="#140810"/>
      <stop offset="100%" stop-color="#09050a"/>
    </radialGradient>
    <!-- Warm luminous rose-crimson studio backlight -->
    <radialGradient id="ambientBloom" cx="50%" cy="48%" r="44%">
      <stop offset="0%" stop-color="#fb3b6d" stop-opacity="0.58"/>
      <stop offset="45%" stop-color="#be123c" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="#be123c" stop-opacity="0"/>
    </radialGradient>
    <!-- Subtle upper-left studio rim glow -->
    <radialGradient id="topLeftMist" cx="18%" cy="16%" r="54%">
      <stop offset="0%" stop-color="#fda4af" stop-opacity="0.22"/>
      <stop offset="60%" stop-color="#9f1239" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </radialGradient>
    <!-- Pressed vinyl diagonal studio specular reflection -->
    <linearGradient id="vinylSheen" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.09"/>
      <stop offset="28%" stop-color="#ffffff" stop-opacity="0.01"/>
      <stop offset="50%" stop-color="#ffe4e6" stop-opacity="0.075"/>
      <stop offset="72%" stop-color="#ffffff" stop-opacity="0.01"/>
      <stop offset="100%" stop-color="#fda4af" stop-opacity="0.08"/>
    </linearGradient>
    <!-- Sculpted ruby-crystal heart body -->
    <linearGradient id="heartBody" x1="26%" y1="16%" x2="78%" y2="88%">
      <stop offset="0%" stop-color="#ff8fa8"/>
      <stop offset="26%" stop-color="#f43f5e"/>
      <stop offset="68%" stop-color="#be123c"/>
      <stop offset="100%" stop-color="#7c0a2a"/>
    </linearGradient>
    <!-- Volumetric inner ruby glow -->
    <radialGradient id="heartCore" cx="44%" cy="38%" r="56%">
      <stop offset="0%" stop-color="#ffe4e6" stop-opacity="0.55"/>
      <stop offset="35%" stop-color="#fb7185" stop-opacity="0.34"/>
      <stop offset="80%" stop-color="#e11d48" stop-opacity="0.04"/>
      <stop offset="100%" stop-color="#881337" stop-opacity="0"/>
    </radialGradient>
    <!-- Apple Liquid Glass diagonal specular rim on heart -->
    <linearGradient id="heartRim" x1="18%" y1="12%" x2="84%" y2="88%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="28%" stop-color="#fecdd3" stop-opacity="0.28"/>
      <stop offset="62%" stop-color="#fb7185" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#fda4af" stop-opacity="0.72"/>
    </linearGradient>
    <!-- Curved upper-left glass highlight reflection -->
    <linearGradient id="glassGlint" x1="24%" y1="20%" x2="62%" y2="62%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.56"/>
      <stop offset="48%" stop-color="#ffffff" stop-opacity="0.1"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <!-- Soft outer glow filter -->
    <filter id="heartShadow" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="26" stdDeviation="34" flood-color="#090206" flood-opacity="0.72"/>
      <feDropShadow dx="0" dy="0" stdDeviation="24" flood-color="#f43f5e" flood-opacity="0.42"/>
    </filter>
    <clipPath id="heartClip">
      <path d="M512 738 C512 738 242 562 242 392 C242 294 318 228 406 228 C460 228 498 256 512 288 C526 256 564 228 618 228 C706 228 782 294 782 392 C782 562 512 738 512 738 Z"/>
    </clipPath>
  </defs>

  <!-- Base Velvet Background -->
  <rect width="1024" height="1024" fill="url(#bgBase)"/>
  <rect width="1024" height="1024" fill="url(#topLeftMist)"/>
  <rect width="1024" height="1024" fill="url(#ambientBloom)"/>

  <!-- Subtle Pressed Vinyl Micro-Grooves -->
  <g fill="none" stroke="#ffffff" stroke-opacity="0.045" stroke-width="1.35">
    <circle cx="512" cy="512" r="196"/>
    <circle cx="512" cy="512" r="224"/>
    <circle cx="512" cy="512" r="252"/>
    <circle cx="512" cy="512" r="280"/>
    <circle cx="512" cy="512" r="308"/>
    <circle cx="512" cy="512" r="336"/>
    <circle cx="512" cy="512" r="364"/>
    <circle cx="512" cy="512" r="392"/>
    <circle cx="512" cy="512" r="420"/>
    <circle cx="512" cy="512" r="448"/>
    <circle cx="512" cy="512" r="476"/>
  </g>
  <!-- Highlighted outer groove ring -->
  <circle cx="512" cy="512" r="434" fill="none" stroke="#fda4af" stroke-opacity="0.11" stroke-width="1.4"/>

  <!-- Diagonal Vinyl Studio Reflection -->
  <rect width="1024" height="1024" fill="url(#vinylSheen)"/>

  <!-- Subtle Glass Framing Hairline -->
  <rect x="28" y="28" width="968" height="968" rx="44" fill="none" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1.5"/>

  <!-- Sculpted Translucent Ruby-Crystal Heart -->
  <g filter="url(#heartShadow)">
    <path
      d="M512 738 C512 738 242 562 242 392 C242 294 318 228 406 228 C460 228 498 256 512 288 C526 256 564 228 618 228 C706 228 782 294 782 392 C782 562 512 738 512 738 Z"
      fill="url(#heartBody)"
    />
    <!-- Volumetric inner glow clipped inside heart -->
    <g clip-path="url(#heartClip)">
      <ellipse cx="436" cy="360" rx="230" ry="200" fill="url(#heartCore)"/>
      <!-- Curved optical glass reflection arc on upper-left lobe -->
      <path
        d="M270 402 C270 302 338 248 416 252 C464 254 494 282 508 310 C452 308 364 338 308 424 C290 452 270 434 270 402 Z"
        fill="url(#glassGlint)"
      />
      <!-- Secondary delicate specular shimmer on upper-right lobe -->
      <ellipse cx="648" cy="328" rx="74" ry="42" transform="rotate(24 648 328)" fill="#ffffff" fill-opacity="0.16"/>
      <!-- Bottom translucent caustic bounce -->
      <ellipse cx="512" cy="676" rx="130" ry="44" fill="#fda4af" fill-opacity="0.2"/>
    </g>
    <!-- Crisp 45-deg Liquid Glass specular rim -->
    <path
      d="M512 738 C512 738 242 562 242 392 C242 294 318 228 406 228 C460 228 498 256 512 288 C526 256 564 228 618 228 C706 228 782 294 782 392 C782 562 512 738 512 738 Z"
      fill="none"
      stroke="url(#heartRim)"
      stroke-width="6"
      stroke-linejoin="round"
    />
  </g>
</svg>`

export const LIKED_PLAYLIST_COVER_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(LIKED_COVER_SVG)}`

export function isLikedPlaylistTitle(title?: string): boolean {
  if (!title) return false
  return /^(?:我喜欢(?:的音乐|的本地音乐)?|liked songs|favorites)$/i.test(title.trim())
}
