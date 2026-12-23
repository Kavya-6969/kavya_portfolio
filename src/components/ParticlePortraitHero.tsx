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
import { FRAGMENT_SHADER, VERTEX_SHADER } from '../portrait/shaders';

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
      !arcRightPath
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

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(portrait.positions, 3));
      geometry.setAttribute('aStart', new THREE.BufferAttribute(portrait.starts, 3));
      geometry.setAttribute('aGlobe', new THREE.BufferAttribute(portrait.globe, 3));
      geometry.setAttribute('aScatter', new THREE.BufferAttribute(portrait.scatter, 3));
      geometry.setAttribute('aTone', new THREE.BufferAttribute(portrait.tones, 1));
      geometry.setAttribute('aAlpha', new THREE.BufferAttribute(portrait.alphas, 1));
      geometry.setAttribute('aSize', new THREE.BufferAttribute(portrait.sizes, 1));
      geometry.setAttribute('aSoft', new THREE.BufferAttribute(portrait.softness, 1));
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
      const rippleList: RippleEntry[] = [];

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const plane = new THREE.Plane();
      const planeNormal = new THREE.Vector3();
      const hitPoint = new THREE.Vector3();

      const setPointerTarget = (clientX: number, clientY: number): void => {
        pointerTarget.x = clamp((clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
        pointerTarget.y = clamp(-((clientY / Math.max(1, window.innerHeight)) * 2 - 1), -1, 1);
      };

      const screenToLocal = (
        clientX: number,
        clientY: number,
        out: { x: number; y: number },
      ): boolean => {
        pointerNdc.x = (clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        pointerNdc.y = -((clientY / Math.max(1, window.innerHeight)) * 2 - 1);
        raycaster.setFromCamera(pointerNdc, camera);

        portraitGroup.updateMatrixWorld(true);
        planeNormal.set(0, 0, 1).applyQuaternion(portraitGroup.quaternion).normalize();
        plane.setFromNormalAndCoplanarPoint(planeNormal, portraitGroup.position);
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
      let scrollEased = clamp(window.scrollY / Math.max(1, window.innerHeight), 0, 1);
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

        if (entranceDone && scrollEased < 0.02 && !reducedMotion) {
          if (screenToLocal(event.clientX, event.clientY, hoverLocal)) {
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

      const resize = (): void => {
        if (cancelled) return;
        const width = Math.max(1, stage.clientWidth);
        const height = Math.max(1, stage.clientHeight);
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

        renderer.setPixelRatio(dpr);
        renderer.setSize(width, height, false);
        comet.resize(width, height, dpr);

        camera.aspect = width / height;
        camera.updateProjectionMatrix();

        viewHeight = 2 * Math.tan(fovRadians / 2) * CAMERA_Z;
        viewWidth = viewHeight * camera.aspect;
        narrowLayout = width / height < 0.82;

        // Desktop: fill ~94% of viewport height with hair crown breathing room
        // and curved shoulders extending down to the bottom edge while keeping
        // the eyes/face centered. Mobile: fit hair cleanly with side margins.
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

        uniforms.uDpr.value = dpr;
        uniforms.uGlobeRadius.value = globeWorld / fit;
        uniforms.uGlobeY.value = -baseY / fit;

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

      const applyScrollState = (sp: number): void => {
        const out = smoothstep(0.05, 0.42, sp);
        const inn = smoothstep(0.55, 0.94, sp);
        const mobile = mobileLabelQuery.matches;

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

        arcLeft.style.opacity = inn.toFixed(3);
        arcRight.style.opacity = inn.toFixed(3);
        const arcShift = reducedMotion ? 0 : 16 * (1 - inn);
        arcLeft.style.transform = `translate3d(${(-arcShift).toFixed(2)}px, 0, 0)`;
        arcRight.style.transform = `translate3d(${arcShift.toFixed(2)}px, 0, 0)`;
      };

      if (reducedMotion) {
        heroLabels.classList.add('is-live');
      } else {
        liveTimer = window.setTimeout(() => {
          if (cancelled) return;
          labelsLive = true;
          heroLabels.classList.add('is-live');
          applyScrollState(scrollEased);
        }, 1850);
      }

      /* ------------------------- Animation loop --------------------------- */

      const updateTransforms = (time: number, dt: number): void => {
        const motion = reducedMotion ? 0 : 1;
        const ease = 1 - Math.exp(-dt * 4.2);
        pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * ease;
        pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * ease;
        const hoverAmt = clamp(hoverSpring.value, 0, 1.15);

        const breath = 1 + motion * 0.004 * Math.sin(time * 0.58);
        const idleX = motion * 0.014 * Math.sin(time * 0.34 + 0.4);
        const idleY =
          motion * (0.022 * Math.sin(time * 0.62) + 0.009 * Math.sin(time * 0.27 + 0.8));
        const idleRotY = motion * 0.028 * Math.sin(time * 0.22);
        const idleRotX = motion * 0.012 * Math.sin(time * 0.17 + 1.1);
        const idleRotZ = motion * 0.005 * Math.sin(time * 0.19 + 0.3);

        portraitGroup.scale.setScalar(fit * breath);
        portraitGroup.position.set(
          idleX + motion * pointerCurrent.x * 0.055,
          baseY + idleY + motion * pointerCurrent.y * 0.036,
          0,
        );
        portraitGroup.rotation.set(
          idleRotX - motion * pointerCurrent.y * (0.095 + 0.055 * hoverAmt),
          idleRotY + motion * pointerCurrent.x * (0.24 + 0.075 * hoverAmt),
          idleRotZ - motion * pointerCurrent.x * 0.014,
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

        // Single lerped scroll value drives particles, spin, and labels.
        const rawScroll = clamp(window.scrollY / Math.max(1, window.innerHeight), 0, 1);
        if (reducedMotion) {
          scrollEased = rawScroll;
        } else {
          scrollEased += (rawScroll - scrollEased) * (1 - Math.exp(-dt * 7.5));
          if (Math.abs(rawScroll - scrollEased) < 0.0004) scrollEased = rawScroll;
        }
        const sp = scrollEased;
        const morph = smoothstep(0.08, 0.93, sp);

        // Hover spring stays at zero unless actively hovering over the bust.
        const hoverTarget = hover.active && entranceDone && sp < 0.02 && !reducedMotion ? 1 : 0;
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

        if (hoverTarget > 0 && screenToLocal(hover.clientX, hover.clientY, hoverLocal)) {
          uniforms.uHover.value.set(hoverLocal.x, hoverLocal.y);
        }

        // Up to two active click ripples.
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
          updateTransforms(0, 0.016);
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
            preserveAspectRatio="none"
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

        <p className="stage__status" ref={statusRef} role="status" aria-live="polite" />
      </div>

      <main className="scroll">
        <section className="panel" aria-label="Kavya Chaudhari, AI and Web Engineer" />
        <section className="panel" aria-label="Available everywhere, working globally" />
      </main>
    </>
  );
}
