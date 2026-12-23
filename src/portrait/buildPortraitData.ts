/* -------------------------------------------------------------------------- */
/*  Portrait source & sampling                                                */
/*  Clean 2688x1512 portrait + silhouette matte (no watermark or cursor).     */
/*  Positions lie strictly on a uniform jittered hexagonal lattice across the */
/*  entire silhouette (with 70% less jitter inside the hair). Luminance sets  */
/*  dot size, tone, and opacity only.                                         */
/* -------------------------------------------------------------------------- */

export const PORTRAIT_IMAGE_URL = '/assets/aistudio/portrait_240fca24.jpg';
export const PORTRAIT_MASK_URL = '/assets/aistudio/portrait-mask_21396e22.png';

export const SOURCE = {
  width: 2688,
  height: 1512,
  worldPerPixel: 0.0025,
  centerX: 1342,
  centerY: 836, // face center pinned to viewport center
} as const;

export const FRAME = {
  faceY: 0,
  hairWidth: (1662 - 1023) * SOURCE.worldPerPixel,
  top: (SOURCE.centerY - 156) * SOURCE.worldPerPixel,
  bottom: (1362 - SOURCE.centerY) * SOURCE.worldPerPixel,
} as const;

export const PORTRAIT_HEIGHT = FRAME.top + FRAME.bottom;

export interface PortraitData {
  count: number;
  positions: Float32Array;
  starts: Float32Array;
  globe: Float32Array;
  scatter: Float32Array;
  tones: Float32Array;
  sizes: Float32Array;
  alphas: Float32Array;
  softness: Float32Array;
  phases: Float32Array;
  swirls: Float32Array;
  delays: Float32Array;
  durations: Float32Array;
  arcs: Float32Array;
  morphDelays: Float32Array;
  entranceEnd: number;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${src}`));
    image.src = src;
  });
}

/* Fast separable box blur. Multiple passes approximate a smooth Gaussian blur. */
function boxBlur(
  source: Float32Array,
  width: number,
  height: number,
  radius: number,
): Float32Array {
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

/* Separable local-maximum filter keeps dotted source tone from reading dark. */
function dilateMax(
  source: Float32Array,
  width: number,
  height: number,
  radius: number,
): Float32Array {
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

/* Sweet-spot counts: 22k-28k on desktop, 10k-14k on mobile. */
export function pickQuality(): number {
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

/* Smooth rounded arched hairline + face region weight (no flat horizontal line). */
function computeRegionWeights(X: number, Y: number): {
  faceW: number;
  hairW: number;
  neckW: number;
  shirtW: number;
  bodyW: number;
  foreheadDome: number;
  faceR: number;
} {
  // Arched hairline drops gently at the temples so the forehead stays rounded & open.
  const archOffset = Math.pow((X - 1340) / 260, 2) * 44;
  const fx = (X - 1340) / 248;
  const fy = (Y - (754 + archOffset * 0.35)) / 292;

  // Rounded ellipse (exponent 2.0 instead of flat-topped cubic 3.0).
  const faceR = Math.sqrt(fx * fx + fy * fy);
  const foreheadOpen =
    Math.exp(-Math.pow((X - 1340) / 215, 2)) *
    Math.exp(-Math.pow((Y - (605 + archOffset * 0.55)) / 128, 2));

  // Very wide, soft feather around the upper crown/hairline transition.
  const topFeather = 1 - smoothstep(0.62, 1.38, faceR);
  const chinCut = 1 - smoothstep(1000, 1088, Y);
  const faceW = clamp(Math.max(topFeather, foreheadOpen * 0.92) * chinCut, 0, 1);

  const below = smoothstep(1000, 1095, Y);
  const neckEdge = Math.abs(X - 1345) - Math.max(0, Y - 1080) * 3.0;
  const neckCore = below * (1 - smoothstep(168, 232, neckEdge));
  const hairW = clamp((1 - faceW) * (1 - below), 0, 1);
  const shirtW = clamp((1 - faceW) * below * (1 - neckCore), 0, 1);
  const neckW = clamp((1 - faceW) * below * neckCore, 0, 1);
  const bodyW = clamp(neckW + shirtW, 0, 1);

  return { faceW, hairW, neckW, shirtW, bodyW, foreheadDome: foreheadOpen, faceR };
}

/* Strict uniform hexagonal lattice inside the portrait matte.
   Random jitter is reduced by 70% inside the hair mask so curls stay clean. */
function hexGrid(
  matte: Float32Array,
  width: number,
  height: number,
  invK: number,
  count: number,
  rng: () => number,
): { count: number; px: Float32Array; py: Float32Array } {
  let area = 0;
  for (let i = 0; i < width * height; i += 1) area += matte[i];
  if (!area) return { count: 0, px: new Float32Array(0), py: new Float32Array(0) };

  const sqrt3Over2 = Math.sqrt(3) / 2;
  const spacing = Math.sqrt(area / (count * sqrt3Over2));
  const rowStep = spacing * sqrt3Over2;
  const baseJitterX = 0.16 * spacing;
  const baseJitterY = 0.16 * rowStep;
  const capacity = Math.ceil(count * 1.15) + 256;
  const px = new Float32Array(capacity);
  const py = new Float32Array(capacity);
  let n = 0;
  let row = 0;

  for (let gy = rowStep * 0.5; gy < height && n < capacity; gy += rowStep, row += 1) {
    const offset = row & 1 ? spacing * 0.5 : 0;
    for (let gx = offset; gx < width && n < capacity; gx += spacing) {
      const rx = (rng() - 0.5) * 2;
      const ry = (rng() - 0.5) * 2;

      const { hairW } = computeRegionWeights(gx * invK, gy * invK);
      // Reduce random jitter inside the hair mask by 70% for tidy, sculpted curls.
      const jitterScale = 1 - 0.7 * hairW;

      const x = gx + rx * baseJitterX * jitterScale;
      const y = gy + ry * baseJitterY * jitterScale;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      if (!matte[(y | 0) * width + (x | 0)]) continue;
      px[n] = x;
      py[n] = y;
      n += 1;
    }
  }
  return { count: n, px, py };
}

function createFallbackMatte(width: number, height: number): Uint8ClampedArray {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return new Uint8ClampedArray(width * height * 4);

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

export function buildPortraitData(
  photo: HTMLImageElement,
  maskImage: HTMLImageElement | null,
  requestedPoints: number,
  seed = 11,
): PortraitData {
  const width = photo.naturalWidth || SOURCE.width;
  const height = photo.naturalHeight || SOURCE.height;
  const total = width * height;
  const k = width / SOURCE.width;
  const invK = 1 / k;

  const photoCanvas = makeCanvas(width, height);
  const photoCtx = photoCanvas.getContext('2d', { willReadFrequently: true });
  if (!photoCtx) throw new Error('Could not initialize portrait canvas context.');
  photoCtx.drawImage(photo, 0, 0, width, height);
  const pixels = photoCtx.getImageData(0, 0, width, height).data;

  let matte: Uint8ClampedArray;
  if (maskImage) {
    const maskCanvas = makeCanvas(width, height);
    const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (maskCtx) {
      maskCtx.drawImage(maskImage, 0, 0, width, height);
      matte = maskCtx.getImageData(0, 0, width, height).data;
    } else {
      matte = createFallbackMatte(width, height);
    }
  } else {
    matte = createFallbackMatte(width, height);
  }

  const gray = new Float32Array(total);
  for (let i = 0, j = 0; i < total; i += 1, j += 4) {
    gray[i] = (0.2126 * pixels[j] + 0.7152 * pixels[j + 1] + 0.0722 * pixels[j + 2]) / 255;
  }

  const cov = new Float32Array(total);
  for (let i = 0; i < total; i += 1) cov[i] = matte[i << 2] > 127 ? 1 : 0;

  const blurIn = (src: Float32Array, radius: number): Float32Array => {
    const masked = new Float32Array(total);
    for (let i = 0; i < total; i += 1) masked[i] = src[i] * cov[i];
    const blurred = boxBlur(masked, width, height, radius);
    const covBlur = boxBlur(cov, width, height, radius);
    for (let i = 0; i < total; i += 1) {
      blurred[i] /= Math.max(covBlur[i], 0.03);
    }
    return blurred;
  };

  /* 1. Smooth face/body map: preserves clean eye, brow, nose & lip features
        without creating dead shadows. */
  const dDilated = dilateMax(gray, width, height, Math.max(2, Math.round(4.5 * k)));
  const d = blurIn(blurIn(dDilated, Math.max(1, Math.round(5.5 * k))), Math.max(1, Math.round(5 * k)));
  const dWide = blurIn(d, Math.max(2, Math.round(16 * k)));

  /* 2. Strongly smoothed Gaussian-like hair map: removes high-frequency static
        so curls read as clean sculpted waves on the uniform hex lattice. */
  const hPass1 = blurIn(dDilated, Math.max(2, Math.round(8 * k)));
  const hPass2 = blurIn(hPass1, Math.max(2, Math.round(7 * k)));
  const hairSmooth = blurIn(hPass2, Math.max(2, Math.round(6 * k)));
  const hairBroad = blurIn(hairSmooth, Math.max(3, Math.round(20 * k)));

  /* 3. Wide feathered field for seamless forehead-to-hairline blending
        (zero horizontal edge or dark band above eyebrows). */
  const hairlineField = blurIn(
    blurIn(dDilated, Math.max(3, Math.round(18 * k))),
    Math.max(3, Math.round(14 * k)),
  );

  /* 4. Smooth silhouette coverage gradient used for gentle rim highlight along
        jawline, ears, shoulders, and outer curl silhouette. */
  const rimCov = boxBlur(
    boxBlur(cov, width, height, Math.max(3, Math.round(11 * k))),
    width,
    height,
    Math.max(2, Math.round(7 * k)),
  );

  const rng = mulberry32(seed);
  const sampled = hexGrid(cov, width, height, invK, requestedPoints, rng);
  const maxPoints = sampled.count;
  if (!maxPoints) throw new Error('The portrait matte is empty.');

  const positions = new Float32Array(maxPoints * 3);
  const starts = new Float32Array(maxPoints * 3);
  const globe = new Float32Array(maxPoints * 3);
  const scatter = new Float32Array(maxPoints * 3);
  const tones = new Float32Array(maxPoints);
  const sizes = new Float32Array(maxPoints);
  const alphas = new Float32Array(maxPoints);
  const softness = new Float32Array(maxPoints);
  const phases = new Float32Array(maxPoints);
  const swirls = new Float32Array(maxPoints);
  const delays = new Float32Array(maxPoints);
  const durations = new Float32Array(maxPoints);
  const arcs = new Float32Array(maxPoints);
  const morphDelays = new Float32Array(maxPoints);

  // Clean spherical latitude/longitude grid for the scroll-to-globe morph.
  const rows = Math.max(24, Math.round(Math.sqrt(maxPoints) * 0.62));
  const cols = Math.max(12, Math.floor(maxPoints / rows));
  const gridCount = rows * cols;

  let entranceEnd = 0;

  for (let kk = 0; kk < maxPoints; kk += 1) {
    const ex = sampled.px[kk];
    const ey = sampled.py[kk];
    const base = kk * 3;

    const X = ex * invK;
    const Y = ey * invK;
    const idx =
      clamp(Math.round(ey), 0, height - 1) * width + clamp(Math.round(ex), 0, width - 1);
    const matteValue = matte[idx << 2] / 255;

    const dl = d[idx];
    const dwv = dWide[idx];
    const hl = hairSmooth[idx];
    const hbw = hairBroad[idx];
    const fhl = hairlineField[idx];

    const { faceW, hairW, neckW, shirtW, bodyW, foreheadDome, faceR } = computeRegionWeights(X, Y);

    // Gentle silhouette rim glow along ears, jawline, shoulders, and outer curls.
    const edgeRim = clamp((0.95 - rimCov[idx]) / 0.48, 0, 1);
    const softRim = edgeRim * edgeRim;

    // Gentle clamped detail contrast avoids punching dark patches on cheeks/eyes/chest.
    const det = clamp(dl - dwv, -0.14, 0.24);

    // Blend underlying luminance gently with wide feathered hairline map on forehead.
    const foreheadBlend = smoothstep(0.05, 0.75, foreheadDome);
    const faceLum = dl * (1 - 0.55 * foreheadBlend) + Math.max(dl, fhl) * (0.55 * foreheadBlend);

    // Face luminance window: #c8cad0 (0.64) to #f2f2f5 (1.00).
    // Forehead skin matches nose bridge and cheeks smoothly with zero dark stripe.
    const rawFace =
      Math.pow(clamp((faceLum - 0.38) / 0.44, 0, 1), 0.72) +
      0.85 * det +
      0.26 * foreheadDome;
    const tFace = clamp(0.64 + 0.36 * clamp(rawFace, 0, 1) + 0.08 * softRim, 0.64, 1.0);

    // Neck, chest & shoulders: lifted cleanly to #7e8188 (0.00) – #b5b8c0 (0.48)
    // so NO dots disappear into #18191c while the face stays softly brighter.
    const chestDrop = smoothstep(1050, 1362, Y);
    const rawNeck = Math.pow(clamp((dl - 0.24) / 0.52, 0, 1), 0.80) + 0.42 * det;
    const tNeck = clamp(
      0.14 + 0.34 * clamp(rawNeck, 0, 1) + 0.16 * softRim - 0.05 * chestDrop,
      0.08,
      0.50,
    );

    const rawShirt = Math.pow(clamp((dl - 0.24) / 0.58, 0, 1), 0.84) + 0.38 * det;
    const tShirt = clamp(
      0.08 + 0.36 * clamp(rawShirt, 0, 1) + 0.20 * softRim - 0.04 * chestDrop,
      0.04,
      0.48,
    );

    // Hair: smooth sculpted curls (NO high-frequency static) with soft outer rim highlight.
    const hairDet = clamp(hl - hbw, -0.10, 0.16);
    const rawHair = Math.pow(clamp((hl - 0.28) / 0.46, 0, 1), 0.92) + 0.36 * hairDet;
    // Smooth bridge right where the hair curls rise off the rounded forehead.
    const hairBase = clamp(0.20 + 0.46 * clamp(rawHair, 0, 1) + 0.22 * softRim, 0.18, 0.78);
    const tHair = clamp(hairBase * (1 - 0.5 * foreheadBlend) + tFace * (0.5 * foreheadBlend), 0.18, 0.84);

    // Combine softly across regions — zero hard seams or dark bands.
    const tone = clamp(
      faceW * tFace + neckW * tNeck + shirtW * tShirt + hairW * tHair,
      0.04,
      1.0,
    );

    // High, even visibility floor across the entire bust:
    // - Face: crisp & bright (0.88 - 1.00)
    // - Neck / shoulders: evenly luminous (0.74 - 0.92), gentle bottom edge fade
    // - Hair: airy & slightly softer (0.65 - 0.85) with subtle outer curl highlight
    const bottomFade = 1 - 0.18 * smoothstep(1265, 1362, Y);
    const aFace = 0.88 + 0.12 * clamp((tFace - 0.64) / 0.36, 0, 1);
    const aNeck = 0.78 + 0.14 * clamp(tNeck / 0.50, 0, 1);
    const aShirt = (0.74 + 0.16 * clamp(tShirt / 0.48, 0, 1)) * bottomFade;
    const aHair = clamp(0.65 + 0.20 * clamp(rawHair * 0.75 + softRim * 0.65, 0, 1), 0.65, 0.85);

    let alpha = clamp(
      faceW * aFace + neckW * aNeck + shirtW * aShirt + hairW * aHair,
      0.62,
      1.0,
    );
    // Soften only the anti-aliased outer pixel rim of the matte itself.
    alpha *= smoothstep(0.28, 0.82, matteValue);
    alpha = clamp(alpha, 0, 1);

    // Evenly luminous crisp dot diameters: 1.2 - 2.0 CSS px.
    const size = 1.22 + 0.74 * tone;

    // Gentle softness on hair & lower shoulders so face remains the crispest focal point.
    const soft = clamp(
      bodyW * (0.16 + 0.28 * chestDrop) * (1 - softRim * 0.6) + hairW * 0.26,
      0,
      0.6,
    );

    // Gentle sculpted 3D depth for forehead dome, nose bridge, cheeks, jaw, curls & shoulders.
    const faceZ = 0.45 * Math.pow(1 - clamp(faceR, 0, 1.0), 1.15) - 0.06;
    const noseZ =
      0.18 * Math.exp(-Math.pow((X - 1342) / 58, 2) - 0.72 * Math.pow((Y - 760) / 100, 2));
    const hairZ =
      0.32 * Math.exp(-Math.pow((X - 1340) / 420, 2) - 0.66 * Math.pow((Y - 330) / 370, 2)) +
      0.06;
    const bodyZ =
      0.1 - 0.16 * Math.pow((X - 1340) / 760, 2) - 0.07 * Math.pow((Y - 1200) / 400, 2);
    const z = faceW * (faceZ + noseZ) + hairW * hairZ + bodyW * bodyZ + (tone - 0.5) * 0.12;

    // Also reduce subtle depth jitter inside the hair by 70%.
    const zJitter = (1 - 0.7 * hairW) * 0.016;
    positions[base] = (X - SOURCE.centerX) * SOURCE.worldPerPixel;
    positions[base + 1] = (SOURCE.centerY - Y) * SOURCE.worldPerPixel;
    positions[base + 2] = z + (rng() - 0.5) * zJitter;

    tones[kk] = tone;
    sizes[kk] = size;
    alphas[kk] = alpha;
    softness[kk] = soft;
    phases[kk] = rng();

    // Unit sphere coordinates for the scroll-to-globe morph.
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

    // Mid-flight scatter arc during the bust -> globe transition.
    const sr = 0.2 + rng() * 0.72;
    const sa = rng() * Math.PI * 2;
    const sy2 = (rng() * 2 - 1) * 0.8;
    const sr2 = Math.sqrt(Math.max(0.1, 1 - sy2 * sy2 * 0.55));
    scatter[base] = Math.cos(sa) * sr * sr2;
    scatter[base + 1] = sy2 * sr * 0.55;
    scatter[base + 2] = Math.sin(sa) * sr * sr2;

    // Entrance shell in front of the camera.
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
    softness,
    phases,
    swirls,
    delays,
    durations,
    arcs,
    morphDelays,
    entranceEnd,
  };
}
