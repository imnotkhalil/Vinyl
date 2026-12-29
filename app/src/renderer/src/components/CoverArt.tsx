import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Disc3 } from 'lucide-react'
import {
  isWindowBackgrounded,
  isWindowExplicitlyHidden,
  subscribeExplicitWindowHidden,
  subscribeWindowVisibility
} from '../utils/windowVisibility'

interface CoverArtProps {
  src?: string
  alt: string
  className?: string
  style?: React.CSSProperties
  /** Requests highest available CDN resolution (e.g. 1200x1200) for hero sleeves */
  highRes?: boolean
  /** Requests lightweight 300px retina thumbnail (7x lower RAM/VRAM for mosaic wall tiles) */
  thumb?: boolean
  /** Forces immediate image loading (essential inside CSS 3D rotated planes) */
  eager?: boolean
  /** Optional native 1:1 looping motion cover (.mp4) — dissolves seamlessly over permanent static poster */
  motionUrl?: string | null
  /** Fires once the resolved image pixels are decoded and ready to paint */
  onImageLoad?: () => void
}

type VideoWithVfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: { presentedFrames?: number; mediaTime?: number }) => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

function buildCoverCandidates(src: string | undefined, highRes: boolean, thumb: boolean): string[] {
  if (!src) return []
  const out: string[] = []

  if (highRes) {
    if (src.includes('y.gtimg.cn/music/photo_new/T002R')) {
      out.push(src.replace(/T002R\d+x\d+M000/, 'T002R1200x1200M000'))
      out.push(src.replace(/T002R\d+x\d+M000/, 'T002R800x800M000'))
      out.push(src.replace(/T002R\d+x\d+M000/, 'T002R500x500M000'))
    } else if (src.includes('music.126.net') && src.includes('?param=')) {
      out.push(src.replace(/\?param=\d+y\d+/, '?param=1400y1400'))
      out.push(src)
    } else {
      out.push(src)
    }
  } else if (thumb) {
    if (src.includes('y.gtimg.cn/music/photo_new/T002R')) {
      out.push(src.replace(/T002R\d+x\d+M000/, 'T002R300x300M000'))
      out.push(src.replace(/T002R\d+x\d+M000/, 'T002R500x500M000'))
      out.push(src)
    } else if (src.includes('music.126.net') && src.includes('?param=')) {
      out.push(src.replace(/\?param=\d+y\d+/, '?param=320y320'))
      out.push(src)
    } else {
      out.push(src)
    }
  } else {
    out.push(src)
    if (src.includes('y.gtimg.cn/music/photo_new/T002R800x800M000')) {
      out.push(src.replace('T002R800x800M000', 'T002R500x500M000'))
    }
  }

  return Array.from(new Set(out))
}

export const CoverArt: React.FC<CoverArtProps> = ({
  src,
  alt,
  className,
  style,
  highRes = false,
  thumb = false,
  eager = false,
  motionUrl,
  onImageLoad
}) => {
  const candidates = useMemo(() => buildCoverCandidates(src, highRes, thumb), [src, highRes, thumb])
  const [attempt, setAttempt] = useState(0)
  // Track the exact URL whose first decoded GPU video frame has painted — synchronously false on any new URL!
  const [readyUrl, setReadyUrl] = useState<string | null>(null)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  // Hibernate <video> hardware H.264 decoder (~45-75 MB VRAM/RAM) ONLY when minimized or hidden to tray
  const [videoHibernated, setVideoHibernated] = useState<boolean>(() => isWindowExplicitlyHidden())
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    setAttempt(0)
  }, [src, highRes, thumb])

  useEffect(() => {
    if (!motionUrl) {
      setVideoHibernated(false)
      return
    }
    let timer: number | null = null
    const apply = (hidden: boolean) => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
      if (!hidden) {
        setVideoHibernated(false)
      } else {
        timer = window.setTimeout(() => {
          setReadyUrl(null)
          setVideoHibernated(true)
        }, 1500)
      }
    }
    apply(isWindowExplicitlyHidden())
    const unsub = subscribeExplicitWindowHidden(apply)
    return () => {
      unsub()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [motionUrl])

  const activeMotionUrl =
    motionUrl && failedUrl !== motionUrl && !videoHibernated ? motionUrl : null
  const isVideoReady = Boolean(activeMotionUrl && readyUrl === activeMotionUrl)

  // Wait for Chromium's hardware H.264 decoder to actually present its first real video frame before revealing!
  // Eliminates 100% of first-play black-frame flashes while keeping startup instantaneous.
  useEffect(() => {
    if (!activeMotionUrl) return
    const v = videoRef.current as VideoWithVfc | null
    if (!v) return
    let cancelled = false
    let vfcHandle: number | null = null
    let rafHandle: number | null = null

    const checkSquareAndReveal = () => {
      if (cancelled) return
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        const aspect = v.videoWidth / v.videoHeight
        // Strictly enforce 1:1 square (0.97..1.03) so dynamic artwork NEVER crops the original cover!
        if (aspect < 0.97 || aspect > 1.03) {
          setFailedUrl(activeMotionUrl)
          return
        }
      }
      // One extra rAF ensures the GPU compositor has latched the freshly decoded texture before opacity 0->1
      rafHandle = window.requestAnimationFrame(() => {
        if (!cancelled) setReadyUrl(activeMotionUrl)
      })
    }

    if (typeof v.requestVideoFrameCallback === 'function') {
      const onFrame = () => {
        if (cancelled) return
        if (v.videoWidth > 0 && v.readyState >= 2) {
          checkSquareAndReveal()
        } else if (v.requestVideoFrameCallback) {
          vfcHandle = v.requestVideoFrameCallback(onFrame)
        }
      }
      vfcHandle = v.requestVideoFrameCallback(onFrame)
    }

    const syncVideoPlayback = (hidden: boolean) => {
      if (hidden) v.pause()
      else void v.play().catch(() => {})
    }
    const unsubVis = subscribeWindowVisibility(syncVideoPlayback)
    syncVideoPlayback(isWindowBackgrounded())

    return () => {
      cancelled = true
      unsubVis()
      if (vfcHandle !== null && v.cancelVideoFrameCallback) {
        v.cancelVideoFrameCallback(vfcHandle)
      }
      if (rafHandle !== null) {
        window.cancelAnimationFrame(rafHandle)
      }
    }
  }, [activeMotionUrl])

  const currentUrl = candidates[attempt]

  useEffect(() => {
    if (!currentUrl) {
      onImageLoad?.()
    }
  }, [currentUrl, onImageLoad])

  if (!currentUrl && !activeMotionUrl) {
    return (
      <div
        className={className}
        style={{
          width: '100%',
          height: '100%',
          borderRadius: 'inherit',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #2b3340 0%, #1a1f28 100%)',
          color: 'rgba(255,255,255,0.36)',
          padding: thumb ? 4 : 16,
          textAlign: 'center',
          ...style
        }}
      >
        <Disc3 size={thumb ? 18 : 42} strokeWidth={1.4} />
        {!thumb && (
          <span
            style={{
              marginTop: 10,
              fontSize: 12,
              maxWidth: '90%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {alt}
          </span>
        )}
      </div>
    )
  }

  // Always keep a permanent stable wrapper around <img> so attaching/detaching <video> NEVER unmounts/flashes <img>!
  return (
    <div
      className={className}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        borderRadius: 'inherit',
        overflow: 'hidden',
        ...style
      }}
    >
      {currentUrl && (
        <img
          src={currentUrl}
          alt={alt}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          style={{
            width: '100%',
            height: '100%',
            borderRadius: 'inherit',
            objectFit: 'cover',
            display: 'block',
            userSelect: 'none'
          }}
          decoding={highRes || eager ? 'sync' : 'async'}
          loading={highRes || eager ? 'eager' : 'lazy'}
          onLoad={() => onImageLoad?.()}
          onError={() => setAttempt((n) => n + 1)}
        />
      )}

      {activeMotionUrl && (
        <video
          ref={videoRef}
          key={activeMotionUrl}
          src={activeMotionUrl}
          draggable={false}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          onTimeUpdate={(e) => {
            const vid = e.currentTarget
            if (!isVideoReady && vid.currentTime > 0.01 && vid.videoWidth > 0 && vid.videoHeight > 0) {
              const aspect = vid.videoWidth / vid.videoHeight
              if (aspect < 0.97 || aspect > 1.03) {
                setFailedUrl(activeMotionUrl)
                return
              }
              setReadyUrl(activeMotionUrl)
            }
          }}
          onError={() => setFailedUrl(activeMotionUrl)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            borderRadius: 'inherit',
            objectFit: 'contain',
            display: 'block',
            background: 'transparent',
            pointerEvents: 'none',
            transform: 'translateZ(0)',
            opacity: isVideoReady ? 1 : 0,
            transition: 'opacity 200ms cubic-bezier(0.22, 1, 0.36, 1)'
          }}
        />
      )}
    </div>
  )
}
