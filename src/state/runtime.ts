/** runtime.ts — 当前活动 3D 场景的统计提供者（供调试/自动化探测 FPS） */
import type { SceneStats } from '../gl/WingScene';

let provider: (() => SceneStats | null) | null = null;

export const sceneRuntime = {
  setProvider(p: (() => SceneStats | null) | null): void {
    provider = p;
  },
  getStats(): SceneStats | null {
    return provider?.() ?? null;
  },
};
