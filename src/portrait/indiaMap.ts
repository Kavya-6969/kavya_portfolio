/* -------------------------------------------------------------------------- */
/*  India organic stipple / dust point cloud                                  */
/*  Uses 2D fractal noise (fBm) + organic randomized blue-noise-like dart     */
/*  sampling inside an accurate India landmass silhouette (mainland, Jammu &  */
/*  Kashmir, Gujarat, Northeast, Andaman & Nicobar, Lakshadweep).             */
/*  NO rigid grid lattice and NO hard bright outline — pure editorial dust.   */
/* -------------------------------------------------------------------------- */

export interface Vec2 {
  x: number;
  y: number;
}

export interface IndiaMapData {
  positions: Float32Array;
  tones: Float32Array;
  alphas: Float32Array;
  mumbaiPos: Vec2;
  mumbaiZ: number;
  aspect: number;
}

// Accurate mainland India outline (lon, lat) traced counterclockwise from NW J&K.
const INDIA_MAINLAND: ReadonlyArray<readonly [number, number]> = [
  // Jammu & Kashmir / Ladakh northern crown
  [73.85, 34.45],
  [73.3, 34.95],
  [72.65, 35.95],
  [72.85, 36.75],
  [73.8, 36.98],
  [74.75, 37.05],
  [75.8, 36.68],
  [76.8, 36.05],
  [77.8, 35.7],
  [78.95, 35.8],
  [79.75, 35.35],
  [79.85, 34.4],
  [79.4, 33.45],
  [78.85, 32.65],
  // Himachal Pradesh, Uttarakhand & Nepal border
  [78.65, 31.8],
  [79.15, 31.15],
  [80.2, 30.65],
  [80.95, 30.1],
  [80.15, 29.15],
  [80.4, 28.65],
  [81.35, 28.15],
  [82.8, 27.65],
  [84.15, 27.25],
  [85.4, 26.8],
  [86.75, 26.52],
  [87.95, 26.42],
  // Sikkim & Siliguri Chicken's Neck
  [88.08, 27.25],
  [88.18, 27.98],
  [88.65, 28.1],
  [88.95, 27.68],
  [88.95, 27.1],
  [89.4, 26.78],
  [89.9, 26.72],
  // Bhutan southern edge into Arunachal Pradesh
  [91.05, 26.82],
  [91.95, 26.86],
  [92.08, 27.65],
  [93.1, 27.92],
  [93.95, 28.6],
  [94.75, 29.05],
  [95.65, 29.18],
  [96.3, 29.4],
  [96.85, 28.75],
  [97.35, 28.1],
  [97.05, 27.35],
  [96.3, 27.18],
  [95.45, 26.78],
  // Nagaland, Manipur, Mizoram, Tripura & Meghalaya
  [95.15, 26.15],
  [95.05, 25.4],
  [94.7, 24.6],
  [94.2, 23.75],
  [93.45, 23.35],
  [93.25, 22.4],
  [93.1, 21.96],
  [92.7, 22.02],
  [92.42, 22.9],
  [92.35, 23.9],
  [92.1, 24.1],
  [91.88, 23.45],
  [91.55, 22.98],
  [91.18, 23.45],
  [91.25, 24.08],
  [91.78, 24.78],
  [92.25, 25.1],
  [91.0, 25.25],
  [89.9, 25.35],
  [89.82, 26.0],
  [89.05, 26.25],
  [88.25, 25.95],
  // West Bengal border around Bangladesh down to Sundarbans
  [88.78, 25.1],
  [88.68, 24.2],
  [88.95, 23.0],
  [89.08, 21.75],
  // East coast: Odisha, Andhra Pradesh, Tamil Nadu to Kanyakumari
  [88.1, 21.62],
  [87.15, 21.48],
  [86.9, 20.82],
  [86.25, 19.95],
  [85.1, 19.25],
  [84.1, 18.45],
  [83.25, 17.65],
  [82.35, 16.92],
  [81.35, 16.05],
  [80.25, 15.25],
  [80.12, 14.35],
  [80.32, 13.45],
  [80.24, 12.6],
  [79.88, 11.55],
  [79.86, 10.35],
  [79.22, 9.28],
  [78.28, 8.75],
  [77.56, 8.08],
  // West coast: Kerala, Karnataka, Goa, Maharashtra
  [77.0, 8.4],
  [76.42, 9.45],
  [76.02, 10.65],
  [75.42, 11.88],
  [74.78, 12.95],
  [74.38, 14.1],
  [73.85, 15.35],
  [73.42, 16.5],
  [73.12, 17.7],
  [72.82, 19.0],
  [72.68, 20.4],
  // Gujarat: Gulf of Khambhat, Kathiawar/Saurashtra, Gulf of Kutch, Rann of Kutch
  [72.58, 21.65],
  [72.18, 21.62],
  [71.65, 20.9],
  [70.85, 20.75],
  [70.05, 21.15],
  [69.3, 21.75],
  [69.0, 22.2],
  [69.72, 22.48],
  [70.25, 22.92],
  [69.35, 22.86],
  [68.62, 23.22],
  [68.18, 23.75],
  [68.85, 24.18],
  [70.05, 24.38],
  [71.15, 24.65],
  // Rajasthan, Punjab & back to western J&K
  [70.8, 25.4],
  [70.05, 26.25],
  [69.52, 26.85],
  [70.18, 27.62],
  [71.25, 28.02],
  [72.6, 28.8],
  [73.75, 29.75],
  [74.42, 30.65],
  [74.55, 31.6],
  [75.1, 32.3],
  [74.45, 32.8],
  [73.95, 33.4],
  [73.75, 34.05],
];

// Subtle island coordinates (Andaman & Nicobar + Lakshadweep).
const ISLAND_CLUSTERS: ReadonlyArray<readonly [number, number]> = [
  // Andaman Islands
  [92.95, 13.45],
  [92.88, 12.95],
  [92.82, 12.45],
  [92.76, 11.95],
  [92.72, 11.55],
  [92.55, 10.75],
  // Nicobar Islands
  [92.78, 9.2],
  [93.35, 8.35],
  [93.55, 7.85],
  [93.82, 7.25],
  [93.85, 6.85],
  // Lakshadweep Islands
  [72.72, 11.12],
  [72.18, 10.82],
  [72.64, 10.58],
  [73.02, 10.06],
  [72.98, 9.75],
  [73.04, 8.29],
];

const CENTER_LON = 82.78;
const CENTER_LAT = 22.35;
const LON_SCALE = Math.cos((22.0 * Math.PI) / 180);
const SPAN = 29.8;

// Mumbai, Maharashtra (~19.076°N, 72.8777°E)
const MUMBAI_LON = 72.8777;
const MUMBAI_LAT = 19.076;

function project(lon: number, lat: number): Vec2 {
  return {
    x: ((lon - CENTER_LON) * LON_SCALE) / SPAN,
    y: (lat - CENTER_LAT) / SPAN,
  };
}

function pointInPolygon(x: number, y: number, poly: ReadonlyArray<Vec2>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

function polygonBounds(poly: ReadonlyArray<Vec2>): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, maxX, minY, maxY };
}

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Smooth 2D value noise + fractal Brownian motion (fBm) for organic stipple clusters. */
function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i += 1) {
    value += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.08;
    amp *= 0.48;
  }
  return value;
}

function reliefHeight(x: number, y: number): number {
  const macro = fbm2D(x * 7.5 + 3.1, y * 7.5 + 1.7);
  const micro = fbm2D(x * 18.0 - 2.4, y * 18.0 + 4.9);
  return (macro * 0.68 + micro * 0.32 - 0.48) * 0.036;
}

export function buildIndiaMapData(totalPoints: number, seed = 42): IndiaMapData {
  const poly = INDIA_MAINLAND.map(([lon, lat]) => project(lon, lat));
  const bounds = polygonBounds(poly);
  const mumbaiPos = project(MUMBAI_LON, MUMBAI_LAT);
  const mumbaiZ = reliefHeight(mumbaiPos.x, mumbaiPos.y) + 0.008;

  const positions = new Float32Array(totalPoints * 3);
  const tones = new Float32Array(totalPoints);
  const alphas = new Float32Array(totalPoints);
  const rng = seededRandom(seed);

  // Small natural island stipple budget (Andaman & Nicobar + Lakshadweep).
  const islandCount = Math.min(Math.max(80, Math.round(totalPoints * 0.011)), 280);
  const mainlandCount = Math.max(1, totalPoints - islandCount);

  let writeIdx = 0;
  const pushPoint = (x: number, y: number, z: number, tone: number, alpha: number): void => {
    if (writeIdx >= totalPoints) return;
    const b = writeIdx * 3;
    positions[b] = x;
    positions[b + 1] = y;
    positions[b + 2] = z;
    tones[writeIdx] = tone;
    alphas[writeIdx] = alpha;
    writeIdx += 1;
  };

  // 1. Subtle island stipple dots (Andaman & Nicobar + Lakshadweep).
  const projectedIslands = ISLAND_CLUSTERS.map(([lon, lat]) => project(lon, lat));
  for (let i = 0; i < islandCount; i += 1) {
    const island = projectedIslands[i % projectedIslands.length];
    const angle = rng() * Math.PI * 2;
    const r = Math.pow(rng(), 0.72) * 0.016;
    const x = island.x + Math.cos(angle) * r;
    const y = island.y + Math.sin(angle) * r * 1.25;
    const n = fbm2D(x * 20.0 + 1.3, y * 20.0 + 2.9);
    const tone = Math.min(0.82, 0.22 + n * 0.56);
    const alpha = 0.48 + 0.36 * n;
    pushPoint(x, y, reliefHeight(x, y), tone, alpha);
  }

  // 2. Organic rejection-sampled stipple inside the India landmass.
  //    Density modulated smoothly by multi-octave fBm noise for natural
  //    editorial topographic dust clusters — zero grid, zero moiré, zero hard outline.
  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  const maxAttempts = mainlandCount * 22;
  let attempts = 0;

  while (writeIdx < totalPoints && attempts < maxAttempts) {
    attempts += 1;
    const x = bounds.minX + rng() * spanX;
    const y = bounds.minY + rng() * spanY;
    if (!pointInPolygon(x, y, poly)) continue;

    // Multi-scale organic fractal noise for clustering & brightness variation.
    const macro = fbm2D(x * 6.8 + 4.2, y * 6.8 + 1.9);
    const detail = fbm2D(x * 16.5 - 3.7, y * 16.5 + 6.1);
    const fine = valueNoise2D(x * 42.0 + 11.2, y * 42.0 - 5.4);
    const combined = macro * 0.55 + detail * 0.30 + fine * 0.15;

    // Subtle organic density weighting (no bald gaps, just natural stipple breathing).
    const densityAccept = 0.38 + 0.62 * Math.pow(combined, 0.85);
    if (rng() > densityAccept) continue;

    // Very soft edge falloff (keeps coast recognizable without ANY white outline stroke).
    let minD2 = Infinity;
    for (let e = 0; e < poly.length; e += 1) {
      const a = poly[e];
      const b = poly[(e + 1) % poly.length];
      const d2 = distToSegmentSq(x, y, a.x, a.y, b.x, b.y);
      if (d2 < minD2) minD2 = d2;
    }
    const edgeDist = Math.sqrt(minD2);
    const softCoast = Math.min(1, edgeDist / 0.018);

    // Subtle bright pinpoint accents (~10% sparkling ridge clusters -> #d8d8dc)
    // mixed organically with soft dust dots (#5c5e64 – #8a8d94).
    const ridgeBoost = Math.pow(Math.max(0, combined - 0.50) / 0.42, 1.45);
    const sparkle = rng() < 0.09 + 0.14 * ridgeBoost ? 0.28 + rng() * 0.24 : 0;
    const tone = Math.min(0.92, Math.max(0.02, 0.08 + combined * 0.50 + ridgeBoost * 0.26 + sparkle));
    const alpha = Math.min(
      0.94,
      Math.max(0.32, (0.36 + 0.44 * combined + 0.16 * sparkle) * (0.68 + 0.32 * softCoast)),
    );

    // Gentle topographic Z height + tiny organic micro-scatter for subtle 3D hologram depth.
    const z = reliefHeight(x, y) + (rng() - 0.5) * 0.010;
    pushPoint(x, y, z, tone, alpha);
  }

  // Fallback fill if maxAttempts ended early (guarantees exact buffer length).
  while (writeIdx < totalPoints) {
    const x = bounds.minX + rng() * spanX;
    const y = bounds.minY + rng() * spanY;
    if (!pointInPolygon(x, y, poly)) continue;
    const n = fbm2D(x * 8.0 + 2.1, y * 8.0 + 3.4);
    pushPoint(x, y, reliefHeight(x, y), 0.12 + n * 0.48, 0.42 + n * 0.36);
  }

  return {
    positions,
    tones,
    alphas,
    mumbaiPos,
    mumbaiZ,
    aspect: spanX / Math.max(1e-6, spanY),
  };
}

