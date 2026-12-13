import React, { useEffect, useRef, useState } from 'react'
import type { BackdropStyle } from '../../../shared/types'
import { getAudioReactiveLevels } from '../store/useAppStore'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'

interface FluidBackdropProps {
  colors: [string, string, string, string, string]
  isPlaying: boolean
  styleMode?: BackdropStyle
}

const STYLE_TO_INDEX: Record<BackdropStyle, number> = {
  liquid: 0,
  prism: 1,
  ripple: 2,
  bokeh: 3
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const n = Number.parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16)
  if (Number.isNaN(n)) return [0.16, 0.2, 0.28]
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

const VERT_SHADER = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

// Multi-Mode Beat-Reactive Optical Shader (0: Liquid Silk | 1: Prism Beams | 2: Beat Ripple | 3: Cinema Bokeh)
const FRAG_SHADER = `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform vec2 uRes;
uniform float uMode;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uBeat;
uniform float uBeatPhase;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uC4;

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
    p = rot * p * 1.92 + vec2(1.3, 0.7);
    a *= 0.5;
  }
  return v;
}

vec3 renderLiquid(vec2 uv, float aspect) {
  float zoom = 1.44 - uBass * 0.22 - uBeat * 0.14;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * zoom;

  vec2 discCenter = (vec2(0.62, 0.50) - 0.5) * vec2(aspect, 1.0) * zoom;
  vec2 toDisc = p - discCenter;
  float discDist = length(toDisc);
  vec2 discDir = toDisc / max(0.001, discDist);
  float ripple = sin(discDist * 9.5 - uBeatPhase * 5.8) * exp(-discDist * 1.35);
  p += discDir * ripple * (uBeat * 0.095 + uBass * 0.045);

  float t = uTime * 0.26;
  float warpAmp = 1.0 + uMid * 0.52 + uBeat * 0.42;
  vec2 q = vec2(
    fbm(p + vec2(t * 0.58, -t * 0.36)),
    fbm(p + vec2(-t * 0.44 + 4.2, t * 0.50 + 1.9))
  ) * warpAmp;

  float swirlAngle = (1.65 + uBass * 0.75 + uBeat * 0.55) * fbm(p * 0.85 + q * 1.35 + vec2(t * 0.24));
  float cs = cos(swirlAngle);
  float sn = sin(swirlAngle);
  vec2 swirled = mat2(cs, -sn, sn, cs) * (p + q * (0.76 + uMid * 0.2));

  vec2 r = vec2(
    fbm(swirled + 1.85 * q + vec2(1.7, 9.2) + 0.34 * t),
    fbm(swirled + 1.85 * q + vec2(8.3, 2.8) - 0.30 * t)
  );

  float f = fbm(p + (2.15 + uBass * 0.48) * r);

  float w1 = smoothstep(-0.55, 0.55, q.x);
  float w2 = smoothstep(-0.48, 0.58, r.y);
  float w3 = smoothstep(-0.52, 0.52, f);
  float w4 = smoothstep(0.16, 0.86, length(r) * 0.92 + f * 0.45 + uTreble * 0.22);

  vec3 col = mix(uC1, uC0, w1);
  col = mix(col, uC2, w2 * 0.82);
  col = mix(col, uC3, w3 * 0.76);
  col = mix(col, uC4, w4 * (0.66 + uTreble * 0.28));

  float ribbon = smoothstep(0.10, 0.62, abs(f + r.x * 0.65));
  float shimmer = 0.08 + uTreble * 0.24 + uBeat * 0.14;
  col = mix(col * (0.66 + uBass * 0.08), col * (1.14 + uMid * 0.16) + uC4 * shimmer, ribbon);

  float pulseRing = exp(-pow((discDist - (0.42 + uBeat * 0.22)) * 3.1, 2.0));
  float centerAura = exp(-discDist * 1.65) * (uBass * 0.26 + uBeat * 0.28);
  vec3 auraTint = mix(uC0, uC4, 0.55 + 0.45 * sin(t * 1.4));
  col += auraTint * (centerAura * 0.42 + pulseRing * uBeat * 0.24);
  return col;
}

vec3 renderPrism(vec2 uv, float aspect) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = uTime * 0.34;
  vec3 base = mix(uC1 * 0.62, uC3 * 0.72, uv.y * 0.7 + uv.x * 0.3);
  base = mix(base, uC0 * 0.8, 0.32 + 0.18 * sin(t + p.x * 1.4));

  // Diagonal crystal prism light shafts with subtle RGB chromatic dispersion
  float rotA = 0.48 + sin(t * 0.35) * 0.14;
  mat2 rm = mat2(cos(rotA), -sin(rotA), sin(rotA), cos(rotA));
  vec2 q = rm * p;

  float disp = 0.022 + uTreble * 0.036 + uBeat * 0.018;
  float waveR = sin((q.x + disp) * 6.4 - t * 1.1 + fbm(q * 1.7 + t * 0.25) * 2.1);
  float waveG = sin(q.x * 6.4 - t * 1.1 + fbm(q * 1.7 + t * 0.25) * 2.1);
  float waveB = sin((q.x - disp) * 6.4 - t * 1.1 + fbm(q * 1.7 + t * 0.25) * 2.1);

  vec3 beams = vec3(
    pow(max(0.0, waveR * 0.5 + 0.5), 4.2),
    pow(max(0.0, waveG * 0.5 + 0.5), 4.2),
    pow(max(0.0, waveB * 0.5 + 0.5), 4.2)
  );
  // Secondary cross refraction facet
  float facet = pow(max(0.0, sin(q.y * 5.2 + q.x * 2.2 + t * 0.7) * 0.5 + 0.5), 5.0);
  vec3 prismTint = mix(uC2, uC4, 0.5 + 0.5 * sin(q.x * 3.0 + t));
  vec3 col = base + beams * mix(prismTint, vec3(1.0, 0.96, 1.0), 0.32) * (0.48 + uTreble * 0.52 + uBeat * 0.32);
  col += mix(uC0, uC4, 0.65) * facet * (0.24 + uMid * 0.32);
  return col;
}

vec3 renderRipple(vec2 uv, float aspect) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = uTime * 0.42;

  vec2 c1 = vec2(0.0, 0.04);
  vec2 c2 = vec2(0.32 * sin(t * 0.55), -0.18 * cos(t * 0.48));
  float d1 = length(p - c1);
  float d2 = length(p - c2);

  float w1 = sin(d1 * 18.0 - uBeatPhase * 6.5 - t * 2.2) * exp(-d1 * 1.25);
  float w2 = sin(d2 * 13.0 - t * 2.8) * exp(-d2 * 1.45);
  float field = w1 * (0.65 + uBeat * 0.55 + uBass * 0.4) + w2 * (0.35 + uMid * 0.3);

  // Specular crest highlight along concentric acoustic rings
  float crest = smoothstep(0.18, 0.92, abs(field));
  float ringGlow = exp(-pow(fract(d1 * 2.4 - uBeatPhase * 0.42) - 0.5, 2.0) * 28.0) * exp(-d1 * 1.1);

  vec3 pool = mix(uC1 * 0.58, uC3 * 0.75, smoothstep(0.0, 0.95, d1));
  pool = mix(pool, uC0 * 0.92, smoothstep(-0.6, 0.7, field) * 0.72);
  vec3 col = pool + mix(uC2, uC4, 0.6) * crest * (0.34 + uTreble * 0.35);
  col += uC4 * ringGlow * (0.28 + uBeat * 0.45 + uBass * 0.25);
  return col;
}

vec3 renderBokeh(vec2 uv, float aspect) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = uTime * 0.22;

  vec3 col = mix(uC1 * 0.46, uC3 * 0.58, uv.y * 0.75 + 0.15);
  col = mix(col, uC0 * 0.55, exp(-length(p) * 1.35) * 0.45);

  // 12 drifting cinema-lens aperture bokeh orbs breathing warmly with bass & mids
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    vec2 seed = hash2(vec2(fi * 3.17 + 1.2, fi * 7.43 + 2.9));
    vec2 center = vec2(
      seed.x * aspect * 0.46 + sin(t * (0.45 + fract(fi * 0.37) * 0.45) + fi * 1.9) * 0.16,
      seed.y * 0.44 + cos(t * (0.38 + fract(fi * 0.53) * 0.42) + fi * 2.3) * 0.13
    );
    float baseR = 0.085 + fract(fi * 0.618) * 0.175;
    float radius = baseR * (1.0 + uBass * 0.22 + uBeat * 0.16 * (0.5 + 0.5 * sin(fi * 2.1)));
    float dist = length(p - center);
    float disc = smoothstep(radius, radius * 0.62, dist);
    float rim = smoothstep(radius * 0.98, radius * 0.80, dist) - smoothstep(radius * 0.80, radius * 0.55, dist);
    vec3 orbCol = (i == 0 || i == 4 || i == 8) ? uC0 :
                  (i == 1 || i == 5 || i == 9) ? uC2 :
                  (i == 2 || i == 6 || i == 10) ? uC4 : uC3;
    float alpha = (0.14 + 0.10 * fract(fi * 0.73)) * (0.85 + uMid * 0.45 + uBeat * 0.28);
    col += orbCol * (disc * alpha + max(0.0, rim) * alpha * 0.55);
  }
  return col;
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / max(1.0, uRes.y);
  vec3 col;
  if (uMode < 0.5) {
    col = renderLiquid(uv, aspect);
  } else if (uMode < 1.5) {
    col = renderPrism(uv, aspect);
  } else if (uMode < 2.5) {
    col = renderRipple(uv, aspect);
  } else {
    col = renderBokeh(uv, aspect);
  }

  // Subtle music-reactive saturation lift on energetic passages
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.0 + uBass * 0.18 + uBeat * 0.16);

  // Ambient edge vignette so foreground stage and lyrics always remain crisp
  float vig = 1.0 - smoothstep(0.45, 1.38, length((uv - 0.5) * vec2(1.15, 1.05)));
  col *= (0.76 + (0.28 + uBeat * 0.08) * vig);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

export const FluidBackdrop: React.FC<FluidBackdropProps> = ({
  colors,
  isPlaying,
  styleMode = 'liquid'
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [webglFailed, setWebglFailed] = useState(false)

  const targetColorsRef = useRef<[number, number, number][]>(colors.map(hexToRgb01))
  const currentColorsRef = useRef<[number, number, number][]>(colors.map(hexToRgb01))
  const playingRef = useRef(isPlaying)
  const modeRef = useRef<number>(STYLE_TO_INDEX[styleMode] ?? 0)

  playingRef.current = isPlaying
  modeRef.current = STYLE_TO_INDEX[styleMode] ?? 0
  useEffect(() => {
    targetColorsRef.current = colors.map(hexToRgb01)
  }, [colors])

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

    const vs = compile(gl.VERTEX_SHADER, VERT_SHADER)
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SHADER)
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
    const uMode = gl.getUniformLocation(prog, 'uMode')
    const uBass = gl.getUniformLocation(prog, 'uBass')
    const uMid = gl.getUniformLocation(prog, 'uMid')
    const uTreble = gl.getUniformLocation(prog, 'uTreble')
    const uBeat = gl.getUniformLocation(prog, 'uBeat')
    const uBeatPhase = gl.getUniformLocation(prog, 'uBeatPhase')
    const uColors = [
      gl.getUniformLocation(prog, 'uC0'),
      gl.getUniformLocation(prog, 'uC1'),
      gl.getUniformLocation(prog, 'uC2'),
      gl.getUniformLocation(prog, 'uC3'),
      gl.getUniformLocation(prog, 'uC4')
    ]

    // 256x144 behind CSS blur(18px) is visually identical to 384x216 while cutting fragment pixels & backbuffer memory by 55%
    canvas.width = 256
    canvas.height = 144
    gl.viewport(0, 0, canvas.width, canvas.height)

    let rafId = 0
    let simTime = Math.random() * 20
    let beatPhase = 0
    let lastTs = performance.now()
    let lastDrawTs = 0
    let backgrounded = isWindowBackgrounded()

    // Smoothed audio-reactive shader state (fast attack, velvety decay)
    let smBass = 0
    let smMid = 0
    let smTreble = 0
    let smBeat = 0

    const startLoop = () => {
      if (rafId || backgrounded) return
      lastTs = performance.now()
      lastDrawTs = 0
      rafId = requestAnimationFrame(render)
    }

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const render = (now: number) => {
      rafId = 0
      if (backgrounded) return

      // Cap slow atmospheric liquid-silk shader to ~30fps (~75% GPU savings on 120-165Hz monitors!)
      if (lastDrawTs > 0 && now - lastDrawTs < 32) {
        rafId = requestAnimationFrame(render)
        return
      }
      lastDrawTs = now

      const dt = Math.min(0.06, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now

      const playing = playingRef.current
      const levels = playing ? getAudioReactiveLevels(now) : { bass: 0, mid: 0, treble: 0, beat: 0, energy: 0, active: false }

      // Calm, velvety attack & organic release for unhurried liquid-silk motion
      const attack = 1 - Math.exp(-8.5 * dt)
      const release = 1 - Math.exp(-3.2 * dt)

      const targetBass = playing ? levels.bass : 0
      const targetMid = playing ? levels.mid : 0
      const targetTreble = playing ? levels.treble : 0
      const targetBeat = playing ? levels.beat : 0

      smBass += (targetBass - smBass) * (targetBass > smBass ? attack : release)
      smMid += (targetMid - smMid) * (targetMid > smMid ? attack : release)
      smTreble += (targetTreble - smTreble) * (targetTreble > smTreble ? attack : release)
      smBeat += (targetBeat - smBeat) * (targetBeat > smBeat ? 1 - Math.exp(-12 * dt) : 1 - Math.exp(-3.8 * dt))

      // Gently modulated liquid flow speed (slow, atmospheric, never frantic)
      const flowSpeed = playing ? 0.36 + smMid * 0.52 + smBass * 0.62 + smBeat * 0.72 : 0.08
      simTime += dt * flowSpeed
      beatPhase += dt * (playing ? 0.52 + smBass * 0.72 + smBeat * 1.0 : 0.1)

      // Smoothly melt current 5 colors into new album's 5 colors on track change
      const lerpAlpha = 1 - Math.exp(-1.7 * dt)
      const cur = currentColorsRef.current
      const tgt = targetColorsRef.current
      let maxColorDelta = 0
      for (let i = 0; i < 5; i++) {
        cur[i][0] += (tgt[i][0] - cur[i][0]) * lerpAlpha
        cur[i][1] += (tgt[i][1] - cur[i][1]) * lerpAlpha
        cur[i][2] += (tgt[i][2] - cur[i][2]) * lerpAlpha
        maxColorDelta = Math.max(
          maxColorDelta,
          Math.abs(tgt[i][0] - cur[i][0]),
          Math.abs(tgt[i][1] - cur[i][1]),
          Math.abs(tgt[i][2] - cur[i][2])
        )
        gl.uniform3f(uColors[i], cur[i][0], cur[i][1], cur[i][2])
      }

      gl.uniform1f(uTime, simTime)
      gl.uniform2f(uRes, canvas.width, canvas.height)
      gl.uniform1f(uMode, modeRef.current)
      gl.uniform1f(uBass, smBass)
      gl.uniform1f(uMid, smMid)
      gl.uniform1f(uTreble, smTreble)
      gl.uniform1f(uBeat, smBeat)
      gl.uniform1f(uBeatPhase, beatPhase)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

      // When paused and settled, sleep GPU at 0fps instead of burning WebGL forever
      const stillSettling =
        maxColorDelta > 0.0025 || smBass > 0.004 || smMid > 0.004 || smBeat > 0.004
      if (playing || stillSettling) {
        rafId = requestAnimationFrame(render)
      }
    }

    const unsubVis = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stopLoop()
      else startLoop()
    })

    // Expose wake trigger on canvas ref dataset/closure via custom event when play state or palette changes
    const onWake = () => startLoop()
    canvas.addEventListener('fluid-wake', onWake)

    if (!backgrounded) startLoop()
    return () => {
      stopLoop()
      unsubVis()
      canvas.removeEventListener('fluid-wake', onWake)
      gl.deleteBuffer(buf)
      gl.deleteProgram(prog)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      // Force immediate ANGLE/D3D11 WebGL context & GPU texture destruction instead of waiting for V8 GC
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }, [])

  useEffect(() => {
    canvasRef.current?.dispatchEvent(new Event('fluid-wake'))
  }, [isPlaying, colors, styleMode])

  if (webglFailed) {
    return (
      <div
        className="fluid-backdrop-canvas"
        style={{
          background: `radial-gradient(circle at 20% 25%, ${colors[0]} 0%, transparent 55%), radial-gradient(circle at 80% 30%, ${colors[2]} 0%, transparent 55%), radial-gradient(circle at 60% 80%, ${colors[4]} 0%, transparent 60%), linear-gradient(135deg, ${colors[1]} 0%, ${colors[3]} 100%)`
        }}
      />
    )
  }

  return <canvas ref={canvasRef} className="fluid-backdrop-canvas" aria-hidden="true" />
}
