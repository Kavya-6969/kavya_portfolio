import * as THREE from 'three';
import portraitUrl from './assets/portrait.jpg?url';
import maskUrl from './assets/portrait-mask.png?url';

/* -------------------------------------------------------------------------- */
/*  Portrait source                                                           */
/*  The cleaned reference portrait (2688x1512 design space) supplies both the */
/*  silhouette matte and a luminance map. Particle POSITIONS come from one    */
/*  uniform jittered hex grid over the silhouette, so the dot spacing is      */
/*  identical on hair, face, neck and shoulders. Brightness never adds or     */
/*  removes a dot: it only sets the dot size and opacity.                     */
/* -------------------------------------------------------------------------- */

const SOURCE = {
  width: 2688,
  height: 1512,
  worldPerPixel: 0.0025,
  centerX: 1342,
  centerY: 840, // face centre: sits at the exact vertical middle of the hero
};

/* Portrait framing in local world units (from the 2688x1512 design space).
   The bust is cropped to its real silhouette: hair top at design y 156 and
   the curved shoulder rim at design y 1362 (a floating bust, as in the source). */
const FRAME = {
  faceY: 0, // face centre is the world origin
  hairWidth: (1662 - 1023) * SOURCE.worldPerPixel, // full hair span: 1.60
  top: (SOURCE.centerY - 156) * SOURCE.worldPerPixel, // hair top: 1.71
  bottom: (1362 - SOURCE.centerY) * SOURCE.worldPerPixel, // shoulder rim: 1.305
};
const PORTRAIT_HEIGHT = FRAME.top + FRAME.bottom;

const RIPPLE_LIFE = 1.45;
// Retina screens render at most at 1.5x: tiny dots gain nothing from 2x/3x.
const MAX_DPR = 1.5;
const COMET_TRAIL = 24;

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                             */
/* -------------------------------------------------------------------------- */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${src}`));
    image.src = src;
  });
}

/* Fast separable box blur on a luminance field. */
function boxBlur(source, width, height, radius) {
  const windowSize = radius * 2 + 1;
  const temp = new Float32Array(width * height);
  const output = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      sum += source[row + clamp(k, 0, width - 1)];
    }
    for (let x = 0; x < width; x += 1) {
      temp[row + x] = sum / windowSize;
      sum += source[row + clamp(x + radius + 1, 0, width - 1)];
      sum -= source[row + clamp(x - radius, 0, width - 1)];
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      sum += temp[clamp(k, 0, height - 1) * width + x];
    }
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = sum / windowSize;
      sum += temp[clamp(y + radius + 1, 0, height - 1) * width + x];
      sum -= temp[clamp(y - radius, 0, height - 1) * width + x];
    }
  }

  return output;
}

/* Separable local-maximum filter: lets the bright dots of the reference stand
   in for their own tone, so gaps between dots do not read as shadow. */
function dilateMax(source, width, height, radius) {
  const temp = new Float32Array(width * height);
  const output = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      let m = 0;
      for (let xx = x0; xx <= x1; xx += 1) {
        const v = source[row + xx];
        if (v > m) m = v;
      }
      temp[row + x] = m;
    }
  }

  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      let m = 0;
      for (let yy = y0; yy <= y1; yy += 1) {
        const v = temp[yy * width + x];
        if (v > m) m = v;
      }
      output[y * width + x] = m;
    }
  }

  return output;
}

/* -------------------------------------------------------------------------- */
/*  Quality tiers: 22k-28k pinpoints on desktop, 10k-14k on phones.           */
/* -------------------------------------------------------------------------- */

function pickQuality() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const shortest = Math.min(width, height);
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const lowPower = (navigator.hardwareConcurrency || 8) <= 4 && coarse;

  if (coarse || width < 700) {
    if (width < 370 || lowPower) return 10000;
    if (width < 520) return 12000;
    return 14000;
  }
  if (shortest < 560) return 22000;
  if (width >= 1280) return 28000;
  return 26000;
}

/* -------------------------------------------------------------------------- */
/*  Uniform jittered hex grid                                                 */
/*  Every dot sits on the same triangular lattice with a small random jitter, */
/*  so spacing stays identical everywhere on the silhouette.                 */
/* -------------------------------------------------------------------------- */

function hexGrid(matte, width, height, count, rng) {
  let area = 0;
  for (let i = 0; i < width * height; i += 1) area += matte[i];
  if (!area) return { count: 0, px: new Float32Array(0), py: new Float32Array(0) };

  // Lattice cell area is spacing^2 * sqrt(3)/2; pick the spacing that yields
  // `count` dots inside the silhouette.
  const spacing = Math.sqrt(area / (count * (Math.sqrt(3) / 2)));
  const rowStep = spacing * (Math.sqrt(3) / 2);
  const jitterX = 0.26 * spacing;
  const jitterY = 0.26 * rowStep;
  const capacity = Math.ceil(count * 1.15) + 256;
  const px = new Float32Array(capacity);
  const py = new Float32Array(capacity);
  let n = 0;
  let row = 0;
  for (let gy = rowStep * 0.5; gy < height && n < capacity; gy += rowStep, row += 1) {
    const offset = row & 1 ? spacing * 0.5 : 0;
    for (let gx = offset; gx < width && n < capacity; gx += spacing) {
      const x = gx + (rng() - 0.5) * 2 * jitterX;
      const y = gy + (rng() - 0.5) * 2 * jitterY;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      if (!matte[(y | 0) * width + (x | 0)]) continue;
      px[n] = x;
      py[n] = y;
      n += 1;
    }
  }
  return { count: n, px, py };
}

/* -------------------------------------------------------------------------- */
/*  Offscreen sampler: cleaned portrait + matte -> crisp point data           */
/* -------------------------------------------------------------------------- */

/* Fallback matte: an approximate head-and-shoulders silhouette. */
function createFallbackMatte(photo, width, height) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#fff';

  ctx.beginPath();
  ctx.ellipse(width * 0.499, height * 0.38, width * 0.165, height * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(width * 0.499, height * 0.72, width * 0.062, height * 0.13, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(width * 0.22, height);
  ctx.quadraticCurveTo(width * 0.3, height * 0.76, width * 0.42, height * 0.72);
  ctx.lineTo(width * 0.58, height * 0.72);
  ctx.quadraticCurveTo(width * 0.7, height * 0.76, width * 0.78, height);
  ctx.closePath();
  ctx.fill();

  return ctx.getImageData(0, 0, width, height).data;
}

function buildPortraitData(photo, maskImage, requestedPoints, seed = 11) {
  const width = photo.naturalWidth || SOURCE.width;
  const height = photo.naturalHeight || SOURCE.height;
  const total = width * height;
  const k = width / SOURCE.width; // image px per design px
  const invK = 1 / k;

  const photoCanvas = makeCanvas(width, height);
  const photoCtx = photoCanvas.getContext('2d', { willReadFrequently: true });
  photoCtx.drawImage(photo, 0, 0, width, height);
  const pixels = photoCtx.getImageData(0, 0, width, height).data;

  let matte;
  if (maskImage) {
    const maskCanvas = makeCanvas(width, height);
    const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
    maskCtx.drawImage(maskImage, 0, 0, width, height);
    matte = maskCtx.getImageData(0, 0, width, height).data;
  } else {
    matte = createFallbackMatte(photo, width, height);
  }

  const gray = new Float32Array(total);
  for (let i = 0, j = 0; i < total; i += 1, j += 4) {
    gray[i] = (0.2126 * pixels[j] + 0.7152 * pixels[j + 1] + 0.0722 * pixels[j + 2]) / 255;
  }

  /* Luminance maps. Each pixel is dilated first so the bright dots of the
     source stand in for their own tone, then averaged only over pixels inside
     the matte. `d` is a medium-smooth brightness map for face and body (soft
     eye, brow, nose and lip shading, no grain). `f` keeps the fine curl loops
     of the hair crisp. */
  const cov = new Float32Array(total);
  for (let i = 0; i < total; i += 1) cov[i] = matte[(i << 2)] > 127 ? 1 : 0;
  const norm = (value, radius) => {
    const covBlur = boxBlur(cov, width, height, radius);
    return value.map((v, i) => v / Math.max(covBlur[i], 0.03));
  };
  const mulCov = (src) => src.map((v, i) => v * cov[i]);
  const blurIn = (src, radius) => norm(boxBlur(mulCov(src), width, height, radius), radius);

  const d = blurIn(dilateMax(gray, width, height, Math.round(4.5 * k)), Math.max(1, Math.round(8 * k)));
  const dWide = blurIn(d, Math.max(2, Math.round(13 * k)));
  const f = blurIn(
    dilateMax(gray, width, height, Math.max(1, Math.round(2.5 * k))),
    Math.max(1, Math.round(2.5 * k)),
  );
  const fWide = blurIn(f, Math.max(2, Math.round(20 * k)));

  const rng = mulberry32(seed);
  const sampled = hexGrid(cov, width, height, requestedPoints, rng);
  const maxPoints = sampled.count;
  if (!maxPoints) throw new Error('The portrait matte is empty.');

  const positions = new Float32Array(maxPoints * 3);
  const starts = new Float32Array(maxPoints * 3);
  const globe = new Float32Array(maxPoints * 3);
  const scatter = new Float32Array(maxPoints * 3);
  const tones = new Float32Array(maxPoints);
  const sizes = new Float32Array(maxPoints);
  const alphas = new Float32Array(maxPoints);
  const phases = new Float32Array(maxPoints);
  const swirls = new Float32Array(maxPoints);
  const delays = new Float32Array(maxPoints);
  const durations = new Float32Array(maxPoints);
  const arcs = new Float32Array(maxPoints);
  const morphDelays = new Float32Array(maxPoints);

  // Dotted globe grid: latitude rows with evenly spaced dots along each ring.
  const rows = Math.max(24, Math.round(Math.sqrt(maxPoints) * 0.62));
  const cols = Math.max(12, Math.floor(maxPoints / rows));
  const gridCount = rows * cols;

  let entranceEnd = 0;

  for (let kk = 0; kk < maxPoints; kk += 1) {
    const ex = sampled.px[kk];
    const ey = sampled.py[kk];
    const base = kk * 3;

    // Design-space coordinates of the particle.
    const X = ex * invK;
    const Y = ey * invK;
    const idx = clamp(Math.round(ey), 0, height - 1) * width + clamp(Math.round(ex), 0, width - 1);
    const matteValue = matte[(idx << 2)] / 255;
    const dl = d[idx]; // medium-smooth brightness
    const dwv = dWide[idx];
    const fl = f[idx]; // fine brightness: curl loops of the hair
    const fwv = fWide[idx];

    /* Soft region weights in design space. They never cut the cloud: they
       only blend how strongly local detail shapes the dot tone, so the face
       and the hairline meet in a smooth gradient with no hard band. */
    const fx = (X - 1340) / 243;
    const fy = (Y - 780) / 270;
    const faceD = Math.abs(fx) ** 3 + Math.abs(fy) ** 3;
    const faceW = (1 - smoothstep(0.86, 1.22, faceD)) * (1 - smoothstep(1010, 1075, Y));
    const below = smoothstep(1020, 1080, Y);
    const neckEdge = Math.abs(X - 1345) - Math.max(0, Y - 1080) * 3.0;
    const neckCore = below * (1 - smoothstep(170, 220, neckEdge));
    const hairW = (1 - faceW) * (1 - below);
    const shirtW = (1 - faceW) * below * (1 - neckCore);
    const neckW = (1 - faceW) * below * neckCore;

    /* Face and body: each uses its own luminance window, blended softly by
       the region weights. The face window is narrow so brows, eyes, nose and
       lips read clearly; the hairline fades through the soft weight, never a
       hard cut. Detail contrast comes from (d - dWide). */
    const det = dl - dwv;
    const tFace =
      Math.pow(clamp((dl - 0.54) / 0.34, 0, 1), 0.8) + 1.05 * det + 0.05;
    const tNeck =
      Math.pow(clamp((dl - 0.32) / 0.4, 0, 1), 0.8) + 0.75 * det + 0.03;
    const tShirt =
      Math.pow(clamp((dl - 0.34) / 0.52, 0, 1), 0.82) + 0.75 * det + 0.02;
    const toneSkin = faceW * tFace + neckW * tNeck + shirtW * tShirt;

    // Hair: high-contrast ringlets from the fine field.
    const uH = fl + 1.15 * (fl - fwv);
    const toneHair = Math.pow(clamp((uH - 0.37) / 0.34, 0, 1), 1.05) + 0.03;

    // Brightness sets ONLY dot tone (hence colour), size and opacity.
    const tone = clamp(toneSkin * (1 - hairW) + toneHair * hairW, 0.24, 1);
    const aSkin = 0.58 + 0.42 * tone;
    const aHair = 0.45 + 0.55 * tone;
    let alpha = clamp(aSkin * (1 - hairW) + aHair * hairW, 0, 1);
    const size = 1.0 + 0.4 * tone; // CSS px diameter: 1.0 - 1.4

    // Gentle depth so the portrait tilts like a bust; never enough to distort.
    const faceZ = 0.44 * Math.pow(1 - clamp(faceD, 0, 1), 1.1) - 0.08;
    const noseZ = 0.16 * Math.exp(-Math.pow((X - 1342) / 60, 2) - 0.7 * Math.pow((Y - 760) / 100, 2));
    const hairZ =
      0.34 * Math.exp(-Math.pow((X - 1340) / 420, 2) - 0.66 * Math.pow((Y - 330) / 370, 2)) + 0.06;
    const bodyZ = 0.1 - 0.16 * Math.pow((X - 1340) / 760, 2) - 0.06 * Math.pow((Y - 1200) / 400, 2);
    const bodyW = clamp(neckW + shirtW, 0, 1);
    const z =
      faceW * (faceZ + noseZ) + hairW * hairZ + bodyW * bodyZ + (tone - 0.6) * 0.12;

    // Soften only the anti-aliased rim of the matte.
    alpha *= smoothstep(0.35, 0.85, matteValue);
    alpha = clamp(alpha, 0, 1);

    positions[base] = (X - SOURCE.centerX) * SOURCE.worldPerPixel;
    positions[base + 1] = (SOURCE.centerY - Y) * SOURCE.worldPerPixel;
    positions[base + 2] = z + (rng() - 0.5) * 0.02;

    tones[kk] = tone;
    sizes[kk] = size;
    alphas[kk] = alpha;
    phases[kk] = rng();

    // Globe target on a unit sphere (scaled and spun in the shader).
    if (kk < gridCount) {
      const row = kk % rows;
      const col = (kk / rows) | 0;
      const lat = ((row + 0.5) / rows - 0.5) * Math.PI;
      const lon = ((col + (row % 2) * 0.5) / cols) * Math.PI * 2 + (rng() - 0.5) * 0.008;
      const rr = Math.cos(lat);
      globe[base] = Math.cos(lon) * rr;
      globe[base + 1] = Math.sin(lat) + (rng() - 0.5) * 0.004;
      globe[base + 2] = Math.sin(lon) * rr;
    } else {
      const u = rng() * 2 - 1;
      const a = rng() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      globe[base] = s * Math.cos(a);
      globe[base + 1] = u;
      globe[base + 2] = s * Math.sin(a);
    }

    // Mid-flight scatter for the morph.
    const sr = 0.2 + rng() * 0.75;
    const sa = rng() * Math.PI * 2;
    const sy2 = (rng() * 2 - 1) * 0.8;
    const sr2 = Math.sqrt(Math.max(0.1, 1 - sy2 * sy2 * 0.55));
    scatter[base] = Math.cos(sa) * sr * sr2;
    scatter[base + 1] = sy2 * sr * 0.55;
    scatter[base + 2] = Math.sin(sa) * sr * sr2;

    // Entrance start positions: a loose shell in front of the camera.
    const angle = rng() * Math.PI * 2;
    const radius = 3.2 + Math.pow(rng(), 0.72) * 5.6;
    starts[base] = Math.cos(angle) * radius * 1.25;
    starts[base + 1] = Math.sin(angle) * radius * 0.78 + (rng() - 0.5) * 1.4;
    starts[base + 2] = -0.6 - rng() * 5.6;

    swirls[kk] = 0.42 + rng() * 1.4;
    delays[kk] = Math.pow(rng(), 1.5) * 0.3;
    durations[kk] = 0.98 + rng() * 0.34;
    arcs[kk] = (rng() - 0.5) * 1.4;
    morphDelays[kk] = rng() * 0.26;

    entranceEnd = Math.max(entranceEnd, delays[kk] + durations[kk]);
  }

  return {
    count: maxPoints,
    positions,
    starts,
    globe,
    scatter,
    tones,
    sizes,
    alphas,
    phases,
    swirls,
    delays,
    durations,
    arcs,
    morphDelays,
    entranceEnd,
  };
}

/* -------------------------------------------------------------------------- */
/*  Pinpoint dot shaders                                                      */
/* -------------------------------------------------------------------------- */

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aStart;
  attribute vec3 aGlobe;
  attribute vec3 aScatter;
  attribute float aTone;
  attribute float aAlpha;
  attribute float aSize;
  attribute float aDelay;
  attribute float aDuration;
  attribute float aSwirl;
  attribute float aArc;
  attribute float aPhase;
  attribute float aMorphDelay;

  uniform float uTime;
  uniform float uEntrance;
  uniform float uMorph;
  uniform vec2 uHover;
  uniform float uHoverStrength;
  uniform float uHoverRadius;
  uniform vec4 uRipples[2];
  uniform float uRippleSpeed;
  uniform float uRippleWidth;
  uniform float uRippleAmp;
  uniform float uRippleLife;
  uniform float uGlobeRadius;
  uniform float uGlobeSpin;
  uniform float uGlobeY;
  uniform float uDpr;
  uniform float uMotion;

  varying float vTone;
  varying float vAlpha;
  varying float vHeat;

  void main() {
    // Entrance: swirl in from a loose shell.
    float pEnt = clamp((uEntrance - aDelay) / aDuration, 0.0, 1.0);
    float eEnt = 1.0 - pow(1.0 - pEnt, 3.0);
    float th = aSwirl * (1.0 - eEnt);
    float cs = cos(th);
    float sn = sin(th);
    vec3 startPos = vec3(aStart.x * cs + aStart.z * sn, aStart.y, -aStart.x * sn + aStart.z * cs);
    vec3 pos = mix(startPos, position, eEnt);
    pos.y += sin(3.14159265 * eEnt) * aArc;

    // Hover: soft radial shimmer. Dots drift slightly around the cursor and
    // lift in depth, but stay on the surface: no hole is punched through.
    float heat = 0.0;
    if (uHoverStrength > 0.001) {
      vec2 d = pos.xy - uHover;
      float d2 = dot(d, d);
      float r2 = uHoverRadius * uHoverRadius;
      if (d2 < r2) {
        float f = 1.0 - d2 / r2;
        float g = f * f * uHoverStrength;
        vec2 dir = d * inversesqrt(d2 + 0.0001);
        vec2 perp = vec2(-dir.y, dir.x);
        float swirl = (aPhase - 0.5) * 2.0;
        pos.xy += (dir * 0.008 + perp * swirl * 0.024) * g;
        pos.z += g * 0.07;
        heat = max(heat, g * (0.55 + 0.45 * aPhase));
      }
    }

    // Click ripple.
    for (int i = 0; i < 2; i++) {
      vec4 rp = uRipples[i];
      if (rp.w > 0.001) {
        float age = rp.z;
        float ring = uRippleSpeed * age + 0.03;
        vec2 d = pos.xy - rp.xy;
        float dist = length(d) + 0.00001;
        if (abs(dist - ring) < uRippleWidth * 4.0) {
          float bw = uRippleWidth * (0.82 + 0.55 * (1.0 - age / uRippleLife));
          float band = exp(-pow((dist - ring) / bw, 2.0));
          float fade = pow(max(1.0 - age / uRippleLife, 0.0), 1.6);
          float push = uRippleAmp * band * fade * rp.w;
          pos.xy += (d / dist) * push;
          pos.z += push * 0.3;
          heat = max(heat, band * fade * rp.w * 0.7);
        }
      }
    }

    // Morph: portrait dots gather into the dotted globe.
    float pm = clamp((uMorph - aMorphDelay) / 0.72, 0.0, 1.0);
    float em = pm * pm * (3.0 - 2.0 * pm);
    float ga = uGlobeSpin;
    float gc = cos(ga);
    float gs = sin(ga);
    vec3 gn = vec3(aGlobe.x * gc + aGlobe.z * gs, aGlobe.y, -aGlobe.x * gs + aGlobe.z * gc);
    vec3 gp = gn * uGlobeRadius + vec3(0.0, uGlobeY, 0.0);
    float arcM = sin(3.14159265 * em);
    vec3 finalPos = mix(pos, gp, em) + aScatter * arcM;
    finalPos.z += arcM * 0.2;

    // Globe shading: soft key light plus a fine limb highlight.
    vec3 lightDir = normalize(vec3(-0.48, 0.58, 0.66));
    float light = 0.4 + 0.6 * max(dot(gn, lightDir), 0.0);
    float facing = smoothstep(-0.26, 0.2, gn.z);
    float rim = pow(1.0 - clamp(gn.z, 0.0, 1.0), 3.4);
    float polar = 1.0 - 0.96 * smoothstep(0.56, 0.97, abs(gn.y));
    float gTone = clamp(0.38 + 0.48 * light + 0.12 * rim, 0.0, 1.0);
    float gAlpha = facing * polar * clamp(0.38 + 0.62 * light + 0.18 * rim, 0.0, 1.0);

    // Portrait tone with a faint shimmer.
    float shimmer = 1.0 + uMotion * 0.04 * sin(uTime * 1.15 + aPhase * 6.2831853);
    float tone = mix(aTone, gTone, em);
    float alpha = mix(aAlpha * shimmer, gAlpha, em);

    // Hover heat: a delicate silver lift, never a blown-out patch.
    tone = mix(tone, min(1.0, tone + 0.14), heat);
    alpha = mix(alpha, min(1.0, alpha + 0.1), heat);

    vTone = clamp(tone, 0.0, 1.0);
    vAlpha = clamp(alpha, 0.0, 1.0);
    vHeat = clamp(heat, 0.0, 1.0);

    vec4 mv = modelViewMatrix * vec4(finalPos, 1.0);
    gl_Position = projectionMatrix * mv;

    // Razor-sharp pinpoints: 1.0-1.4 CSS px, whatever the region.
    float persp = 10.0 / max(-mv.z, 0.5);
    float size = aSize * (1.0 + 0.08 * heat) * (1.0 - 0.06 * em);
    gl_PointSize = clamp(size * persp, 1.0, 1.44) * uDpr;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying float vTone;
  varying float vAlpha;
  varying float vHeat;

  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d = length(q) * 2.0;
    // Tight falloff: a crisp tiny circle with a narrow antialiased rim.
    float edge = 1.0 - smoothstep(0.84, 0.98, d);
    if (edge <= 0.001) discard;

    vec3 shadow = vec3(0.431, 0.439, 0.463);   // #6e7076
    vec3 high = vec3(0.863, 0.867, 0.878);     // #dcdde0
    vec3 glint = vec3(0.945, 0.945, 0.950);

    vec3 col = mix(shadow, high, vTone);
    col = mix(col, glint, clamp(vHeat * 0.3, 0.0, 0.3));

    gl_FragColor = vec4(col, clamp(edge * vAlpha, 0.0, 1.0));
  }
`;

/* -------------------------------------------------------------------------- */
/*  Scene                                                                     */
/* -------------------------------------------------------------------------- */

async function init() {
  // The hero always opens at the top, even after a reload.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.scrollTo(0, 0);

  const stage = document.getElementById('stage');
  const canvas = document.getElementById('particle-canvas');
  const cometCanvas = document.getElementById('comet-canvas');
  const status = document.getElementById('hero-status');
  const heroLabels = document.getElementById('hero-labels');
  const heroLeft = document.querySelector('.hero-label--left');
  const heroRight = document.querySelector('.hero-label--right');
  const arcSvg = document.getElementById('arc-svg');
  const arcLeft = document.getElementById('arc-left');
  const arcRight = document.getElementById('arc-right');
  const arcLeftPath = document.getElementById('arc-left-path');
  const arcRightPath = document.getElementById('arc-right-path');

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    stage.classList.add('is-failed', 'is-ready');
    status.textContent =
      'This page needs WebGL to draw the portrait. Please try a newer browser with hardware acceleration turned on.';
    return;
  }

  const requestedPoints = pickQuality();
  const [photo, maskImage] = await Promise.all([
    loadImage(portraitUrl),
    loadImage(maskUrl).catch(() => null),
  ]);

  const portrait = buildPortraitData(photo, maskImage, requestedPoints);

  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
  const CAMERA_Z = 10;
  const FOV_RADIANS = THREE.MathUtils.degToRad(camera.fov);
  camera.position.set(0, 0, CAMERA_Z);
  camera.lookAt(0, 0, 0);

  const uniforms = {
    uTime: { value: 0 },
    uEntrance: { value: 0 },
    uMorph: { value: 0 },
    uHover: { value: new THREE.Vector2(0, 0) },
    uHoverStrength: { value: 0 },
    uHoverRadius: { value: 0.62 },
    uRipples: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] },
    uRippleSpeed: { value: 1.95 },
    uRippleWidth: { value: 0.34 },
    uRippleAmp: { value: 0.1 },
    uRippleLife: { value: RIPPLE_LIFE },
    uGlobeRadius: { value: 1.6 },
    uGlobeSpin: { value: 0 },
    uGlobeY: { value: 0 },
    uDpr: { value: 1 },
    uMotion: { value: reducedMotion ? 0 : 1 },
  };

  const dotMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    blending: THREE.NormalBlending,
    depthTest: false,
    depthWrite: false,
  });

  /* ----------------------------- Point cloud ------------------------------ */

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(portrait.positions, 3));
  geometry.setAttribute('aStart', new THREE.BufferAttribute(portrait.starts, 3));
  geometry.setAttribute('aGlobe', new THREE.BufferAttribute(portrait.globe, 3));
  geometry.setAttribute('aScatter', new THREE.BufferAttribute(portrait.scatter, 3));
  geometry.setAttribute('aTone', new THREE.BufferAttribute(portrait.tones, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(portrait.alphas, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(portrait.sizes, 1));
  geometry.setAttribute('aDelay', new THREE.BufferAttribute(portrait.delays, 1));
  geometry.setAttribute('aDuration', new THREE.BufferAttribute(portrait.durations, 1));
  geometry.setAttribute('aSwirl', new THREE.BufferAttribute(portrait.swirls, 1));
  geometry.setAttribute('aArc', new THREE.BufferAttribute(portrait.arcs, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(portrait.phases, 1));
  geometry.setAttribute('aMorphDelay', new THREE.BufferAttribute(portrait.morphDelays, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 16);

  const portraitGroup = new THREE.Group();
  const points = new THREE.Points(geometry, dotMaterial);
  points.frustumCulled = false;
  portraitGroup.add(points);
  scene.add(portraitGroup);

  /* ------------------------------- Interaction ----------------------------- */

  const pointerTarget = { x: 0, y: 0 };
  const pointerCurrent = { x: 0, y: 0 };
  const hoverLocal = { x: 0, y: 0 };
  const hover = {
    active: false,
    clientX: 0,
    clientY: 0,
    touchId: null,
  };
  const hoverSpring = { value: 0, velocity: 0 };
  const rippleList = [];

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const plane = new THREE.Plane();
  const planeNormal = new THREE.Vector3();
  const hitPoint = new THREE.Vector3();

  function setPointerTarget(clientX, clientY) {
    pointerTarget.x = clamp((clientX / window.innerWidth) * 2 - 1, -1, 1);
    pointerTarget.y = clamp(-((clientY / window.innerHeight) * 2 - 1), -1, 1);
  }

  function screenToLocal(clientX, clientY, out) {
    pointerNdc.x = (clientX / window.innerWidth) * 2 - 1;
    pointerNdc.y = -((clientY / window.innerHeight) * 2 - 1);
    raycaster.setFromCamera(pointerNdc, camera);

    portraitGroup.updateMatrixWorld(true);
    planeNormal.set(0, 0, 1).applyQuaternion(portraitGroup.quaternion).normalize();
    plane.setFromNormalAndCoplanarPoint(planeNormal, portraitGroup.position);
    if (!raycaster.ray.intersectPlane(plane, hitPoint)) return false;

    portraitGroup.worldToLocal(hitPoint);
    out.x = hitPoint.x;
    out.y = hitPoint.y;
    return true;
  }

  /* ------------------------------ Comet cursor ----------------------------- */

  const finePointerQuery = window.matchMedia('(hover: hover) and (pointer: fine)');
  const comet = {
    enabled: finePointerQuery.matches && !window.matchMedia('(pointer: coarse)').matches,
    ctx: cometCanvas ? cometCanvas.getContext('2d') : null,
    sprite: null,
    head: { x: 0, y: 0 },
    target: { x: 0, y: 0 },
    trail: Array.from({ length: COMET_TRAIL }, () => ({ x: 0, y: 0 })),
    active: false,
    started: false,
    dirty: false,
    width: 1,
    height: 1,
    dpr: 1,
  };

  function makeCometSprite() {
    const size = 64;
    const sprite = document.createElement('canvas');
    sprite.width = size;
    sprite.height = size;
    const g = sprite.getContext('2d');
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.16, 'rgba(255, 255, 255, 0.82)');
    grad.addColorStop(0.42, 'rgba(228, 234, 255, 0.26)');
    grad.addColorStop(1, 'rgba(206, 216, 255, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return sprite;
  }

  if (comet.enabled && comet.ctx) {
    comet.sprite = makeCometSprite();
    document.documentElement.classList.add('has-comet');
  }

  function setCometTarget(clientX, clientY) {
    comet.target.x = clientX;
    comet.target.y = clientY;
    if (!comet.started) {
      comet.started = true;
      comet.head.x = clientX;
      comet.head.y = clientY;
      for (let i = 0; i < COMET_TRAIL; i += 1) {
        comet.trail[i].x = clientX;
        comet.trail[i].y = clientY;
      }
    }
    comet.active = true;
  }

  function stopComet() {
    comet.active = false;
    comet.started = false;
  }

  function updateComet(dt) {
    if (!comet.enabled || !comet.ctx) return;
    const ctx = comet.ctx;
    if (!comet.active) {
      if (comet.dirty) {
        ctx.clearRect(0, 0, comet.width, comet.height);
        comet.dirty = false;
      }
      return;
    }

    const follow = 1 - Math.exp(-dt * 26);
    comet.head.x += (comet.target.x - comet.head.x) * follow;
    comet.head.y += (comet.target.y - comet.head.y) * follow;

    const still = reducedMotion;
    let prevX = comet.head.x;
    let prevY = comet.head.y;
    for (let i = 0; i < COMET_TRAIL; i += 1) {
      const node = comet.trail[i];
      if (still) {
        node.x = prevX;
        node.y = prevY;
        continue;
      }
      // Stiffness falls off along the tail so it lags and tapers smoothly.
      const stiffness = 46 * Math.pow(0.88, i) + 3.2;
      const f = 1 - Math.exp(-dt * stiffness);
      node.x += (prevX - node.x) * f;
      node.y += (prevY - node.y) * f;
      prevX = node.x;
      prevY = node.y;
    }

    ctx.clearRect(0, 0, comet.width, comet.height);
    comet.dirty = true;
    ctx.globalCompositeOperation = 'lighter';
    const sprite = comet.sprite;

    if (!still) {
      // Soft glow: small and faint far down the tail, growing toward the head.
      for (let i = COMET_TRAIL - 1; i >= 0; i -= 1) {
        const node = comet.trail[i];
        const t = 1 - i / (COMET_TRAIL - 1);
        const radius = 1.0 + 15 * Math.pow(t, 1.7);
        ctx.globalAlpha = 0.025 + 0.46 * Math.pow(t, 2.0);
        ctx.drawImage(sprite, node.x - radius, node.y - radius, radius * 2, radius * 2);
      }
      // A fine bright thread through the middle keeps the tail crisp.
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = 'rgba(244, 247, 255, 0.9)';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = COMET_TRAIL - 1; i >= 1; i -= 1) {
        const a = comet.trail[i];
        const b = comet.trail[i - 1];
        const t = 1 - i / (COMET_TRAIL - 1);
        ctx.globalAlpha = 0.06 + 0.5 * Math.pow(t, 1.4);
        ctx.lineWidth = 0.5 + 1.3 * t;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(comet.trail[0].x, comet.trail[0].y);
      ctx.lineTo(comet.head.x, comet.head.y);
      ctx.stroke();
    }

    // Bright head with a small sharp core.
    ctx.globalAlpha = 0.85;
    ctx.drawImage(sprite, comet.head.x - 8, comet.head.y - 8, 16, 16);
    ctx.globalAlpha = 1;
    ctx.drawImage(sprite, comet.head.x - 2.8, comet.head.y - 2.8, 5.6, 5.6);
    ctx.globalAlpha = 1;
  }

  /* ------------------------------ Pointer events ---------------------------- */

  window.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') {
      stopComet();
    } else {
      setCometTarget(event.clientX, event.clientY);
    }
    setPointerTarget(event.clientX, event.clientY);
    if (event.pointerType === 'touch') {
      if (hover.touchId !== event.pointerId) return;
      hover.active = true;
    } else {
      hover.active = true;
    }
    hover.clientX = event.clientX;
    hover.clientY = event.clientY;
  });

  window.addEventListener('pointerdown', (event) => {
    if (event.target instanceof Element && event.target.closest('.stage__status')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.pointerType === 'touch') {
      stopComet();
    } else {
      setCometTarget(event.clientX, event.clientY);
    }
    setPointerTarget(event.clientX, event.clientY);
    hover.clientX = event.clientX;
    hover.clientY = event.clientY;
    if (event.pointerType === 'touch') {
      hover.touchId = event.pointerId;
      hover.active = true;
    }

    if (entranceDone && scrollEased < 0.02 && !reducedMotion) {
      if (screenToLocal(event.clientX, event.clientY, hoverLocal)) {
        rippleList.push({ x: hoverLocal.x, y: hoverLocal.y, start: elapsed });
        if (rippleList.length > 2) rippleList.shift();
      }
    }
  });

  function releaseTouch(event) {
    if (event.pointerType === 'touch' && hover.touchId === event.pointerId) {
      hover.touchId = null;
      hover.active = false;
    }
  }

  window.addEventListener('pointerup', releaseTouch);
  window.addEventListener('pointercancel', releaseTouch);
  document.documentElement.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'touch') return;
    hover.active = false;
    pointerTarget.x = 0;
    pointerTarget.y = 0;
    stopComet();
  });
  document.addEventListener('mouseleave', stopComet);

  function releaseAllPointers() {
    hover.active = false;
    hover.touchId = null;
    pointerTarget.x = 0;
    pointerTarget.y = 0;
    stopComet();
  }
  window.addEventListener('blur', releaseAllPointers);

  /* --------------------------------- Layout -------------------------------- */

  let fit = 1;
  let viewWidth = 1;
  let viewHeight = 1;
  let baseY = 0;
  let globeWorld = 1;
  let narrowLayout = false;

  function updateArcs(width, height, globeRadiusPx) {
    const cx = width / 2;
    const cy = height / 2;
    const gap = clamp(width * 0.026, 16, 42);
    const radius = Math.round((globeRadiusPx + gap) * 100) / 100;
    const half = width < 700 ? 37 : 34;
    const pt = (deg) => {
      const a = (deg * Math.PI) / 180;
      return `${(cx + radius * Math.cos(a)).toFixed(2)} ${(cy + radius * Math.sin(a)).toFixed(2)}`;
    };
    arcSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    arcLeftPath.setAttribute('d', `M ${pt(180 - half)} A ${radius} ${radius} 0 0 1 ${pt(180 + half)}`);
    arcRightPath.setAttribute('d', `M ${pt(-half)} A ${radius} ${radius} 0 0 1 ${pt(half)}`);
  }

  function resize() {
    const width = Math.max(1, stage.clientWidth);
    const height = Math.max(1, stage.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);

    if (comet.ctx) {
      comet.width = width;
      comet.height = height;
      comet.dpr = dpr;
      cometCanvas.width = Math.round(width * dpr);
      cometCanvas.height = Math.round(height * dpr);
      comet.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      comet.dirty = false;
    }

    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    viewHeight = 2 * Math.tan(FOV_RADIANS / 2) * CAMERA_Z;
    viewWidth = viewHeight * camera.aspect;
    narrowLayout = width / height < 0.82;

    // Bold framing: the bust fills ~78% of the viewport height and the face sits
    // at exact vertical center, so the curly crown keeps a clear top margin.
    // On very narrow phones the hair span caps the scale.
    fit = Math.min(
      (viewHeight * 0.78) / PORTRAIT_HEIGHT,
      (viewWidth * 0.94) / FRAME.hairWidth,
    );
    // Face center to world origin: the portrait is vertically centered on the face.
    baseY = -FRAME.faceY * fit;

    globeWorld = Math.min(viewHeight * 0.31, viewWidth * (narrowLayout ? 0.34 : 0.24));

    uniforms.uDpr.value = dpr;
    // The globe lives in the same group: compensate scale and base offset so it
    // sits at the exact center of the viewport.
    uniforms.uGlobeRadius.value = globeWorld / fit;
    uniforms.uGlobeY.value = -baseY / fit;

    updateArcs(width, height, globeWorld * (height / viewHeight));
  }

  // Debounced resize: one layout pass per burst of size events.
  let resizeTimer = 0;
  function scheduleResize() {
    if (resizeTimer) return;
    resizeTimer = window.setTimeout(() => {
      resizeTimer = 0;
      resize();
    }, 120);
  }

  resize();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(scheduleResize).observe(stage);
  }
  window.addEventListener('resize', scheduleResize, { passive: true });
  window.addEventListener('orientationchange', scheduleResize, { passive: true });

  const motionQueryListener = (event) => {
    reducedMotion = event.matches;
    uniforms.uMotion.value = reducedMotion ? 0 : 1;
    if (reducedMotion) {
      pointerTarget.x = 0;
      pointerTarget.y = 0;
    }
  };
  if (reducedMotionQuery.addEventListener) {
    reducedMotionQuery.addEventListener('change', motionQueryListener);
  }

  /* ------------------------- Scroll-driven label states -------------------- */

  const mobileLabelQuery = window.matchMedia('(max-aspect-ratio: 82 / 100)');

  function applyScrollState(sp) {
    const out = smoothstep(0.05, 0.42, sp);
    const inn = smoothstep(0.55, 0.94, sp);
    const mobile = mobileLabelQuery.matches;

    // Hero labels fade and tip away from the portrait.
    const leftSlide = mobile ? 26 : -30;
    const rightSlide = mobile ? -26 : 30;
    const leftRot = mobile ? 2.2 : -2.2;
    const rightRot = mobile ? -2.2 : 2.2;

    heroLeft.style.opacity = (1 - out).toFixed(3);
    heroRight.style.opacity = (1 - out).toFixed(3);
    if (!reducedMotion) {
      heroLeft.style.transform = `translate3d(${(leftSlide * out).toFixed(2)}px, 0, 0) rotate(${(leftRot * out).toFixed(3)}deg)`;
      heroRight.style.transform = `translate3d(${(rightSlide * out).toFixed(2)}px, 0, 0) rotate(${(rightRot * out).toFixed(3)}deg)`;
    } else {
      heroLeft.style.transform = 'none';
      heroRight.style.transform = 'none';
    }

    // Arc labels curve in around the globe.
    arcLeft.style.opacity = inn.toFixed(3);
    arcRight.style.opacity = inn.toFixed(3);
    const arcShift = reducedMotion ? 0 : 16 * (1 - inn);
    arcLeft.style.transform = `translate3d(${(-arcShift).toFixed(2)}px, 0, 0)`;
    arcRight.style.transform = `translate3d(${arcShift.toFixed(2)}px, 0, 0)`;
  }

  /* ------------------------- Animation loop -------------------------------- */

  const SPRING_HOVER = 140;
  const DAMP_HOVER = 17.5;

  let elapsed = 0;
  let lastTime = 0;
  let clockStart = 0;
  let entranceDone = reducedMotion;
  let frameHandle = 0;
  let frameCpuMs = 0;
  let scrollEased = clamp(window.scrollY / Math.max(1, window.innerHeight), 0, 1);
  let labelsLive = reducedMotion;
  let liveTimer = 0;

  if (reducedMotion) {
    heroLabels.classList.add('is-live');
  } else {
    liveTimer = window.setTimeout(() => {
      labelsLive = true;
      heroLabels.classList.add('is-live');
      applyScrollState(scrollEased);
    }, 1850);
  }

  function updateTransforms(time, dt) {
    const motion = reducedMotion ? 0 : 1;
    const ease = 1 - Math.exp(-dt * 4.2);
    pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * ease;
    pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * ease;
    const hoverAmt = clamp(hoverSpring.value, 0, 1.15);

    // Breathing scale, a slow float, and a tiny idle sway.
    const breath = 1 + motion * 0.004 * Math.sin(time * 0.58);
    const idleX = motion * 0.014 * Math.sin(time * 0.34 + 0.4);
    const idleY = motion * (0.024 * Math.sin(time * 0.62) + 0.01 * Math.sin(time * 0.27 + 0.8));
    const idleRotY = motion * 0.03 * Math.sin(time * 0.22);
    const idleRotX = motion * 0.014 * Math.sin(time * 0.17 + 1.1);
    const idleRotZ = motion * 0.006 * Math.sin(time * 0.19 + 0.3);

    portraitGroup.scale.setScalar(fit * breath);
    portraitGroup.position.set(idleX + motion * pointerCurrent.x * 0.06, baseY + idleY + motion * pointerCurrent.y * 0.04, 0);
    portraitGroup.rotation.set(
      idleRotX - motion * pointerCurrent.y * (0.1 + 0.06 * hoverAmt),
      idleRotY + motion * pointerCurrent.x * (0.25 + 0.08 * hoverAmt),
      idleRotZ - motion * pointerCurrent.x * 0.014,
    );
  }

  function frame(now) {
    const cpuStart = performance.now();

    if (!lastTime) lastTime = now;
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const dt = clamp(rawDt, 0.001, 1 / 30);
    elapsed = (now - clockStart) / 1000;

    if (!entranceDone && elapsed >= portrait.entranceEnd) {
      entranceDone = true;
    }

    // Eased scroll: one value drives particles, labels and globe spin together.
    const rawScroll = clamp(window.scrollY / Math.max(1, window.innerHeight), 0, 1);
    if (reducedMotion) {
      scrollEased = rawScroll;
    } else {
      scrollEased += (rawScroll - scrollEased) * (1 - Math.exp(-dt * 7.5));
      if (Math.abs(rawScroll - scrollEased) < 0.0004) scrollEased = rawScroll;
    }
    const sp = scrollEased;
    const morph = smoothstep(0.08, 0.93, sp);

    // Hover spring: wakes only on real pointer movement, rests at zero.
    const hoverTarget = hover.active && entranceDone && sp < 0.02 && !reducedMotion ? 1 : 0;
    hoverSpring.velocity += ((hoverTarget - hoverSpring.value) * SPRING_HOVER - hoverSpring.velocity * DAMP_HOVER) * dt;
    hoverSpring.value += hoverSpring.velocity * dt;
    if (hoverTarget === 0 && Math.abs(hoverSpring.value) < 0.001 && Math.abs(hoverSpring.velocity) < 0.001) {
      hoverSpring.value = 0;
      hoverSpring.velocity = 0;
    }
    uniforms.uHoverStrength.value = clamp(hoverSpring.value, 0, 1.15);

    if (hoverTarget > 0 && screenToLocal(hover.clientX, hover.clientY, hoverLocal)) {
      uniforms.uHover.value.set(hoverLocal.x, hoverLocal.y);
    }

    // Ripples: two slots, aged by elapsed time.
    for (let r = rippleList.length - 1; r >= 0; r -= 1) {
      if (elapsed - rippleList[r].start > RIPPLE_LIFE) rippleList.splice(r, 1);
    }
    for (let i = 0; i < 2; i += 1) {
      const slot = uniforms.uRipples.value[i];
      const ripple = rippleList[i];
      if (ripple) slot.set(ripple.x, ripple.y, elapsed - ripple.start, 1);
      else slot.set(0, 0, 0, 0);
    }

    updateTransforms(elapsed, dt);

    uniforms.uTime.value = elapsed;
    uniforms.uEntrance.value = reducedMotion ? 10 : elapsed;
    uniforms.uMorph.value = morph;
    uniforms.uGlobeSpin.value = elapsed * 0.085 + sp * 0.9;

    if (labelsLive) applyScrollState(sp);

    renderer.render(scene, camera);
    updateComet(dt);
    frameCpuMs = frameCpuMs * 0.9 + (performance.now() - cpuStart) * 0.1;

    if (running) frameHandle = requestAnimationFrame(frame);
  }

  /* ------------------------- Render on/off control -------------------------- */

  let running = false;
  let started = false;
  let stageInView = true;

  function startLoop() {
    if (running || !started || document.hidden || !stageInView) return;
    running = true;
    lastTime = 0;
    frameHandle = requestAnimationFrame(frame);
  }

  function stopLoop() {
    running = false;
    if (frameHandle) cancelAnimationFrame(frameHandle);
    frameHandle = 0;
  }

  // Mark ready only after the first real frame has been painted.
  requestAnimationFrame((now) => {
    lastTime = now;
    clockStart = now - (reducedMotion ? 6 : 0);
    started = true;
    stage.classList.add('is-ready');
    if (reducedMotion) {
      entranceDone = true;
      updateTransforms(0, 0.016);
      renderer.render(scene, camera);
    }
    startLoop();
  });

  // Skip drawing while the tab is hidden or the stage is off screen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else startLoop();
  });

  if (typeof IntersectionObserver !== 'undefined') {
    const stageObserver = new IntersectionObserver(
      (entries) => {
        stageInView = entries[entries.length - 1].isIntersecting;
        if (stageInView) startLoop();
        else stopLoop();
      },
      { threshold: 0.01 },
    );
    stageObserver.observe(stage);
  }

  // Small read-only handle for measuring the live scene during development.
  window.__particlePortrait = {
    get pointCount() {
      return portrait.count;
    },
    get entranceEnd() {
      return portrait.entranceEnd;
    },
    get entranceDone() {
      return entranceDone;
    },
    get scroll() {
      return Number(scrollEased.toFixed(4));
    },
    get morph() {
      return Number(uniforms.uMorph.value.toFixed(4));
    },
    get ripples() {
      return rippleList.length;
    },
    get reducedMotion() {
      return reducedMotion;
    },
    get labels() {
      return {
        leftOpacity: Number(heroLeft.style.opacity || 0),
        rightOpacity: Number(heroRight.style.opacity || 0),
        arcLeftOpacity: Number(arcLeft.style.opacity || 0),
        arcRightOpacity: Number(arcRight.style.opacity || 0),
      };
    },
    get hoverState() {
      return {
        active: hover.active,
        strength: Number(hoverSpring.value.toFixed(4)),
        radius: uniforms.uHoverRadius.value,
      };
    },
    get cometState() {
      return {
        enabled: comet.enabled,
        active: comet.active,
        x: Number(comet.head.x.toFixed(1)),
        y: Number(comet.head.y.toFixed(1)),
      };
    },
    get frameCpuMs() {
      return Number(frameCpuMs.toFixed(2));
    },
    get layout() {
      return {
        fit: Number(fit.toFixed(4)),
        baseY: Number(baseY.toFixed(4)),
        globeWorld: Number(globeWorld.toFixed(4)),
        narrow: narrowLayout,
        dpr: Number(renderer.getPixelRatio().toFixed(2)),
        running,
      };
    },
  };
}

init().catch((error) => {
  const stage = document.getElementById('stage');
  const status = document.getElementById('hero-status');
  if (stage) stage.classList.add('is-failed', 'is-ready');
  if (status) {
    status.textContent =
      'The portrait could not be loaded. Check that assets/portrait.jpg and assets/portrait-mask.png are available, then reload the page.';
  }
  console.error(error);
});
