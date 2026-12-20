import React, { useEffect } from 'react'

const GLASS_SURFACE_SELECTOR = [
  '.floating-back-btn',
  '.glass-circle-btn',
  '.morph-play-circle',
  '.shelf-collage-btn',
  '.cf-ghost-icon-btn',
  '.cf-center-play',
  '.cw-album-play-fab',
  '.cf-footer-chip',
  '.detail-action-pill',
  '.artist-btn-ghost',
  '.artist-expand-btn',
  '.secondary-pill-btn',
  '.primary-pill-btn',
  '.artist-btn-primary',
  '.source-hub-pill',
  '.source-hub-btn',
  '.player-pop-chip',
  '.lyric-trans-btn',
  '.lyric-offset-pill',
  '.collage-random-btn',
  '.collage-fab-btn',
  '.collage-micro-box-btn',
  '.collage-picked-btn',
  '.collage-roulette-pill',
  '.collage-roulette-close',
  '.segmented-tabs',
  '.shelf-search-pill',
  '.cf-corner-dock',
  '.bottom-player-capsule',
  '.player-upper-pill',
  '.player-main-pill',
  '.collage-search-pill',
  '.collage-mini-np',
  '.collage-picked-dock',
  '.vsearch-bar',
  '.vsearch-segmented',
  '.collage-conveyor-stage',
  '.queue-drawer',
  '.settings-drawer',
  '.player-unified-popover',
  '.playlist-picker-modal',
  '.track-notes-modal'
].join(',')

const LARGE_SURFACE_SELECTOR =
  '.collage-conveyor-stage, .queue-drawer, .settings-drawer, .player-unified-popover, .playlist-picker-modal, .track-notes-modal, .bottom-player-capsule, .cf-corner-dock, .segmented-tabs, .vsearch-bar, .vsearch-segmented, .shelf-search-pill, .collage-search-pill, .collage-picked-dock, .player-upper-pill, .player-main-pill'

/**
 * Global zero-rerender 120fps Apple iOS 26 Liquid Glass pointer illumination,
 * rotating Fresnel specular rim, and elastic liquid droplet spring physics engine.
 */
export const LiquidGlassEngine: React.FC = () => {
  useEffect(() => {
    let hoverEl: HTMLElement | null = null
    let pressEl: HTMLElement | null = null
    let pressStartX = 0
    let pressStartY = 0
    let pressIsLarge = false
    let rafId: number | null = null
    let latestX = 0
    let latestY = 0
    let latestTarget: EventTarget | null = null

    const updateElementOptics = (el: HTMLElement, clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const relX = clientX - rect.left
      const relY = clientY - rect.top
      const px = Math.max(0, Math.min(100, (relX / rect.width) * 100))
      const py = Math.max(0, Math.min(100, (relY / rect.height) * 100))
      const cx = rect.width * 0.5
      const cy = rect.height * 0.5
      const angleDeg = (Math.atan2(relY - cy, relX - cx) * 180) / Math.PI + 90

      el.style.setProperty('--lg-x', `${relX.toFixed(1)}px`)
      el.style.setProperty('--lg-y', `${relY.toFixed(1)}px`)
      el.style.setProperty('--lg-px', `${px.toFixed(1)}%`)
      el.style.setProperty('--lg-py', `${py.toFixed(1)}%`)
      el.style.setProperty('--lg-angle', `${angleDeg.toFixed(1)}deg`)
    }

    const clearHover = () => {
      if (!hoverEl) return
      hoverEl.classList.remove('is-lg-hover')
      hoverEl = null
    }

    const clearPress = () => {
      if (!pressEl) return
      const el = pressEl
      pressEl = null
      el.classList.remove('is-lg-pressed')
      el.style.removeProperty('--lg-tx')
      el.style.removeProperty('--lg-ty')
      el.style.removeProperty('--lg-sx')
      el.style.removeProperty('--lg-sy')
    }

    const flushPointerFrame = () => {
      rafId = null
      const targetEl = latestTarget instanceof Element ? latestTarget : null
      const matched = targetEl?.closest<HTMLElement>(GLASS_SURFACE_SELECTOR) ?? null

      if (matched !== hoverEl) {
        clearHover()
        if (matched) {
          hoverEl = matched
          hoverEl.classList.add('is-lg-hover')
        }
      }

      if (hoverEl) {
        updateElementOptics(hoverEl, latestX, latestY)
      }

      if (pressEl) {
        updateElementOptics(pressEl, latestX, latestY)
        if (!pressIsLarge) {
          const dx = latestX - pressStartX
          const dy = latestY - pressStartY
          const tx = Math.max(-3.6, Math.min(3.6, dx * 0.14))
          const ty = Math.max(-3.6, Math.min(3.6, dy * 0.14))
          const stretchX = Math.min(0.055, Math.abs(dx) * 0.0016)
          const stretchY = Math.min(0.055, Math.abs(dy) * 0.0016)
          const sx = 1.038 + stretchX - stretchY * 0.55
          const sy = 1.018 + stretchY - stretchX * 0.55
          pressEl.style.setProperty('--lg-tx', `${tx.toFixed(2)}px`)
          pressEl.style.setProperty('--lg-ty', `${ty.toFixed(2)}px`)
          pressEl.style.setProperty('--lg-sx', sx.toFixed(3))
          pressEl.style.setProperty('--lg-sy', sy.toFixed(3))
        }
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      latestX = e.clientX
      latestY = e.clientY
      latestTarget = e.target
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushPointerFrame)
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const targetEl = e.target instanceof Element ? e.target : null
      const matched = targetEl?.closest<HTMLElement>(GLASS_SURFACE_SELECTOR) ?? null
      if (!matched) return

      pressEl = matched
      pressStartX = e.clientX
      pressStartY = e.clientY
      pressIsLarge = matched.matches(LARGE_SURFACE_SELECTOR)

      updateElementOptics(matched, e.clientX, e.clientY)
      matched.classList.add('is-lg-pressed')
      if (!pressIsLarge) {
        matched.style.setProperty('--lg-tx', '0px')
        matched.style.setProperty('--lg-ty', '0px')
        matched.style.setProperty('--lg-sx', '1.045')
        matched.style.setProperty('--lg-sy', '0.972')
      }
    }

    const onPointerUp = () => clearPress()
    const onPointerCancel = () => clearPress()
    const onWindowBlur = () => {
      clearPress()
      clearHover()
    }
    const onDocMouseLeave = (e: MouseEvent) => {
      if (!e.relatedTarget) clearHover()
    }

    document.addEventListener('pointermove', onPointerMove, { passive: true })
    document.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('pointercancel', onPointerCancel, { passive: true })
    window.addEventListener('blur', onWindowBlur)
    document.addEventListener('mouseout', onDocMouseLeave)

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      clearPress()
      clearHover()
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('blur', onWindowBlur)
      document.removeEventListener('mouseout', onDocMouseLeave)
    }
  }, [])

  return null
}
