/** pages/micro.ts — 显微视图页：从翅面整体逐级放大到鳞片排列与脊纹 */
import { h, toast } from '../ui/dom';
import { iconSvg } from '../ui/icons';
import { store } from '../state/store';
import { sceneRuntime } from '../state/runtime';
import { WingScene, type SceneStats } from '../gl/WingScene';
import { drawCrossSection } from '../ui/diagrams';
import { canvasRootToWorld } from '../gl/geometry';
import { polygonCentroid } from '../wing/domain';
import type { PageModule } from './types';

/** 放大倍率系数：mag = K / r（r 为相机到目标距离，世界单位） */
const MAG_K = 60;
const R_MIN = 0.07;
const R_MAX = 9.0;

const ZOOM_LEVELS = [
  { key: 'overview', label: '整体翅面', r: 6.4, el: 0.3, focus: false },
  { key: 'arrange', label: '鳞片排列 ×40', r: 1.5, el: 0.85, focus: true },
  { key: 'scale', label: '单枚鳞片 ×200', r: 0.3, el: 1.12, focus: true },
  { key: 'ridge', label: '脊纹多层膜 ×800', r: 0.075, el: 1.34, focus: true },
] as const;

function radiusToSlider(r: number): number {
  const t = (Math.log(r) - Math.log(R_MIN)) / (Math.log(R_MAX) - Math.log(R_MIN));
  return Math.round(Math.min(1, Math.max(0, t)) * 100);
}
function sliderToRadius(v: number): number {
  const t = v / 100;
  return Math.exp(Math.log(R_MIN) + t * (Math.log(R_MAX) - Math.log(R_MIN)));
}

export const microPage: PageModule = {
  mount({ root }) {
    let spec = store.current()!;
    let scene: WingScene | null = null;
    let latestStats: SceneStats | null = null;
    let rafOverlay = 0;
    let focusWorld: [number, number, number] | null = null;
    let activeLevel: string = 'overview';

    /* HUD */
    const fpsNum = h('span', { class: 'fps-num' }, '—');
    const fpsMeta = h('span', { class: 'fps-meta' }, '初始化');
    const fpsChip = h('div', { class: 'fps-chip' }, [h('span', { html: iconSvg('micro', 15) }), fpsNum, fpsMeta]);
    const magBadge = h('div', { class: 'mag-badge' }, '×9');
    const bar = h('div', { class: 'bar' });
    const barLabel = h('div', null, '100 µm');
    const scaleBar = h('div', { class: 'scale-bar' }, [bar, barLabel]);

    const annot1 = h('div', { class: 'annot', hidden: true }, [h('span', { class: 'pin' }), h('div', { class: 'card' }, [h('b', null, '覆瓦状鳞片排列'), '鳞片像屋瓦一样错列重叠，根部固定、尖端指向翅缘。']) ]);
    const annot2 = h('div', { class: 'annot', hidden: true }, [h('span', { class: 'pin' }), h('div', { class: 'card' }, [h('b', null, '单枚鳞片 · 纵向脊纹'), '每枚鳞片表面有 7–11 条平行脊，脊内正是多层膜结构。']) ]);

    const insetCanvas = h('canvas', { style: { width: '230px', height: '150px', display: 'block', borderRadius: 8 } }) as HTMLCanvasElement;
    const insetCard = h('div', { class: 'hud hud-bl hud-card', style: { padding: 8 }, hidden: true }, [
      h('div', { style: { fontSize: 11, color: 'var(--fg-dim)', marginBottom: 4, padding: '0 4px' } }, '脊纹横截面（当前参数）'),
      insetCanvas,
    ]);

    const stage = h('section', { class: 'stage' }, [
      h('div', { class: 'scope-frame' }, [h('div', { class: 'scope-ring' }), h('div', { class: 'scope-cross' })]),
      magBadge,
      h('div', { class: 'hud hud-tr' }, [fpsChip]),
      h('div', { class: 'hud hud-tl hud-card' }, [
        h('div', { class: 'hud-title' }, `显微视图 · ${spec.nameCn}`),
        h('div', { class: 'hud-sub' }, '滚轮 / 滑块连续放大，观察鳞片排布到脊纹层级'),
      ]),
      annot1, annot2, insetCard, scaleBar,
      h('div', { class: 'view-hint' }, '拖拽平移视角 · 滚轮缩放 · 双击复位'),
    ]);

    /* 控制面板 */
    const specimenSelect = h('select', { class: 'text-input' }) as HTMLSelectElement;
    for (const s of store.specimens) specimenSelect.append(h('option', { value: s.id }, `${s.code} · ${s.nameCn}`));
    specimenSelect.value = spec.id;

    const regionSelect = h('select', { class: 'text-input' }) as HTMLSelectElement;
    const fillRegions = () => {
      regionSelect.replaceChildren();
      const preferred = spec.regions.findIndex((r) => r.kind === 'structural');
      spec.regions.forEach((r, i) => regionSelect.append(h('option', { value: String(i) }, `${r.name}（${{ structural: '结构色', pigment: '色素色', mixed: '混合', eyespot: '眼斑' }[r.kind]}）`)));
      regionSelect.value = String(preferred >= 0 ? preferred : 0);
    };
    fillRegions();

    const zoomSlider = h('input', { type: 'range', min: 0, max: 100, value: radiusToSlider(6.4), 'aria-label': '显微放大倍率' }) as HTMLInputElement;
    const zoomValue = h('span', { class: 'slider-value' }, '×9');
    const zoomField = h('label', { class: 'slider-field' }, [h('span', { class: 'slider-label' }, '连续放大（对数）'), zoomValue, zoomSlider]);
    zoomSlider.addEventListener('input', () => {
      const r = sliderToRadius(Number(zoomSlider.value));
      scene?.setZoomRadius(r);
      activeLevel = 'custom';
      updateLevelButtons();
    });

    const levelBtns: HTMLButtonElement[] = [];
    const levelRow = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } });
    ZOOM_LEVELS.forEach((lv) => {
      const btn = h('button', { class: 'btn btn-sm', onclick: () => applyLevel(lv.key) }, lv.label) as HTMLButtonElement;
      levelBtns.push(btn);
      levelRow.append(btn);
    });
    const resetBtn = h('button', { class: 'btn btn-ghost btn-block', onclick: () => applyLevel('overview') }, [h('span', { html: iconSvg('refresh', 15) }), '回到整体翅面']);

    function updateLevelButtons(): void {
      levelBtns.forEach((b, i) => b.classList.toggle('active', ZOOM_LEVELS[i].key === activeLevel));
    }

    function applyLevel(key: string): void {
      const lv = ZOOM_LEVELS.find((z) => z.key === key);
      if (!lv || !scene) return;
      activeLevel = key;
      updateLevelButtons();
      zoomSlider.value = String(radiusToSlider(lv.r));
      const regionIdx = Number(regionSelect.value);
      if (lv.focus && regionIdx >= 0) {
        const region = spec.regions[regionIdx];
        const c = polygonCentroid(region.points);
        focusWorld = canvasRootToWorld(c[0], c[1]);
        scene.flyTo({ az: scene.cam.az, el: lv.el, r: lv.r, tx: focusWorld[0], ty: focusWorld[1], tz: focusWorld[2] + 0.02 }, 1200);
      } else {
        focusWorld = null;
        scene.flyTo({ az: 0.22, el: lv.el, r: lv.r, tx: 0, ty: 0.05, tz: 0.05 }, 1200);
      }
      // 标注与剖面小窗按层级显示
      const showAnnot1 = key === 'arrange' || key === 'scale' || key === 'ridge';
      const showAnnot2 = key === 'scale' || key === 'ridge';
      annot1.hidden = !showAnnot1;
      annot2.hidden = !showAnnot2;
      insetCard.hidden = key !== 'ridge';
      if (key === 'ridge') {
        setTimeout(() => drawCrossSection(insetCanvas, spec.scale, 0), 60);
      }
    }

    regionSelect.addEventListener('change', () => {
      if (activeLevel !== 'custom' && activeLevel !== 'overview') applyLevel(activeLevel);
    });

    const controlPanel = h('aside', { class: 'panel control-panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('micro', 17) }), '显微层级'])]),
      h('div', { class: 'panel-body' }, [
        h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '标本'), specimenSelect]),
        h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '观察区域'), regionSelect]),
        h('h4', { style: { fontSize: 12.5, color: 'var(--fg-faint)', letterSpacing: '0.14em', margin: '4px 0 10px' } }, '放大层级'),
        levelRow,
        h('div', { style: { height: 12 } }),
        zoomField,
        h('div', { style: { height: 12 } }),
        resetBtn,
        h('div', { class: 'panel-section', style: { padding: '14px 0 0', borderTop: '1px solid var(--line)', marginTop: 14 } }, [
          h('h4', null, '你将看到'),
          h('p', { class: 'hint' }, '① 整体翅面：数万枚鳞片构成的结构色层；② ×40：错列覆瓦的鳞片排布；③ ×200：单枚鳞片与纵向脊纹；④ ×800：脊纹内 N 层几丁质/空气膜——即结构色的来源。'),
        ]),
      ]),
    ]);

    const layout = h('div', { class: 'scene-layout' }, [controlPanel, stage]);
    root.append(h('div', { class: 'page' }, [layout]));

    /* 创建场景 */
    try {
      scene = new WingScene(stage, spec, {
        density: 1, // 显微页用最密排布，近看细节更丰富
        dprCap: 1.5,
        onStats: (st) => {
          latestStats = st;
          sceneRuntime.setProvider(() => latestStats);
          fpsNum.textContent = String(st.fps);
          fpsMeta.textContent = `${st.frameMs.toFixed(1)}ms · ${st.quality}`;
          fpsChip.className = `fps-chip ${st.fps >= 55 ? 'ok' : st.fps >= 45 ? 'warn' : 'bad'}`;
        },
        onContextLost: () => toast('WebGL 上下文丢失，请刷新页面', 'error'),
      });
      scene.setControl({ autoRotate: false }); // 显微页默认不自动转，便于观察
      sceneRuntime.setProvider(() => latestStats);
      updateLevelButtons();
    } catch (err) {
      console.error(err);
      stage.append(h('div', { class: 'editor-empty' }, [h('div', { class: 'big', html: iconSvg('x', 48) }), h('p', null, 'WebGL2 不可用，无法进入显微视图。')]));
    }

    specimenSelect.addEventListener('change', () => {
      const next = store.getById(specimenSelect.value);
      if (!next || !scene) return;
      store.select(next.id);
      spec = next;
      (stage.querySelector('.hud-title') as HTMLElement).textContent = `显微视图 · ${spec.nameCn}`;
      fillRegions();
      scene.setSpecimen(spec);
      applyLevel('overview');
    });

    /* 叠加层每帧更新：倍率、比例尺、标注锚点 */
    const tickOverlay = () => {
      rafOverlay = requestAnimationFrame(tickOverlay);
      if (!scene) return;
      const r = scene.cam.r;
      const mag = Math.max(1, Math.round(MAG_K / r));
      magBadge.textContent = `放大 ×${mag}`;
      zoomValue.textContent = `×${mag}`;
      if (activeLevel === 'custom' || document.activeElement !== zoomSlider) {
        // 拖动滑块时滑块自身已更新；其余情况同步滑块位置（补间时）
        if (document.activeElement !== zoomSlider) zoomSlider.value = String(radiusToSlider(r));
      }
      // 比例尺：1 世界单位 ≈ 2.8 mm（由鳞片实际尺寸标定：鳞片长约 0.086 世界 ≈ 240µm）
      const hPx = stage.clientHeight || 700;
      const pxPerWorld = hPx / (2 * r * Math.tan((42 * Math.PI / 180) / 2));
      const candidates = [20, 50, 100, 200, 500, 1000, 2000]; // µm
      let best = candidates[2], bestDiff = Infinity;
      for (const um of candidates) {
        const worldLen = um / 1000 / 2.8;
        const px = worldLen * pxPerWorld;
        const diff = Math.abs(px - 130);
        if (diff < bestDiff) { bestDiff = diff; best = um; }
      }
      const barPx = Math.max(36, Math.min(260, (best / 1000 / 2.8) * pxPerWorld));
      bar.style.width = `${barPx}px`;
      barLabel.textContent = best >= 1000 ? `${best / 1000} mm` : `${best} µm`;

      // 标注锚点投影
      const fw = focusWorld;
      if (fw && !annot1.hidden) {
        const p1 = scene.projectWorld([fw[0] + 0.05, fw[1] + 0.05, fw[2]]);
        if (p1.visible) {
          annot1.style.left = `${Math.min(stage.clientWidth - 230, Math.max(10, p1.x + 18))}px`;
          annot1.style.top = `${Math.min(stage.clientHeight - 110, Math.max(60, p1.y - 30))}px`;
        }
        const p2 = scene.projectWorld([fw[0] - 0.06, fw[1] - 0.02, fw[2] + 0.02]);
        if (p2.visible) {
          annot2.style.left = `${Math.min(stage.clientWidth - 230, Math.max(10, p2.x - 220))}px`;
          annot2.style.top = `${Math.min(stage.clientHeight - 110, Math.max(60, p2.y + 10))}px`;
        }
      }
    };
    rafOverlay = requestAnimationFrame(tickOverlay);

    return {
      destroy() {
        cancelAnimationFrame(rafOverlay);
        sceneRuntime.setProvider(null);
        scene?.dispose();
        scene = null;
      },
    };
  },
};
