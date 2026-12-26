export const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aStart;
  attribute vec3 aGlobe;
  attribute vec3 aScatter;
  attribute vec3 aPositionIndia;
  attribute vec4 aSurface; // x: tone, y: alpha, z: size, w: softness
  attribute vec4 aAnim;    // x: delay, y: duration, z: swirl, w: arc
  attribute vec4 aMeta;    // x: phase, y: morphDelay, z: indiaTone, w: indiaAlpha

  uniform float uTime;
  uniform float uEntrance;
  uniform float uMorph;
  uniform float uScrollIndia;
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
  uniform float uIndiaScale;
  uniform float uIndiaX;
  uniform float uIndiaY;
  uniform float uIndiaTilt;
  uniform vec2 uIndiaLightPos;
  uniform float uIndiaLightRadius;
  uniform float uIndiaLightStrength;
  uniform float uDpr;
  uniform float uMotion;

  varying float vTone;
  varying float vAlpha;
  varying float vHeat;
  varying float vSpotlight;
  varying float vSoft;
  varying float vIndiaMix;
  varying float vGlobeMix;
  varying float vGlobeGlow;

  void main() {
    float aTone = aSurface.x;
    float aAlpha = aSurface.y;
    float aSize = aSurface.z;
    float aSoft = aSurface.w;

    float aDelay = aAnim.x;
    float aDuration = aAnim.y;
    float aSwirl = aAnim.z;
    float aArc = aAnim.w;

    float aPhase = aMeta.x;
    float aMorphDelay = aMeta.y;
    float aIndiaTone = aMeta.z;
    float aIndiaAlpha = aMeta.w;

    // Stage 1: Entrance swirl from a loose shell into the portrait lattice.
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

    // Stage 2: Scroll-to-globe morph.
    float pm = clamp((uMorph - aMorphDelay) / 0.72, 0.0, 1.0);
    float emGlobe = pm * pm * (3.0 - 2.0 * pm);
    float ga = uGlobeSpin;
    float gc = cos(ga);
    float gs = sin(ga);
    vec3 gn = vec3(
      aGlobe.x * gc + aGlobe.z * gs,
      aGlobe.y,
      -aGlobe.x * gs + aGlobe.z * gc
    );
    vec3 gp = gn * uGlobeRadius + vec3(0.0, uGlobeY, 0.0);
    float arcM = sin(3.14159265 * emGlobe);
    vec3 globeStagePos = mix(pos, gp, emGlobe) + aScatter * arcM;
    globeStagePos.z += arcM * 0.2;

    // Stage 3: Scroll-to-India organic stipple map (tilted gently backward).
    float pi = clamp((uScrollIndia - aMorphDelay * 0.75) / 0.75, 0.0, 1.0);
    float emIndia = pi * pi * (3.0 - 2.0 * pi);

    float tiltX = uIndiaTilt;
    float cx = cos(tiltX);
    float sx = sin(tiltX);
    vec3 ipLocal = aPositionIndia * uIndiaScale;
    vec3 ipTilted = vec3(
      ipLocal.x,
      ipLocal.y * cx - ipLocal.z * sx,
      ipLocal.y * sx + ipLocal.z * cx
    );
    ipTilted.x += uIndiaX;
    ipTilted.y += uIndiaY;

    float arcI = sin(3.14159265 * emIndia);
    vec3 finalPos = mix(globeStagePos, ipTilted, emIndia) + aScatter * arcI * 0.45;
    finalPos.z += arcI * 0.14;

    // Displacement applies strictly to Hero portrait (Globe & India keep positions locked).
    float canDisplace = 1.0 - smoothstep(0.10, 0.36, uMorph);
    float isGlobeMode = emGlobe * (1.0 - smoothstep(0.06, 0.36, emIndia));
    float isIndiaMode = smoothstep(0.25, 0.72, uScrollIndia);

    float heat = 0.0;
    float globeShimmer = 0.0;
    float spotlight = 0.0;

    if (uHoverStrength > 0.001 && (canDisplace > 0.001 || isGlobeMode > 0.001)) {
      vec2 d = finalPos.xy - uHover;
      float d2 = dot(d, d);
      float r2 = uHoverRadius * uHoverRadius;
      if (d2 < r2) {
        float f = 1.0 - d2 / r2;
        float g = f * f * uHoverStrength;

        // Hero portrait: soft radial shimmer & gentle depth lift.
        if (canDisplace > 0.001) {
          vec2 dir = d * inversesqrt(d2 + 0.0001);
          vec2 perp = vec2(-dir.y, dir.x);
          float swirl = (aPhase - 0.5) * 2.0;
          finalPos.xy += (dir * 0.007 + perp * swirl * 0.022) * g * canDisplace;
          finalPos.z += g * 0.065 * canDisplace;
          heat = max(heat, g * (0.55 + 0.45 * aPhase) * canDisplace);
        }

        // Globe: pure brightness lift up to crisp #ffffff (zero push / no hole).
        if (isGlobeMode > 0.001) {
          globeShimmer = max(globeShimmer, pow(f, 1.35) * uHoverStrength * isGlobeMode);
        }
      }
    }

    // Broad, sweeping regional illumination wave across the solid locked India map.
    if (isIndiaMode > 0.001 && uIndiaLightStrength > 0.001) {
      float lightDist = length(finalPos.xy - uIndiaLightPos) / max(uIndiaLightRadius, 0.001);
      float region = 1.0 - smoothstep(0.0, 1.0, clamp(lightDist, 0.0, 1.0));
      spotlight = pow(region, 1.2) * uIndiaLightStrength * isIndiaMode;
    }

    // Subtle click ripple wave — Hero pushes softly; Globe pulses purely with white light.
    if (canDisplace > 0.001 || isGlobeMode > 0.001) {
      for (int i = 0; i < 2; i++) {
        vec4 rp = uRipples[i];
        if (rp.w > 0.001) {
          float age = rp.z;
          float ring = uRippleSpeed * age + 0.03;
          vec2 d = finalPos.xy - rp.xy;
          float dist = length(d) + 0.00001;
          if (abs(dist - ring) < uRippleWidth * 4.0) {
            float bw = uRippleWidth * (0.82 + 0.55 * (1.0 - age / uRippleLife));
            float band = exp(-pow((dist - ring) / bw, 2.0));
            float fade = pow(max(1.0 - age / uRippleLife, 0.0), 1.6);
            if (canDisplace > 0.001) {
              float push = uRippleAmp * band * fade * rp.w * canDisplace;
              finalPos.xy += (d / dist) * push;
              finalPos.z += push * 0.3;
              heat = max(heat, band * fade * rp.w * 0.72 * canDisplace);
            }
            if (isGlobeMode > 0.001) {
              globeShimmer = max(globeShimmer, band * fade * rp.w * 0.92 * isGlobeMode);
            }
          }
        }
      }
    }

    // Always-illuminated pure monochrome Globe lighting:
    // bright neutral silver resting dots, luminous front face, continuous crisp rim glow.
    vec3 lightDir = normalize(vec3(-0.38, 0.48, 0.78));
    float keyLight = 0.5 + 0.5 * dot(gn, lightDir);
    float frontFace = smoothstep(-0.4, 0.85, gn.z);
    float rim = pow(1.0 - abs(gn.z), 2.2);
    float polar = 1.0 - 0.28 * smoothstep(0.76, 0.99, abs(gn.y));
    float gTone = clamp(0.46 + 0.32 * frontFace + 0.24 * keyLight + 0.42 * rim, 0.0, 1.0);
    float gFrontVis = mix(0.48, 0.96, smoothstep(-0.65, 0.22, gn.z));
    float gAlpha = clamp((gFrontVis * polar) + 0.30 * rim, 0.38, 1.0);

    // Combine portrait -> always-lit globe -> organic India stipple seamlessly.
    float shimmer = 1.0 + uMotion * 0.03 * sin(uTime * 1.15 + aPhase * 6.2831853);
    float globePulse = 1.0 + uMotion * 0.045 * sin(uTime * 1.35 + aPhase * 6.2831853);
    float baseTone = mix(aTone, gTone, emGlobe);
    float baseAlpha = mix(aAlpha * shimmer, gAlpha * globePulse, emGlobe);
    float baseSoft = mix(aSoft, 0.14, emGlobe);

    float iTone = clamp(aIndiaTone, 0.0, 1.0);
    float iAlpha = clamp(aIndiaAlpha * 0.94 + spotlight * 0.44, 0.38, 1.0);
    float iSoft = mix(0.16, 0.0, smoothstep(0.50, 0.90, aIndiaTone) * 0.55 + spotlight * 0.9);

    float tone = mix(baseTone, iTone, emIndia);
    float globeDotFade = 1.0 - smoothstep(0.18, 0.68, emGlobe) * (1.0 - smoothstep(0.06, 0.48, emIndia));
    float alpha = mix(baseAlpha, iAlpha, emIndia) * globeDotFade;
    float softness = mix(baseSoft, iSoft, emIndia);

    // Gentle silver lift on Hero hover/ripple.
    tone = mix(tone, min(1.0, tone + 0.15), heat);
    alpha = mix(alpha, min(1.0, alpha + 0.12), heat);
    softness = mix(softness, 0.0, clamp(heat * 0.85, 0.0, 1.0));

    // Crisp pure-white lift on Globe hover shimmer & click ripple ring.
    tone = clamp(tone + globeShimmer * 0.55, 0.0, 1.0);
    alpha = clamp(alpha + globeShimmer * 0.32, 0.0, 1.0);

    vTone = clamp(tone, 0.0, 1.0);
    vAlpha = clamp(alpha, 0.0, 1.0);
    vHeat = clamp(heat, 0.0, 1.0);
    vSpotlight = clamp(spotlight, 0.0, 1.0);
    vSoft = clamp(softness, 0.0, 1.0);
    vIndiaMix = emIndia;
    vGlobeMix = isGlobeMode;
    vGlobeGlow = clamp(isGlobeMode * (0.65 * (0.55 + 0.45 * gTone) + globeShimmer * 0.45), 0.0, 1.0);

    vec4 mv = modelViewMatrix * vec4(finalPos, 1.0);
    gl_Position = projectionMatrix * mv;

    // Razor-sharp tiny pinpoints:
    // - Hero: 1.2 - 2.0 CSS px
    // - Globe: crisp luminous core + extra room for soft pure-white monochrome bloom (2.2 - 3.6 CSS px)
    // - India organic stipple: razor-sharp 0.92 - 1.54 CSS px, +0.40px gentle lift under sweeping light
    float persp = 10.0 / max(-mv.z, 0.5);
    float heroPt = clamp(aSize * (1.0 + 0.08 * heat) * persp, 1.2, 2.0);
    float globePt = clamp((2.35 + 1.15 * gTone + globeShimmer * 0.72) * persp, 1.85, 4.1);
    float heroGlobePt = mix(heroPt, globePt, isGlobeMode);
    float indiaPt = clamp((0.92 + 0.62 * aIndiaTone + spotlight * 0.40) * persp, 0.92, 2.02);
    gl_PointSize = mix(heroGlobePt, indiaPt, emIndia) * uDpr;
  }
`;

export const FRAGMENT_SHADER = /* glsl */ `
  varying float vTone;
  varying float vAlpha;
  varying float vHeat;
  varying float vSpotlight;
  varying float vSoft;
  varying float vIndiaMix;
  varying float vGlobeMix;
  varying float vGlobeGlow;

  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d = length(q) * 2.0;

    // Razor-sharp circular core for Hero/India; crisp core + soft white bloom halo for Globe.
    float innerEdge = mix(0.76, 0.52, vSoft);
    float crispDot = 1.0 - smoothstep(innerEdge, 0.99, d);

    float globeCore = 1.0 - smoothstep(0.32, 0.52, d);
    float globeHalo = exp(-d * d * 4.4) * vGlobeGlow * 0.72;
    float edge = mix(crispDot, clamp(globeCore + globeHalo, 0.0, 1.0), vGlobeMix);
    if (edge <= 0.002) discard;

    // Portrait ramp: #80848c -> #f2f2f5
    vec3 pgFloor = vec3(0.502, 0.518, 0.549);
    vec3 pgHigh = vec3(0.949, 0.949, 0.961);
    vec3 pgCol = mix(pgFloor, pgHigh, vTone);

    // Always-illuminated pure monochrome Globe ramp: #9ea2aa -> #d0d3d8 -> #ffffff
    vec3 pureWhite = vec3(1.0, 1.0, 1.0);
    vec3 globeRest = mix(vec3(0.620, 0.635, 0.667), vec3(0.816, 0.827, 0.847), clamp(vTone * 1.35, 0.0, 1.0));
    vec3 globeCol = mix(globeRest, pureWhite, smoothstep(0.45, 0.98, vTone));
    globeCol = mix(globeCol, pureWhite, clamp(vGlobeGlow * 0.48, 0.0, 0.75));

    // Clearly legible resting India stipple ramp: #7c8088 -> #a6aab2
    vec3 indiaRestLow = vec3(0.486, 0.502, 0.533);
    vec3 indiaRestHigh = vec3(0.651, 0.667, 0.698);
    vec3 indiaRestCol = mix(indiaRestLow, indiaRestHigh, vTone);

    // Crisp bright illuminated white ramp: #f0f2f5 -> #ffffff
    vec3 indiaLitLow = vec3(0.941, 0.949, 0.961);
    vec3 indiaLitCol = mix(indiaLitLow, pureWhite, clamp(vTone * 0.8 + 0.2, 0.0, 1.0));
    vec3 indiaCol = mix(indiaRestCol, indiaLitCol, clamp(vSpotlight * 1.06, 0.0, 1.0));

    vec3 baseCol = mix(pgCol, globeCol, vGlobeMix);
    vec3 col = mix(baseCol, indiaCol, vIndiaMix);
    col = mix(col, pureWhite, clamp(vHeat * 0.34, 0.0, 0.34));

    float outAlpha = clamp(edge * max(vAlpha, 0.0), 0.0, 1.0);
    gl_FragColor = vec4(col, outAlpha);
  }
`;

/* Continuous soft pure-white atmospheric rim halo behind the 3D Dotted Globe (aberration = 0). */
export const GLOBE_HALO_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const GLOBE_HALO_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  uniform float uGlow;
  varying vec2 vUv;

  void main() {
    // Quad spans [-1.52, +1.52] radii so r = 1.0 lands right on the sphere limb.
    float r = length(vUv * 2.0 - 1.0) * 1.52;
    if (r >= 1.50) discard;

    float innerVeil = (0.045 + 0.12 * pow(clamp(r, 0.0, 1.0), 2.3)) * (1.0 - smoothstep(0.98, 1.08, r));
    float rimGlow = 0.28 * exp(-pow((r - 0.99) / 0.10, 2.0));
    float outerBloom = 0.18 * exp(-pow(max(r - 0.98, 0.0) / 0.24, 2.0)) * smoothstep(0.82, 1.0, r);
    float fadeEdge = 1.0 - smoothstep(1.28, 1.50, r);

    float a = clamp((innerVeil + rimGlow + outerBloom) * fadeEdge * uGlow * uOpacity, 0.0, 0.42);
    if (a <= 0.002) discard;
    gl_FragColor = vec4(1.0, 1.0, 1.0, a);
  }
`;

/* 3D Z-axis line rising perpendicular from Mumbai surface point -> white tip. */
export const PIN_LINE_VERTEX = /* glsl */ `
  attribute float aT;
  varying float vT;

  void main() {
    vT = aT;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const PIN_LINE_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying float vT;

  void main() {
    // Subtle vertical gradient: rgba(255,255,255,0.25) at base -> #ffffff at tip.
    float alpha = mix(0.25, 1.0, vT) * uOpacity;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(1.0, 1.0, 1.0, alpha);
  }
`;

/* Tiny crisp anchor dot on Mumbai surface + sharp dot at top tip. */
export const PIN_DOT_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aKind; // 0: glowing base anchor dot, 1: crisp tip dot
  uniform float uDpr;
  varying float vKind;

  void main() {
    vKind = aKind;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uDpr;
  }
`;

export const PIN_DOT_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying float vKind;

  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d = length(q) * 2.0;

    if (vKind < 0.5) {
      // Subtle glowing anchor dot on Mumbai surface.
      float core = 1.0 - smoothstep(0.24, 0.42, d);
      float glow = exp(-d * d * 8.0) * 0.48;
      float a = clamp((core + glow) * uOpacity, 0.0, 1.0);
      if (a <= 0.004) discard;
      gl_FragColor = vec4(1.0, 1.0, 1.0, a);
      return;
    }

    // Bright razor-sharp pure white dot at the top tip with crisp micro-halo.
    float core = 1.0 - smoothstep(0.56, 0.86, d);
    float halo = exp(-d * d * 5.2) * 0.35;
    float a = clamp((core + halo) * uOpacity, 0.0, 1.0);
    if (a <= 0.004) discard;
    gl_FragColor = vec4(1.0, 1.0, 1.0, a);
  }
`;
