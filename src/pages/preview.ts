/** pages/preview.ts — 显色预览页：WebGL2 实时结构色，视角/光源/参数联动 + FPS 监测 */
import { h, toast, sliderField } from '../ui/dom';
import { iconSvg } from '../ui/icons';
import { store } from '../state/store';
import { sceneRuntime } from '../state/runtime';
import { WingScene, type SceneStats } from '../gl/WingScene';
import { braggPeakNm, structuralColorHex } from '../core/optics';
import type { PageModule } from './types';

const VIEW_PRESETS = [
  { label: '正面', az: 0.18, el: 0.26, r: 6.4 },
  { label: '侧转 30°', az: 0.62, el: 0.24, r: 6.2 },
  { label: '侧转 60°', az: 1.08, el: 0.22, r: 6.0 },
  { label: '掠射', az: 1.5, el: 0.12, r: 5.8 },
];

export const previewPage: PageModule = {
  mount({ root, navigate }) {
    let spec = store.current()!;
    let scene: WingScene | null = null;
    let latestStats: SceneStats | null = null;
    let paramSaveTimer = 0;
    let regionDebounce = 0;

    /* ---------- HUD ---------- */
    const fpsNum = h('span', { class: 'fps-num' }, '—');
    const fpsMeta = h('span', { class: 'fps-meta' }, '初始化');
    const fpsChip = h('div', { class: 'fps-chip', title: '实时帧率（自适应分辨率保 ≥45 FPS）' }, [
      h('span', { html: iconSvg('zoomIn', 15) }), fpsNum, fpsMeta,
    ]);
    const hudName = h('div', { class: 'hud-title' }, `${spec.nameCn} · ${spec.nameLa}`);
    const hudReadout = h('div', { class: 'hud-readout' }, 'θ=—  λ≈— nm');
    const hudDot = h('i', { style: { display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: '#58c7ff', marginRight: 6, boxShadow: '0 0 8px currentColor' } });
    const hudReadoutRow = h('div', { class: 'hud-readout', style: { display: 'flex', alignItems: 'center' } }, [hudDot, hudReadout]);

    const stage = h('section', { class: 'stage', id: 'preview-stage' }) as HTMLElement;
    stage.append(
      h('div', { class: 'hud hud-tl hud-card' }, [hudName, h('div', { class: 'hud-sub' }, spec.family), hudReadoutRow]),
      h('div', { class: 'hud hud-tr' }, [fpsChip]),
      h('div', { class: 'view-hint' }, '拖拽旋转视角 · 滚轮缩放 · 双击复位（蓝→紫→黑随角度发生）'),
    );

    /* ---------- 控制面板 ---------- */
    const specimenSelect = h('select', { class: 'text-input', 'aria-label': '选择标本' }) as HTMLSelectElement;
    for (const s of store.specimens) specimenSelect.append(h('option', { value: s.id }, `${s.code} · ${s.nameCn}`));
    specimenSelect.value = spec.id;

    const autoBtnOn = h('button', { class: 'btn btn-sm active-seg', style: { flex: 1 } }, '自动旋转 开');
    const autoBtnOff = h('button', { class: 'btn btn-sm', style: { flex: 1 } }, '关');
    const autoSeg = h('div', { class: 'seg', style: { display: 'flex' } }, [autoBtnOn, autoBtnOff]);
    let autoRotate = store.view.autoRotate;
    const syncAutoSeg = () => {
      autoBtnOn.classList.toggle('active', autoRotate);
      autoBtnOff.classList.toggle('active', !autoRotate);
      autoBtnOn.style.opacity = autoRotate ? '1' : '0.55';
      autoBtnOff.style.opacity = !autoRotate ? '1' : '0.55';
    };
    autoBtnOn.onclick = () => { autoRotate = true; scene?.setControl({ autoRotate: true }); syncAutoSeg(); };
    autoBtnOff.onclick = () => { autoRotate = false; scene?.setControl({ autoRotate: false }); syncAutoSeg(); };
    syncAutoSeg();

    const fSpeed = sliderField({ label: '自动转动速度', min: 0.05, max: 1.2, step: 0.01, value: store.view.rotateSpeed, format: (v) => `${v.toFixed(2)} rad/s`, onInput: (v) => { scene?.setControl({ rotateSpeed: v }); store.setView({ rotateSpeed: v }); } });
    const fLightAz = sliderField({ label: '光源方位角', min: -Math.PI, max: Math.PI, step: 0.01, value: store.view.lightAzimuth, format: (v) => `${Math.round(v * 180 / Math.PI)}°`, onInput: (v) => { scene?.setControl({ lightAz: v }); store.setView({ lightAzimuth: v }); } });
    const fLightEl = sliderField({ label: '光源高度角', min: 0.05, max: 1.45, step: 0.01, value: store.view.lightElevation, format: (v) => `${Math.round(v * 180 / Math.PI)}°`, onInput: (v) => { scene?.setControl({ lightEl: v }); store.setView({ lightElevation: v }); } });
    const fExposure = sliderField({ label: '曝光', min: 0.6, max: 1.6, step: 0.01, value: store.view.exposure, format: (v) => v.toFixed(2), onInput: (v) => { scene?.setControl({ exposure: v }); store.setView({ exposure: v }); } });

    const fLayers = sliderField({ label: '脊纹层数 N', min: 2, max: 20, step: 1, value: spec.scale.layers, onInput: (v) => { spec.scale.layers = v; pushParams(); } });
    const fSpacing = sliderField({ label: '层间距 d', min: 50, max: 250, step: 1, value: spec.scale.spacing, unit: ' nm', onInput: (v) => { spec.scale.spacing = v; pushParams(); } });

    const presetRow = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 6 } },
      VIEW_PRESETS.map((p) => h('button', { class: 'btn btn-sm', onclick: () => { scene?.flyTo({ az: p.az, el: p.el, r: p.r, tx: 0, ty: 0.05, tz: 0.05 }, 1000); } }, p.label)));

    const regionSelect = h('select', { class: 'text-input', 'aria-label': '观察分区' }) as HTMLSelectElement;
    const fillRegionSelect = () => {
      regionSelect.replaceChildren(h('option', { value: '-1' }, '全翅（不高亮）'));
      spec.regions.forEach((r, i) => regionSelect.append(h('option', { value: String(i) }, `${r.name}（${{ structural: '结构色', pigment: '色素色', mixed: '混合', eyespot: '眼斑' }[r.kind]}）`)));
      regionSelect.value = '-1';
    };
    fillRegionSelect();
    regionSelect.addEventListener('change', () => {
      const idx = Number(regionSelect.value);
      if (idx < 0) { scene?.setControl({ highlight: -1 }); return; }
      scene?.setControl({ highlight: idx });
      scene?.focusRegion(idx, 2.4, 0.7);
      toast(`聚焦分区：${spec.regions[idx]?.name ?? ''}`, 'info');
    });

    const resetBtn = h('button', { class: 'btn btn-ghost btn-block', onclick: () => scene?.resetView() }, [h('span', { html: iconSvg('refresh', 15) }), '复位视角']);
    const structureLink = h('button', { class: 'btn btn-primary btn-block', onclick: () => navigate(`#/structure?id=${spec.id}`) }, [h('span', { html: iconSvg('layers', 15) }), '精细调节鳞片结构 / 看公式校验']);
    const microLink = h('button', { class: 'btn btn-block', onclick: () => navigate(`#/micro?id=${spec.id}`) }, [h('span', { html: iconSvg('micro', 15) }), '进入显微视图']);

    function pushParams(): void {
      window.clearTimeout(regionDebounce);
      regionDebounce = window.setTimeout(() => scene?.updateRegions(spec), 60);
      window.clearTimeout(paramSaveTimer);
      paramSaveTimer = window.setTimeout(() => { void store.save(spec); }, 600);
    }

    const controlPanel = h('aside', { class: 'panel control-panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('sliders', 17) }), '显色控制'])]),
      h('div', { class: 'panel-body' }, [
        h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '标本'), specimenSelect]),
        h('div', { class: 'panel-section', style: { padding: '0 0 12px', borderBottom: '1px solid var(--line)' } }, [
          h('h4', null, '视角预设（蓝→紫→黑）'),
          presetRow,
          h('div', { style: { height: 10 } }),
          resetBtn,
        ]),
        h('div', { class: 'panel-section', style: { padding: '12px 0', borderBottom: '1px solid var(--line)' } }, [
          h('h4', null, '自动转动'),
          autoSeg,
          fSpeed.row,
        ]),
        h('div', { class: 'panel-section', style: { padding: '12px 0', borderBottom: '1px solid var(--line)' } }, [
          h('h4', null, '光源'),
          fLightAz.row, fLightEl.row, fExposure.row,
        ]),
        h('div', { class: 'panel-section', style: { padding: '12px 0', borderBottom: '1px solid var(--line)' } }, [
          h('h4', null, '鳞片参数（实时）'),
          fLayers.row, fSpacing.row,
        ]),
        h('div', { class: 'panel-section', style: { padding: '12px 0' } }, [
          h('h4', null, '分区与色素混合'),
          regionSelect,
          h('p', { class: 'hint', style: { marginTop: 8 } }, '选择分区可镜头聚焦并脉冲高亮；结构色与该分区色素色按「色素混合度」实时混合（见翅面分区页）。'),
          h('div', { style: { display: 'grid', gap: 8, marginTop: 10 } }, [structureLink, microLink]),
        ]),
      ]),
    ]);

    const layout = h('div', { class: 'scene-layout' }, [controlPanel, stage]);
    const page = h('div', { class: 'page' }, [layout]);
    root.append(page);

    /* ---------- 创建场景 ---------- */
    try {
      scene = new WingScene(stage, spec, {
        density: store.view.density,
        dprCap: store.view.dprCap,
        onStats: (st) => {
          latestStats = st;
          sceneRuntime.setProvider(() => latestStats);
          fpsNum.textContent = String(st.fps);
          fpsMeta.textContent = `${st.frameMs.toFixed(1)}ms · ${st.quality} · ${st.instances} 鳞`;
          fpsChip.className = `fps-chip ${st.fps >= 55 ? 'ok' : st.fps >= 45 ? 'warn' : 'bad'}`;
          const theta = st.thetaDeg;
          const peak = braggPeakNm(spec.scale, (theta * Math.PI) / 180);
          hudReadout.textContent = `视角 θ≈${theta.toFixed(0)}°  峰位 λ≈${peak.toFixed(0)} nm`;
          const hex = structuralColorHex(spec.scale, (theta * Math.PI) / 180);
          hudDot.style.background = hex;
          hudDot.style.color = hex;
        },
        onContextLost: () => toast('WebGL 上下文丢失，请刷新页面', 'error'),
      });
      scene.setControl({ autoRotate, rotateSpeed: store.view.rotateSpeed, lightAz: store.view.lightAzimuth, lightEl: store.view.lightElevation, exposure: store.view.exposure, structGain: store.view.structGain });
      sceneRuntime.setProvider(() => latestStats);
    } catch (err) {
      console.error(err);
      stage.append(h('div', { class: 'editor-empty' }, [h('div', { class: 'big', html: iconSvg('x', 48) }), h('p', null, '当前环境无法创建 WebGL2 上下文，请使用支持 WebGL2 的现代浏览器并开启硬件加速。')]));
    }

    specimenSelect.addEventListener('change', () => {
      const next = store.getById(specimenSelect.value);
      if (!next) return;
      store.select(next.id);
      spec = next;
      hudName.textContent = `${spec.nameCn} · ${spec.nameLa}`;
      fLayers.set(spec.scale.layers);
      fSpacing.set(spec.scale.spacing);
      fillRegionSelect();
      scene?.setControl({ highlight: -1 });
      scene?.setSpecimen(spec);
      scene?.resetView();
    });

    return {
      destroy() {
        window.clearTimeout(paramSaveTimer);
        window.clearTimeout(regionDebounce);
        sceneRuntime.setProvider(null);
        scene?.dispose();
        scene = null;
      },
    };
  },
};
