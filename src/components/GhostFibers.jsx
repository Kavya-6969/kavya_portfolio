import { useEffect, useRef } from 'react';
import './GhostFibers.css';

const BLOOM_LEVELS = 5;
const RIBBON_SEGMENTS = 108;
const MAX_PULSES = 3;
const PULSE_LIFE = 2.6;
const INTRO_DURATION = 1.65;

function hexToRgb(hex) {
  const clean = String(hex || '#ffffff').trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [1, 1, 1];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function seeded(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('GhostFibers shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('GhostFibers program link error:', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

/* ----------------------------- WebGL2 Shaders ----------------------------- */

const FIBER_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aStrip;     // x: 0..1 along ribbon, y: -1..1 across width
layout(location = 1) in vec4 aSeedA;     // x: uIndex, y: layerId, z: phase, w: freq
layout(location = 2) in vec4 aSeedB;     // x: yOffset, y: zOffset, z: dashScale, w: dashSpeed
layout(location = 3) in vec4 aSeedC;     // x: ribbonId, y: thickness, z: twistPhase, w: brightness

uniform float uTime;
uniform float uAspect;
uniform float uWaves;
uniform float uTwist;
uniform float uRotation;
uniform float uPerspective;
uniform float uFlow;
uniform float uScrollShift;
uniform float uVortexExit;
uniform float uContactProgress;
uniform float uRollSpeed;
uniform float uDensity;
uniform float uDof;
uniform float uFocusZ;
uniform float uIntro;
uniform float uPulseSpeed;
uniform vec2 uMouse;
uniform float uMouseActive;
uniform vec4 uPulses[${MAX_PULSES}];     // x: uCenter, y: ribbonId, z: age, w: strength

out vec2 vUv;
out float vDepthNorm;
out float vFold;
out float vBlur;
out float vPulse;
out float vSeed;
out float vDashScale;
out float vDashSpeed;
out float vBright;
out float vIntroMask;
out float vVortexMask;
out float vVortexFade;

vec3 evalWave(float s, float uIdx, float layerId, float phase, float freq, float yOff, float zOff, float twPhase, out float foldOut) {
  float xNorm = s * 2.0 - 1.0;
  float spanX = max(2.1, uAspect * 1.28);
  float x = xNorm * spanX;

  float t = uTime;
  float sShift = uScrollShift * 4.2;
  float layerSign = layerId < 0.5 ? 1.0 : -1.0;
  float layerShift = layerId * 1.42;

  // Flowing horizontal undulation travelling smoothly left -> right with both time & scroll.
  float waveA = sin(x * (1.28 * freq) - t * (0.62 + 0.14 * uFlow) - sShift + phase + layerShift);
  float waveB = cos(x * (2.15 * freq) + t * 0.34 - sShift * 0.72 - phase * 0.72 + layerShift * 0.5);
  float env = 0.76 + 0.24 * cos(xNorm * 1.05);

  float yWave = (waveA * 0.16 + waveB * 0.055) * uWaves * env;
  float zWave = (cos(x * (1.12 * freq) - t * 0.48 - sShift * 0.88 + phase * 1.15) * 0.28 + waveB * 0.11) * uWaves;

  // Sleek, slender 3D helical twist + continuous roll around the ribbon bundle axis.
  float bundleAngle = xNorm * uTwist * 2.15 + t * uRollSpeed * layerSign - sShift * 0.95 + phase * 0.6 + layerShift;
  float spreadY = (yOff * 0.24 + (uIdx - 0.5) * 0.28) * (0.72 + 0.34 * uDensity);
  float spreadZ = zOff * 0.42 + (layerId - 0.5) * 0.18;

  float ry = spreadY * cos(bundleAngle) - spreadZ * sin(bundleAngle);
  float rz = spreadY * sin(bundleAngle) + spreadZ * cos(bundleAngle);

  // Subtle ribbon self-twist creates razor-bright grazing silk folds.
  float selfTw = sin(x * 1.85 + t * uRollSpeed * 1.7 - sShift * 0.9 + twPhase);
  foldOut = pow(1.0 - abs(selfTw), 3.0);

  vec3 p = vec3(x, yWave + ry, zWave + rz);

  // Subtle vertical separation per layer so the diagonal ribbon stays sleek.
  p.y += sin(t * 0.18 + layerId * 3.14159) * 0.032;
  p.y += (layerId - 0.5) * 0.065;

  // Composition tilt (rotation prop in radians; negative sweeps bottom-left -> top-right).
  float cr = cos(uRotation);
  float sr = sin(uRotation);
  p.xy = mat2(cr, -sr, sr, cr) * p.xy;
  // Slight upward lift so left edge enters ~75%–82% down and lower-right stays wide open for text.
  p.y += 0.16;

  return p;
}

vec3 evalRibbon(float s, float uIdx, float layerId, float phase, float freq, float yOff, float zOff, float twPhase, out float foldOut, out float vortexMaskOut, out float vortexFadeOut) {
  vec3 pWave = evalWave(s, uIdx, layerId, phase, freq, yOff, zOff, twPhase, foldOut);

  float ve = clamp(uVortexExit, 0.0, 1.0);
  vortexMaskOut = 1.0;
  vortexFadeOut = 1.0;

  if (ve > 0.0005) {
    float pCoil     = smoothstep(0.00, 0.25, ve);
    float pRotate   = smoothstep(0.25, 0.60, ve);
    float vortexMix = smoothstep(0.56, 0.90, ve);
    float pSpin     = smoothstep(0.60, 0.78, ve);

    float xNorm = s * 2.0 - 1.0;
    float layerSign = layerId < 0.5 ? 1.0 : -1.0;

    // Phase 1 (0.00 -> 0.25): Full-bleed horizontal 3D helical corkscrew spring (~70%–80%vh tall, 100vw wide).
    float turns = 3.5;
    float helixTheta = s * turns * 6.2831853 + layerId * 3.1415926 + phase * 0.16 - uTime * 0.32;
    float helixTaper = mix(0.84, 1.04, smoothstep(0.0, 0.85, s));
    float helixRadius = (0.62 + 0.08 * sin(xNorm * 1.35)) * helixTaper;
    float bundleSpreadY = (yOff * 0.20 + (uIdx - 0.5) * 0.30);
    float bundleSpreadZ = (zOff * 0.24 + (layerId - 0.5) * 0.11);

    float hx = xNorm * max(2.05, uAspect * 1.24);
    float hy = sin(helixTheta) * (helixRadius + bundleSpreadY) + xNorm * 0.04;
    float hz = cos(helixTheta) * (helixRadius * 0.96 + bundleSpreadZ) + xNorm * 0.16;
    vec3 pHelix = vec3(hx, hy, hz);

    // Phase 2 (0.25 -> 0.60): Axial Y-axis rotation looking straight down the barrel of the corkscrew.
    float barrelYaw = pRotate * 1.5707963;
    float cby = cos(barrelYaw);
    float sby = sin(barrelYaw);
    pHelix.xz = mat2(cby, sby, -sby, cby) * pHelix.xz;

    // Expand head-on ring to wide, balanced circular ~75%–85% viewport height (undoing /uAspect oval squish)
    // and fan strands outward slightly so individual glowing threads stay crisp instead of glaring solid white.
    float ringSpread = mix(1.0, 1.06 + (uIdx - 0.5) * 0.34 + yOff * 0.14, pRotate);
    pHelix.x *= mix(1.0, uAspect * 1.08, pRotate) * ringSpread;
    pHelix.y *= mix(1.0, 1.08, pRotate) * ringSpread;
    pHelix.z *= mix(1.0, 0.28, pRotate);

    // Phase 3 (0.60 -> 1.00): Large centered spinning 2-arm vortex (~85%–95% viewport height).
    // Two sweeping opposite curved arms trailing far toward the screen edges, bright core, softer hollow inner ring.
    float rNorm = pow(s, 0.90);
    float baseR = mix(0.028, 0.92, rNorm);
    float armWidth = mix(0.024, 0.22, smoothstep(0.16, 0.96, s));
    float radialOff = (uIdx - 0.5) * armWidth + yOff * mix(0.014, 0.068, s);
    float r = max(0.018, baseR + radialOff);

    // Opposite arms emerging cleanly toward upper-right (~36 deg) and lower-left (~216 deg).
    float armBase = layerId < 0.5 ? 0.63 : 3.7715926;
    float spiralTwist = (1.0 - pow(s, 0.62)) * 8.2;
    float continuousSpin = -uTime * 1.35 * pSpin - max(0.0, ve - 0.55) * 1.9;
    float vAng = armBase + spiralTwist + continuousSpin + (uIdx - 0.5) * 0.48 + phase * 0.08;

    // Gentle extra horizontal sweep on outer trailing threads so arms reach generously across wide viewports.
    float outerReachX = 1.0 + 0.16 * smoothstep(0.42, 1.0, s);
    float vy = sin(vAng) * r;
    float vz = -0.14 * (1.0 - s) + sin(vAng * 2.0 + s * 6.0 - uTime * 1.15) * 0.065 + zOff * 0.06;
    // Scale X back to true circular proportion in clip space (compensates for /uAspect).
    vec3 pVortex = vec3(cos(vAng) * r * uAspect * outerReachX, vy, vz);

    // Blend smoothly: Wave -> Corkscrew -> Axial barrel -> Centered 2-arm Vortex.
    vec3 pMid = mix(pWave, pHelix, pCoil);
    pWave = mix(pMid, pVortex, vortexMix);

    // Slightly dial back additive density during the coil & tunnel transition so threads stay crisp and airy,
    // returning seamlessly to 1.0 inside the final spinning vortex.
    float transWeight = pCoil * (1.0 - vortexMix);
    float transDim = mix(1.0, mix(0.64, 0.42, pRotate), transWeight);

    // Vortex silhouette luminance sculpting: bright concentrated core, softer inner hollow ring, softly feathered outer tips.
    float coreBoost = 1.0 + 0.85 * exp(-pow(rNorm / 0.11, 2.0));
    float hollowDip = 1.0 - 0.60 * exp(-pow((rNorm - 0.19) / 0.064, 2.0));
    float tipFeather = smoothstep(1.0, 0.62, s);
    float screenEdgeFade = 1.0 - smoothstep(0.82, 1.02, max(abs(pVortex.x / max(0.25, uAspect)), abs(pVortex.y)));
    float armSilk = 0.78 + 0.32 * sin(vAng * 2.0 + uTime * 1.25 * layerSign);
    vortexMaskOut = mix(1.0, clamp(coreBoost * hollowDip * armSilk, 0.25, 1.9), vortexMix) * transDim;
    vortexFadeOut = mix(1.0, tipFeather * screenEdgeFade, vortexMix);

    float vortexFold = pow(1.0 - abs(sin(vAng * 2.0 + s * 9.0 - uTime * 1.6)), 3.0);
    foldOut = mix(foldOut, max(foldOut, vortexFold * 0.85), vortexMix);

    // Final Contact handoff (uContactProgress: 0.18 -> 0.74):
    // Double-lobe pinch -> wide horizontal figure-8 infinity-loop ribbon (∞) -> dissolve cleanly into the stippled box.
    float cp = clamp(uContactProgress, 0.0, 1.0);
    if (cp > 0.001) {
      float toPinch = smoothstep(0.16, 0.42, cp);
      float toFig8  = smoothstep(0.38, 0.64, cp);
      float figFade = 1.0 - smoothstep(0.46, 0.74, cp);

      float pAng = vAng + 1.15 * layerSign;
      float lobeW = 0.55 + 0.48 * abs(cos(pAng));
      vec3 pPinch = vec3(
        (cos(pAng) * 0.52 * (0.65 + 0.45 * lobeW) + layerSign * 0.14) * uAspect,
        sin(pAng) * 0.30 * (0.55 + 0.65 * abs(sin(pAng * 2.0))),
        sin(pAng * 2.0) * 0.16
      );

      float infT = s * 6.2831853 + layerId * 3.1415926 + uTime * 0.62 * layerSign;
      float infDenom = 1.0 + sin(infT) * sin(infT);
      vec3 pFig8 = vec3(
        ((0.84 * uAspect) * cos(infT)) / infDenom,
        (0.54 * sin(infT) * cos(infT) * 1.48) / infDenom + (uIdx - 0.5) * 0.08,
        sin(infT * 2.0 - uTime * 0.8) * 0.22
      );

      pWave = mix(mix(pWave, pPinch, toPinch), pFig8, toFig8);
      vortexFadeOut *= figFade;
    }
  }

  // Subtle camera parallax response to the comet cursor.
  float yaw = uMouse.x * 0.085 * uMouseActive;
  float pitch = uMouse.y * 0.055 * uMouseActive;
  float cy = cos(yaw);
  float sy = sin(yaw);
  pWave.xz = mat2(cy, sy, -sy, cy) * pWave.xz;
  float cp = cos(pitch);
  float sp = sin(pitch);
  pWave.yz = mat2(cp, -sp, sp, cp) * pWave.yz;

  return pWave;
}

void main() {
  float s = aStrip.x;
  float side = aStrip.y;

  float uIdx = aSeedA.x;
  float layerId = aSeedA.y;
  float phase = aSeedA.z;
  float freq = aSeedA.w;
  float yOff = aSeedB.x;
  float zOff = aSeedB.y;
  float dashScale = aSeedB.z;
  float dashSpeed = aSeedB.w;
  float ribbonId = aSeedC.x;
  float thickness = aSeedC.y;
  float twPhase = aSeedC.z;
  float bright = aSeedC.w;

  float fold = 0.0;
  float foldNext = 0.0;
  float vortexMask = 1.0;
  float vortexFade = 1.0;
  float vMaskNext = 1.0;
  float vFadeNext = 1.0;
  float eps = 0.008;
  vec3 pos = evalRibbon(s, uIdx, layerId, phase, freq, yOff, zOff, twPhase, fold, vortexMask, vortexFade);
  vec3 posNext = evalRibbon(min(1.0, s + eps), uIdx, layerId, phase, freq, yOff, zOff, twPhase, foldNext, vMaskNext, vFadeNext);

  float camDist = 2.65 - uPerspective * 0.85;
  float zDepth = camDist - pos.z;
  float persp = camDist / max(0.65, zDepth);

  // Depth-of-field circle-of-confusion centered on uFocusZ (cursor-pulled when hovering).
  float focusDist = abs(pos.z - uFocusZ);
  float blurAmt = clamp(focusDist * uDof * 1.15, 0.0, 1.0);

  // Active click pulse traveling outward from clicked point along the clicked ribbon.
  float pulseBoost = 0.0;
  for (int i = 0; i < ${MAX_PULSES}; i++) {
    vec4 pl = uPulses[i];
    if (pl.w > 0.001) {
      float age = pl.z;
      float wavePos = age * uPulseSpeed;
      float distAlong = abs(abs(s - pl.x) - wavePos);
      float ribbonMatch = 1.0 - smoothstep(0.0, 4.5, abs(ribbonId - pl.y));
      float fadeAge = (1.0 - smoothstep(0.25, ${PULSE_LIFE.toFixed(2)}, age)) * pl.w;
      float band = exp(-distAlong * distAlong * 68.0);
      pulseBoost = max(pulseBoost, band * ribbonMatch * fadeAge * 1.85);
    }
  }

  vec2 p2 = vec2(pos.x / max(0.25, uAspect), pos.y) * persp;
  vec2 p2Next = vec2(posNext.x / max(0.25, uAspect), posNext.y) * (camDist / max(0.65, camDist - posNext.z));
  vec2 tangent = p2Next - p2;
  float tLen = length(tangent);
  tangent = tLen > 0.00001 ? tangent / tLen : vec2(1.0, 0.0);
  vec2 normal = vec2(-tangent.y, tangent.x);

  // Convert screen-balanced normal back to clip-space width.
  float halfWidth = (0.0036 + 0.0048 * thickness) * (1.0 + blurAmt * 2.35 + pulseBoost * 0.45);
  halfWidth *= (0.72 + 0.34 * persp);
  vec2 clip = p2 + normal * side * halfWidth * vec2(1.0 / max(0.65, uAspect * 0.52), 1.0);

  // Edge-to-edge intro sweep mask per ribbon with staggered timing.
  float stagger = uIdx * 0.16 + layerId * 0.08;
  float introProgress = clamp((uIntro - stagger) / 0.78, 0.0, 1.0);
  float introEase = 1.0 - pow(1.0 - introProgress, 3.0);
  float introMask = 1.0 - smoothstep(introEase - 0.12, introEase + 0.02, s);
  if (uIntro >= 0.999) introMask = 1.0;

  gl_Position = vec4(clip, clamp(0.5 - pos.z * 0.18, -0.99, 0.99), 1.0);

  vUv = vec2(s, side);
  vDepthNorm = clamp((pos.z + 0.78) / 1.56, 0.0, 1.0);
  vFold = fold;
  vBlur = blurAmt;
  vPulse = pulseBoost;
  vSeed = phase;
  vDashScale = dashScale;
  vDashSpeed = dashSpeed;
  vBright = bright;
  vIntroMask = introMask;
  vVortexMask = vortexMask;
  vVortexFade = vortexFade;
}
`;

const FIBER_FRAG = `#version 300 es
precision highp float;

uniform float uTime;
uniform float uFlow;
uniform float uScrollShift;
uniform float uSparkle;
uniform float uDensity;
uniform float uGradientMode;   // 0: depth, 1: solid
uniform float uFiberStyle;     // 0: dashes, 1: solid
uniform vec3 uLineColor;
uniform vec3 uGlowColor;
uniform vec3 uSecondaryColor;

in vec2 vUv;
in float vDepthNorm;
in float vFold;
in float vBlur;
in float vPulse;
in float vSeed;
in float vDashScale;
in float vDashSpeed;
in float vBright;
in float vIntroMask;
in float vVortexMask;
in float vVortexFade;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  float s = vUv.x;
  float across = abs(vUv.y);

  // Keep ribbons stretching full edge-to-edge across 100vw with no left/right cutoff.
  float edgeFade = 1.0;

  // Dashed optical-fiber cadence flowing continuously left -> right with both time & scroll.
  float dashPhase = s * (16.0 + 26.0 * vDashScale) - uTime * (0.55 + uFlow * 1.15) * vDashSpeed - uScrollShift * 14.0 + vSeed * 4.3;
  float cellId = floor(dashPhase);
  float cellPos = fract(dashPhase);
  float cellRand = hash21(vec2(cellId, floor(vSeed * 19.0)));

  float keepChance = clamp(0.42 + 0.34 * uDensity, 0.28, 0.90);
  float dashOn = step(1.0 - keepChance, cellRand);
  float dashShape = smoothstep(0.06, 0.26, cellPos) * smoothstep(0.96, 0.56, cellPos);
  // Crisp leading tip glint inside active dashes.
  float dashTip = exp(-pow((cellPos - 0.72) * 7.0, 2.0)) * 0.65;
  float styleMask = mix(dashOn * (dashShape + dashTip * 0.45), 0.72, uFiberStyle);

  // Fine filament core + softer DoF-widened halo across ribbon width.
  float coreExp = mix(2.8, 1.3, vBlur);
  float core = pow(max(0.0, 1.0 - across), coreExp);
  float halo = exp(-across * across * mix(5.5, 2.0, vBlur));

  // Travelling monochrome sparkles along active dashes & silk folds.
  float glintRand = hash21(vec2(cellId + 7.1, floor(vSeed * 31.0)));
  float glintPulse = pow(0.5 + 0.5 * sin(uTime * 3.1 + glintRand * 41.0 + s * 18.0), 8.0);
  float sparkleAmt = uSparkle * step(0.84, glintRand) * glintPulse * smoothstep(0.55, 0.95, cellPos);

  // Pure monochrome depth gradient: secondaryColor (#3d4046) -> glowColor (#c8cbd0) -> lineColor (#ffffff).
  float depthMix = mix(vDepthNorm, 0.78, uGradientMode);
  vec3 baseCol = mix(uSecondaryColor, uGlowColor, smoothstep(0.08, 0.72, depthMix));
  float highlight = clamp(vFold * 0.72 + sparkleAmt * 1.15 + vPulse * 0.95 + dashTip * 0.28 * dashOn, 0.0, 1.0);
  vec3 col = mix(baseCol, uLineColor, smoothstep(0.18, 0.92, depthMix * 0.35 + highlight));

  // Soft depth attenuation + optical DoF fade keeps background ribbons velvety against #1f1f22.
  float dofAlpha = mix(1.0, 0.34, vBlur);
  float depthLum = mix(0.28, 1.0, smoothstep(0.0, 0.92, vDepthNorm));
  float intensity =
    (core * 0.78 + halo * 0.24) *
    (styleMask + vPulse * 0.65) *
    (0.62 + 0.68 * vFold + vPulse * 1.25 + sparkleAmt * 1.45) *
    (0.58 + 0.52 * vBright) *
    depthLum *
    dofAlpha *
    edgeFade *
    vIntroMask *
    vVortexMask *
    vVortexFade;

  fragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
}
`;

const PARTICLE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aParticle;  // x: uPos, y: yOff, z: zOff, w: seed

uniform float uTime;
uniform float uAspect;
uniform float uWaves;
uniform float uRotation;
uniform float uPerspective;
uniform float uRollSpeed;
uniform float uScrollShift;
uniform float uVortexExit;
uniform float uContactProgress;
uniform float uDof;
uniform float uFocusZ;
uniform float uIntro;
uniform float uDpr;
uniform vec2 uMouse;
uniform float uMouseActive;

out float vAlpha;
out float vTwinkle;
out float vDepth;

void main() {
  float seed = aParticle.w;
  float s = fract(aParticle.x + uTime * (0.018 + 0.024 * seed) + uScrollShift * (0.65 + 0.45 * seed));
  float xNorm = s * 2.0 - 1.0;
  float x = xNorm * max(2.1, uAspect * 1.28);

  float sShift = uScrollShift * 4.2;
  float y = aParticle.y * 0.34 + sin(x * 1.55 - uTime * 0.42 - sShift * 0.9 + seed * 6.28318) * 0.12 * uWaves;
  float z = aParticle.z * 0.52 + cos(x * 1.15 - uTime * 0.34 - sShift * 0.8 + seed * 12.0) * 0.18 * uWaves;

  float roll = uTime * uRollSpeed * 0.65 + seed * 6.28318;
  float ry = y * cos(roll * 0.15) - z * sin(roll * 0.15);
  float rz = y * sin(roll * 0.15) + z * cos(roll * 0.15);

  vec3 p = vec3(x, ry, rz);
  float cr = cos(uRotation);
  float sr = sin(uRotation);
  p.xy = mat2(cr, -sr, sr, cr) * p.xy;
  p.y += 0.16;

  float ve = clamp(uVortexExit, 0.0, 1.0);
  if (ve > 0.0005) {
    float pCoil     = smoothstep(0.00, 0.25, ve);
    float pRotate   = smoothstep(0.25, 0.60, ve);
    float vortexMix = smoothstep(0.56, 0.90, ve);
    float pSpin     = smoothstep(0.60, 0.78, ve);

    float hTheta = s * 3.5 * 6.2831853 + seed * 6.2831853 - uTime * 0.32;
    float hR = (0.64 + 0.22 * aParticle.y) * mix(0.84, 1.04, s);
    vec3 pHelix = vec3(
      xNorm * max(2.05, uAspect * 1.24),
      sin(hTheta) * hR + xNorm * 0.04,
      cos(hTheta) * hR * 0.96 + aParticle.z * 0.24 + xNorm * 0.16
    );
    float barrelYaw = pRotate * 1.5707963;
    float cby = cos(barrelYaw);
    float sby = sin(barrelYaw);
    pHelix.xz = mat2(cby, sby, -sby, cby) * pHelix.xz;
    float pRingSpread = mix(1.0, 1.08 + aParticle.y * 0.18, pRotate);
    pHelix.x *= mix(1.0, uAspect * 1.08, pRotate) * pRingSpread;
    pHelix.y *= mix(1.0, 1.08, pRotate) * pRingSpread;
    pHelix.z *= mix(1.0, 0.28, pRotate);

    float vr = mix(0.04, 0.98, pow(s, 0.86)) + aParticle.y * 0.09;
    float armBase = seed > 0.5 ? 0.63 : 3.7715926;
    float vang = armBase + (1.0 - pow(s, 0.62)) * 8.0 - uTime * 1.28 * pSpin - max(0.0, ve - 0.55) * 1.9 + aParticle.z * 0.45;
    float pReachX = 1.0 + 0.16 * smoothstep(0.42, 1.0, s);
    vec3 pVortex = vec3(cos(vang) * vr * uAspect * pReachX, sin(vang) * vr, aParticle.z * 0.18);

    p = mix(mix(p, pHelix, pCoil), pVortex, vortexMix);

    float cp = clamp(uContactProgress, 0.0, 1.0);
    if (cp > 0.001) {
      float toPinch = smoothstep(0.16, 0.42, cp);
      float toFig8  = smoothstep(0.38, 0.64, cp);
      float infT = s * 6.2831853 + seed * 6.2831853 + uTime * 0.62;
      float infDenom = 1.0 + sin(infT) * sin(infT);
      vec3 pPinch = vec3(cos(vang + 1.15) * 0.44 * uAspect, sin(vang + 1.15) * 0.28, aParticle.z * 0.16);
      vec3 pFig8 = vec3(
        ((0.84 * uAspect) * cos(infT)) / infDenom,
        (0.54 * sin(infT) * cos(infT) * 1.48) / infDenom,
        sin(infT * 2.0 - uTime * 0.8) * 0.20
      );
      p = mix(mix(p, pPinch, toPinch), pFig8, toFig8);
    }
  }

  float yaw = uMouse.x * 0.08 * uMouseActive;
  float pitch = uMouse.y * 0.05 * uMouseActive;
  float cy = cos(yaw);
  float sy = sin(yaw);
  p.xz = mat2(cy, sy, -sy, cy) * p.xz;
  float cp = cos(pitch);
  float sp = sin(pitch);
  p.yz = mat2(cp, -sp, sp, cp) * p.yz;

  float camDist = 2.65 - uPerspective * 0.85;
  float persp = camDist / max(0.7, camDist - p.z);
  float focusDist = abs(p.z - uFocusZ);
  float blur = clamp(focusDist * uDof * 1.2, 0.0, 1.0);

  vec2 clip = vec2(p.x / max(0.25, uAspect), p.y) * persp;
  gl_Position = vec4(clip, 0.0, 1.0);

  float edge = 1.0;
  float twinkle = pow(0.5 + 0.5 * sin(uTime * (1.8 + seed * 3.4) + seed * 53.0), 4.0);
  gl_PointSize = clamp((1.5 + 2.4 * persp + blur * 2.8) * uDpr, 1.0, 9.0);

  vAlpha = edge * uIntro * mix(0.82, 0.24, blur) * (1.0 - smoothstep(0.46, 0.74, clamp(uContactProgress, 0.0, 1.0)));
  vTwinkle = twinkle;
  vDepth = clamp((p.z + 0.8) / 1.6, 0.0, 1.0);
}
`;

const PARTICLE_FRAG = `#version 300 es
precision highp float;

uniform vec3 uLineColor;
uniform vec3 uGlowColor;
uniform float uSparkle;

in float vAlpha;
in float vTwinkle;
in float vDepth;

out vec4 fragColor;

void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  if (r > 1.0) discard;
  float glow = exp(-r * r * 5.2);
  float lum = (0.28 + 0.72 * vTwinkle * (0.65 + 0.75 * uSparkle)) * vAlpha * glow;
  vec3 col = mix(uGlowColor, uLineColor, clamp(vDepth * 0.55 + vTwinkle * 0.65, 0.0, 1.0));
  fragColor = vec4(col * lum, clamp(lum, 0.0, 1.0));
}
`;

const FULLSCREEN_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// 5-level Kawase downsample filter for smooth, wide, zero-ringing monochrome bloom.
const DOWNSAMPLE_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThreshold;

in vec2 vUv;
out vec4 fragColor;

void main() {
  vec3 a = texture(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  vec3 b = texture(uTex, vUv + uTexel * vec2( 1.0, -1.0)).rgb;
  vec3 c = texture(uTex, vUv + uTexel * vec2(-1.0,  1.0)).rgb;
  vec3 d = texture(uTex, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  vec3 m = texture(uTex, vUv).rgb;
  vec3 sum = m * 0.25 + (a + b + c + d) * 0.1875;

  if (uThreshold > 0.0) {
    float luma = max(sum.r, max(sum.g, sum.b));
    float soft = smoothstep(uThreshold * 0.5, uThreshold * 1.4, luma);
    sum *= soft;
  }
  fragColor = vec4(sum, 1.0);
}
`;

const UPSAMPLE_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uWeight;

in vec2 vUv;
out vec4 fragColor;

void main() {
  vec2 t = uTexel * 1.15;
  vec3 sum =
    texture(uTex, vUv).rgb * 0.25 +
    (texture(uTex, vUv + vec2( t.x,  0.0)).rgb +
     texture(uTex, vUv + vec2(-t.x,  0.0)).rgb +
     texture(uTex, vUv + vec2( 0.0,  t.y)).rgb +
     texture(uTex, vUv + vec2( 0.0, -t.y)).rgb) * 0.125 +
    (texture(uTex, vUv + vec2( t.x,  t.y)).rgb +
     texture(uTex, vUv + vec2(-t.x,  t.y)).rgb +
     texture(uTex, vUv + vec2( t.x, -t.y)).rgb +
     texture(uTex, vUv + vec2(-t.x, -t.y)).rgb) * 0.0625;
  fragColor = vec4(sum * uWeight, 1.0);
}
`;

// Transparent premultiplied composite directly onto the matte charcoal #1f1f22 stage.
const COMPOSITE_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uGlow;
uniform float uIntro;

in vec2 vUv;
out vec4 fragColor;

void main() {
  vec3 sceneCol = texture(uScene, vUv).rgb;
  vec3 bloomCol = texture(uBloom, vUv).rgb;
  vec3 raw = sceneCol + bloomCol * (uGlow * 1.38);

  // Soft monochrome shoulder so bright ribbon folds stay silky pure white without clipping.
  vec3 mapped = raw / (1.0 + raw * 0.52);

  // Full-bleed unclipped diagonal ribbon directly over matte charcoal #1f1f22 (no oval/edge mask).

  // Force strictly monochrome luminance (zero chromatic tint).
  float luma = dot(mapped, vec3(0.299, 0.587, 0.114));
  vec3 mono = clamp(mix(vec3(luma), mapped, 0.0), 0.0, 1.0);

  // Valid premultiplied alpha output: adds pure luminance energy smoothly over #1f1f22.
  float alpha = clamp(luma * 1.08, 0.0, 1.0) * smoothstep(0.0, 0.18, uIntro);
  mono = min(mono, vec3(alpha));
  fragColor = vec4(mono, alpha);
}
`;

function createTarget(gl, width, height, useHalfFloat) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    useHalfFloat ? gl.RGBA16F : gl.RGBA,
    width,
    height,
    0,
    gl.RGBA,
    useHalfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
    null,
  );

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);

  if (!complete) {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    return null;
  }
  return { fbo, tex, width, height };
}

function disposeTarget(gl, target) {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.tex);
}

/**
 * GhostFibers — WebGL2 instanced 3D fiber-ribbon shader with a 5-level bloom pipeline,
 * tuned for pure monochrome rendering over matte charcoal (#1f1f22).
 *
 * @param {{
 *   glowColor?: string;
 *   lineColor?: string;
 *   secondaryColor?: string;
 *   gradient?: 'depth' | 'solid';
 *   fiberStyle?: 'dashes' | 'solid';
 *   waves?: number;
 *   twist?: number;
 *   rotation?: number;
 *   perspective?: number;
 *   speed?: number;
 *   flow?: number;
 *   rollSpeed?: number;
 *   layers?: number;
 *   threads?: number;
 *   density?: number;
 *   depthOfField?: number;
 *   glow?: number;
 *   particles?: number;
 *   sparkle?: number;
 *   dpr?: number;
 *   mouseInteraction?: boolean;
 *   hoverEffect?: 'focus' | 'none';
 *   pulseOnClick?: boolean;
 *   intro?: boolean;
 *   active?: boolean;
 *   observeRef?: import('react').RefObject<HTMLElement | null> | null;
 *   scrollShiftRef?: import('react').RefObject<number> | null;
 *   vortexExitRef?: import('react').RefObject<number> | null;
 *   contactProgressRef?: import('react').RefObject<number> | null;
 *   className?: string;
 * }} props
 */
export function GhostFibers({
  glowColor = '#c8cbd0',
  lineColor = '#ffffff',
  secondaryColor = '#3d4046',
  gradient = 'depth',
  fiberStyle = 'dashes',
  waves = 0.9,
  twist = 1.1,
  rotation = 12,
  perspective = 0.6,
  speed = 0.45,
  flow = 0.35,
  rollSpeed = 0.12,
  layers = 2,
  threads = 48,
  density = 0.75,
  depthOfField = 0.45,
  glow = 0.5,
  particles = 0.35,
  sparkle = 0.4,
  dpr = 1.5,
  mouseInteraction = true,
  hoverEffect = 'focus',
  pulseOnClick = true,
  intro = true,
  active = true,
  observeRef = null,
  scrollShiftRef = null,
  vortexExitRef = null,
  contactProgressRef = null,
  className = '',
}) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const activeRef = useRef(active);
  const scrollShiftStoreRef = useRef(scrollShiftRef);
  scrollShiftStoreRef.current = scrollShiftRef;
  const vortexExitStoreRef = useRef(vortexExitRef);
  vortexExitStoreRef.current = vortexExitRef;
  const contactProgressStoreRef = useRef(contactProgressRef);
  contactProgressStoreRef.current = contactProgressRef;
  const stateControlRef = useRef({ syncRun: () => {} });

  const propsRef = useRef({
    glowColor,
    lineColor,
    secondaryColor,
    gradient,
    fiberStyle,
    waves,
    twist,
    rotation,
    perspective,
    speed,
    flow,
    rollSpeed,
    layers,
    threads,
    density,
    depthOfField,
    glow,
    particles,
    sparkle,
    dpr,
    mouseInteraction,
    hoverEffect,
    pulseOnClick,
    intro,
  });

  propsRef.current = {
    glowColor,
    lineColor,
    secondaryColor,
    gradient,
    fiberStyle,
    waves,
    twist,
    rotation,
    perspective,
    speed,
    flow,
    rollSpeed,
    layers,
    threads,
    density,
    depthOfField,
    glow,
    particles,
    sparkle,
    dpr,
    mouseInteraction,
    hoverEffect,
    pulseOnClick,
    intro,
  };

  useEffect(() => {
    activeRef.current = active;
    stateControlRef.current.syncRun();
  }, [active]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return undefined;

    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      gl = null;
    }

    if (!gl) return undefined;

    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalfFloat = extFloat ? null : gl.getExtension('EXT_color_buffer_half_float');
    const canHalfFloat = Boolean(extFloat || extHalfFloat);

    const fiberProgram = createProgram(gl, FIBER_VERT, FIBER_FRAG);
    const particleProgram = createProgram(gl, PARTICLE_VERT, PARTICLE_FRAG);
    const downProgram = createProgram(gl, FULLSCREEN_VERT, DOWNSAMPLE_FRAG);
    const upProgram = createProgram(gl, FULLSCREEN_VERT, UPSAMPLE_FRAG);
    const compProgram = createProgram(gl, FULLSCREEN_VERT, COMPOSITE_FRAG);

    if (!fiberProgram || !particleProgram || !downProgram || !upProgram || !compProgram) {
      if (fiberProgram) gl.deleteProgram(fiberProgram);
      if (particleProgram) gl.deleteProgram(particleProgram);
      if (downProgram) gl.deleteProgram(downProgram);
      if (upProgram) gl.deleteProgram(upProgram);
      if (compProgram) gl.deleteProgram(compProgram);
      return undefined;
    }

    // Build shared ribbon strip geometry (x: 0..1, y: -1..1).
    const stripVerts = new Float32Array((RIBBON_SEGMENTS + 1) * 4);
    for (let i = 0; i <= RIBBON_SEGMENTS; i += 1) {
      const s = i / RIBBON_SEGMENTS;
      const o = i * 4;
      stripVerts[o] = s;
      stripVerts[o + 1] = -1;
      stripVerts[o + 2] = s;
      stripVerts[o + 3] = 1;
    }
    const stripVertCount = (RIBBON_SEGMENTS + 1) * 2;

    // Instanced ribbon metadata across layers * threads.
    const layerCount = Math.max(1, Math.min(3, Math.round(propsRef.current.layers)));
    const threadCount = Math.max(8, Math.min(96, Math.round(propsRef.current.threads)));
    const instanceCount = layerCount * threadCount;
    const seedA = new Float32Array(instanceCount * 4);
    const seedB = new Float32Array(instanceCount * 4);
    const seedC = new Float32Array(instanceCount * 4);
    const ribbonMeta = [];

    let idx = 0;
    for (let l = 0; l < layerCount; l += 1) {
      for (let t = 0; t < threadCount; t += 1) {
        const u = threadCount > 1 ? t / (threadCount - 1) : 0.5;
        const n = l * 313 + t * 17 + 1;
        const phase = seeded(n + 1) * Math.PI * 2;
        const freq = 0.82 + seeded(n + 2) * 0.42;
        const yOff = (seeded(n + 3) - 0.5) * 1.15;
        const zOff = (seeded(n + 4) - 0.5) * 1.15;
        const dashScale = 0.55 + seeded(n + 5) * 0.9;
        const dashSpeed = 0.65 + seeded(n + 6) * 0.85;
        const thickness = seeded(n + 7);
        const twPhase = seeded(n + 8) * Math.PI * 2;
        const bright = seeded(n + 9);

        const o = idx * 4;
        seedA[o] = u;
        seedA[o + 1] = l;
        seedA[o + 2] = phase;
        seedA[o + 3] = freq;

        seedB[o] = yOff;
        seedB[o + 1] = zOff;
        seedB[o + 2] = dashScale;
        seedB[o + 3] = dashSpeed;

        seedC[o] = idx;
        seedC[o + 1] = thickness;
        seedC[o + 2] = twPhase;
        seedC[o + 3] = bright;

        ribbonMeta.push({ id: idx, u, layerId: l, phase, freq, yOff, zOff });
        idx += 1;
      }
    }

    const fiberVao = gl.createVertexArray();
    gl.bindVertexArray(fiberVao);

    const stripVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, stripVbo);
    gl.bufferData(gl.ARRAY_BUFFER, stripVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const seedAVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, seedAVbo);
    gl.bufferData(gl.ARRAY_BUFFER, seedA, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    const seedBVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, seedBVbo);
    gl.bufferData(gl.ARRAY_BUFFER, seedB, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    const seedCVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, seedCVbo);
    gl.bufferData(gl.ARRAY_BUFFER, seedC, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);

    // Floating monochrome sparkle particles scaled by particles prop.
    const particleCount = Math.max(0, Math.round(propsRef.current.particles * 480));
    const particleData = new Float32Array(Math.max(1, particleCount) * 4);
    for (let i = 0; i < particleCount; i += 1) {
      const o = i * 4;
      particleData[o] = seeded(i * 11 + 3);
      particleData[o + 1] = (seeded(i * 11 + 5) - 0.5) * 2.0;
      particleData[o + 2] = (seeded(i * 11 + 7) - 0.5) * 2.0;
      particleData[o + 3] = seeded(i * 11 + 9);
    }

    const particleVao = gl.createVertexArray();
    gl.bindVertexArray(particleVao);
    const particleVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, particleVbo);
    gl.bufferData(gl.ARRAY_BUFFER, particleData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // Fullscreen quad VAO for bloom downsample/upsample/composite passes.
    const quadVao = gl.createVertexArray();
    gl.bindVertexArray(quadVao);
    const quadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // Cache uniform locations once.
    const fLoc = {
      uTime: gl.getUniformLocation(fiberProgram, 'uTime'),
      uAspect: gl.getUniformLocation(fiberProgram, 'uAspect'),
      uWaves: gl.getUniformLocation(fiberProgram, 'uWaves'),
      uTwist: gl.getUniformLocation(fiberProgram, 'uTwist'),
      uRotation: gl.getUniformLocation(fiberProgram, 'uRotation'),
      uPerspective: gl.getUniformLocation(fiberProgram, 'uPerspective'),
      uFlow: gl.getUniformLocation(fiberProgram, 'uFlow'),
      uScrollShift: gl.getUniformLocation(fiberProgram, 'uScrollShift'),
      uVortexExit: gl.getUniformLocation(fiberProgram, 'uVortexExit'),
      uContactProgress: gl.getUniformLocation(fiberProgram, 'uContactProgress'),
      uRollSpeed: gl.getUniformLocation(fiberProgram, 'uRollSpeed'),
      uDensity: gl.getUniformLocation(fiberProgram, 'uDensity'),
      uDof: gl.getUniformLocation(fiberProgram, 'uDof'),
      uFocusZ: gl.getUniformLocation(fiberProgram, 'uFocusZ'),
      uIntro: gl.getUniformLocation(fiberProgram, 'uIntro'),
      uPulseSpeed: gl.getUniformLocation(fiberProgram, 'uPulseSpeed'),
      uMouse: gl.getUniformLocation(fiberProgram, 'uMouse'),
      uMouseActive: gl.getUniformLocation(fiberProgram, 'uMouseActive'),
      uPulses: gl.getUniformLocation(fiberProgram, 'uPulses'),
      uSparkle: gl.getUniformLocation(fiberProgram, 'uSparkle'),
      uGradientMode: gl.getUniformLocation(fiberProgram, 'uGradientMode'),
      uFiberStyle: gl.getUniformLocation(fiberProgram, 'uFiberStyle'),
      uLineColor: gl.getUniformLocation(fiberProgram, 'uLineColor'),
      uGlowColor: gl.getUniformLocation(fiberProgram, 'uGlowColor'),
      uSecondaryColor: gl.getUniformLocation(fiberProgram, 'uSecondaryColor'),
    };

    const pLoc = {
      uTime: gl.getUniformLocation(particleProgram, 'uTime'),
      uAspect: gl.getUniformLocation(particleProgram, 'uAspect'),
      uWaves: gl.getUniformLocation(particleProgram, 'uWaves'),
      uRotation: gl.getUniformLocation(particleProgram, 'uRotation'),
      uPerspective: gl.getUniformLocation(particleProgram, 'uPerspective'),
      uRollSpeed: gl.getUniformLocation(particleProgram, 'uRollSpeed'),
      uScrollShift: gl.getUniformLocation(particleProgram, 'uScrollShift'),
      uVortexExit: gl.getUniformLocation(particleProgram, 'uVortexExit'),
      uContactProgress: gl.getUniformLocation(particleProgram, 'uContactProgress'),
      uDof: gl.getUniformLocation(particleProgram, 'uDof'),
      uFocusZ: gl.getUniformLocation(particleProgram, 'uFocusZ'),
      uIntro: gl.getUniformLocation(particleProgram, 'uIntro'),
      uDpr: gl.getUniformLocation(particleProgram, 'uDpr'),
      uMouse: gl.getUniformLocation(particleProgram, 'uMouse'),
      uMouseActive: gl.getUniformLocation(particleProgram, 'uMouseActive'),
      uLineColor: gl.getUniformLocation(particleProgram, 'uLineColor'),
      uGlowColor: gl.getUniformLocation(particleProgram, 'uGlowColor'),
      uSparkle: gl.getUniformLocation(particleProgram, 'uSparkle'),
    };

    const dLoc = {
      uTex: gl.getUniformLocation(downProgram, 'uTex'),
      uTexel: gl.getUniformLocation(downProgram, 'uTexel'),
      uThreshold: gl.getUniformLocation(downProgram, 'uThreshold'),
    };

    const uLoc = {
      uTex: gl.getUniformLocation(upProgram, 'uTex'),
      uTexel: gl.getUniformLocation(upProgram, 'uTexel'),
      uWeight: gl.getUniformLocation(upProgram, 'uWeight'),
    };

    const cLoc = {
      uScene: gl.getUniformLocation(compProgram, 'uScene'),
      uBloom: gl.getUniformLocation(compProgram, 'uBloom'),
      uGlow: gl.getUniformLocation(compProgram, 'uGlow'),
      uIntro: gl.getUniformLocation(compProgram, 'uIntro'),
    };

    // FBO targets (scene + 5-level bloom mip pyramid).
    let sceneTarget = null;
    let bloomTargets = [];
    let viewWidth = 1;
    let viewHeight = 1;
    let currentDpr = 1;
    let useHalfFloat = canHalfFloat;

    const rebuildTargets = () => {
      disposeTarget(gl, sceneTarget);
      bloomTargets.forEach((t) => disposeTarget(gl, t));
      bloomTargets = [];

      sceneTarget = createTarget(gl, viewWidth, viewHeight, useHalfFloat);
      if (!sceneTarget && useHalfFloat) {
        useHalfFloat = false;
        sceneTarget = createTarget(gl, viewWidth, viewHeight, false);
      }

      let w = Math.max(2, Math.floor(viewWidth / 2));
      let h = Math.max(2, Math.floor(viewHeight / 2));
      for (let i = 0; i < BLOOM_LEVELS; i += 1) {
        const target = createTarget(gl, w, h, useHalfFloat);
        if (target) bloomTargets.push(target);
        w = Math.max(2, Math.floor(w / 2));
        h = Math.max(2, Math.floor(h / 2));
      }
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const cssW = Math.max(1, Math.round(rect.width || window.innerWidth));
      const cssH = Math.max(1, Math.round(rect.height || window.innerHeight));
      const maxDpr = clamp(propsRef.current.dpr || 1.5, 1, 1.5);
      currentDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const nextW = Math.max(2, Math.round(cssW * currentDpr));
      const nextH = Math.max(2, Math.round(cssH * currentDpr));
      if (nextW === viewWidth && nextH === viewHeight && sceneTarget) return;
      viewWidth = nextW;
      viewHeight = nextH;
      canvas.width = viewWidth;
      canvas.height = viewHeight;
      rebuildTargets();
    };

    // Motion, hover focus, and click pulse state.
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = reducedMotionQuery.matches;
    const mouseTarget = { x: 0, y: 0 };
    const mouseCurrent = { x: 0, y: 0 };
    let mouseActiveTarget = 0;
    let mouseActive = 0;
    let focusZCurrent = 0.2;
    let focusZTarget = 0.2;
    let simTime = 0;
    let introProgress = propsRef.current.intro && !reducedMotion ? 0 : 1;
    let hasTriggeredIntro = false;
    let lastNow = 0;
    let rafId = 0;
    let running = false;
    let inView = true;
    let disposed = false;
    let contextLost = false;
    const pulses = [];
    const pulseArray = new Float32Array(MAX_PULSES * 4);

    // Lightweight analytical lookup to find the ribbon closest to the pointer
    // for both hover DoF focus-pull and click-pulse targeting.
    const pickNearestRibbon = (ndcX, ndcY) => {
      const p = propsRef.current;
      const aspect = viewWidth / Math.max(1, viewHeight);
      const s = clamp((ndcX + 1) * 0.5, 0.02, 0.98);
      const xNorm = s * 2 - 1;
      const x = xNorm * Math.max(2.1, aspect * 1.28);
      const env = 0.76 + 0.24 * Math.cos(xNorm * 1.05);
      const rot = (p.rotation * Math.PI) / 180;
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);
      const camDist = 2.65 - p.perspective * 0.85;
      const targetY = ndcY;
      const scrollShift = scrollShiftStoreRef.current ? scrollShiftStoreRef.current.current || 0 : 0;
      const sShift = scrollShift * 4.2;

      let best = ribbonMeta[0];
      let bestDist = Infinity;
      let bestZ = 0.18;

      for (let i = 0; i < ribbonMeta.length; i += 1) {
        const m = ribbonMeta[i];
        const layerSign = m.layerId < 0.5 ? 1 : -1;
        const layerShift = m.layerId * 1.42;
        const waveA = Math.sin(x * (1.28 * m.freq) - simTime * (0.62 + 0.14 * p.flow) - sShift + m.phase + layerShift);
        const waveB = Math.cos(x * (2.15 * m.freq) + simTime * 0.34 - sShift * 0.72 - m.phase * 0.72 + layerShift * 0.5);
        const yWave = (waveA * 0.16 + waveB * 0.055) * p.waves * env;
        const zWave = (Math.cos(x * (1.12 * m.freq) - simTime * 0.48 - sShift * 0.88 + m.phase * 1.15) * 0.28 + waveB * 0.11) * p.waves;

        const bundleAngle = xNorm * p.twist * 2.15 + simTime * p.rollSpeed * layerSign - sShift * 0.95 + m.phase * 0.6 + layerShift;
        const spreadY = (m.yOff * 0.24 + (m.u - 0.5) * 0.28) * (0.72 + 0.34 * p.density);
        const spreadZ = m.zOff * 0.42 + (m.layerId - 0.5) * 0.18;
        const ry = spreadY * Math.cos(bundleAngle) - spreadZ * Math.sin(bundleAngle);
        const rz = spreadY * Math.sin(bundleAngle) + spreadZ * Math.cos(bundleAngle);

        const py = yWave + ry + Math.sin(simTime * 0.18 + m.layerId * Math.PI) * 0.032 + (m.layerId - 0.5) * 0.065;
        const pz = zWave + rz;
        const rotY = -x * sr + py * cr + 0.16;
        const persp = camDist / Math.max(0.65, camDist - pz);
        const screenY = rotY * persp;

        const dist = Math.abs(screenY - targetY);
        if (dist < bestDist) {
          bestDist = dist;
          best = m;
          bestZ = pz;
        }
      }
      return { ribbonId: best.id, s, z: clamp(bestZ, -0.7, 0.7) };
    };

    const renderFrame = (now) => {
      if (disposed || !running || contextLost) return;
      if (!lastNow) lastNow = now;
      const dt = clamp((now - lastNow) / 1000, 0.001, 0.05);
      lastNow = now;

      const p = propsRef.current;
      const speedMul = reducedMotion ? 0 : p.speed;
      simTime += dt * speedMul;

      if (p.intro && !reducedMotion && introProgress < 1) {
        introProgress = Math.min(1, introProgress + dt / INTRO_DURATION);
      } else if (!p.intro || reducedMotion) {
        introProgress = 1;
      }

      // Smooth pointer parallax + depth-of-field focus pull under cursor.
      const mEase = 1 - Math.exp(-dt * 5.2);
      mouseCurrent.x += (mouseTarget.x - mouseCurrent.x) * mEase;
      mouseCurrent.y += (mouseTarget.y - mouseCurrent.y) * mEase;
      mouseActive += (mouseActiveTarget - mouseActive) * (1 - Math.exp(-dt * 4.5));

      if (p.mouseInteraction && p.hoverEffect === 'focus' && mouseActive > 0.05) {
        const hit = pickNearestRibbon(mouseCurrent.x, mouseCurrent.y);
        focusZTarget = hit.z;
      } else {
        focusZTarget = 0.22;
      }
      focusZCurrent += (focusZTarget - focusZCurrent) * (1 - Math.exp(-dt * 4.2));

      // Update active travelling click pulses.
      for (let i = pulses.length - 1; i >= 0; i -= 1) {
        pulses[i].age += dt;
        if (pulses[i].age > PULSE_LIFE) pulses.splice(i, 1);
      }
      pulseArray.fill(0);
      for (let i = 0; i < Math.min(MAX_PULSES, pulses.length); i += 1) {
        const pl = pulses[i];
        const o = i * 4;
        pulseArray[o] = pl.s;
        pulseArray[o + 1] = pl.ribbonId;
        pulseArray[o + 2] = pl.age;
        pulseArray[o + 3] = pl.strength;
      }

      if (!sceneTarget || bloomTargets.length === 0) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const aspect = viewWidth / Math.max(1, viewHeight);
      const lineRgb = hexToRgb(p.lineColor);
      const glowRgb = hexToRgb(p.glowColor);
      const secRgb = hexToRgb(p.secondaryColor);
      const rotRad = (p.rotation * Math.PI) / 180;
      const gradMode = p.gradient === 'depth' ? 0 : 1;
      const styleMode = p.fiberStyle === 'dashes' ? 0 : 1;

      // 1. Render instanced fibers + floating sparkles into offscreen scene FBO.
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.fbo);
      gl.viewport(0, 0, sceneTarget.width, sceneTarget.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);

      gl.useProgram(fiberProgram);
      gl.uniform1f(fLoc.uTime, simTime);
      gl.uniform1f(fLoc.uAspect, aspect);
      gl.uniform1f(fLoc.uWaves, p.waves);
      gl.uniform1f(fLoc.uTwist, p.twist);
      gl.uniform1f(fLoc.uRotation, rotRad);
      gl.uniform1f(fLoc.uPerspective, p.perspective);
      const scrollShiftVal = scrollShiftStoreRef.current ? scrollShiftStoreRef.current.current || 0 : 0;
      const vortexExitVal = vortexExitStoreRef.current ? vortexExitStoreRef.current.current || 0 : 0;
      const contactVal = contactProgressStoreRef.current ? contactProgressStoreRef.current.current || 0 : 0;

      // Skip expensive bloom/fiber passes once the vortex has completely handed off to the dotted contact frame.
      if (contactVal > 0.78) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, viewWidth, viewHeight);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      gl.uniform1f(fLoc.uFlow, p.flow);
      gl.uniform1f(fLoc.uScrollShift, scrollShiftVal);
      gl.uniform1f(fLoc.uVortexExit, vortexExitVal);
      gl.uniform1f(fLoc.uContactProgress, contactVal);
      gl.uniform1f(fLoc.uRollSpeed, p.rollSpeed);
      gl.uniform1f(fLoc.uDensity, p.density);
      gl.uniform1f(fLoc.uDof, p.depthOfField);
      gl.uniform1f(fLoc.uFocusZ, focusZCurrent);
      gl.uniform1f(fLoc.uIntro, introProgress);
      gl.uniform1f(fLoc.uPulseSpeed, 0.72);
      gl.uniform2f(fLoc.uMouse, mouseCurrent.x, mouseCurrent.y);
      gl.uniform1f(fLoc.uMouseActive, p.mouseInteraction ? mouseActive : 0);
      gl.uniform4fv(fLoc.uPulses, pulseArray);
      gl.uniform1f(fLoc.uSparkle, p.sparkle);
      gl.uniform1f(fLoc.uGradientMode, gradMode);
      gl.uniform1f(fLoc.uFiberStyle, styleMode);
      gl.uniform3f(fLoc.uLineColor, lineRgb[0], lineRgb[1], lineRgb[2]);
      gl.uniform3f(fLoc.uGlowColor, glowRgb[0], glowRgb[1], glowRgb[2]);
      gl.uniform3f(fLoc.uSecondaryColor, secRgb[0], secRgb[1], secRgb[2]);

      gl.bindVertexArray(fiberVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, stripVertCount, instanceCount);

      if (particleCount > 0 && p.particles > 0.001) {
        gl.useProgram(particleProgram);
        gl.uniform1f(pLoc.uTime, simTime);
        gl.uniform1f(pLoc.uAspect, aspect);
        gl.uniform1f(pLoc.uWaves, p.waves);
        gl.uniform1f(pLoc.uRotation, rotRad);
        gl.uniform1f(pLoc.uPerspective, p.perspective);
        gl.uniform1f(pLoc.uRollSpeed, p.rollSpeed);
        gl.uniform1f(pLoc.uScrollShift, scrollShiftVal);
        gl.uniform1f(pLoc.uVortexExit, vortexExitVal);
        gl.uniform1f(pLoc.uContactProgress, contactVal);
        gl.uniform1f(pLoc.uDof, p.depthOfField);
        gl.uniform1f(pLoc.uFocusZ, focusZCurrent);
        gl.uniform1f(pLoc.uIntro, introProgress);
        gl.uniform1f(pLoc.uDpr, currentDpr);
        gl.uniform2f(pLoc.uMouse, mouseCurrent.x, mouseCurrent.y);
        gl.uniform1f(pLoc.uMouseActive, p.mouseInteraction ? mouseActive : 0);
        gl.uniform3f(pLoc.uLineColor, lineRgb[0], lineRgb[1], lineRgb[2]);
        gl.uniform3f(pLoc.uGlowColor, glowRgb[0], glowRgb[1], glowRgb[2]);
        gl.uniform1f(pLoc.uSparkle, p.sparkle);

        gl.bindVertexArray(particleVao);
        gl.drawArrays(gl.POINTS, 0, particleCount);
      }

      // 2. 5-level bloom downsample pyramid.
      gl.disable(gl.BLEND);
      gl.bindVertexArray(quadVao);
      gl.useProgram(downProgram);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(dLoc.uTex, 0);

      let srcTex = sceneTarget.tex;
      let srcW = sceneTarget.width;
      let srcH = sceneTarget.height;
      for (let i = 0; i < bloomTargets.length; i += 1) {
        const dst = bloomTargets[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.width, dst.height);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform2f(dLoc.uTexel, 1 / srcW, 1 / srcH);
        gl.uniform1f(dLoc.uThreshold, i === 0 ? 0.14 : 0.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        srcTex = dst.tex;
        srcW = dst.width;
        srcH = dst.height;
      }

      // 3. 5-level bloom additive tent upsample pyramid.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(upProgram);
      gl.uniform1i(uLoc.uTex, 0);
      for (let i = bloomTargets.length - 1; i > 0; i -= 1) {
        const src = bloomTargets[i];
        const dst = bloomTargets[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.width, dst.height);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform2f(uLoc.uTexel, 1 / src.width, 1 / src.height);
        gl.uniform1f(uLoc.uWeight, 0.72);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      // 4. Composite monochrome ribbons + 5-level bloom transparently onto the canvas.
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, viewWidth, viewHeight);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(compProgram);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTarget.tex);
      gl.uniform1i(cLoc.uScene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bloomTargets[0].tex);
      gl.uniform1i(cLoc.uBloom, 1);
      gl.uniform1f(cLoc.uGlow, p.glow);
      gl.uniform1f(cLoc.uIntro, introProgress);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindVertexArray(null);
      rafId = requestAnimationFrame(renderFrame);
    };

    const syncRun = () => {
      const shouldRun =
        !disposed && !contextLost && !document.hidden && inView && Boolean(activeRef.current);
      if (shouldRun && !running) {
        if (!hasTriggeredIntro) {
          hasTriggeredIntro = true;
          introProgress = propsRef.current.intro && !reducedMotion ? 0 : 1;
        }
        running = true;
        lastNow = 0;
        rafId = requestAnimationFrame(renderFrame);
      } else if (!shouldRun && running) {
        running = false;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      }
    };

    stateControlRef.current.syncRun = syncRun;

    const getPointerNdc = (e) => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, rect.width || window.innerWidth);
      const h = Math.max(1, rect.height || window.innerHeight);
      return {
        x: clamp(((e.clientX - rect.left) / w) * 2 - 1, -1, 1),
        y: clamp(-(((e.clientY - rect.top) / h) * 2 - 1), -1, 1),
      };
    };

    const handlePointerMove = (e) => {
      if (!propsRef.current.mouseInteraction || e.pointerType === 'touch') return;
      const ndc = getPointerNdc(e);
      mouseTarget.x = ndc.x;
      mouseTarget.y = ndc.y;
      mouseActiveTarget = 1;
    };

    const handlePointerLeave = () => {
      mouseActiveTarget = 0;
    };

    const handlePointerDown = (e) => {
      if (!running || !propsRef.current.pulseOnClick || reducedMotion) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const ndc = getPointerNdc(e);
      mouseTarget.x = ndc.x;
      mouseTarget.y = ndc.y;
      mouseActiveTarget = 1;
      const hit = pickNearestRibbon(ndc.x, ndc.y);
      pulses.push({ s: hit.s, ribbonId: hit.ribbonId, age: 0, strength: 1.0 });
      if (pulses.length > MAX_PULSES) pulses.shift();
    };

    const handleVisibility = () => {
      syncRun();
    };

    const handleMotionChange = (e) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        introProgress = 1;
        pulses.length = 0;
      }
    };

    const handleContextLost = (e) => {
      e.preventDefault();
      contextLost = true;
      syncRun();
    };

    const handleContextRestored = () => {
      contextLost = false;
      rebuildTargets();
      syncRun();
    };

    resize();
    let resizeTimer = 0;
    const onResize = () => {
      if (resizeTimer) return;
      resizeTimer = window.setTimeout(() => {
        resizeTimer = 0;
        if (!disposed) resize();
      }, 120);
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    resizeObserver?.observe(container);

    const observeTarget = observeRef?.current || container;
    let intersectionObserver = null;
    if (typeof IntersectionObserver !== 'undefined' && observeTarget) {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          inView = Boolean(entry?.isIntersecting);
          syncRun();
        },
        { rootMargin: '25% 0px', threshold: 0.01 },
      );
      intersectionObserver.observe(observeTarget);
    }

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', handlePointerLeave);
    document.addEventListener('visibilitychange', handleVisibility);
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);
    if (reducedMotionQuery.addEventListener) {
      reducedMotionQuery.addEventListener('change', handleMotionChange);
    }

    syncRun();

    return () => {
      disposed = true;
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave);
      document.removeEventListener('visibilitychange', handleVisibility);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      if (reducedMotionQuery.removeEventListener) {
        reducedMotionQuery.removeEventListener('change', handleMotionChange);
      }

      disposeTarget(gl, sceneTarget);
      bloomTargets.forEach((t) => disposeTarget(gl, t));
      gl.deleteBuffer(stripVbo);
      gl.deleteBuffer(seedAVbo);
      gl.deleteBuffer(seedBVbo);
      gl.deleteBuffer(seedCVbo);
      gl.deleteBuffer(particleVbo);
      gl.deleteBuffer(quadVbo);
      gl.deleteVertexArray(fiberVao);
      gl.deleteVertexArray(particleVao);
      gl.deleteVertexArray(quadVao);
      gl.deleteProgram(fiberProgram);
      gl.deleteProgram(particleProgram);
      gl.deleteProgram(downProgram);
      gl.deleteProgram(upProgram);
      gl.deleteProgram(compProgram);
    };
  }, [observeRef]);

  return (
    <div ref={containerRef} className={`ghost-fibers ${className}`.trim()} aria-hidden="true">
      <canvas ref={canvasRef} className="ghost-fibers__canvas" />
    </div>
  );
}
