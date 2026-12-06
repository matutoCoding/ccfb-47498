/** 显色预览页：WebGL2 翅面实时渲染，视角与光源驱动结构色。 */
import { el, toast } from '../dom.ts';
import { bindOrbitControls, FpsMonitor, OrbitCamera } from '../../render/camera.ts';
import { WingRenderer } from '../../render/wing-renderer.ts';
import { GlError } from '../../render/gl-util.ts';
import { renderLoop, type FrameClient } from '../render-loop.ts';
import { store } from '../store.ts';
import { lightPanel, emptyState } from '../shared.ts';
import { braggPeakNm } from '../../core/film.ts';

export function previewPage(container: HTMLElement): () => void {
  const sp = store.selected;
  if (!sp) {
    container.append(emptyState('请先在标本页选择一件标本'));
    return () => container.replaceChildren();
  }

  const wrap = el('div', { class: 'page preview-page' });
  const canvas = el('canvas', { class: 'gl-canvas' }) as HTMLCanvasElement;
  const infoBar = el('div', { class: 'info-bar' });
  const autoRotate = el('button', { class: 'btn btn-sm', text: '自动旋转' });

  let renderer: WingRenderer;
  try {
    renderer = new WingRenderer(canvas, store.settings);
  } catch (e) {
    container.append(el('div', { class: 'panel error-panel', text: (e as GlError).message }));
    return () => container.replaceChildren();
  }
  renderer.updateSpecimen(sp, store.settings);

  const camera = new OrbitCamera();
  const unbind = bindOrbitControls(canvas, camera);
  const monitor = new FpsMonitor();
  let rotating = false;
  let disposed = false;

  autoRotate.addEventListener('click', () => {
    rotating = !rotating;
    autoRotate.classList.toggle('active', rotating);
    autoRotate.textContent = rotating ? '停止旋转' : '自动旋转';
  });

  const side = el('aside', { class: 'side-panel' },
    lightPanel(() => renderer.updateLight(store.settings)),
    el('section', { class: 'panel' },
      el('h3', { text: '当前标本' }),
      el('p', { class: 'latin', text: sp.nameLatin }),
      el('p', { class: 'muted small', text: `${sp.regions.length} 个分区 · 拖拽旋转 · 滚轮缩放` }),
      el('div', { class: 'btn-row' }, autoRotate),
    ),
  );

  const canvasWrap = el('div', { class: 'gl-shell' }, canvas, infoBar);
  wrap.append(canvasWrap, side);
  container.append(wrap);

  const specimen = sp;
  function updateInfo(): void {
    const rows = specimen.regions.slice(0, 6).map((r) => {
      const peak = braggPeakNm(r.structure, 0);
      return el('div', { class: 'info-chip' },
        el('strong', { text: r.name }),
        el('span', {
          class: 'muted small',
          text: r.structural ? `正入射公式峰 ${peak.toFixed(0)}nm · 混合${Math.round(r.mix * 100)}%` : `纯色素 · ${r.pigment.name}`,
        }),
      );
    });
    infoBar.replaceChildren(...rows);
  }
  updateInfo();

  // 自适应分辨率：连续慢帧时降档，最低 0.5
  renderLoop.onSlow = () => {
    if (!store.settings.adaptiveResolution || disposed) return;
    if (renderer.renderScale > 0.5) {
      renderer.renderScale = Math.max(0.5, renderer.renderScale - 0.15);
      toast(`检测到帧率低于 45 FPS，渲染分辨率降至 ${Math.round(renderer.renderScale * 100)}%`, 'info');
    }
  };

  const client: FrameClient = {
    frame(_dt, now) {
      if (disposed) return;
      monitor.tick(now);
      if (rotating) camera.yaw += _dt * 0.55;
      renderer.render(camera, store.settings);
    },
  };
  renderLoop.add(client);

  const unsub = store.subscribe(() => {
    const fresh = store.selected;
    if (fresh && fresh.id === sp.id) {
      renderer.updateSpecimen(fresh, store.settings);
      updateInfo();
    }
  });

  return () => {
    disposed = true;
    renderLoop.remove(client);
    renderLoop.onSlow = null;
    unsub();
    unbind();
    renderer.dispose();
    container.replaceChildren();
  };
}
