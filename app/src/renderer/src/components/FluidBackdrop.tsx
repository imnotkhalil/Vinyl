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
  bokeh: 3,
  obsidian_magma: 4,
  ink_smoke: 5,
  ink_gold: 6,
  caustics: 7,
  aurora_veil: 8,
  eclipse_halo: 9
}

const CRISP_MODES = new Set<BackdropStyle>([
  'obsidian_magma',
  'ink_smoke',
  'ink_gold',
  'caustics',
  'aurora_veil',
  'eclipse_halo'
])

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

// Multi-Mode Optical Shader
// Soft (blur 18px): 0 Liquid | 1 Soft Prism | 2 Tranquil Ripple | 3 Cinema Bokeh
// Crisp HD (blur 0): 4 Obsidian Magma Glow | 5 Fluid Ink Smoke | 6 Kintsugi Ink & Gold | 7 Abyssal Caustics | 8 Nordic Aurora Veil | 9 Eclipse Halo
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
  float t = uTime * 0.18;

  // Two slow, wide liquid-mirror centers drifting languidly
  vec2 c1 = vec2(0.06 * sin(t * 0.32), 0.04 * cos(t * 0.26));
  vec2 c2 = vec2(0.28 * sin(t * 0.28 + 1.4), -0.18 * cos(t * 0.24));
  float d1 = length(p - c1);
  float d2 = length(p - c2);

  // Low spatial frequency & slow phase velocity -> meditative pond swells, zero strobe
  float w1 = sin(d1 * 6.2 - uBeatPhase * 1.55 - t * 0.85) * exp(-d1 * 1.15);
  float w2 = sin(d2 * 4.8 - t * 0.72) * exp(-d2 * 1.25);
  float field = w1 * (0.58 + uBass * 0.18 + uBeat * 0.10) + w2 * (0.42 + uMid * 0.12);

  float swell = smoothstep(-0.75, 0.75, field);
  float softCrest = smoothstep(0.32, 0.95, abs(field)) * exp(-d1 * 0.85);

  vec3 pool = mix(uC1 * 0.56, uC3 * 0.64, smoothstep(0.0, 1.1, d1));
  pool = mix(pool, uC0 * 0.76, swell * 0.58);
  vec3 col = mix(pool, mix(uC2, uC4, 0.52) * 0.82, softCrest * (0.26 + uMid * 0.10));
  col += uC4 * exp(-d1 * 1.9) * (0.08 + uBass * 0.08);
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
    float radius = baseR * (1.0 + uBass * 0.18 + uBeat * 0.10 * (0.5 + 0.5 * sin(fi * 2.1)));
    float dist = length(p - center);
    float disc = smoothstep(radius, radius * 0.62, dist);
    float rim = smoothstep(radius * 0.98, radius * 0.80, dist) - smoothstep(radius * 0.80, radius * 0.55, dist);
    vec3 orbCol = (i == 0 || i == 4 || i == 8) ? uC0 :
                  (i == 1 || i == 5 || i == 9) ? uC2 :
                  (i == 2 || i == 6 || i == 10) ? uC4 : uC3;
    float alpha = (0.14 + 0.09 * fract(fi * 0.73)) * (0.85 + uMid * 0.28 + uBeat * 0.14);
    col += orbCol * (disc * alpha + max(0.0, rim) * alpha * 0.45);
  }
  return col;
}

// Mode 4: Obsidian Magma Glow (黑曜琉璃流脉) — dark volcanic glass plates over churning luminous crystal veins
float magmaField(vec2 p, float t) {
  vec2 warp = vec2(
    fbm(p * 1.15 + vec2(t * 0.32, -t * 0.24)),
    fbm(p * 1.15 + vec2(-t * 0.26 + 4.8, t * 0.28 + 1.4))
  );
  float n1 = fbm(p * 1.55 + warp * 0.85 + vec2(t * 0.14, t * 0.10));
  float n2 = fbm(p * 2.65 - warp * 0.55 + vec2(-t * 0.18, t * 0.16));
  return abs(n1 * 0.72 + n2 * 0.38);
}

vec3 renderObsidianMagma(vec2 uv, float aspect) {
  float t = uTime * 0.56;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * 1.42;

  float eps = 0.01;
  float v = magmaField(p, t);
  float vx = magmaField(p + vec2(eps, 0.0), t);
  float vy = magmaField(p + vec2(0.0, eps), t);

  // Sharp glowing fissure network where field approaches zero
  float fissure = exp(-v * 14.5);
  float magmaCore = pow(exp(-v * 24.0), 1.35);
  float subsurface = exp(-v * 4.4);

  // Flowing thermal wave pulsing along the veins
  float flowPulse = 0.65 + 0.35 * sin(p.x * 3.2 - p.y * 2.6 + fbm(p * 2.0 + t * 0.4) * 5.0 - t * 2.1);

  // Deep glossy obsidian volcanic crust with subtle normal sheen
  vec3 plateN = normalize(vec3((v - vx) * 18.0, (v - vy) * 18.0, 1.0));
  float crustSpec = pow(max(dot(plateN, normalize(vec3(0.4, 0.5, 0.85))), 0.0), 18.0);
  vec3 obsidian = mix(vec3(0.022, 0.024, 0.032), uC3 * 0.16, 0.52);
  obsidian += mix(vec3(0.18, 0.21, 0.28), uC1 * 0.35, 0.45) * crustSpec * smoothstep(0.06, 0.35, v);

  vec3 deepGlow = mix(uC1, uC0, 0.65);
  vec3 moltenMid = mix(uC0, uC2, 0.55);
  vec3 moltenHot = mix(uC4, vec3(1.0, 0.96, 0.92), 0.58);

  vec3 col = obsidian;
  col += deepGlow * subsurface * (0.34 + uBass * 0.18);
  col += moltenMid * fissure * flowPulse * (0.95 + uMid * 0.26);
  col += moltenHot * magmaCore * (0.85 + flowPulse * 0.42 + uBeat * 0.22);

  return col;
}

// Mode 5: Fluid Ink Smoke (液态水墨彩烟) — Apple wallpaper-grade high-contrast billowing fluid ink & pigmented silk smoke
float inkSmokeDensity(vec2 p, float t, out vec2 qOut, out vec2 rOut) {
  // Stage 1: broad slow advection currents
  vec2 q = vec2(
    fbm(p * 1.15 + vec2(t * 0.24, -t * 0.18)),
    fbm(p * 1.15 + vec2(-t * 0.21 + 5.2, t * 0.23 + 1.3))
  );
  // Stage 2: curling vortex shear (creates realistic silk-ribbon ink tendrils & folding smoke)
  vec2 swirl = vec2(-q.y, q.x) * (1.15 + uBass * 0.22);
  vec2 r = vec2(
    fbm(p * 1.68 + q * 1.45 + swirl * 0.55 + vec2(t * 0.32 + 1.7, -t * 0.26 + 9.2)),
    fbm(p * 1.68 + q * 1.45 - swirl * 0.48 + vec2(-t * 0.28 + 8.3, t * 0.31 + 2.8))
  );
  qOut = q;
  rOut = r;
  // Stage 3: fine velvety pigment wisps folded into deep ink
  return fbm(p * 1.52 + r * 1.85 + vec2(t * 0.16, -t * 0.14));
}

vec3 renderInkSmoke(vec2 uv, float aspect) {
  float t = uTime * 0.54;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * 1.38;

  vec2 q;
  vec2 r;
  float f = inkSmokeDensity(p, t, q, r);

  // Finite-difference curl edge for crisp luminous pigment boundaries (silk ink veil effect)
  vec2 qx;
  vec2 rx;
  vec2 qy;
  vec2 ry;
  float eps = 0.011;
  float fx = inkSmokeDensity(p + vec2(eps, 0.0), t, qx, rx);
  float fy = inkSmokeDensity(p + vec2(0.0, eps), t, qy, ry);
  vec2 grad = vec2(fx - f, fy - f) / eps;
  float edge = smoothstep(0.45, 2.85, length(grad));

  // Deep velvety charcoal-obsidian ink well (high contrast backdrop so pigmented plumes pop luxuriously)
  vec3 deepInk = mix(vec3(0.018, 0.020, 0.028), uC3 * 0.14, 0.52);

  // Multi-layered billowing pigmented plumes drawn directly from the album palette
  float plumeA = smoothstep(-0.22, 0.62, f);
  float plumeB = smoothstep(-0.18, 0.72, length(r) - 0.32);
  float wispFold = smoothstep(0.08, 0.76, q.x * 0.55 - r.y * 0.65 + 0.35);
  float silkCrest = smoothstep(0.28, 0.86, f * 0.7 + length(q) * 0.52) * edge;

  vec3 col = deepInk;
  col = mix(col, uC1 * 0.62, plumeA * 0.74);
  col = mix(col, uC0 * 0.94, plumeB * (0.48 + plumeA * 0.42));
  col = mix(col, uC2 * 0.98, wispFold * plumeA * (0.58 + uMid * 0.18));

  // Velvety dark ink ribbons cutting back through the smoke for dramatic depth & dimensionality
  float darkCut = smoothstep(0.18, -0.42, f + r.x * 0.35);
  col = mix(col, deepInk * 0.85, darkCut * 0.68);

  // Luminous translucent pigment rim-light along curling smoke folds
  vec3 rimTint = mix(uC4, vec3(0.96, 0.97, 1.0), 0.36);
  float pe = plumeA * edge;
  col += mix(uC0, rimTint, 0.62) * silkCrest * (0.56 + uTreble * 0.18 + uBeat * 0.14);
  col += rimTint * (pe * pe) * (0.28 + uMid * 0.12);

  // Subtle 70mm fine matte grain to preserve silky smooth dark transitions
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += grain * 0.018;

  return col;
}

// Mode 6: Kintsugi Ink & Gold Contours (鎏金等高线) — dark lacquer fluid pools traced by molten champagne-gold veins
float kintsugiField(vec2 p, float t) {
  vec2 warp = vec2(
    fbm(p * 0.95 + vec2(t * 0.14, -t * 0.10)),
    fbm(p * 0.95 + vec2(-t * 0.11 + 4.3, t * 0.13 + 1.7))
  );
  return fbm(p * 1.15 + warp * 0.72 + vec2(t * 0.06, -t * 0.05));
}

vec3 renderInkGold(vec2 uv, float aspect) {
  float t = uTime * 0.20;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * 1.38;

  // Finite-difference gradient so contour vein thickness stays jewel-like & uniform everywhere
  float eps = 0.008;
  float h = kintsugiField(p, t);
  float hx = kintsugiField(p + vec2(eps, 0.0), t);
  float hy = kintsugiField(p + vec2(0.0, eps), t);
  float gradLen = max(0.18, length(vec2(hx - h, hy - h)) / eps);

  // Deep velvety Japanese lacquer color strata
  vec3 lacquer = mix(uC3 * 0.24, uC1 * 0.44, smoothstep(-0.55, 0.55, h));
  lacquer = mix(lacquer, uC0 * 0.56, smoothstep(-0.12, 0.58, h) * 0.65);
  lacquer = mix(lacquer, uC2 * 0.48, smoothstep(0.15, 0.72, abs(hx - hy) * 18.0) * 0.38);
  lacquer *= 0.86;

  // Primary champagne-gold Kintsugi veins along elevation contours
  float bandsMain = 7.5;
  float dMain = abs(fract(h * bandsMain + 0.5) - 0.5) / (gradLen * bandsMain * 0.0115);
  float veinMain = exp(-dMain * dMain * 2.2);
  float veinHalo = exp(-dMain * 0.55) * 0.26;

  // Secondary whisper-thin etched contour lines between main gold seams
  float bandsSub = 15.0;
  float dSub = abs(fract(h * bandsSub + 0.5) - 0.5) / (gradLen * bandsSub * 0.0095);
  float veinSub = exp(-dSub * dSub * 3.2) * 0.24;

  // Subtle slow metallic shimmer flowing along the gold seams
  float glint = 0.72 + 0.28 * sin(p.x * 3.4 - p.y * 2.6 + h * 9.0 + t * 0.85);
  vec3 goldCol = mix(vec3(0.95, 0.80, 0.50), mix(uC4, vec3(1.0, 0.90, 0.68), 0.5), 0.35);

  vec3 col = lacquer;
  col += mix(uC0, goldCol, 0.65) * veinHalo * (0.55 + uBass * 0.16);
  col += goldCol * veinMain * glint * (0.64 + uMid * 0.16 + uBeat * 0.08);
  col += mix(uC4, vec3(0.92, 0.86, 0.76), 0.5) * veinSub;
  return col;
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Mode 7: Abyssal Optical Caustics (深海焦散) — dual-layer Voronoi refractive sunlight webs with micro chromatic dispersion
float causticLayer(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      o = 0.5 + 0.42 * sin(t + 6.28318 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  float edge = sqrt(d2) - sqrt(d1);
  return exp(-edge * 7.8) + exp(-edge * 22.0) * 0.55;
}

float sampleCaustics(vec2 p, float t) {
  mat2 rotA = mat2(0.819, -0.574, 0.574, 0.819);
  vec2 q1 = p * 3.1 + vec2(t * 0.14, -t * 0.09);
  vec2 q2 = (rotA * p) * 4.7 + vec2(-t * 0.11, t * 0.13);
  float c1 = causticLayer(q1, t * 0.72);
  float c2 = causticLayer(q2, t * 0.58 + 2.4);
  return c1 * 0.62 + c2 * 0.52 + c1 * c2 * 0.65;
}

vec3 renderCaustics(vec2 uv, float aspect) {
  float t = uTime * 0.52;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  // Deep translucent sunlit ocean-gallery base gradient
  vec3 deepBase = mix(uC3 * 0.24, vec3(0.02, 0.055, 0.095), 0.48);
  vec3 midWater = mix(uC1 * 0.44, uC0 * 0.46, smoothstep(0.05, 0.92, uv.y));
  vec3 col = mix(deepBase, midWater, smoothstep(0.0, 0.88, uv.y) * 0.78);

  // Subtle volumetric diagonal sunlight shafts descending from top-left
  float shaftCoord = p.x * 0.86 + p.y * 0.44;
  float shaft = pow(0.5 + 0.5 * sin(shaftCoord * 5.2 + fbm(p * 1.4 + t * 0.12) * 2.4), 3.0);
  float depthFade = smoothstep(-0.55, 0.52, p.y);
  col += mix(uC0, uC4, 0.45) * shaft * depthFade * 0.14;

  // Dual-layer Voronoi refractive caustics with fast single-offset RGB chromatic dispersion (~2x faster GPU!)
  vec2 disp = vec2(0.0055, -0.0035) * (1.0 + uBass * 0.45);
  mat2 rotA = mat2(0.819, -0.574, 0.574, 0.819);
  vec2 q1 = p * 3.1 + vec2(t * 0.14, -t * 0.09);
  vec2 q2 = (rotA * p) * 4.7 + vec2(-t * 0.11, t * 0.13);
  float c1G = causticLayer(q1, t * 0.72);
  float c2G = causticLayer(q2, t * 0.58 + 2.4);
  float cG = c1G * 0.62 + c2G * 0.52 + c1G * c2G * 0.65;
  float c1R = causticLayer(q1 + disp * 3.1, t * 0.72);
  float c1B = causticLayer(q1 - disp * 3.1, t * 0.72);
  float cR = c1R * 0.62 + c2G * 0.52 + c1R * c2G * 0.65;
  float cB = c1B * 0.62 + c2G * 0.52 + c1B * c2G * 0.65;
  vec3 causticRGB = vec3(cR, cG, cB);

  vec3 waterLight = mix(mix(uC2, uC4, 0.58), vec3(0.84, 0.96, 1.0), 0.36);
  float focusMask = smoothstep(-0.62, 0.42, p.y) * 0.85 + 0.15;
  col += waterLight * causticRGB * focusMask * (0.28 + uMid * 0.12 + uBeat * 0.08);

  // Crisp bright filament highlights where caustic ridges intersect
  float peak = smoothstep(1.05, 1.95, cG);
  col += mix(vec3(0.95, 0.99, 1.0), uC4, 0.32) * peak * focusMask * (0.24 + uTreble * 0.16);
  return col;
}

// Mode 8: Nordic Aurora Veil (极光丝幕) — layered 3D folded polar magnetic plasma curtains with vertical striations
vec3 renderAuroraVeil(vec2 uv, float aspect) {
  float t = uTime * 0.24;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  // Velvety Nordic twilight sky with subtle album atmosphere
  vec3 zenith = mix(vec3(0.018, 0.024, 0.048), uC3 * 0.22, 0.58);
  vec3 horizonCol = mix(uC1 * 0.34, uC0 * 0.30, 0.45);
  vec3 col = mix(horizonCol, zenith, smoothstep(0.0, 0.82, uv.y));

  // Mirror-lake reflection coordinate below y = 0.20
  float isWater = 1.0 - smoothstep(0.16, 0.24, uv.y);
  vec2 sampleUv = uv;
  if (uv.y < 0.22) {
    float ry = 0.22 + (0.22 - uv.y) * 1.35;
    float rippleX = sin(uv.y * 95.0 - t * 4.2 + fbm(vec2(p.x * 3.0, t)) * 3.0) * 0.012;
    sampleUv = vec2(uv.x + rippleX, ry);
  }
  vec2 sp = (sampleUv - 0.5) * vec2(aspect, 1.0);

  vec3 auroraAccum = vec3(0.0);
  // Three independent folded curtain sheets sweeping across the frame
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float speed = 0.65 + fi * 0.22;
    float xFreq = 1.45 + fi * 0.42;
    float wave =
      sin(sp.x * xFreq + t * speed + fi * 2.1) * 0.13 +
      sin(sp.x * (xFreq * 2.1) - t * speed * 0.72 + fi * 1.3) * 0.055 +
      (fbm(vec2(sp.x * 1.2 + t * 0.18 + fi * 3.1, fi * 1.7)) - 0.5) * 0.14;

    float baseY = -0.06 + fi * 0.11 + wave;
    float dy = sp.y - baseY;

    // Sharp luminous lower hem rising into tall gossamer vertical curtain rays
    float hem = smoothstep(-0.045, 0.012, dy);
    float heightFade = exp(-max(0.0, dy) * (4.1 - fi * 0.55));
    float curtainEnv = hem * heightFade;

    // Fine vertical magnetic-field striations gliding along the fold
    float foldShift = sp.x * (14.0 + fi * 5.0) + sin(sp.x * 2.4 - t * 0.45) * 3.6 + t * (0.7 + fi * 0.25);
    float rays =
      0.52 +
      0.30 * sin(foldShift) +
      0.18 * sin(foldShift * 2.37 - t * 0.9 + fi * 1.9);
    rays *= smoothstep(-0.1, 0.75, fbm(vec2(sp.x * 3.4 - t * 0.2, dy * 1.5 + fi * 2.3)));

    // Chromatic curtain altitude palette: vibrant lower hem -> album iridescent mid -> ethereal upper violet/rose
    vec3 hemCol = i == 0
      ? mix(vec3(0.22, 0.95, 0.72), uC4, 0.55)
      : (i == 1 ? mix(uC0, vec3(0.32, 0.86, 1.0), 0.42) : mix(uC2, uC4, 0.65));
    vec3 upperCol = i == 0
      ? mix(uC2, vec3(0.56, 0.32, 0.96), 0.48)
      : (i == 1 ? mix(uC4, vec3(0.88, 0.36, 0.74), 0.36) : mix(uC0, uC1, 0.5));
    vec3 sheetCol = mix(hemCol, upperCol, smoothstep(0.02, 0.34, dy));

    // Extra crisp bright lower edge filament
    float edgeGlow = exp(-pow((dy - 0.008) * 34.0, 2.0)) * 0.55;
    auroraAccum += sheetCol * (curtainEnv * rays * (0.48 + uMid * 0.14) + edgeGlow * rays * (0.35 + uBeat * 0.14));
  }

  // Blend sky aurora + softened dark water reflection at the bottom
  float reflectAtten = mix(1.0, 0.42, isWater);
  col += auroraAccum * reflectAtten * (0.92 + uBass * 0.12);

  // Subtle glassy shoreline mist seam
  float shoreLine = exp(-pow((uv.y - 0.21) * 44.0, 2.0));
  col += mix(uC4, vec3(0.85, 0.95, 1.0), 0.4) * shoreLine * 0.08;
  return col;
}

// Mode 9: Monumental Eclipse Halo (日蚀曜环) — Minimalist James Turrell light aperture & total eclipse corona on matte 70mm film-grain obsidian
vec3 renderEclipseHalo(vec2 uv, float aspect) {
  float t = uTime * 0.32;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  // Keep the monumental eclipse aperture mathematically dead-center in the viewport
  vec2 center = vec2(0.0);
  vec2 q = p - center;
  float d = length(q);
  float ang = atan(q.y, q.x);
  vec2 dir = q / max(0.0001, d);

  // Architectural matte dark gallery canvas anchored to the album's deepest tone
  float diagWash = smoothstep(-0.95, 0.95, p.x * 0.72 + p.y * 0.68);
  vec3 obsidian = mix(vec3(0.026, 0.028, 0.036), uC3 * 0.34, 0.54);
  vec3 ambientWall = mix(uC1 * 0.22, uC0 * 0.24, diagWash);
  vec3 col = mix(obsidian, ambientWall, 0.42);

  // Monumental circular eclipse geometry
  float r = 0.372 + uBass * 0.015 + uBeat * 0.008;
  float outside = max(0.0, d - r);
  float inside = max(0.0, r - d);

  // Whisper-soft organic corona modulation (silky atmospheric scattering, zero clutter)
  float coronaDrift = fbm(dir * 1.9 + vec2(t * 0.16, -t * 0.12)) * 0.5 + 0.5;
  float outerFeather = exp(-outside * (4.15 - coronaDrift * 0.85));
  float wideAtmosphere = exp(-outside * 1.65) * (0.28 + 0.12 * coronaDrift);

  // Twin slowly orbiting crescent arcs along the eclipse rim (warm champagne + cool gallery fill)
  float keyAngle = t * 0.22 + 0.65;
  float rimAngle = keyAngle + 3.14159 + 0.32 * sin(t * 0.15);
  float keyArc = pow(max(0.0, cos(ang - keyAngle) * 0.5 + 0.5), 2.35);
  float fillArc = pow(max(0.0, cos(ang - rimAngle) * 0.5 + 0.5), 3.10);

  // Palette-harmonized corona colors
  vec3 coronaPrimary = mix(uC0, uC2, smoothstep(0.12, 0.88, coronaDrift));
  vec3 coronaWarm = mix(uC4, vec3(0.98, 0.95, 0.90), 0.42);
  vec3 coronaCool = mix(uC1, uC2, 0.62);

  // Broad atmospheric bloom radiating gently behind the velvet disc
  col += coronaPrimary * wideAtmosphere * (0.52 + uMid * 0.12);
  col += mix(coronaCool, coronaWarm, keyArc) * outerFeather * (0.58 + keyArc * 0.34 + uBass * 0.10);

  // Razor-clean luminous rim & diamond-ring grazing flare
  float razorRing = exp(-abs(d - r) * 38.0);
  float softHalo = exp(-abs(d - r) * 11.5);
  col += coronaWarm * razorRing * (0.26 + keyArc * 0.88 + uBeat * 0.16);
  col += coronaCool * razorRing * (0.14 + fillArc * 0.44 + uTreble * 0.08);
  col += mix(coronaPrimary, coronaWarm, keyArc * 0.72) * softHalo * (0.22 + keyArc * 0.28);

  // Velvet dark inner umbra with subtle inward rim bleed (physical suspended monolith feel)
  float umbraMask = smoothstep(r + 0.008, r - 0.018, d);
  vec3 umbraCore = mix(vec3(0.022, 0.024, 0.032), uC3 * 0.22, 0.44);
  float innerRimBleed = exp(-inside * 14.0) * (0.22 + keyArc * 0.34);
  vec3 umbraCol = umbraCore + mix(coronaPrimary, coronaWarm, keyArc * 0.6) * innerRimBleed;
  col = mix(col, umbraCol, umbraMask * 0.92);

  // Tactile 70mm fine matte film grain (spatially anchored, crisp, eliminates gradient banding)
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += grain * 0.024;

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
  } else if (uMode < 3.5) {
    col = renderBokeh(uv, aspect);
  } else if (uMode < 4.5) {
    col = renderObsidianMagma(uv, aspect);
  } else if (uMode < 5.5) {
    col = renderInkSmoke(uv, aspect);
  } else if (uMode < 6.5) {
    col = renderInkGold(uv, aspect);
  } else if (uMode < 7.5) {
    col = renderCaustics(uv, aspect);
  } else if (uMode < 8.5) {
    col = renderAuroraVeil(uv, aspect);
  } else {
    col = renderEclipseHalo(uv, aspect);
  }

  // Preserve exact original punchy post-processing for Prism (mode 1); keep gentle roll-off on other modes
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  bool isPrism = uMode >= 0.5 && uMode < 1.5;
  if (isPrism) {
    col = mix(vec3(lum), col, 1.0 + uBass * 0.18 + uBeat * 0.16);
    float vig = 1.0 - smoothstep(0.45, 1.38, length((uv - 0.5) * vec2(1.15, 1.05)));
    col *= (0.76 + (0.28 + uBeat * 0.08) * vig);
  } else {
    col = mix(vec3(lum), col, 1.0 + uBass * 0.11 + uBeat * 0.08);
    col = col / (1.0 + col * 0.20);
    float vig = 1.0 - smoothstep(0.45, 1.38, length((uv - 0.5) * vec2(1.15, 1.05)));
    col *= (0.76 + (0.26 + uBeat * 0.035) * vig);
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

const FluidBackdropInner: React.FC<FluidBackdropProps> = ({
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

    // Soft blurred modes use 240x135 (~60% less VRAM); crisp sculptural modes use 576x324 (~44% fewer fragments with identical sharpness)
    const syncResolution = () => {
      const crisp = modeRef.current >= 4
      const targetW = crisp ? 576 : 240
      const targetH = crisp ? 324 : 135
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
        gl.viewport(0, 0, targetW, targetH)
      }
    }
    syncResolution()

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

      // Cap slow atmospheric liquid-silk shader to ~28-30fps (~75% GPU savings on 120-165Hz monitors!)
      if (lastDrawTs > 0 && now - lastDrawTs < 34) {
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

      syncResolution()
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

  const isCrisp = CRISP_MODES.has(styleMode)
  return (
    <canvas
      ref={canvasRef}
      className={`fluid-backdrop-canvas ${isCrisp ? 'is-crisp' : ''}`}
      aria-hidden="true"
    />
  )
}

export const FluidBackdrop = React.memo(
  FluidBackdropInner,
  (prev, next) =>
    prev.isPlaying === next.isPlaying &&
    prev.styleMode === next.styleMode &&
    prev.colors[0] === next.colors[0] &&
    prev.colors[1] === next.colors[1] &&
    prev.colors[2] === next.colors[2] &&
    prev.colors[3] === next.colors[3] &&
    prev.colors[4] === next.colors[4]
)
