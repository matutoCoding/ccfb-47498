/** 共享 requestAnimationFrame 循环：每帧驱动渲染器并更新 FPS 徽标。 */
import { FpsMonitor } from '../render/camera.ts';

export interface FrameClient {
  /** 每帧回调；dtSec 为帧间隔秒数。返回 true 表示需要继续渲染（动态场景）。 */
  frame(dtSec: number, nowMs: number): void;
}

class RenderLoop {
  private clients = new Set<FrameClient>();
  private monitor = new FpsMonitor();
  private raf = 0;
  private last = performance.now();
  private badge: HTMLElement | null = null;
  private badgeTimer = 0;
  /** 自适应分辨率回调（慢速帧过多时由页面降低 renderScale）。 */
  onSlow: (() => void) | null = null;
  private slowCooldown = 0;

  attachBadge(badge: HTMLElement): void {
    this.badge = badge;
  }

  add(client: FrameClient): void {
    this.clients.add(client);
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  remove(client: FrameClient): void {
    this.clients.delete(client);
    if (this.clients.size === 0) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  get fps(): number {
    return this.monitor.fps;
  }

  private tick = (now: number): void => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.monitor.tick(now);
    for (const c of this.clients) c.frame(dt, now);

    if (now - this.badgeTimer > 500 && this.badge) {
      this.badgeTimer = now;
      const fps = this.monitor.fps;
      this.badge.textContent = `${fps.toFixed(0)} FPS`;
      this.badge.classList.toggle('fps-warn', fps < 45);
    }
    if (this.monitor.shouldReduce() && this.onSlow && now > this.slowCooldown) {
      this.slowCooldown = now + 4000;
      this.onSlow();
    }
    this.raf = this.clients.size ? requestAnimationFrame(this.tick) : 0;
  };
}

export const renderLoop = new RenderLoop();
