export const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aStart;
  attribute vec3 aGlobe;
  attribute vec3 aScatter;
  attribute float aTone;
  attribute float aAlpha;
  attribute float aSize;
  attribute float aSoft;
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
  varying float vSoft;

  void main() {
    // Entrance: smooth swirl from a loose shell into the portrait lattice.
    float pEnt = clamp((uEntrance - aDelay) / aDuration, 0.0, 1.0);
    float eEnt = 1.0 - pow(1.0 - pEnt, 3.0);
    float th = aSwirl * (1.0 - eEnt);
    float cs = cos(th);
    float sn = sin(th);
    vec3 startPos = vec3(
      aStart.x * cs + aStart.z * sn,
      aStart.y,
      -aStart.x * sn + aStart.z * cs
    );
    vec3 pos = mix(startPos, position, eEnt);
    pos.y += sin(3.14159265 * eEnt) * aArc;

    // Hover: gentle radial shimmer and micro-scatter without punching a hole.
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
        pos.xy += (dir * 0.007 + perp * swirl * 0.022) * g;
        pos.z += g * 0.065;
        heat = max(heat, g * (0.55 + 0.45 * aPhase));
      }
    }

    // Click pulse: subtle radial ripple wave across the lattice.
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
          heat = max(heat, band * fade * rp.w * 0.72);
        }
      }
    }

    // Scroll-to-globe morph driven by uMorph (from single lerped scroll value).
    float pm = clamp((uMorph - aMorphDelay) / 0.72, 0.0, 1.0);
    float em = pm * pm * (3.0 - 2.0 * pm);
    float ga = uGlobeSpin;
    float gc = cos(ga);
    float gs = sin(ga);
    vec3 gn = vec3(
      aGlobe.x * gc + aGlobe.z * gs,
      aGlobe.y,
      -aGlobe.x * gs + aGlobe.z * gc
    );
    vec3 gp = gn * uGlobeRadius + vec3(0.0, uGlobeY, 0.0);
    float arcM = sin(3.14159265 * em);
    vec3 finalPos = mix(pos, gp, em) + aScatter * arcM;
    finalPos.z += arcM * 0.2;

    // Globe lighting: directional key light, subtle limb highlight, soft poles.
    vec3 lightDir = normalize(vec3(-0.48, 0.58, 0.66));
    float light = 0.36 + 0.64 * max(dot(gn, lightDir), 0.0);
    float facing = smoothstep(-0.26, 0.2, gn.z);
    float rim = pow(1.0 - clamp(gn.z, 0.0, 1.0), 3.4);
    float polar = 1.0 - 0.96 * smoothstep(0.56, 0.97, abs(gn.y));
    float gTone = clamp(0.26 + 0.62 * light + 0.14 * rim, 0.0, 1.0);
    float gAlpha = facing * polar * clamp(0.36 + 0.64 * light + 0.18 * rim, 0.0, 1.0);

    // Subtle organic shimmer during idle state.
    float shimmer = 1.0 + uMotion * 0.03 * sin(uTime * 1.15 + aPhase * 6.2831853);
    float tone = mix(aTone, gTone, em);
    float alpha = mix(aAlpha * shimmer, gAlpha, em);
    float softness = mix(aSoft, 0.16, em);

    // Gentle silver lift on hover shimmer and click ripple.
    tone = mix(tone, min(1.0, tone + 0.15), heat);
    alpha = mix(alpha, min(1.0, alpha + 0.12), heat);
    softness = mix(softness, 0.0, clamp(heat * 0.85, 0.0, 1.0));

    vTone = clamp(tone, 0.0, 1.0);
    vAlpha = clamp(alpha, 0.0, 1.0);
    vHeat = clamp(heat, 0.0, 1.0);
    vSoft = clamp(softness, 0.0, 1.0);

    vec4 mv = modelViewMatrix * vec4(finalPos, 1.0);
    gl_Position = projectionMatrix * mv;

    // Evenly luminous crisp pinpoints: 1.2 - 2.0 CSS px.
    float persp = 10.0 / max(-mv.z, 0.5);
    float baseSize = mix(aSize, 1.26 + 0.58 * gTone, em);
    float size = baseSize * (1.0 + 0.08 * heat);
    gl_PointSize = clamp(size * persp, 1.2, 2.0) * uDpr;
  }
`;

export const FRAGMENT_SHADER = /* glsl */ `
  varying float vTone;
  varying float vAlpha;
  varying float vHeat;
  varying float vSoft;

  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d = length(q) * 2.0;

    // Crisp circular pinpoints across the face; gently softer on lower edges/hair.
    float innerEdge = mix(0.76, 0.54, vSoft);
    float edge = 1.0 - smoothstep(innerEdge, 0.99, d);
    if (edge <= 0.001) discard;

    // Luminous matte-silver ramp (never disappears into #18191c):
    //   0.00 -> #7e8188 (minimum floor: dimmest neck/shoulder dot)
    //   0.48 -> #b5b8c0 (upper neck/shoulder/chest highlights)
    //   0.64 -> #c8cad0 (facial mid-shadow)
    //   1.00 -> #f2f2f5 (bright focal face highlights)
    vec3 floorCol = vec3(0.494, 0.506, 0.533);
    vec3 highlight = vec3(0.949, 0.949, 0.961);
    vec3 glint = vec3(0.980, 0.984, 0.992);

    vec3 col = mix(floorCol, highlight, vTone);
    col = mix(col, glint, clamp(vHeat * 0.34, 0.0, 0.34));

    // Guarantee a solid visibility floor for every dot inside the silhouette.
    float outAlpha = clamp(edge * max(vAlpha, 0.0), 0.0, 1.0);
    gl_FragColor = vec4(col, outAlpha);
  }
`;
