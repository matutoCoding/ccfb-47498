/** 轨道相机 + 帧循环 + FPS 统计（目标 ≥45 FPS，不达标自动降分辨率）。 */
import { deg2rad } from '../core/util.ts';
import { lookAt, perspective, type Mat4, type Vec3 } from './math.ts';

export class OrbitCamera {
  yaw = 0.6;
  pitch = 0.35;
  distance = 3.4;
  target: Vec3 = [0, 0, 0.05];
  fovy = deg2rad(42);
  near = 0.1;
  far = 50;

  eye(): Vec3 {
    const cp = Math.cos(this.pitch);
    return [
      this.target[0] + this.distance * cp * Math.sin(this.yaw),
      this.target[1] + this.distance * Math.sin(this.pitch),
      this.target[2] + this.distance * cp * Math.cos(this.yaw),
    ];
  }

  view(): Mat4 {
    return lookAt(this.eye(), this.target, [0, 1, 0]);
  }

  proj(aspect: number): Mat4 {
    return perspective(this.fovy, aspect, this.near, this.far);
  }

  /** 指针拖拽增量（弧度）。 */
  drag(dx: number, dy: number): void {
    this.yaw -= dx * 0.008;
    this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch + dy * 0.008));
  }

  zoom(delta: number): void {
    this.distance = Math.max(1.2, Math.min(9, this.distance * (1 + delta * 0.0012)));
  }
}

export class FpsMonitor {
  private frames = 0;
  private last = performance.now();
  private ema = 60;
  /** 最近 1 秒的瞬时 FPS（UI 显示）。 */
  fps = 60;
  /** 慢速帧占比（每 2 秒评估一次，自适应分辨率用）。 */
  private slowFrames = 0;
  private windowFrames = 0;
  private windowStart = performance.now();

  tick(nowMs: number): void {
    this.frames++;
    const dt = nowMs - this.last;
    this.last = nowMs;
    if (dt > 0) this.ema = this.ema * 0.95 + (1000 / dt) * 0.05;
    this.windowFrames++;
    if (dt > 1000 / 45) this.slowFrames++;
    if (nowMs - this.windowStart >= 2000) {
      this.fps = (this.windowFrames * 1000) / (nowMs - this.windowStart);
      this.windowStart = nowMs;
      this.windowFrames = 0;
      this.slowFrames = 0;
    }
  }

  /** 慢帧超过 20% 时建议降低渲染分辨率。 */
  shouldReduce(): boolean {
    return this.windowFrames > 60 && this.slowFrames / this.windowFrames > 0.2;
  }
}

/** 绑定指针交互到相机（返回解绑函数）。 */
export function bindOrbitControls(canvas: HTMLCanvasElement, camera: OrbitCamera): () => void {
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  const down = (e: PointerEvent) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!dragging) return;
    camera.drag(e.clientX - lastX, e.clientY - lastY);
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const up = (e: PointerEvent) => {
    dragging = false;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    camera.zoom(e.deltaY);
  };

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', wheel, { passive: false });
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
    canvas.removeEventListener('wheel', wheel);
  };
}
