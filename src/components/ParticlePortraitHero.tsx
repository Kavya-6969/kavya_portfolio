import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  buildPortraitData,
  clamp,
  FRAME,
  loadImage,
  pickQuality,
  PORTRAIT_HEIGHT,
  PORTRAIT_IMAGE_URL,
  PORTRAIT_MASK_URL,
  smoothstep,
} from '../portrait/buildPortraitData';
import { createCometCursor } from '../portrait/cometCursor';
import { buildIndiaMapData } from '../portrait/indiaMap';
import {
  FRAGMENT_SHADER,
  PIN_DOT_FRAGMENT,
  PIN_DOT_VERTEX,
  PIN_LINE_FRAGMENT,
  PIN_LINE_VERTEX,
  VERTEX_SHADER,
} from '../portrait/shaders';

const MAX_DPR = 1.5;
const RIPPLE_LIFE = 1.45;
const SPRING_HOVER = 140;
const DAMP_HOVER = 17.5;
const CAMERA_Z = 10;
const CAMERA_FOV = 30;

interface RippleEntry {
  x: number;
  y: number;
  start: number;
}

function detectSoftwareGl(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const name = debugExt
      ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    return /swiftshader|llvmpipe|software|mesa offscreen/i.test(name);
  } catch {
    return false;
  }
}

export function ParticlePortraitHero() {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cometCanvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const heroLabelsRef = useRef<HTMLDivElement>(null);
  const heroLeftRef = useRef<HTMLSpanElement>(null);
  const heroRightRef = useRef<HTMLSpanElement>(null);
  const arcSvgRef = useRef<SVGSVGElement>(null);
  const arcLeftRef = useRef<SVGGElement>(null);
  const arcRightRef = useRef<SVGGElement>(null);
  const arcLeftPathRef = useRef<SVGPathElement>(null);
  const arcRightPathRef = useRef<SVGPathElement>(null);
  const indiaLabelRef = useRef<HTMLDivElement>(null);
  const indiaTitleRef = useRef<HTMLParagraphElement>(null);
  const mumbaiLabelRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const cometCanvas = cometCanvasRef.current;
    const status = statusRef.current;
    const heroLabels = heroLabelsRef.current;
    const heroLeft = heroLeftRef.current;
    const heroRight = heroRightRef.current;
    const arcSvg = arcSvgRef.current;
    const arcLeft = arcLeftRef.current;
    const arcRight = arcRightRef.current;
    const arcLeftPath = arcLeftPathRef.current;
    const arcRightPath = arcRightPathRef.current;
    const indiaLabel = indiaLabelRef.current;
    const indiaTitle = indiaTitleRef.current;
    const mumbaiLabel = mumbaiLabelRef.current;

    if (
      !stage ||
      !canvas ||
      !cometCanvas ||
      !status ||
      !heroLabels ||
      !heroLeft ||
      !heroRight ||
      !arcSvg ||
      !arcLeft ||
      !arcRight ||
      !arcLeftPath ||
      !arcRightPath ||
      !indiaLabel ||
      !indiaTitle ||
      !mumbaiLabel
    ) {
      return;
    }

    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    window.scrollTo(0, 0);

    let cancelled = false;
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = reducedMotionQuery.matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: false,
        powerPreference: 'high-performance',
      });
    } catch {
      stage.classList.add('is-failed', 'is-ready');
      status.textContent =
        'WebGL is required to render the particle portrait. Please enable hardware acceleration or try a modern browser.';
      return;
    }

    const isSoftwareGl = detectSoftwareGl(renderer);
    const comet = createCometCursor(cometCanvas);

    let geometry: THREE.BufferGeometry | null = null;
    let dotMaterial: THREE.ShaderMaterial | null = null;
    let pinLineGeo: THREE.BufferGeometry | null = null;
    let pinLineMat: THREE.ShaderMaterial | null = null;
    let pinDotGeo: THREE.BufferGeometry | null = null;
    let pinDotMat: THREE.ShaderMaterial | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let stageObserver: IntersectionObserver | null = null;
    let frameHandle = 0;
    let paceTimer = 0;
    let resizeTimer = 0;
    let liveTimer = 0;
    let running = false;
    let started = false;
    let stageInView = true;

    const cleanupListeners: Array<() => void> = [];

    const on = <K extends keyof WindowEventMap>(
      target: Window | Document | HTMLElement,
      type: K | string,
      handler: EventListenerOrEventListenerObject,
      options?: AddEventListenerOptions,
    ): void => {
      target.addEventListener(type, handler, options);
      cleanupListeners.push(() => target.removeEventListener(type, handler, options));
    };

    const boot = async (): Promise<void> => {
      const requestedPoints = pickQuality();
      let photo: HTMLImageElement;
      let maskImage: HTMLImageElement | null;

      try {
        [photo, maskImage] = await Promise.all([
          loadImage(PORTRAIT_IMAGE_URL),
          loadImage(PORTRAIT_MASK_URL).catch(() => null),
        ]);
      } catch {
        if (!cancelled) {
          stage.classList.add('is-failed', 'is-ready');
          status.textContent = 'Portrait assets could not be loaded.';
        }
        return;
      }

      if (cancelled) return;

      const portrait = buildPortraitData(photo, maskImage, requestedPoints);
      const indiaMap = buildIndiaMapData(portrait.count);

      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 80);
      const fovRadians = THREE.MathUtils.degToRad(camera.fov);
      camera.position.set(0, 0, CAMERA_Z);
      camera.lookAt(0, 0, 0);

      const uniforms = {
        uTime: { value: 0 },
        uEntrance: { value: 0 },
        uMorph: { value: 0 },
        uScrollIndia: { value: 0 },
        uHover: { value: new THREE.Vector2(0, 0) },
        uHoverStrength: { value: 0 },
        uHoverRadius: { value: 0.62 },
        uRipples: {
          value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)],
        },
        uRippleSpeed: { value: 1.95 },
        uRippleWidth: { value: 0.34 },
        uRippleAmp: { value: 0.1 },
        uRippleLife: { value: RIPPLE_LIFE },
        uGlobeRadius: { value: 1.6 },
        uGlobeSpin: { value: 0 },
        uGlobeY: { value: 0 },
        uIndiaScale: { value: 2.0 },
        uIndiaX: { value: 0 },
        uIndiaY: { value: 0 },
        uIndiaTilt: { value: -0.44 },
        uIndiaLightPos: { value: new THREE.Vector2(0, 0) },
        uIndiaLightRadius: { value: 1.0 },
        uIndiaLightStrength: { value: 0.72 },
        uDpr: { value: 1 },
        uMotion: { value: reducedMotion ? 0 : 1 },
      };

      dotMaterial = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.NormalBlending,
        depthTest: false,
        depthWrite: false,
      });

      const count = portrait.count;
      const surface = new Float32Array(count * 4);
      const anim = new Float32Array(count * 4);
      const meta = new Float32Array(count * 4);
      for (let i = 0; i < count; i += 1) {
        const j = i * 4;
        surface[j] = portrait.tones[i];
        surface[j + 1] = portrait.alphas[i];
        surface[j + 2] = portrait.sizes[i];
        surface[j + 3] = portrait.softness[i];

        anim[j] = portrait.delays[i];
        anim[j + 1] = portrait.durations[i];
        anim[j + 2] = portrait.swirls[i];
        anim[j + 3] = portrait.arcs[i];

        meta[j] = portrait.phases[i];
        meta[j + 1] = portrait.morphDelays[i];
        meta[j + 2] = indiaMap.tones[i];
        meta[j + 3] = indiaMap.alphas[i];
      }

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(portrait.positions, 3));
      geometry.setAttribute('aStart', new THREE.BufferAttribute(portrait.starts, 3));
      geometry.setAttribute('aGlobe', new THREE.BufferAttribute(portrait.globe, 3));
      geometry.setAttribute('aScatter', new THREE.BufferAttribute(portrait.scatter, 3));
      geometry.setAttribute('aPositionIndia', new THREE.BufferAttribute(indiaMap.positions, 3));
      geometry.setAttribute('aSurface', new THREE.BufferAttribute(surface, 4));
      geometry.setAttribute('aAnim', new THREE.BufferAttribute(anim, 4));
      geometry.setAttribute('aMeta', new THREE.BufferAttribute(meta, 4));
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 16);

      const portraitGroup = new THREE.Group();
      const points = new THREE.Points(geometry, dotMaterial);
      points.frustumCulled = false;
      portraitGroup.add(points);

      // 3D Z-axis line rising perpendicular from Mumbai surface + base/tip dots.
      const pinPositions = new Float32Array(6);
      pinLineGeo = new THREE.BufferGeometry();
      const pinPosAttr = new THREE.BufferAttribute(pinPositions, 3);
      pinLineGeo.setAttribute('position', pinPosAttr);
      pinLineGeo.setAttribute('aT', new THREE.BufferAttribute(new Float32Array([0, 1]), 1));
      const pinLineUniforms = { uOpacity: { value: 0 } };
      pinLineMat = new THREE.ShaderMaterial({
        uniforms: pinLineUniforms,
        vertexShader: PIN_LINE_VERTEX,
        fragmentShader: PIN_LINE_FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const mumbaiLine = new THREE.Line(pinLineGeo, pinLineMat);
      mumbaiLine.frustumCulled = false;
      mumbaiLine.renderOrder = 2;
      portraitGroup.add(mumbaiLine);

      pinDotGeo = new THREE.BufferGeometry();
      const pinDotPosAttr = new THREE.BufferAttribute(new Float32Array(6), 3);
      pinDotGeo.setAttribute('position', pinDotPosAttr);
      pinDotGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array([11.5, 7.6]), 1));
      pinDotGeo.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array([0, 1]), 1));
      const pinDotUniforms = { uOpacity: { value: 0 }, uDpr: { value: 1 } };
      pinDotMat = new THREE.ShaderMaterial({
        uniforms: pinDotUniforms,
        vertexShader: PIN_DOT_VERTEX,
        fragmentShader: PIN_DOT_FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const mumbaiDots = new THREE.Points(pinDotGeo, pinDotMat);
      mumbaiDots.frustumCulled = false;
      mumbaiDots.renderOrder = 3;
      portraitGroup.add(mumbaiDots);

      const pinTipLocal = new THREE.Vector3();
      const pinTipWorld = new THREE.Vector3();

      scene.add(portraitGroup);

      /* ----------------------------- Interaction -------------------------- */

      const pointerTarget = { x: 0, y: 0 };
      const pointerCurrent = { x: 0, y: 0 };
      const hoverLocal = { x: 0, y: 0 };
      const hover = {
        active: false,
        clientX: 0,
        clientY: 0,
        touchId: null as number | null,
      };
      const hoverSpring = { value: 0, velocity: 0 };
      const indiaLightRest = { x: 0, y: 0 };
      const indiaLightTarget = { x: 0, y: 0 };
      const indiaLightCurrent = { x: 0, y: 0 };
      let indiaLightStrength = 0.72;
      let indiaLightInitialized = false;
      const rippleList: RippleEntry[] = [];

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const plane = new THREE.Plane();
      const planeNormal = new THREE.Vector3();
      const hitPoint = new THREE.Vector3();

      const planePoint = new THREE.Vector3();
      const setPointerTarget = (clientX: number, clientY: number): void => {
        pointerTarget.x = clamp((clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
        pointerTarget.y = clamp(-((clientY / Math.max(1, window.innerHeight)) * 2 - 1), -1, 1);
      };

      const screenToLocal = (
        clientX: number,
        clientY: number,
        out: { x: number; y: number },
        useIndiaPlane = false,
      ): boolean => {
        pointerNdc.x = (clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        pointerNdc.y = -((clientY / Math.max(1, window.innerHeight)) * 2 - 1);
        raycaster.setFromCamera(pointerNdc, camera);

        portraitGroup.updateMatrixWorld(true);
        if (useIndiaPlane) {
          const t = uniforms.uIndiaTilt.value;
          planeNormal
            .set(0, -Math.sin(t), Math.cos(t))
            .applyQuaternion(portraitGroup.quaternion)
            .normalize();
          planePoint
            .set(uniforms.uIndiaX.value, uniforms.uIndiaY.value, 0)
            .applyMatrix4(portraitGroup.matrixWorld);
          plane.setFromNormalAndCoplanarPoint(planeNormal, planePoint);
        } else {
          planeNormal.set(0, 0, 1).applyQuaternion(portraitGroup.quaternion).normalize();
          plane.setFromNormalAndCoplanarPoint(planeNormal, portraitGroup.position);
        }
        if (!raycaster.ray.intersectPlane(plane, hitPoint)) return false;

        portraitGroup.worldToLocal(hitPoint);
        out.x = hitPoint.x;
        out.y = hitPoint.y;
        return true;
      };

      let elapsed = 0;
      let lastTime = 0;
      let clockStart = 0;
      let entranceDone = reducedMotion;
      let scrollEased = clamp(window.scrollY / Math.max(1, window.innerHeight), 0, 2.6);
      let labelsLive = reducedMotion;

      on(window, 'pointermove', (rawEvent) => {
        const event = rawEvent as PointerEvent;
        if (event.pointerType === 'touch') {
          comet.stop();
        } else {
          comet.setTarget(event.clientX, event.clientY);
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

      on(window, 'pointerdown', (rawEvent) => {
        const event = rawEvent as PointerEvent;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (event.pointerType === 'touch') {
          comet.stop();
        } else {
          comet.setTarget(event.clientX, event.clientY);
        }
        setPointerTarget(event.clientX, event.clientY);
        hover.clientX = event.clientX;
        hover.clientY = event.clientY;
        if (event.pointerType === 'touch') {
          hover.touchId = event.pointerId;
          hover.active = true;
        }

        if (entranceDone && scrollEased < 0.08 && !reducedMotion) {
          if (screenToLocal(event.clientX, event.clientY, hoverLocal, false)) {
            rippleList.push({ x: hoverLocal.x, y: hoverLocal.y, start: elapsed });
            if (rippleList.length > 2) rippleList.shift();
          }
        }
      });

      const releaseTouch = (rawEvent: Event): void => {
        const event = rawEvent as PointerEvent;
        if (event.pointerType === 'touch' && hover.touchId === event.pointerId) {
          hover.touchId = null;
          hover.active = false;
        }
      };

      on(window, 'pointerup', releaseTouch);
      on(window, 'pointercancel', releaseTouch);

      on(document.documentElement, 'pointerleave', (rawEvent) => {
        const event = rawEvent as PointerEvent;
        if (event.pointerType === 'touch') return;
        hover.active = false;
        pointerTarget.x = 0;
        pointerTarget.y = 0;
        comet.stop();
      });

      on(document, 'mouseleave', () => {
        comet.stop();
      });

      on(window, 'blur', () => {
        hover.active = false;
        hover.touchId = null;
        pointerTarget.x = 0;
        pointerTarget.y = 0;
        comet.stop();
      });

      /* ----------------------------- Layout ------------------------------- */

      let fit = 1;
      let viewWidth = 1;
      let viewHeight = 1;
      let baseY = 0;
      let globeWorld = 1;
      let narrowLayout = false;

      const updateArcs = (width: number, height: number, globeRadiusPx: number): void => {
        const cx = width / 2;
        const cy = height / 2;
        const gap = clamp(width * 0.026, 16, 42);
        const radius = Math.round((globeRadiusPx + gap) * 100) / 100;
        const half = width < 700 ? 37 : 34;
        const pt = (deg: number): string => {
          const a = (deg * Math.PI) / 180;
          return `${(cx + radius * Math.cos(a)).toFixed(2)} ${(cy + radius * Math.sin(a)).toFixed(2)}`;
        };
        arcSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        arcLeftPath.setAttribute(
          'd',
          `M ${pt(180 - half)} A ${radius} ${radius} 0 0 1 ${pt(180 + half)}`,
        );
        arcRightPath.setAttribute('d', `M ${pt(-half)} A ${radius} ${radius} 0 0 1 ${pt(half)}`);
      };

      let stageWidth = 1;
      let stageHeight = 1;
      let pinBaseX = 0;
      let pinBaseY = 0;
      let pinBaseZ = 0;
      let pinNormX = 0;
      let pinNormY = 0;
      let pinNormZ = 1;
      let pinMaxLen = 1;
      let lastPinFactor = -1;

      const setPinExtension = (factor: number): void => {
        const clamped = clamp(factor, 0, 1);
        if (Math.abs(clamped - lastPinFactor) < 0.0005) return;
        lastPinFactor = clamped;

        const len = pinMaxLen * clamped;
        const tx = pinBaseX + pinNormX * len;
        const ty = pinBaseY + pinNormY * len;
        const tz = pinBaseZ + pinNormZ * len;

        pinTipLocal.set(tx, ty, tz);

        const lineArr = pinPosAttr.array as Float32Array;
        lineArr[0] = pinBaseX;
        lineArr[1] = pinBaseY;
        lineArr[2] = pinBaseZ;
        lineArr[3] = tx;
        lineArr[4] = ty;
        lineArr[5] = tz;
        pinPosAttr.needsUpdate = true;

        const dotArr = pinDotPosAttr.array as Float32Array;
        dotArr[0] = pinBaseX;
        dotArr[1] = pinBaseY;
        dotArr[2] = pinBaseZ;
        dotArr[3] = tx;
        dotArr[4] = ty;
        dotArr[5] = tz;
        pinDotPosAttr.needsUpdate = true;
      };

      const updateMumbaiPinGeometry = (): void => {
        const s = uniforms.uIndiaScale.value;
        const ix = uniforms.uIndiaX.value;
        const iy = uniforms.uIndiaY.value;
        const t = uniforms.uIndiaTilt.value;
        const ct = Math.cos(t);
        const st = Math.sin(t);

        const lx = indiaMap.mumbaiPos.x * s;
        const ly = indiaMap.mumbaiPos.y * s;
        const lz = indiaMap.mumbaiZ * s;

        // Exact tilted surface anchor point on the India map.
        pinBaseX = lx + ix;
        pinBaseY = ly * ct - lz * st + iy;
        pinBaseZ = ly * st + lz * ct;

        // Perpendicular Z-axis vector pointing upward/outward toward the viewer (2× taller).
        pinMaxLen = s * 0.5;
        pinNormX = 0;
        pinNormY = -st;
        pinNormZ = ct;
        lastPinFactor = -1;
        setPinExtension(1);
      };

      const resize = (): void => {
        if (cancelled) return;
        const width = Math.max(1, stage.clientWidth);
        const height = Math.max(1, stage.clientHeight);
        stageWidth = width;
        stageHeight = height;
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

        renderer.setPixelRatio(dpr);
        renderer.setSize(width, height, false);
        comet.resize(width, height, dpr);

        camera.aspect = width / height;
        camera.updateProjectionMatrix();

        viewHeight = 2 * Math.tan(fovRadians / 2) * CAMERA_Z;
        viewWidth = viewHeight * camera.aspect;
        narrowLayout = width / height < 0.82;

        if (narrowLayout) {
          fit = Math.min(
            (viewHeight * 0.84) / PORTRAIT_HEIGHT,
            (viewWidth * 0.86) / FRAME.hairWidth,
          );
          baseY = -FRAME.faceY * fit - viewHeight * 0.015;
        } else {
          fit = Math.min(
            (viewHeight * 0.94) / PORTRAIT_HEIGHT,
            (viewWidth * 0.94) / FRAME.hairWidth,
          );
          baseY = -FRAME.faceY * fit - viewHeight * 0.075;
        }

        globeWorld = Math.min(viewHeight * 0.31, viewWidth * (narrowLayout ? 0.34 : 0.24));

        // India map framing: large 85%–92% viewport height centerpiece on desktop
        // (balanced top/bottom margins incl. islands); proportional clean fit on mobile.
        const indiaWorld = narrowLayout
          ? Math.min(viewHeight * 0.70, viewWidth * 0.88)
          : Math.min(viewHeight * 0.955, viewWidth * 0.78);
        const indiaCenterX = narrowLayout ? 0 : -viewWidth * 0.04;
        const indiaCenterY = narrowLayout ? viewHeight * 0.05 : viewHeight * 0.038;

        uniforms.uDpr.value = dpr;
        pinDotUniforms.uDpr.value = dpr;
        uniforms.uGlobeRadius.value = globeWorld / fit;
        uniforms.uGlobeY.value = -baseY / fit;
        uniforms.uIndiaScale.value = indiaWorld / fit;
        uniforms.uIndiaX.value = indiaCenterX / fit;
        uniforms.uIndiaY.value = (indiaCenterY - baseY) / fit;

        // Broad sweeping studio light radius (~48–50% of map height/width half-span)
        // and subtle resting illumination bias over central/western India.
        const indiaS = uniforms.uIndiaScale.value;
        const ct = Math.cos(uniforms.uIndiaTilt.value);
        uniforms.uIndiaLightRadius.value = indiaS * 0.52;
        indiaLightRest.x = uniforms.uIndiaX.value - 0.14 * indiaS;
        indiaLightRest.y = uniforms.uIndiaY.value - 0.02 * indiaS * ct;
        if (!indiaLightInitialized) {
          indiaLightCurrent.x = indiaLightRest.x;
          indiaLightCurrent.y = indiaLightRest.y;
          indiaLightTarget.x = indiaLightRest.x;
          indiaLightTarget.y = indiaLightRest.y;
          uniforms.uIndiaLightPos.value.set(indiaLightCurrent.x, indiaLightCurrent.y);
          indiaLightInitialized = true;
        }

        updateMumbaiPinGeometry();
        updateArcs(width, height, globeWorld * (height / viewHeight));
      };

      const scheduleResize = (): void => {
        if (resizeTimer) return;
        resizeTimer = window.setTimeout(() => {
          resizeTimer = 0;
          resize();
        }, 120);
      };

      resize();
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(scheduleResize);
        resizeObserver.observe(stage);
      }
      on(window, 'resize', scheduleResize, { passive: true });
      on(window, 'orientationchange', scheduleResize, { passive: true });

      const onMotionChange = (event: MediaQueryListEvent): void => {
        reducedMotion = event.matches;
        uniforms.uMotion.value = reducedMotion ? 0 : 1;
        if (reducedMotion) {
          pointerTarget.x = 0;
          pointerTarget.y = 0;
        }
      };
      if (reducedMotionQuery.addEventListener) {
        reducedMotionQuery.addEventListener('change', onMotionChange);
        cleanupListeners.push(() =>
          reducedMotionQuery.removeEventListener('change', onMotionChange),
        );
      }

      /* ---------------------- Scroll-driven labels ------------------------ */

      const mobileLabelQuery = window.matchMedia('(max-aspect-ratio: 82 / 100)');

      let lastLetterSpacing = -1;

      const applyScrollState = (sp: number, morphIndia: number): void => {
        const heroOut = smoothstep(0.05, 0.42, sp);
        const globeIn = smoothstep(0.55, 0.94, sp);
        const globeOut = smoothstep(1.06, 1.44, sp);
        const globeVis = globeIn * (1 - globeOut);

        // Bidirectional intro (uScrollIndia 0.55 -> 0.85) & outro (scrolling past Section 3).
        const indiaIntro = smoothstep(0.55, 0.85, morphIndia);
        const indiaOutro = smoothstep(2.08, 2.55, sp);
        const indiaVis = indiaIntro * (1 - indiaOutro);
        const mobile = mobileLabelQuery.matches;

        const leftSlide = mobile ? 26 : -30;
        const rightSlide = mobile ? -26 : 30;
        const leftRot = mobile ? 2.2 : -2.2;
        const rightRot = mobile ? -2.2 : 2.2;

        heroLeft.style.opacity = (1 - heroOut).toFixed(3);
        heroRight.style.opacity = (1 - heroOut).toFixed(3);
        if (!reducedMotion) {
          heroLeft.style.transform = `translate3d(${(leftSlide * heroOut).toFixed(2)}px, 0, 0) rotate(${(leftRot * heroOut).toFixed(3)}deg)`;
          heroRight.style.transform = `translate3d(${(rightSlide * heroOut).toFixed(2)}px, 0, 0) rotate(${(rightRot * heroOut).toFixed(3)}deg)`;
        } else {
          heroLeft.style.transform = 'none';
          heroRight.style.transform = 'none';
        }

        arcLeft.style.opacity = globeVis.toFixed(3);
        arcRight.style.opacity = globeVis.toFixed(3);
        const arcShift = reducedMotion ? 0 : 16 * (1 - globeVis);
        arcLeft.style.transform = `translate3d(${(-arcShift).toFixed(2)}px, 0, 0)`;
        arcRight.style.transform = `translate3d(${arcShift.toFixed(2)}px, 0, 0)`;

        // "Based in India": glide + blur clear + clipped vertical mask + subtle tracking settle.
        indiaLabel.style.opacity = indiaVis.toFixed(3);
        if (reducedMotion) {
          indiaLabel.style.filter = 'none';
          indiaLabel.style.transform = mobile
            ? 'translate3d(-50%, 0, 0)'
            : 'translate3d(0, -50%, 0)';
          indiaTitle.style.transform = 'translate3d(0, 0, 0)';
        } else {
          const invIn = 1 - indiaIntro;
          const blurPx = 6 * invIn + 6 * indiaOutro;
          const driftX = (mobile ? 18 : 28) * invIn - (mobile ? 0 : 10) * indiaOutro;
          const driftY = 14 * invIn - 18 * indiaOutro;
          const maskPct = 104 * invIn - 96 * indiaOutro;
          const tracking = 0.02 + 0.06 * invIn;

          indiaLabel.style.filter = blurPx > 0.05 ? `blur(${blurPx.toFixed(2)}px)` : 'none';
          indiaLabel.style.transform = mobile
            ? `translate3d(calc(-50% + ${driftX.toFixed(2)}px), ${driftY.toFixed(2)}px, 0)`
            : `translate3d(${driftX.toFixed(2)}px, calc(-50% + ${driftY.toFixed(2)}px), 0)`;
          indiaTitle.style.transform = `translate3d(0, ${maskPct.toFixed(2)}%, 0)`;

          if (Math.abs(tracking - lastLetterSpacing) > 0.001) {
            lastLetterSpacing = tracking;
            indiaTitle.style.letterSpacing = `${tracking.toFixed(3)}em`;
          }
        }
      };

      if (reducedMotion) {
        heroLabels.classList.add('is-live');
      } else {
        liveTimer = window.setTimeout(() => {
          if (cancelled) return;
          labelsLive = true;
          heroLabels.classList.add('is-live');
          const initIndia = smoothstep(0.08, 0.92, clamp(scrollEased - 1, 0, 1));
          applyScrollState(scrollEased, initIndia);
        }, 1850);
      }

      /* ------------------------- Animation loop --------------------------- */

      const updateTransforms = (time: number, dt: number, indiaWeight: number): void => {
        const motion = reducedMotion ? 0 : 1;
        const ease = 1 - Math.exp(-dt * (4.2 - 1.6 * indiaWeight));
        pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * ease;
        pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * ease;
        const hoverAmt = clamp(hoverSpring.value, 0, 1.15);

        const breath = 1 + motion * (0.004 * (1 - 0.72 * indiaWeight)) * Math.sin(time * 0.58);
        const idleX = motion * (0.014 * (1 - 0.75 * indiaWeight)) * Math.sin(time * 0.34 + 0.4);
        const idleY =
          motion *
          (1 - 0.65 * indiaWeight) *
          (0.022 * Math.sin(time * 0.62) + 0.009 * Math.sin(time * 0.27 + 0.8));
        const idleRotScale = 1 - 0.78 * indiaWeight;
        const idleRotY = motion * 0.028 * idleRotScale * Math.sin(time * 0.22);
        const idleRotX = motion * 0.012 * idleRotScale * Math.sin(time * 0.17 + 1.1);
        const idleRotZ = motion * 0.005 * idleRotScale * Math.sin(time * 0.19 + 0.3);

        // Steady, almost-flat parallax on the India map (~±1.4° X, ±2.5° Y max).
        const posScale = 1 - 0.78 * indiaWeight;
        const rotScaleX = 1 - 0.75 * indiaWeight;
        const rotScaleY = 1 - 0.82 * indiaWeight;
        const rotScaleZ = 1 - 0.85 * indiaWeight;

        portraitGroup.scale.setScalar(fit * breath);
        portraitGroup.position.set(
          idleX + motion * pointerCurrent.x * 0.055 * posScale,
          baseY + idleY + motion * pointerCurrent.y * 0.036 * posScale,
          0,
        );
        portraitGroup.rotation.set(
          idleRotX - motion * pointerCurrent.y * (0.095 + 0.055 * hoverAmt) * rotScaleX,
          idleRotY + motion * pointerCurrent.x * (0.24 + 0.075 * hoverAmt) * rotScaleY,
          idleRotZ - motion * pointerCurrent.x * 0.014 * rotScaleZ,
        );
      };

      const scheduleNextFrame = (): void => {
        if (!running || cancelled) return;
        if (isSoftwareGl) {
          paceTimer = window.setTimeout(() => {
            paceTimer = 0;
            if (running && !cancelled) frameHandle = requestAnimationFrame(frame);
          }, 120);
        } else {
          frameHandle = requestAnimationFrame(frame);
        }
      };

      const frame = (now: number): void => {
        if (cancelled) return;
        if (!lastTime) lastTime = now;
        const rawDt = (now - lastTime) / 1000;
        lastTime = now;
        const dt = clamp(rawDt, 0.001, 1 / 30);
        elapsed = (now - clockStart) / 1000;

        if (!entranceDone && elapsed >= portrait.entranceEnd) {
          entranceDone = true;
        }

        // Single lerped scroll value (0 -> 1 -> 2 -> 2.6) drives bust -> globe -> India map -> outro.
        const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const rawScroll = clamp((window.scrollY / maxScroll) * 2.6, 0, 2.6);
        if (reducedMotion) {
          scrollEased = rawScroll;
        } else {
          scrollEased += (rawScroll - scrollEased) * (1 - Math.exp(-dt * 7.5));
          if (Math.abs(rawScroll - scrollEased) < 0.0004) scrollEased = rawScroll;
        }
        const sp = scrollEased;
        const morphGlobe = smoothstep(0.08, 0.92, clamp(sp, 0, 1));
        const morphIndia = smoothstep(0.08, 0.92, clamp(sp - 1, 0, 1));
        const indiaOutro = smoothstep(2.08, 2.55, sp);

        // Hero portrait hover (shimmer/ripple only — India uses its own broad sweeping light).
        const onIndia = morphIndia > 0.25;
        const canHeroHover = sp < 0.08 && !onIndia;
        const hoverTarget = hover.active && entranceDone && canHeroHover && !reducedMotion ? 1 : 0;
        hoverSpring.velocity +=
          ((hoverTarget - hoverSpring.value) * SPRING_HOVER - hoverSpring.velocity * DAMP_HOVER) *
          dt;
        hoverSpring.value += hoverSpring.velocity * dt;
        if (
          hoverTarget === 0 &&
          Math.abs(hoverSpring.value) < 0.001 &&
          Math.abs(hoverSpring.velocity) < 0.001
        ) {
          hoverSpring.value = 0;
          hoverSpring.velocity = 0;
        }
        uniforms.uHoverStrength.value = clamp(hoverSpring.value, 0, 1.15);
        uniforms.uHoverRadius.value = 0.62;

        if (hoverTarget > 0 && screenToLocal(hover.clientX, hover.clientY, hoverLocal, false)) {
          uniforms.uHover.value.set(hoverLocal.x, hoverLocal.y);
        }

        // Smoothly lerped broad regional studio light over the tilted India map plane.
        const activeIndiaPointer = hover.active && onIndia && !reducedMotion;
        if (activeIndiaPointer && screenToLocal(hover.clientX, hover.clientY, hoverLocal, true)) {
          const bound = uniforms.uIndiaScale.value * 0.66;
          indiaLightTarget.x = clamp(hoverLocal.x, uniforms.uIndiaX.value - bound, uniforms.uIndiaX.value + bound);
          indiaLightTarget.y = clamp(hoverLocal.y, uniforms.uIndiaY.value - bound, uniforms.uIndiaY.value + bound);
        } else {
          indiaLightTarget.x = indiaLightRest.x;
          indiaLightTarget.y = indiaLightRest.y;
        }
        const targetLightStrength = activeIndiaPointer ? 1.0 : 0.72;
        if (reducedMotion) {
          indiaLightCurrent.x = indiaLightRest.x;
          indiaLightCurrent.y = indiaLightRest.y;
          indiaLightStrength = 0.72;
        } else {
          const lightEase = 1 - Math.exp(-dt * 4.5);
          indiaLightCurrent.x += (indiaLightTarget.x - indiaLightCurrent.x) * lightEase;
          indiaLightCurrent.y += (indiaLightTarget.y - indiaLightCurrent.y) * lightEase;
          indiaLightStrength += (targetLightStrength - indiaLightStrength) * lightEase;
        }
        uniforms.uIndiaLightPos.value.set(indiaLightCurrent.x, indiaLightCurrent.y);
        uniforms.uIndiaLightStrength.value = indiaLightStrength;

        // Up to two active click ripples (Hero portrait only).
        for (let r = rippleList.length - 1; r >= 0; r -= 1) {
          if (elapsed - rippleList[r].start > RIPPLE_LIFE) rippleList.splice(r, 1);
        }
        for (let i = 0; i < 2; i += 1) {
          const slot = uniforms.uRipples.value[i];
          const ripple = onIndia ? undefined : rippleList[i];
          if (ripple) slot.set(ripple.x, ripple.y, elapsed - ripple.start, 1);
          else slot.set(0, 0, 0, 0);
        }

        updateTransforms(elapsed, dt, morphIndia);

        uniforms.uTime.value = elapsed;
        uniforms.uEntrance.value = reducedMotion ? 10 : elapsed;
        uniforms.uMorph.value = morphGlobe;
        uniforms.uScrollIndia.value = morphIndia;
        uniforms.uGlobeSpin.value = elapsed * 0.085 + clamp(sp, 0, 1.4) * 0.9;

        // Sync 3D Z-axis Mumbai pin extension/retraction & bold "Mumbai" label with intro + outro.
        const pinOpacity = smoothstep(0.55, 0.88, morphIndia) * (1 - indiaOutro);
        const pinExtend = reducedMotion ? pinOpacity : smoothstep(0.55, 0.90, morphIndia) * (1 - indiaOutro);
        pinLineUniforms.uOpacity.value = pinOpacity;
        pinDotUniforms.uOpacity.value = pinOpacity;
        mumbaiLine.visible = pinOpacity > 0.002;
        mumbaiDots.visible = pinOpacity > 0.002;

        if (pinOpacity > 0.002) {
          setPinExtension(pinExtend);
          portraitGroup.updateMatrixWorld(true);
          pinTipWorld.copy(pinTipLocal).applyMatrix4(portraitGroup.matrixWorld).project(camera);
          const sx = (pinTipWorld.x * 0.5 + 0.5) * stageWidth;
          const sy = (-pinTipWorld.y * 0.5 + 0.5) * stageHeight;
          const pinBlur = reducedMotion ? 0 : (1 - pinOpacity) * 4.5;
          mumbaiLabel.style.opacity = pinOpacity.toFixed(3);
          mumbaiLabel.style.filter = pinBlur > 0.05 ? `blur(${pinBlur.toFixed(2)}px)` : 'none';
          mumbaiLabel.style.transform = `translate3d(${sx.toFixed(1)}px, ${(sy - 14).toFixed(1)}px, 0) translate(-50%, -100%)`;
        } else {
          mumbaiLabel.style.opacity = '0';
        }

        if (labelsLive) applyScrollState(sp, morphIndia);

        renderer.render(scene, camera);
        comet.update(dt, reducedMotion);

        scheduleNextFrame();
      };

      const startLoop = (): void => {
        if (running || !started || document.hidden || !stageInView || cancelled) return;
        running = true;
        lastTime = 0;
        frameHandle = requestAnimationFrame(frame);
      };

      const stopLoop = (): void => {
        running = false;
        if (frameHandle) cancelAnimationFrame(frameHandle);
        if (paceTimer) clearTimeout(paceTimer);
        frameHandle = 0;
        paceTimer = 0;
      };

      frameHandle = requestAnimationFrame((now) => {
        if (cancelled) return;
        lastTime = now;
        clockStart = now - (reducedMotion ? 6 : 0);
        started = true;
        stage.classList.add('is-ready');
        if (reducedMotion) {
          entranceDone = true;
          updateTransforms(0, 0.016, 0);
          renderer.render(scene, camera);
        }
        startLoop();
      });

      on(document, 'visibilitychange', () => {
        if (document.hidden) stopLoop();
        else startLoop();
      });

      if (typeof IntersectionObserver !== 'undefined') {
        stageObserver = new IntersectionObserver(
          (entries) => {
            stageInView = entries[entries.length - 1].isIntersecting;
            if (stageInView) startLoop();
            else stopLoop();
          },
          { threshold: 0.01 },
        );
        stageObserver.observe(stage);
      }
    };

    void boot();

    return () => {
      cancelled = true;
      running = false;
      if (frameHandle) cancelAnimationFrame(frameHandle);
      if (paceTimer) clearTimeout(paceTimer);
      if (resizeTimer) clearTimeout(resizeTimer);
      if (liveTimer) clearTimeout(liveTimer);
      resizeObserver?.disconnect();
      stageObserver?.disconnect();
      cleanupListeners.forEach((remove) => remove());
      comet.dispose();
      geometry?.dispose();
      dotMaterial?.dispose();
      pinLineGeo?.dispose();
      pinLineMat?.dispose();
      pinDotGeo?.dispose();
      pinDotMat?.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <>
      <div className="stage" id="stage" ref={stageRef}>
        <div className="stage__bg" aria-hidden="true" />
        <canvas className="stage__canvas" id="particle-canvas" ref={canvasRef} aria-hidden="true" />
        <canvas className="stage__comet" id="comet-canvas" ref={cometCanvasRef} aria-hidden="true" />

        <div className="arc-labels" aria-hidden="true">
          <svg
            className="arc-labels__svg"
            ref={arcSvgRef}
            viewBox="0 0 1440 900"
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <path id="arc-left-path" ref={arcLeftPathRef} d="" />
              <path id="arc-right-path" ref={arcRightPathRef} d="" />
            </defs>
            <g className="arc" ref={arcLeftRef}>
              <text textAnchor="middle">
                <textPath href="#arc-left-path" startOffset="50%">
                  Available everywhere
                </textPath>
              </text>
            </g>
            <g className="arc" ref={arcRightRef}>
              <text textAnchor="middle">
                <textPath href="#arc-right-path" startOffset="50%">
                  Working globally
                </textPath>
              </text>
            </g>
          </svg>
        </div>

        <div className="hero-labels" ref={heroLabelsRef}>
          <div className="hero-label-slot hero-label-slot--left">
            <span className="hero-label hero-label--left" ref={heroLeftRef}>
              Kavya Chaudhari
            </span>
          </div>
          <div className="hero-label-slot hero-label-slot--right">
            <span className="hero-label hero-label--right" ref={heroRightRef}>
              AI &amp; Web Engineer
            </span>
          </div>
        </div>

        <div className="india-label" ref={indiaLabelRef}>
          <p className="india-label__title" ref={indiaTitleRef}>
            Based in India
          </p>
        </div>

        <span className="mumbai-label" ref={mumbaiLabelRef} aria-hidden="true">
          Mumbai
        </span>

        <p className="stage__status" ref={statusRef} role="status" aria-live="polite" />
      </div>

      <main className="scroll">
        <section className="panel" aria-label="Kavya Chaudhari, AI and Web Engineer" />
        <section className="panel" aria-label="Available everywhere, working globally" />
        <section className="panel" aria-label="Based in India, Mumbai" />
        <section className="panel panel--outro" aria-hidden="true" />
      </main>
    </>
  );
}
