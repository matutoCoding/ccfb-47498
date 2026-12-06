/** 鳞片结构页：按分区编辑脊纹层数、间距等，实时 TMM 光谱反馈。 */
import type { ScaleStructure, WingRegion } from '../../types.ts';
import { el, sliderRow, toast } from '../dom.ts';
import { braggPeakNm } from '../../core/film.ts';
import { SpectrumPanel } from '../../render/spectrum-panel.ts';
import { store } from '../store.ts';
import { emptyState } from '../shared.ts';

export function scalePage(container: HTMLElement): () => void {
  const wrap = el('div', { class: 'page scale-page' });
  const sp = store.selected;
  if (!sp) {
    container.append(emptyState('请先在标本页选择一件标本'));
    return () => container.replaceChildren();
  }
  const specimen = sp;

  let region: WingRegion | undefined = sp.regions[0];
  const canvas = el('canvas', { class: 'spectrum-canvas' }) as HTMLCanvasElement;
  const panel = new SpectrumPanel(canvas);
  const readout = el('div', { class: 'readout' });
  const angleSlider = sliderRow('观察入射角', 0, 0, 89, 1, () => undefined);
  const angleInput = angleSlider.querySelector('input[type=range]') as HTMLInputElement;

  const regionPills = el('div', { class: 'pills' });
  sp.regions.forEach((r) => {
    const pill = el('button', { class: `pill ${r.id === region?.id ? 'active' : ''}`, text: r.name });
    pill.addEventListener('click', () => {
      region = r;
      regionPills.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      rebuildForm();
      draw();
    });
    regionPills.append(pill);
  });

  const form = el('div', { class: 'panel structure-form' });

  function draw(): void {
    if (!region) return;
    panel.setAngle(Number(angleInput.value));
    const info = panel.draw(region.structure);
    const bragg = braggPeakNm(region.structure, Number(angleInput.value));
    const s = region.structure;
    const VISIBLE_LO = 380;
    const VISIBLE_HI = 780;
    const braggInVisible = bragg >= VISIBLE_LO && bragg <= VISIBLE_HI;
    const tmmVisible = Number.isFinite(info.tmmPeak);
    // 仅当公式峰与 TMM 峰都落在可见窗口内时，偏差比较才有物理意义
    const deviation = braggInVisible && tmmVisible ? `${Math.abs(info.tmmPeak - bragg).toFixed(1)} nm` : '峰在可见光外';
    readout.replaceChildren(
      el('div', { class: 'readout-card' },
        el('span', { text: 'TMM 数值峰（可见区）' }),
        el('strong', { class: 'peak-tmm', text: tmmVisible ? `${info.tmmPeak.toFixed(1)} nm` : '无显著峰' }),
      ),
      el('div', { class: 'readout-card' },
        el('span', { text: '布拉格公式 λ=2d·n_eff' }),
        el('strong', { class: braggInVisible ? 'peak-formula' : 'peak-outside', text: `${bragg.toFixed(1)} nm${braggInVisible ? '' : '（紫外/红外）'}` }),
      ),
      el('div', { class: 'readout-card' },
        el('span', { text: '峰偏差' }),
        el('strong', { text: deviation }),
      ),
      el('div', { class: 'readout-card' },
        el('span', { text: '可见区峰值反射率' }),
        el('strong', { text: `${(info.reflectance * 100).toFixed(1)} %` }),
      ),
      el('div', { class: 'readout-card wide' },
        el('span', { text: '层间距 d / 脊纹密度' }),
        el('strong', { text: `${(s.highLayerNm + s.lowLayerNm).toFixed(1)} nm · ${s.ridgeCountPerMm} 条/mm` }),
      ),
    );
  }

  let saveTimer = 0;
  function scheduleSave(): void {
    if (!region) return;
    region.updatedAt = Date.now();
    draw();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      if (region) void store.saveSpecimen(specimen).then(() => toast('鳞片参数已保存', 'ok'));
    }, 500);
  }

  function rebuildForm(): void {
    if (!region) {
      form.replaceChildren(el('p', { class: 'muted', text: '该标本还没有分区，请到翅面页创建。' }));
      return;
    }
    const s: ScaleStructure = region.structure;
    // 统一不变量：spacingNm 始终严格等于高/低层厚度之和，避免取整漂移
    const syncSpacing = () => {
      s.spacingNm = Math.round((s.highLayerNm + s.lowLayerNm) * 10) / 10;
    };
    form.replaceChildren(
      el('h3', { text: `结构参数 · ${region.name}` }),
      el('p', { class: 'muted small', text: region.structural ? '多层膜结构色区域' : '该区域已关闭结构色（纯色素），参数保留供对比' }),
      sliderRow('脊纹层数', s.ridgeLayers, 2, 14, 1, (v) => { s.ridgeLayers = v; scheduleSave(); }),
      sliderRow('层间距 d', s.spacingNm, 80, 260, 0.5, (v) => {
        // 改变总层间距时按当前高/低层比例同步两者，保证 high+low 严格等于 d
        const total = Math.max(0.001, s.highLayerNm + s.lowLayerNm);
        const ratio = s.highLayerNm / total;
        s.highLayerNm = Math.round(v * ratio * 10) / 10;
        s.lowLayerNm = Math.round((v - s.highLayerNm) * 10) / 10;
        syncSpacing();
        scheduleSave();
      }),
      sliderRow('高折射率层厚（甲壳素）', s.highLayerNm, 20, 160, 0.5, (v) => {
        s.highLayerNm = v;
        syncSpacing();
        scheduleSave();
      }),
      sliderRow('低折射率层厚（空气）', s.lowLayerNm, 20, 160, 0.5, (v) => {
        s.lowLayerNm = v;
        syncSpacing();
        scheduleSave();
      }),
      sliderRow('高折射率 n（甲壳素）', s.highIndex, 1.3, 1.8, 0.01, (v) => { s.highIndex = v; scheduleSave(); }),
      sliderRow('低折射率 n（空气）', s.lowIndex, 1.0, 1.3, 0.01, (v) => { s.lowIndex = v; scheduleSave(); }),
      sliderRow('脊纹密度', s.ridgeCountPerMm, 800, 2600, 10, (v) => { s.ridgeCountPerMm = v; scheduleSave(); }),
      sliderRow('鳞片长度', s.scaleLengthUm, 60, 260, 1, (v) => { s.scaleLengthUm = v; scheduleSave(); }),
      sliderRow('鳞片宽度', s.scaleWidthUm, 30, 120, 1, (v) => { s.scaleWidthUm = v; scheduleSave(); }),
      el('label', { class: 'switch-row' },
        el('input', { type: 'checkbox', ...(region.structural ? { checked: true } : {}) }),
        el('span', { text: '启用结构色（关闭后该区域仅显示色素色）' }),
      ),
    );
    const toggle = form.querySelector('input[type=checkbox]') as HTMLInputElement;
    toggle.addEventListener('change', () => {
      region!.structural = toggle.checked;
      scheduleSave();
    });
  }

  angleInput.addEventListener('input', draw);

  const left = el('div', { class: 'scale-left' },
    el('section', { class: 'panel' }, el('h3', { text: '选择分区' }), regionPills),
    form,
  );
  const right = el('div', { class: 'scale-right' },
    el('section', { class: 'panel' },
      el('h3', { text: '反射率光谱（TMM 转移矩阵法）' }),
      angleSlider,
      el('div', { class: 'spectrum-shell' }, canvas),
      readout,
    ),
  );
  wrap.append(left, right);
  container.append(wrap);
  rebuildForm();
  // 等布局完成后再绘制，确保 canvas 有尺寸
  requestAnimationFrame(() => draw());
  const onResize = () => draw();
  addEventListener('resize', onResize);
  return () => {
    removeEventListener('resize', onResize);
    clearTimeout(saveTimer);
    container.replaceChildren();
  };
}
