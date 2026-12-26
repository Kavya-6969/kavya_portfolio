/* -------------------------------------------------------------------------- */
/*  Globe Binary ("01") Glyph Atlas, Fibonacci Sphere & Monochrome Shaders.   */
/*  Strictly black, white, and neutral grays (aberration = 0).                */
/* -------------------------------------------------------------------------- */

import * as THREE from 'three';

const ATLAS_WIDTH = 512;
const ATLAS_HEIGHT = 256;
const CELL_WIDTH = ATLAS_WIDTH / 2;
const FONT_SPEC = '700 184px "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export interface BinaryAtlasHandle {
  texture: THREE.CanvasTexture;
  refreshWhenFontReady: () => void;
  dispose: () => void;
}

function drawBinaryCells(ctx: CanvasRenderingContext2D): void {
  ctx.clearRect(0, 0, ATLAS_WIDTH, ATLAS_HEIGHT);
  ctx.fillStyle = '#ffffff';
  ctx.font = FONT_SPEC;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const chars: readonly ['0', '1'] = ['0', '1'];
  for (let i = 0; i < 2; i += 1) {
    const ch = chars[i];
    const cx = i * CELL_WIDTH + CELL_WIDTH * 0.5;
    const cy = ATLAS_HEIGHT * 0.5;
    const metrics = ctx.measureText(ch);
    const hasBox =
      typeof metrics.actualBoundingBoxAscent === 'number' &&
      typeof metrics.actualBoundingBoxDescent === 'number';
    const offset = hasBox
      ? (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) * 0.08
      : 4;
    ctx.fillText(ch, cx, cy + offset);
  }
}

export function createBinaryAtlas(maxAnisotropy = 4): BinaryAtlasHandle {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = ATLAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (ctx) drawBinaryCells(ctx);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(4, Math.max(1, maxAnisotropy));
  texture.needsUpdate = true;

  let disposed = false;

  const refreshWhenFontReady = (): void => {
    if (typeof document === 'undefined' || !('fonts' in document)) return;
    void document.fonts
      .load(FONT_SPEC)
      .then(() => {
        if (disposed || !ctx) return;
        drawBinaryCells(ctx);
        texture.needsUpdate = true;
      })
      .catch(() => {
        // Fallback monospace atlas remains active silently.
      });
  };

  return {
    texture,
    refreshWhenFontReady,
    dispose: () => {
      disposed = true;
      texture.dispose();
    },
  };
}

/**
 * Generates an evenly spaced Fibonacci unit sphere so every 0/1 glyph has clean
 * breathing room around it at every rotation angle (zero clumping).
 */
export function buildFibonacciGlobeGeometry(count = 1650): THREE.BufferGeometry {
  const positions = new Float32Array(count * 3);
  const meta = new Float32Array(count * 2); // x: random seed [0..1], y: vertex index
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  let rng = 133791;
  const nextRand = (): number => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) / count;
    const y = 1 - 2 * t;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;

    const b = i * 3;
    positions[b] = Math.cos(theta) * r;
    positions[b + 1] = y;
    positions[b + 2] = Math.sin(theta) * r;

    const m = i * 2;
    meta[m] = nextRand();
    meta[m + 1] = i;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aMeta', new THREE.BufferAttribute(meta, 2));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 12);
  return geometry;
}

export const GLOBE_GLYPH_VERTEX = /* glsl */ `
  attribute vec2 aMeta; // x: seed, y: index

  uniform float uTime;
  uniform float uGlyphTime;
  uniform float uGlobeRadius;
  uniform float uGlobeSpin;
  uniform float uGlobeY;
  uniform float uOpacity;
  uniform float uDpr;
  uniform float uSizeScale;
  uniform float uMotion;
  uniform vec2 uHover;
  uniform float uHoverStrength;
  uniform float uHoverRadius;
  uniform vec4 uRipples[2];
  uniform float uRippleSpeed;
  uniform float uRippleWidth;
  uniform float uRippleLife;

  varying float vBit;
  varying float vTone;
  varying float vAlpha;
  varying float vGlow;

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  void main() {
    float seed = aMeta.x;
    float idx = aMeta.y;

    // Continuous smooth 3D rotation around the Y axis.
    float c = cos(uGlobeSpin);
    float s = sin(uGlobeSpin);
    vec3 gn = vec3(
      position.x * c + position.z * s,
      position.y,
      -position.x * s + position.z * c
    );
    vec3 pos = gn * uGlobeRadius + vec3(0.0, uGlobeY, 0.0);

    // Non-displacing hover glow & accelerated scramble (no push / no hole).
    float hoverBoost = 0.0;
    if (uHoverStrength > 0.001) {
      vec2 d = pos.xy - uHover;
      float d2 = dot(d, d);
      float r2 = uHoverRadius * uHoverRadius;
      if (d2 < r2) {
        float f = 1.0 - d2 / r2;
        hoverBoost = pow(f, 1.35) * uHoverStrength;
      }
    }

    // Expanding radial click burst shockwave ring across the sphere (pure light + scramble).
    float ringBoost = 0.0;
    for (int i = 0; i < 2; i++) {
      vec4 rp = uRipples[i];
      if (rp.w > 0.001) {
        float age = rp.z;
        float ringR = uRippleSpeed * age + 0.04;
        float dist = length(pos.xy - rp.xy);
        if (abs(dist - ringR) < uRippleWidth * 4.0) {
          float bw = uRippleWidth * (0.85 + 0.55 * (1.0 - age / uRippleLife));
          float band = exp(-pow((dist - ringR) / bw, 2.0));
          float fade = pow(max(1.0 - age / uRippleLife, 0.0), 1.5);
          ringBoost = max(ringBoost, band * fade * rp.w);
        }
      }
    }

    // Continuous active '0' <-> '1' scrambling (scramble = 0.5) + hover/click speedup.
    float baseRate = (0.65 + seed * 1.15) * 1.05;
    float scrambleRate = baseRate + hoverBoost * 4.6 + ringBoost * 9.5;
    float tick = floor(uGlyphTime * scrambleRate + seed * 37.0);
    vBit = step(0.5, hash11(idx * 13.37 + tick * 7.91 + seed * 101.3));

    // Occasional crisp pure-white flicker flashes (flicker = 0.4).
    float flickTick = floor(uGlyphTime * (1.8 + seed * 2.2) + idx * 0.37);
    float flick = smoothstep(0.78, 0.99, hash11(idx * 4.19 + flickTick * 11.73)) * 0.4 * uMotion;

    // Always-illuminated pure monochrome lighting:
    // bright neutral silver resting glyphs (#9ea2aa-#d0d3d8), crisp white front + outer rim.
    vec3 lightDir = normalize(vec3(-0.36, 0.46, 0.81));
    float key = 0.5 + 0.5 * dot(gn, lightDir);
    float front = smoothstep(-0.55, 0.72, gn.z);
    float rim = pow(1.0 - abs(gn.z), 2.1);

    float breathe = 1.0 + uMotion * 0.04 * sin(uTime * 1.25 + seed * 6.2831853);
    float tone = clamp(0.32 + 0.36 * front + 0.22 * key + 0.40 * rim + flick + hoverBoost * 0.65 + ringBoost * 0.95, 0.0, 1.0);
    float baseAlpha = mix(0.46, 0.92, smoothstep(-0.85, 0.22, gn.z));
    float alpha = clamp((baseAlpha + 0.22 * rim + flick * 0.4 + hoverBoost * 0.30 + ringBoost * 0.45) * breathe * uOpacity, 0.0, 1.0);

    vTone = tone;
    vAlpha = alpha;
    vGlow = clamp((0.35 + 0.40 * front + 0.55 * rim + flick * 0.8 + hoverBoost * 0.75 + ringBoost * 1.0) * 0.6, 0.0, 1.0);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // Depth-scaled legible monospace size: ~6px back tapering smoothly up to ~11px front.
    float persp = 10.0 / max(-mv.z, 0.5);
    float depthSize = mix(5.9, 10.4, smoothstep(-0.95, 0.95, gn.z));
    float boostSize = (flick * 1.4 + hoverBoost * 1.5 + ringBoost * 2.2);
    gl_PointSize = clamp((depthSize + boostSize) * uSizeScale * persp, 4.8, 13.8) * uDpr;
  }
`;

export const GLOBE_GLYPH_FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;

  varying float vBit;
  varying float vTone;
  varying float vAlpha;
  varying float vGlow;

  void main() {
    // Flip Y because WebGL gl_PointCoord originates at top-left while CanvasTexture has flipY=true.
    vec2 padded = (gl_PointCoord - 0.5) * 1.18 + 0.5;
    if (padded.x < 0.0 || padded.x > 1.0 || padded.y < 0.0 || padded.y > 1.0) discard;

    float cellX = clamp(padded.x, 0.02, 0.98);
    float cellY = clamp(1.0 - padded.y, 0.02, 0.98);
    vec2 atlasUv = vec2((vBit + cellX) * 0.5, cellY);

    // Crisp monochrome digit + free mipmapped soft pure-white halo (zero color tint, aberration = 0).
    float crisp = texture2D(uAtlas, atlasUv).r;
    float halo = texture2D(uAtlas, atlasUv, 2.5).r * vGlow * 0.55;
    float shape = clamp(crisp + halo * (1.0 - crisp * 0.55), 0.0, 1.0);
    if (shape <= 0.02) discard;

    // Strictly black, white, and neutral grayscale palette: #9ea2aa -> #d0d3d8 -> #ffffff
    vec3 restLow = vec3(0.620, 0.635, 0.667);   // #9ea2aa
    vec3 restHigh = vec3(0.816, 0.827, 0.847);  // #d0d3d8
    vec3 nearWhite = vec3(0.949, 0.949, 0.961); // #f2f2f5
    vec3 pureWhite = vec3(1.0, 1.0, 1.0);       // #ffffff

    vec3 col = mix(restLow, restHigh, smoothstep(0.0, 0.55, vTone));
    col = mix(col, nearWhite, smoothstep(0.45, 0.82, vTone));
    col = mix(col, pureWhite, smoothstep(0.75, 1.0, vTone));

    float outAlpha = clamp(shape * vAlpha, 0.0, 1.0);
    if (outAlpha <= 0.005) discard;
    gl_FragColor = vec4(col, outAlpha);
  }
`;
