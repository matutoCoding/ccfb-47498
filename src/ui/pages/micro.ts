/** 显微视图页：鳞片排布（实例化）与脊纹多层膜截面两级视图。 */
import { el, sliderRow, toast } from '../dom.ts';
import { bindOrbitControls, OrbitCamera } from '../../render/camera.ts';
import { MicroRenderer } from '../../render/micro-renderer.ts';
import { renderLoop, type FrameClient } from '../render-loop.ts';
import { store } from '../store.ts';
import { lightPanel, emptyState } from '../shared.ts';
import { braggPeakNm } from '../../core/film.ts';
import type { WingRegion } from '../../types.ts';

export function microPage(container: HTMLElement): () => void {
  const sp = store.selected;
  if (!sp || !sp.regions.length) {
    container.append(emptyState('请先选择标本并在翅面页建立分区'));
    return () => container.replaceChildren();
  }

  let region: WingRegion = sp.regions.find((r) => r.structural) ?? sp.regions[0];
  const wrap = el('div', { class: 'page micro-page' });
  const canvas = el('canvas', { class: 'gl-canvas' }) as HTMLCanvasElement;

  let renderer: MicroRenderer;
  try {
    renderer = new MicroRenderer(canvas, region.structure, store.settings);
  } catch (e) {
    container.append(el('div', { class: 'panel error-panel', text: (e as Error).message }));
    return () => container.replaceChildren();
  }

  const camera = new OrbitCamera();
  camera.distance = 3.0;
  camera.pitch = 0.6;
  const unbind = bindOrbitControls(canvas, camera);
  let disposed = false;

  // 分区切换
  const pills = el('div', { class: 'pills' });
  sp.regions.forEach((r) => {
    const pill = el('button', { class: `pill ${r.id === region.id ? 'active' : ''}`, text: r.name });
    pill.addEventListener('click', () => {
      region = r;
      pills.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      renderer.updateStructure(r.structure);
      updateReadout();
    });
    pills.append(pill);
  });

  const modeBtns = el('div', { class: 'seg' },
    el('button', { class: 'seg-btn active', text: '鳞片排布' }),
    el('button', { class: 'seg-btn', text: '脊纹截面' }),
  );
  const zoomRow = sliderRow('截面放大', 1, 1, 4, 0.1, (v) => {
    renderer.sectionZoom = v;
  });
  zoomRow.style.display = 'none';

  const readout = el('div', { class: 'readout' });
  function updateReadout(): void {
    const s = region.structure;
    const spacing = s.highLayerNm + s.lowLayerNm;
    const ridgeSpacingUm = 1000 / s.ridgeCountPerMm;
    readout.replaceChildren(
      el('div', { class: 'readout-card' }, el('span', { text: '脊纹层数' }), el('strong', { text: `${s.ridgeLayers} 层` })),
      el('div', { class: 'readout-card' }, el('span', { text: '层间距 d' }), el('strong', { text: `${spacing.toFixed(1)} nm` })),
      el('div', { class: 'readout-card' }, el('span', { text: '脊纹间距' }), el('strong', { text: `${ridgeSpacingUm.toFixed(2)} µm` })),
      el('div', { class: 'readout-card' }, el('span', { text: '公式峰值' }), el('strong', { class: 'peak-formula', text: `${braggPeakNm(s, 0).toFixed(1)} nm` })),
      el('div', { class: 'readout-card' }, el('span', { text: 'TMM 峰值' }), el('strong', { class: 'peak-tmm', text: `${renderer.peakInfo.tmm.toFixed(1)} nm` })),
      el('div', { class: 'readout-card' }, el('span', { text: '峰值反射率' }), el('strong', { text: `${(renderer.peakInfo.reflectance * 100).toFixed(1)}%` })),
    );
  }
  updateReadout();

  modeBtns.querySelectorAll('button').forEach((btn, i) => {
    btn.addEventListener('click', () => {
      modeBtns.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderer.mode = i === 0 ? 'carpet' : 'section';
      zoomRow.style.display = i === 0 ? 'none' : '';
      canvas.style.cursor = i === 0 ? 'grab' : 'default';
      badge.textContent = i === 0 ? '层级 1/2 · 鳞片排布（约 ×200）' : '层级 2/2 · 脊纹多层膜截面（约 ×20000）';
    });
  });

  const scaleLabel = el('p', { class: 'muted small scale-hint', text: '排布视图：实例化 884 枚鳞片，屋瓦状搭接，脊纹条纹随脊纹密度变化。' });

  const side = el('aside', { class: 'side-panel' },
    el('section', { class: 'panel' }, el('h3', { text: '选择分区' }), pills),
    el('section', { class: 'panel' }, el('h3', { text: '显微层级' }), modeBtns, zoomRow, scaleLabel, readout),
    lightPanel(() => renderer.updateLight(store.settings)),
  );

  const badge = el('span', { class: 'badge', text: '层级 1/2 · 鳞片排布（约 ×200）' });
  const wrap2 = el('div', { class: 'gl-shell' }, canvas,
    el('div', { class: 'micro-overlay' }, badge),
  );
  wrap.append(wrap2, side);
  container.append(wrap);

  renderLoop.onSlow = () => {
    if (renderer.renderScale > 0.5) {
      renderer.renderScale = Math.max(0.5, renderer.renderScale - 0.15);
      toast('显微视图自动降低渲染分辨率以维持 45 FPS', 'info');
    }
  };

  const client: FrameClient = {
    frame() {
      if (disposed) return;
      renderer.render(camera);
    },
  };
  renderLoop.add(client);

  return () => {
    disposed = true;
    renderLoop.remove(client);
    renderLoop.onSlow = null;
    unbind();
    renderer.dispose();
    container.replaceChildren();
  };
}
