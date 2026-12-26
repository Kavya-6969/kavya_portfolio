const COMET_TRAIL = 24;

interface Point2D {
  x: number;
  y: number;
}

function makeCometSprite(): HTMLCanvasElement {
  const size = 64;
  const sprite = document.createElement('canvas');
  sprite.width = size;
  sprite.height = size;
  const ctx = sprite.getContext('2d');
  if (!ctx) return sprite;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.16, 'rgba(255, 255, 255, 0.85)');
  grad.addColorStop(0.42, 'rgba(255, 255, 255, 0.24)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return sprite;
}

export interface CometCursorController {
  readonly enabled: boolean;
  setTarget(clientX: number, clientY: number): void;
  setRing(active: boolean): void;
  stop(): void;
  resize(width: number, height: number, dpr: number): void;
  update(dt: number, reducedMotion: boolean): void;
  dispose(): void;
}

export function createCometCursor(canvas: HTMLCanvasElement): CometCursorController {
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const enabled = finePointer && !coarsePointer;
  const ctx = enabled ? canvas.getContext('2d') : null;
  const sprite = enabled && ctx ? makeCometSprite() : null;

  if (enabled && ctx) {
    document.documentElement.classList.add('has-comet');
  }

  const head: Point2D = { x: 0, y: 0 };
  const target: Point2D = { x: 0, y: 0 };
  const trail: Point2D[] = Array.from({ length: COMET_TRAIL }, () => ({ x: 0, y: 0 }));

  let active = false;
  let started = false;
  let dirty = false;
  let ringTarget = 0;
  let ringMix = 0;
  let width = 1;
  let height = 1;

  return {
    enabled: enabled && Boolean(ctx),

    setTarget(clientX: number, clientY: number): void {
      if (!enabled || !ctx) return;
      target.x = clientX;
      target.y = clientY;
      if (!started) {
        started = true;
        head.x = clientX;
        head.y = clientY;
        for (let i = 0; i < COMET_TRAIL; i += 1) {
          trail[i].x = clientX;
          trail[i].y = clientY;
        }
      }
      active = true;
    },

    setRing(ringActive: boolean): void {
      ringTarget = ringActive ? 1 : 0;
    },

    stop(): void {
      active = false;
      started = false;
      ringTarget = 0;
    },

    resize(nextWidth: number, nextHeight: number, dpr: number): void {
      if (!ctx) return;
      width = nextWidth;
      height = nextHeight;
      canvas.width = Math.round(nextWidth * dpr);
      canvas.height = Math.round(nextHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dirty = false;
    },

    update(dt: number, reducedMotion: boolean): void {
      if (!enabled || !ctx || !sprite) return;

      if (!active) {
        if (dirty) {
          ctx.clearRect(0, 0, width, height);
          dirty = false;
        }
        return;
      }

      const follow = 1 - Math.exp(-dt * 26);
      head.x += (target.x - head.x) * follow;
      head.y += (target.y - head.y) * follow;

      let prevX = head.x;
      let prevY = head.y;
      for (let i = 0; i < COMET_TRAIL; i += 1) {
        const node = trail[i];
        if (reducedMotion) {
          node.x = prevX;
          node.y = prevY;
          continue;
        }
        const stiffness = 46 * Math.pow(0.88, i) + 3.2;
        const f = 1 - Math.exp(-dt * stiffness);
        node.x += (prevX - node.x) * f;
        node.y += (prevY - node.y) * f;
        prevX = node.x;
        prevY = node.y;
      }

      if (reducedMotion) {
        ringMix = ringTarget;
      } else {
        ringMix += (ringTarget - ringMix) * (1 - Math.exp(-dt * 14));
        if (Math.abs(ringTarget - ringMix) < 0.002) ringMix = ringTarget;
      }
      const cometAlpha = 1 - ringMix;

      ctx.clearRect(0, 0, width, height);
      dirty = true;
      ctx.globalCompositeOperation = 'lighter';

      const headScale = 1.42;

      if (!reducedMotion && cometAlpha > 0.01) {
        // Soft tapering halo trail.
        for (let i = COMET_TRAIL - 1; i >= 0; i -= 1) {
          const node = trail[i];
          const t = 1 - i / (COMET_TRAIL - 1);
          const radius = (0.9 + 14 * Math.pow(t, 1.75)) * headScale;
          ctx.globalAlpha = (0.02 + 0.42 * Math.pow(t, 2.0)) * cometAlpha;
          ctx.drawImage(sprite, node.x - radius, node.y - radius, radius * 2, radius * 2);
        }

        // Crisp tapering core thread.
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = COMET_TRAIL - 1; i >= 1; i -= 1) {
          const a = trail[i];
          const b = trail[i - 1];
          const t = 1 - i / (COMET_TRAIL - 1);
          ctx.globalAlpha = (0.05 + 0.48 * Math.pow(t, 1.45)) * cometAlpha;
          ctx.lineWidth = (0.45 + 1.25 * t) * 1.35;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(trail[0].x, trail[0].y);
        ctx.lineTo(head.x, head.y);
        ctx.stroke();
      }

      if (cometAlpha > 0.01) {
        // Crisp glowing white dot head and soft outer halo.
        const haloRadius = 7 * headScale;
        const dotRadius = 2.6 * headScale;
        ctx.globalAlpha = 0.85 * cometAlpha;
        ctx.drawImage(
          sprite,
          head.x - haloRadius,
          head.y - haloRadius,
          haloRadius * 2,
          haloRadius * 2,
        );
        ctx.globalAlpha = cometAlpha;
        ctx.drawImage(sprite, head.x - dotRadius, head.y - dotRadius, dotRadius * 2, dotRadius * 2);
      }

      if (ringMix > 0.01) {
        const ringRadius = 10 + 18 * ringMix;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = ringMix * 0.42;
        ctx.strokeStyle = 'rgba(18, 18, 22, 1)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(head.x, head.y, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = ringMix * 0.96;
        ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(head.x, head.y, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
    },

    dispose(): void {
      if (enabled) {
        document.documentElement.classList.remove('has-comet');
      }
      if (ctx) {
        ctx.clearRect(0, 0, width, height);
      }
    },
  };
}
