const MAX_DPR = 1.5;

const DOTS_VERT = `#version 300 es
precision highp float;

// x: t along perimeter (0..1), y: outward stipple distance norm (0..1), z: seedA (0..1), w: seedB (0..1)
layout(location = 0) in vec4 aDot;
// x: region (0=top, 1=right, 2=bottom, 3=left, 4=TR, 5=BR, 6=BL, 7=TL), y: signed jitter (-1..1), z: sizeSeed (0..1), w: armId (0/1)
layout(location = 1) in vec4 aMeta;

uniform float uTime;
uniform float uContact;        // 0..1 normalized contact morph progress
uniform vec2 uView;            // CSS width, height
uniform vec2 uBoxHalf;         // Exact half-width, half-height of sharp 90° inner rectangular hole (CSS px)
uniform float uBandWidth;      // Thick stippled spray-paint band width (CSS px, ~30..46px)
uniform float uDpr;
uniform vec2 uMouse;           // CSS px
uniform float uMouseActive;    // 0..1

out float vAlpha;
out float vBright;
out float vGlow;

void main() {
  float cp = clamp(uContact, 0.0, 1.0);
  if (cp <= 0.12) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    vBright = 0.0;
    vGlow = 0.0;
    return;
  }

  float t = aDot.x;
  float outNorm = aDot.y;
  float seedA = aDot.z;
  float seedB = aDot.w;
  float region = aMeta.x;
  float jit = aMeta.y;
  float sizeSeed = aMeta.z;
  float armId = aMeta.w;
  float armSign = armId < 0.5 ? 1.0 : -1.0;

  // -------------------- TARGET: SHARP 90° INNER HOLE + LUSH THICK STIPPLED BAND --------------------
  // Zero particles inside |x| < bx && |y| < by. Dense spray-paint grain with organic outer mist.
  float bx = uBoxHalf.x;
  float by = uBoxHalf.y;
  float edgeNoise = 0.78
    + 0.20 * sin(t * 25.1327 + region * 2.3 + seedA * 1.4)
    + 0.14 * cos(t * 59.6902 + region * 4.1 + seedB * 1.2)
    + 0.08 * sin(t * 113.097 + seedA * 6.2831);
  // Subtle extra fullness near the corners & bright vertical sides like powdery spray-paint grain.
  float sideBoost = (region > 0.5 && region < 1.5 || region > 2.5 && region < 3.5) ? 1.18 : 1.0;
  float cornerProx = smoothstep(0.32, 0.0, min(t, 1.0 - t));
  float localBand = uBandWidth * (edgeNoise + cornerProx * 0.10) * mix(1.0, 1.04, sideBoost - 1.0);
  // Keep inner 65% densely packed and crisp, then feather organically outward.
  float bandDist = pow(outNorm, 1.68) * localBand;
  vec2 framePx;
  vec2 outDir;

  if (region < 0.5) {
    // Top edge — strictly at y <= -by
    framePx = vec2((t * 2.0 - 1.0) * bx + jit * (bandDist * 0.22), -by - bandDist);
    outDir = vec2(0.0, -1.0);
  } else if (region < 1.5) {
    // Right edge — strictly at x >= +bx
    framePx = vec2(bx + bandDist, (t * 2.0 - 1.0) * by + jit * (bandDist * 0.22));
    outDir = vec2(1.0, 0.0);
  } else if (region < 2.5) {
    // Bottom edge — strictly at y >= +by
    framePx = vec2((t * 2.0 - 1.0) * bx + jit * (bandDist * 0.22), by + bandDist);
    outDir = vec2(0.0, 1.0);
  } else if (region < 3.5) {
    // Left edge — strictly at x <= -bx
    framePx = vec2(-bx - bandDist, (t * 2.0 - 1.0) * by + jit * (bandDist * 0.22));
    outDir = vec2(-1.0, 0.0);
  } else {
    // Seamless 90° outer-corner quadrants filling the thick border richly with zero corner notches.
    float cIdx = region - 4.0;
    vec2 cornerSign = vec2(
      (cIdx < 1.5) ? 1.0 : -1.0,
      (cIdx < 0.5 || cIdx > 2.5) ? -1.0 : 1.0
    );
    float cBand = uBandWidth * (0.86 + 0.18 * sin(cIdx * 2.7 + seedA * 9.0 + seedB * 5.0));
    float ox = pow(seedA, 1.62) * cBand;
    float oy = pow(seedB, 1.62) * cBand;
    outNorm = clamp(length(vec2(ox, oy)) / max(1.0, cBand * 1.12), 0.0, 1.0);
    framePx = cornerSign * vec2(bx + ox, by + oy);
    outDir = normalize(cornerSign * vec2(ox + 0.01, oy + 0.01));
  }

  // -------------------- 4-PHASE GPU "WHOOSH" MORPH (0.00 -> 1.00) --------------------
  // Match exact vortex spin & geometry so particles physically travel out of the vortex into the box.
  float minDim = min(uView.x, uView.y);
  float sParam = clamp(t * 0.85 + seedA * 0.15, 0.02, 1.0);

  // Phase A (0.00 -> 0.18): Centered spinning 2-arm galaxy vortex.
  float armBase = armId < 0.5 ? 0.63 : 3.7715926;
  float spiralTwist = (1.0 - pow(sParam, 0.62)) * 8.2;
  float vSpin = -uTime * 0.92;
  float vAng = armBase + spiralTwist + vSpin + (seedA - 0.5) * 0.65;
  float vRadius = minDim * mix(0.03, 0.46, pow(sParam, 0.88)) + (seedB - 0.5) * minDim * 0.06;
  vec2 pVortex = vec2(cos(vAng) * vRadius * (1.0 + 0.14 * smoothstep(0.45, 1.0, sParam)), sin(vAng) * vRadius);

  // Phase B (0.18 -> 0.42): Swirling Compression (double-lobe pinch directly in the center).
  float pAng = vAng + 1.15 * armSign;
  float lobeWave = 0.55 + 0.48 * abs(cos(pAng));
  vec2 pPinch = vec2(
    cos(pAng) * minDim * 0.30 * (0.65 + 0.45 * lobeWave) + armSign * minDim * 0.07,
    sin(pAng) * minDim * 0.16 * (0.55 + 0.65 * abs(sin(pAng * 2.0)))
  );
  pPinch += vec2(cos(seedB * 6.283), sin(seedA * 6.283)) * (outNorm * 26.0);

  // Phase C (0.42 -> 0.68): Wide luminous horizontal Figure-8 "Whoosh" Ribbon (∞) wrapping behind the text.
  float infPhase = t * 6.2831853 + seedA * 0.95 + armId * 3.1415926 + uTime * 0.48 * armSign;
  float infW = clamp(uView.x * 0.45, 220.0, 660.0);
  float infH = clamp(uView.y * 0.25, 115.0, 240.0);
  float denom = 1.0 + sin(infPhase) * sin(infPhase);
  vec2 fig8Core = vec2(
    (infW * cos(infPhase)) / denom,
    (infH * sin(infPhase) * cos(infPhase) * 1.48) / denom
  );
  // Subtle 3D whoosh velocity arc & ribbon thickness along perpendicular spread.
  float arcZ = sin(infPhase * 2.0 - uTime * 0.7) * 0.45;
  float ribbonSpread = (outNorm - 0.35) * 48.0 + jit * 16.0;
  vec2 figTangent = normalize(vec2(-sin(infPhase) * 1.1, cos(infPhase * 2.0) + 0.001));
  vec2 figNormal = vec2(-figTangent.y, figTangent.x);
  vec2 pFig8 = fig8Core + figNormal * ribbonSpread + vec2(0.0, sin(infPhase * 3.0 + seedB * 6.283) * 9.0);
  float zPersp = 1.0 + arcZ * 0.18;
  pFig8 *= zPersp;

  // Continuous 4-phase blend (strictly bidirectional!).
  float mToPinch = smoothstep(0.16, 0.42, cp);
  float mToFig8  = smoothstep(0.38, 0.64, cp);
  float mToFrame = smoothstep(0.64, 0.94, cp);

  vec2 posPx = mix(pVortex, pPinch, mToPinch);
  posPx = mix(posPx, pFig8, mToFig8);
  posPx = mix(posPx, framePx, mToFrame);

  // Subtle velocity swirl arc during the fast whoosh into the frame.
  float whooshBurst = sin(mToFrame * 3.1415926) * (1.0 - mToFrame * 0.5);
  float swirlAng = whooshBurst * 0.22 * (seedB - 0.5);
  float csw = cos(swirlAng);
  float ssw = sin(swirlAng);
  posPx = mat2(csw, -ssw, ssw, csw) * posPx;

  // Gentle alive shimmer/twinkle at rest (strictly zero cursor displacement!).
  float breath = sin(uTime * (0.9 + seedB * 1.4) + seedA * 6.2831853 + t * 5.0);

  vec2 screenPx = posPx + uView * 0.5;
  vec2 ndc = vec2(
    (screenPx.x / max(1.0, uView.x)) * 2.0 - 1.0,
    -((screenPx.y / max(1.0, uView.y)) * 2.0 - 1.0)
  );
  gl_Position = vec4(ndc, 0.0, 1.0);

  // GLOW-ONLY hover interaction: zero scattering, zero repulsion, pure-white brightness lift only.
  float distToMouse = length(screenPx - uMouse);
  float hoverRadius = clamp(minDim * 0.18, 120.0, 195.0);
  float hoverGlow = exp(-(distToMouse * distToMouse) / (hoverRadius * hoverRadius)) * uMouseActive * mToFrame;

  // High-contrast crystalline stipple falloff: gleaming crisp inner edge + thick rich band + soft outer mist.
  float appear = smoothstep(0.12, 0.34, cp);
  float innerCrisp = 1.0 + 0.85 * exp(-outNorm * 6.2);
  float radialFade = mix(1.0, 0.14, pow(smoothstep(0.0, 1.0, outNorm), 1.35));
  float twinkle = 0.76 + 0.24 * (0.5 + 0.5 * breath);
  float whooshGlow = 1.0 + 0.42 * sin(mToFig8 * 3.1415926) * (1.0 - mToFrame);

  // Crisp pinprick grains mixed with delicate silver micro-motes so density stays sparkling and razor-sharp.
  float isSparkle = step(0.84, sizeSeed);
  float ptSize = mix(1.05, 2.25, sizeSeed * sizeSeed) * mix(1.12, 0.78, outNorm);
  ptSize += isSparkle * 0.55;
  ptSize *= mix(1.12, 1.0, mToFrame);
  gl_PointSize = clamp(ptSize * uDpr, 1.0, 5.4);

  // Slight luminous edge lift on vertical left & right bars and corners for a bold gallery frame look.
  float edgeEnergy = (region > 0.5 && region < 1.5 || region > 2.5 && region < 3.5) ? 1.24 : (region >= 3.5 ? 1.15 : 1.0);
  float frameAlpha = clamp(radialFade * innerCrisp * twinkle * (0.40 + 0.60 * sizeSeed) * edgeEnergy * 0.88, 0.0, 1.0);
  float morphAlpha = clamp((0.22 + 0.52 * sizeSeed) * twinkle * whooshGlow * 0.52, 0.0, 1.0);
  vAlpha = appear * mix(morphAlpha, frameAlpha, mToFrame);

  float frameBright = clamp(mix(1.0, 0.50, outNorm * 0.82) * (0.78 + 0.22 * seedB + isSparkle * 0.20) * edgeEnergy, 0.0, 1.0);
  vBright = mix(0.88, frameBright, mToFrame);
  vGlow = hoverGlow;
}
`;

const DOTS_FRAG = `#version 300 es
precision highp float;

in float vAlpha;
in float vBright;
in float vGlow;

out vec4 fragColor;

void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  if (r > 1.0) discard;

  // High-resolution crisp pinprick stipple grain with clean anti-aliasing.
  float disc = smoothstep(1.0, 0.24, r);
  float core = exp(-r * r * 4.6);
  float shape = mix(disc, core, 0.42);

  // Strictly monochrome white/silver brightening smoothly toward luminous pure white on hover glow.
  float litLum = mix(vBright, 1.0, clamp(vGlow * 0.94, 0.0, 1.0));
  float alpha = clamp(vAlpha * shape * (1.0 + vGlow * 1.6), 0.0, 1.0);
  fragColor = vec4(vec3(litLum) * alpha, alpha);
}
`;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.error('ContactFrameDots shader error:', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export interface ContactFrameController {
  resize(width: number, height: number, dpr: number): void;
  render(
    contactProgress: number,
    time: number,
    mouseX: number,
    mouseY: number,
    mouseActive: number,
  ): void;
  dispose(): void;
}

/**
 * GPU-only WebGL2 particle controller for the Vortex -> Double-Lobe Pinch -> Figure-8 Whoosh ->
 * Thick Stippled Rectangular Box (sharp 90° inner cutout + spray-paint outward border band).
 */
export function createContactFrameDots(canvas: HTMLCanvasElement): ContactFrameController {
  let gl: WebGL2RenderingContext | null = null;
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

  if (!gl) {
    return {
      resize: () => {},
      render: () => {},
      dispose: () => {},
    };
  }

  const vs = compile(gl, gl.VERTEX_SHADER, DOTS_VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, DOTS_FRAG);
  const program = vs && fs ? gl.createProgram() : null;
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    return {
      resize: () => {},
      render: () => {},
      dispose: () => {},
    };
  }

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('ContactFrameDots link error:', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return {
      resize: () => {},
      render: () => {},
      dispose: () => {},
    };
  }

  // Ultra-dense micro-dot stipple pool for a bold, lush powdery spray-paint band with crisp 90° corners.
  const isNarrow = window.innerWidth < 680;
  const dotCount = isNarrow ? 24000 : 48000;
  const dotData = new Float32Array(dotCount * 4);
  const metaData = new Float32Array(dotCount * 4);

  // Region weights match ~2.75:1 landscape frame with extra richness on vertical sides & outer corners.
  // Top (0): 29%, Bottom (2): 29%, Right (1): 14.5%, Left (3): 14.5%, 4 Corners (4..7): 3.25% each (13% total).
  for (let i = 0; i < dotCount; i += 1) {
    const o = i * 4;
    const n = i * 17 + 11;
    const rPick = seeded(n);
    let region = 0;
    if (rPick < 0.29) region = 0;
    else if (rPick < 0.58) region = 2;
    else if (rPick < 0.725) region = 1;
    else if (rPick < 0.87) region = 3;
    else if (rPick < 0.9025) region = 4;
    else if (rPick < 0.935) region = 5;
    else if (rPick < 0.9675) region = 6;
    else region = 7;

    dotData[o] = seeded(n + 1);               // t along side
    dotData[o + 1] = seeded(n + 2);           // outNorm (0 = razor-sharp inner edge, 1 = outer mist)
    dotData[o + 2] = seeded(n + 3);           // seedA
    dotData[o + 3] = seeded(n + 4);           // seedB

    metaData[o] = region;
    metaData[o + 1] = seeded(n + 5) * 2 - 1;  // signed jitter
    metaData[o + 2] = seeded(n + 6);          // sizeSeed
    metaData[o + 3] = i & 1;                  // armId (0/1 for symmetric 2-lobe/figure-8 swirl)
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const dotVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, dotVbo);
  gl.bufferData(gl.ARRAY_BUFFER, dotData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

  const metaVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, metaVbo);
  gl.bufferData(gl.ARRAY_BUFFER, metaData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);

  gl.bindVertexArray(null);

  const loc = {
    uTime: gl.getUniformLocation(program, 'uTime'),
    uContact: gl.getUniformLocation(program, 'uContact'),
    uView: gl.getUniformLocation(program, 'uView'),
    uBoxHalf: gl.getUniformLocation(program, 'uBoxHalf'),
    uBandWidth: gl.getUniformLocation(program, 'uBandWidth'),
    uDpr: gl.getUniformLocation(program, 'uDpr'),
    uMouse: gl.getUniformLocation(program, 'uMouse'),
    uMouseActive: gl.getUniformLocation(program, 'uMouseActive'),
  };

  let cssWidth = 1;
  let cssHeight = 1;
  let currentDpr = 1;
  let boxHalfW = 300;
  let boxHalfH = 100;
  let bandWidth = 42;
  let cleared = true;

  return {
    resize(width: number, height: number, dpr: number): void {
      if (!gl) return;
      cssWidth = Math.max(1, width);
      cssHeight = Math.max(1, height);
      currentDpr = Math.min(dpr || 1, MAX_DPR);
      canvas.width = Math.max(2, Math.round(cssWidth * currentDpr));
      canvas.height = Math.max(2, Math.round(cssHeight * currentDpr));

      // Bold ~2.75:1 landscape rectangle with wide room for the thick lush stippled border band.
      const band = cssWidth < 680 ? 34 : clamp(cssWidth * 0.044, 48, 68);
      const maxBoxW = cssWidth - band * 2 - 28;
      const boxW = Math.min(Math.max(270, maxBoxW), clamp(cssWidth * 0.62, 360, 920));
      const boxH = clamp(boxW / 2.75, 190, Math.min(330, Math.max(190, cssHeight * 0.37)));

      boxHalfW = boxW * 0.5;
      boxHalfH = boxH * 0.5;
      bandWidth = band;
      cleared = false;
    },

    render(
      contactProgress: number,
      time: number,
      mouseX: number,
      mouseY: number,
      mouseActive: number,
    ): void {
      if (!gl) return;

      if (contactProgress <= 0.12) {
        if (!cleared) {
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          cleared = true;
        }
        return;
      }

      cleared = false;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(program);
      gl.uniform1f(loc.uTime, time);
      gl.uniform1f(loc.uContact, contactProgress);
      gl.uniform2f(loc.uView, cssWidth, cssHeight);
      gl.uniform2f(loc.uBoxHalf, boxHalfW, boxHalfH);
      gl.uniform1f(loc.uBandWidth, bandWidth);
      gl.uniform1f(loc.uDpr, currentDpr);
      gl.uniform2f(loc.uMouse, mouseX, mouseY);
      gl.uniform1f(loc.uMouseActive, mouseActive);

      gl.bindVertexArray(vao);
      gl.drawArrays(gl.POINTS, 0, dotCount);
      gl.bindVertexArray(null);
    },

    dispose(): void {
      if (!gl) return;
      gl.deleteBuffer(dotVbo);
      gl.deleteBuffer(metaVbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
}
