import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Copy, Minus, Square, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

interface LaunchSplashProps {
  onEntered: () => void
}

const DEFAULT_DARK_COLORS: [string, string, string, string] = [
  '#2c4263',
  '#19253a',
  '#8fa7c6',
  '#080c14'
]

const DEFAULT_LIGHT_COLORS: [string, string, string, string] = [
  '#9eb7d8',
  '#cbd7ea',
  '#64748b',
  '#eef2f8'
]

function hexToRgb01(hex: string): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim()
  const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean
  const n = Number.parseInt(full, 16)
  if (Number.isNaN(n)) return [0.22, 0.3, 0.44]
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

const LAUNCH_VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

// 60fps Apple Keynote Live Optical Liquid Silk Shader with gentle cursor refraction
const LAUNCH_FRAG = `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform vec2 uRes;
uniform vec2 uMouse;
uniform float uMouseActive;
uniform float uLight;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(hash2(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
        dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
        dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 1.90 + vec2(1.4, 0.8);
    a *= 0.5;
  }
  return v;
}

void main() {
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 mp = (uMouse - 0.5) * vec2(aspect, 1.0);
  float t = uTime * 0.28;

  // Subtle fluid gravitational deflection around cursor
  vec2 toMouse = p - mp;
  float mDist = length(toMouse);
  float mInfluence = exp(-(mDist * mDist) * 3.8) * uMouseActive;
  vec2 warpedP = p - toMouse * (0.12 * mInfluence);

  // 2-stage liquid silk domain advection
  vec2 q = vec2(
    fbm(warpedP * 1.15 + vec2(t * 0.34, -t * 0.24)),
    fbm(warpedP * 1.15 + vec2(-t * 0.28 + 4.3, t * 0.26 + 1.9))
  );
  vec2 r = vec2(
    fbm(warpedP * 1.52 + q * 1.28 + vec2(t * 0.22 + 2.1, -t * 0.26 + 6.4)),
    fbm(warpedP * 1.52 + q * 1.28 + vec2(-t * 0.24 + 7.6, t * 0.21 + 3.1))
  );
  float f = fbm(warpedP * 1.28 + r * 1.45 + vec2(t * 0.14, -t * 0.10));

  // Sweeping optical refraction veil diagonal across the canvas
  float veilCoord = (warpedP.x * 0.68 - warpedP.y * 0.52 + sin(t * 0.52 + q.x * 1.6) * 0.34) * 2.1;
  float opticalVeil = exp(-(veilCoord * veilCoord)) * (0.68 + 0.32 * smoothstep(-0.35, 0.55, r.y));
  float prismShift = exp(-((veilCoord - 0.22) * (veilCoord - 0.22)) * 2.4) * 0.42;

  // Soft interactive cursor specular lens shimmer
  float cursorGlow = exp(-(mDist * mDist) * 4.8) * uMouseActive;
  float cursorRim = exp(-((mDist - 0.26) * (mDist - 0.26)) * 42.0) * uMouseActive * 0.34;

  // Dark Obsidian Studio Fluid vs Light Alabaster Silk Fluid
  vec3 darkBase = mix(vec3(0.024, 0.028, 0.044), uC3 * 0.28, 0.62);
  vec3 darkCol = mix(darkBase, uC1 * 0.72, smoothstep(-0.48, 0.58, f));
  darkCol = mix(darkCol, uC0 * 0.88, smoothstep(-0.22, 0.72, length(r) - 0.22) * 0.68);
  darkCol += mix(uC2, vec3(0.92, 0.96, 1.0), 0.44) * opticalVeil * 0.34;
  darkCol += mix(uC0, uC2, 0.6) * prismShift * 0.22;
  darkCol += mix(vec3(0.90, 0.95, 1.0), uC2, 0.48) * (cursorGlow * 0.20 + cursorRim * 0.32);

  vec3 lightBase = mix(vec3(0.945, 0.958, 0.980), mix(vec3(0.95), uC3, 0.22), 0.55);
  vec3 lightTintA = mix(vec3(0.92, 0.94, 0.97), uC0, 0.30);
  vec3 lightTintB = mix(vec3(0.95, 0.96, 0.99), uC2, 0.26);
  vec3 lightCol = mix(lightBase, lightTintA, smoothstep(-0.42, 0.64, f) * 0.72);
  lightCol = mix(lightCol, lightTintB, smoothstep(-0.18, 0.74, length(r) - 0.24) * 0.58);
  lightCol += vec3(1.0) * opticalVeil * 0.24;
  lightCol += mix(vec3(1.0), uC0, 0.16) * (cursorGlow * 0.14 + cursorRim * 0.20);

  vec3 col = mix(darkCol, lightCol, uLight);

  // Subtle vignette & fine 70mm optical grain (zero gradient banding)
  float vigDist = length((uv - 0.5) * vec2(1.12, 1.06));
  float vig = 1.0 - smoothstep(0.38, 1.28, vigDist);
  col *= mix(0.72 + 0.30 * vig, 0.94 + 0.06 * vig, uLight);
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += grain * mix(0.018, 0.010, uLight);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

/**
 * Apple Keynote Live Optical Liquid Glass Launch Screen:
 * Full-bleed 60fps interactive WebGL fluid canvas tinted by the user's last listened album
 * (or deep obsidian-platinum aurora when fresh), paired with optical glass V I N Y L typography,
 * cursor-refracting Liquid Glass entrance capsule, and whisper-quiet "上次聆听" footer.
 */
export const LaunchSplash: React.FC<LaunchSplashProps> = ({ onEntered }) => {
  const isMaximized = useAppStore((s) => s.isMaximized)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const playerPalette = useAppStore((s) => s.playerPalette)
  const themeSetting = useAppStore((s) => s.settings.themeMode)

  const [phase, setPhase] = useState<'intro' | 'ready' | 'exiting'>('intro')
  const [webglFailed, setWebglFailed] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const enterBtnRef = useRef<HTMLButtonElement | null>(null)
  const mouseTargetRef = useRef<{ x: number; y: number; active: number }>({
    x: 0.5,
    y: 0.45,
    active: 0
  })

  const isLightTheme = useMemo(() => {
    if (themeSetting === 'light') return true
    if (themeSetting === 'dark') return false
    if (typeof document !== 'undefined') {
      return document.documentElement.getAttribute('data-theme') === 'light'
    }
    return false
  }, [themeSetting])

  const paletteColors = useMemo<[string, string, string, string]>(() => {
    if (currentTrack && playerPalette?.meshColors?.length >= 4) {
      return [
        playerPalette.meshColors[0],
        playerPalette.meshColors[1],
        playerPalette.accent || playerPalette.meshColors[2],
        playerPalette.bgTertiary || playerPalette.meshColors[3]
      ]
    }
    return isLightTheme ? DEFAULT_LIGHT_COLORS : DEFAULT_DARK_COLORS
  }, [currentTrack, isLightTheme, playerPalette])

  const targetRgbRef = useRef<[number, number, number][]>(paletteColors.map(hexToRgb01))
  const currentRgbRef = useRef<[number, number, number][]>(paletteColors.map(hexToRgb01))
  const lightFlagRef = useRef<number>(isLightTheme ? 1 : 0)

  useEffect(() => {
    targetRgbRef.current = paletteColors.map(hexToRgb01)
  }, [paletteColors])

  useEffect(() => {
    lightFlagRef.current = isLightTheme ? 1 : 0
  }, [isLightTheme])

  // Brief choreography reveal before entrance gate activates
  useEffect(() => {
    const t = window.setTimeout(() => {
      setPhase((cur) => (cur === 'intro' ? 'ready' : cur))
    }, 640)
    return () => window.clearTimeout(t)
  }, [])

  // Mount live 60fps interactive WebGL liquid silk canvas
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'low-power'
    })
    if (!gl) {
      setWebglFailed(true)
      return
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)
      if (!sh) return null
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh)
        return null
      }
      return sh
    }

    const vs = compile(gl.VERTEX_SHADER, LAUNCH_VERT)
    const fs = compile(gl.FRAGMENT_SHADER, LAUNCH_FRAG)
    if (!vs || !fs) {
      setWebglFailed(true)
      return
    }

    const prog = gl.createProgram()
    if (!prog) {
      setWebglFailed(true)
      return
    }
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      setWebglFailed(true)
      return
    }
    gl.useProgram(prog)

    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const aPos = gl.getAttribLocation(prog, 'aPos')
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

    const uTime = gl.getUniformLocation(prog, 'uTime')
    const uRes = gl.getUniformLocation(prog, 'uRes')
    const uMouse = gl.getUniformLocation(prog, 'uMouse')
    const uMouseActive = gl.getUniformLocation(prog, 'uMouseActive')
    const uLight = gl.getUniformLocation(prog, 'uLight')
    const uColors = [
      gl.getUniformLocation(prog, 'uC0'),
      gl.getUniformLocation(prog, 'uC1'),
      gl.getUniformLocation(prog, 'uC2'),
      gl.getUniformLocation(prog, 'uC3')
    ]

    canvas.width = 640
    canvas.height = 360
    gl.viewport(0, 0, 640, 360)

    let rafId = 0
    let simTime = 1.8
    let lastTs = performance.now()
    let curMx = 0.5
    let curMy = 0.45
    let curActive = 0

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      simTime += dt

      const mt = mouseTargetRef.current
      const lerp = 1 - Math.exp(-dt * 4.5)
      curMx += (mt.x - curMx) * lerp
      curMy += (mt.y - curMy) * lerp
      curActive += (mt.active - curActive) * lerp

      const colorLerp = 1 - Math.exp(-dt * 2.8)
      const curCols = currentRgbRef.current
      const tgtCols = targetRgbRef.current
      for (let i = 0; i < 4; i++) {
        curCols[i][0] += (tgtCols[i][0] - curCols[i][0]) * colorLerp
        curCols[i][1] += (tgtCols[i][1] - curCols[i][1]) * colorLerp
        curCols[i][2] += (tgtCols[i][2] - curCols[i][2]) * colorLerp
        gl.uniform3f(uColors[i], curCols[i][0], curCols[i][1], curCols[i][2])
      }

      gl.uniform1f(uTime, simTime)
      gl.uniform2f(uRes, window.innerWidth || 1280, window.innerHeight || 720)
      gl.uniform2f(uMouse, curMx, 1 - curMy)
      gl.uniform1f(uMouseActive, curActive)
      gl.uniform1f(uLight, lightFlagRef.current)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

      rafId = requestAnimationFrame(draw)
    }

    rafId = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(rafId)
      gl.deleteBuffer(buf)
      gl.deleteProgram(prog)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
    }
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

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const w = Math.max(1, window.innerWidth)
    const h = Math.max(1, window.innerHeight)
    mouseTargetRef.current = {
      x: Math.max(0, Math.min(1, e.clientX / w)),
      y: Math.max(0, Math.min(1, e.clientY / h)),
      active: 1
    }
    // Live Fresnel rim rotation & touch illumination on the Liquid Glass entrance button
    const btn = enterBtnRef.current
    if (btn) {
      const rect = btn.getBoundingClientRect()
      const rx = e.clientX - rect.left
      const ry = e.clientY - rect.top
      const angle = (Math.atan2(ry - rect.height * 0.5, rx - rect.width * 0.5) * 180) / Math.PI + 90
      btn.style.setProperty('--lg-x', `${rx.toFixed(1)}px`)
      btn.style.setProperty('--lg-y', `${ry.toFixed(1)}px`)
      btn.style.setProperty('--lg-angle', `${angle.toFixed(1)}deg`)
    }
  }

  const handleStagePointerLeave = () => {
    mouseTargetRef.current.active = 0
  }

  return (
    <div
      className={`launch-splash-overlay is-${phase}`}
      role="dialog"
      aria-modal="true"
      aria-label="Vinyl 启动画面"
      onPointerMove={handleStagePointerMove}
      onPointerLeave={handleStagePointerLeave}
    >
      {/* Full-bleed Live 60fps Interactive WebGL Fluid Canvas */}
      {!webglFailed ? (
        <canvas ref={canvasRef} className="launch-webgl-canvas" aria-hidden="true" />
      ) : (
        <div
          className="launch-fallback-bg"
          style={{
            background: `radial-gradient(ellipse 84% 72% at 50% 42%, ${paletteColors[0]} 0%, ${paletteColors[1]} 52%, ${paletteColors[3]} 100%)`
          }}
          aria-hidden="true"
        />
      )}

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

      {/* Center Minimalist Keynote Typography & Interactive Liquid Glass Gate */}
      <div className="launch-keynote-stage">
        <div className="launch-brand-block">
          <h1 className="launch-wordmark" data-text="VINYL">
            VINYL
          </h1>
          <div className="launch-divider" aria-hidden="true" />
          <p className="launch-tagline">PURE SOUND · ANALOG SOUL</p>
        </div>

        <div className="launch-enter-slot">
          <button
            ref={enterBtnRef}
            type="button"
            className="launch-enter-btn"
            onClick={handleEnter}
            disabled={phase !== 'ready'}
            tabIndex={phase === 'ready' ? 0 : -1}
          >
            <span className="launch-enter-label">进入空间</span>
            <ArrowRight size={15} strokeWidth={2} className="launch-enter-arrow" />
          </button>
        </div>
      </div>

      {/* Whisper-quiet Last Listened Footnote (only when prior session exists) */}
      {currentTrack && (
        <div className="launch-last-played" aria-live="polite">
          <span className="launch-last-dot" aria-hidden="true" />
          <span className="launch-last-text">
            上次聆听 · {currentTrack.title}
            {currentTrack.artist ? ` — ${currentTrack.artist}` : ''}
          </span>
        </div>
      )}
    </div>
  )
}
