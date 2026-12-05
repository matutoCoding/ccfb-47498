/** pages/structure.ts — 鳞片结构页：参数建模 / 剖面示意 / TMM 光谱 / 干涉公式校验 */
import { h, toast, downloadText, sliderField } from '../ui/dom';
import { iconSvg } from '../ui/icons';
import { store } from '../state/store';
import { drawSpectrumChart } from '../ui/chart';
import { drawCrossSection } from '../ui/diagrams';
import {
  runFormulaCheck, reflectanceSpectrum, findPeakWavelength, braggPeakNm,
  structuralColorHex, integrateSpectrumLinear, linearToDisplayHex,
  type FormulaReport, type ScaleParams,
} from '../core/optics';
import type { Specimen } from '../core/types';
import type { PageModule } from './types';

/** 由离散光谱插值得到任意波长反射率，用于精确光谱取色 */
function colorFromSpectrum(lambda: number[], r: number[]): string {
  const at = (l: number) => {
    if (l <= lambda[0]) return r[0];
    if (l >= lambda[lambda.length - 1]) return r[r.length - 1];
    const i = Math.floor(l - lambda[0]); // 步长 1nm
    const t = l - lambda[i];
    return r[i] * (1 - t) + r[i + 1] * t;
  };
  const rgb = integrateSpectrumLinear(at, 380, 780, 2);
  return linearToDisplayHex(rgb, 1.1);
}

function reportToText(spec: Specimen, report: FormulaReport): string {
  const lines: string[] = [];
  lines.push('鳞光 ScaleChromia · 多层膜干涉公式校验报告');
  lines.push('=' .repeat(72));
  lines.push(`标本: ${spec.code} ${spec.nameCn} (${spec.nameLa})`);
  lines.push(`模型: N=${spec.scale.layers} 层几丁质, d_c=${spec.scale.chitinNm}nm, n_c=${spec.scale.nChitin}, 空气 n=1`);
  lines.push(`公式: λ_peak = 2·(n_c·d_c·cosθ_c + d·cosθ_a)  (m=1)`);
  lines.push('');
  lines.push('d(nm) | TMM峰(nm) | Bragg(nm) | 偏差(nm) | 峰值R');
  for (const row of report.rows) {
    lines.push(`${String(row.spacing).padStart(6)} | ${row.peakTmm.toFixed(2).padStart(9)} | ${row.peakBragg.toFixed(2).padStart(9)} | ${row.errorNm >= 0 ? '+' : ''}${row.errorNm.toFixed(2).padStart(7)} | ${row.reflectancePeak.toFixed(3)}`);
  }
  lines.push('-' .repeat(72));
  lines.push(`拟合: λ_TMM = ${report.slope.toFixed(4)}·d + ${report.intercept.toFixed(2)}, R²=${report.r2.toFixed(6)}`);
  lines.push(`理论斜率 dλ/dd = ${report.braggSlope.toFixed(4)}；最大偏差 ${report.maxAbsErrorNm.toFixed(2)}nm；斜率偏差 ${report.maxSlopeDeviation.toFixed(4)}`);
  lines.push(`40° 蓝移 ${report.angleBlueShiftNm.toFixed(2)}nm，角度校验 ${report.angleCheckPass ? '通过' : '未通过'}`);
  lines.push('');
  for (const m of report.messages) lines.push(`· ${m}`);
  lines.push('');
  lines.push(report.pass ? '结论: ✅ 通过 — 峰值反射波长随层间距变化符合干涉公式。' : '结论: ❌ 未通过。');
  lines.push(`生成时间: ${new Date().toLocaleString('zh-CN')}`);
  return lines.join('\n');
}

export const structurePage: PageModule = {
  mount({ root, navigate }) {
    let spec: Specimen = store.current()!;
    let thetaDeg = 0;
    let report: FormulaReport | null = null;
    let saveTimer = 0;
    let resizeTimer = 0;

    /* ---------- 控件引用 ---------- */
    const specimenSelect = h('select', { class: 'text-input', 'aria-label': '选择标本' }) as HTMLSelectElement;
    for (const s of store.specimens) {
      specimenSelect.append(h('option', { value: s.id }, `${s.code} · ${s.nameCn}（${s.nameLa}）`));
    }
    specimenSelect.value = spec.id;
    specimenSelect.addEventListener('change', () => {
      const next = store.getById(specimenSelect.value);
      if (!next) return;
      store.select(next.id);
      spec = next;
      thetaDeg = 0;
      syncControls();
      runCheck();
      refresh();
    });

    const fLayers = sliderField({ label: '脊纹层数 N（几丁质片层）', min: 2, max: 20, step: 1, value: spec.scale.layers, onInput: (v) => { spec.scale.layers = v; scheduleSave(); refresh(); } });
    const fSpacing = sliderField({ label: '层间距 d（空气间隙厚度）', min: 50, max: 250, step: 1, value: spec.scale.spacing, unit: ' nm', onInput: (v) => { spec.scale.spacing = v; scheduleSave(); refresh(); } });
    const fChitin = sliderField({ label: '几丁质片层厚度 d_c', min: 50, max: 140, step: 1, value: spec.scale.chitinNm, unit: ' nm', onInput: (v) => { spec.scale.chitinNm = v; scheduleSave(); refresh(); } });
    const fN = sliderField({ label: '几丁质折射率 n_c', min: 1.45, max: 1.7, step: 0.01, value: spec.scale.nChitin, format: (v) => v.toFixed(2), onInput: (v) => { spec.scale.nChitin = v; scheduleSave(); refresh(); } });
    const fTheta = sliderField({ label: '观测 / 入射角度 θ', min: 0, max: 75, step: 1, value: 0, unit: '°', onInput: (v) => { thetaDeg = v; refresh(); } });

    function syncControls(): void {
      fLayers.set(spec.scale.layers);
      fSpacing.set(spec.scale.spacing);
      fChitin.set(spec.scale.chitinNm);
      fN.set(spec.scale.nChitin);
      fTheta.set(0);
    }

    function scheduleSave(): void {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => { void store.save(spec); }, 500);
    }

    /* ---------- 读数卡片 ---------- */
    const elPeak = h('div', { class: 'v' }, '—');
    const elPeakTmm = h('div', { class: 'v gold' }, '—');
    const elThetaC = h('div', { class: 'v' }, '—');
    const elSlope = h('div', { class: 'v' }, '2.00');
    const swatch = h('div', { class: 'color-swatch' });
    const swatchHex = h('div', { class: 'hex' }, '—');
    const swatchBox = h('div', { class: 'color-swatch-row' }, [swatch, h('div', null, [swatchHex, h('div', { class: 'hint', style: { marginTop: 4 } }, 'TMM 光谱积分色（着色器 LUT 同源）')])]);

    /* ---------- 画布 ---------- */
    const crossCanvas = h('canvas', { class: 'cross-canvas', 'aria-label': '脊纹多层膜剖面示意图' }) as HTMLCanvasElement;
    const chartCanvas = h('canvas', { class: 'chart-canvas', 'aria-label': '反射光谱图' }) as HTMLCanvasElement;

    /* ---------- 校验报告 ---------- */
    const banner = h('div', { class: 'pass-banner' });
    const tableBody = h('tbody');
    const reportStats = h('div', { class: 'formula-cards' });
    const msgList = h('ul', { style: { margin: '8px 0 0', paddingLeft: 18, color: 'var(--fg-dim)', fontSize: 12.5, lineHeight: 1.9 } });
    const checkPanelBody = h('div', { class: 'panel-body' }, [banner, reportStats, h('div', { class: 'check-scroll', style: { margin: '12px 0' } }, [
      h('table', { class: 'check-table' }, [
        h('thead', null, h('tr', null, ['d (nm)', 'TMM 峰', 'Bragg', '偏差', '峰值R'].map((t) => h('th', null, t)))),
        tableBody,
      ]),
    ]), msgList]);

    const runCheckBtn = h('button', { class: 'btn btn-primary btn-sm', onclick: () => runCheck() }, [h('span', { html: iconSvg('refresh', 14) }), '重新运行校验']);
    const copyBtn = h('button', { class: 'btn btn-sm', onclick: () => {
      if (!report) return;
      const text = reportToText(spec, report);
      navigator.clipboard?.writeText(text).then(() => toast('校验报告已复制到剪贴板', 'ok')).catch(() => toast('复制失败，请用下载', 'error'));
    } }, [h('span', { html: iconSvg('check', 14) }), '复制报告']);
    const dlBtn = h('button', { class: 'btn btn-sm', onclick: () => {
      if (!report) return;
      downloadText(`干涉公式校验-${spec.code}.txt`, reportToText(spec, report));
      toast('校验报告已下载', 'ok');
    } }, [h('span', { html: iconSvg('download', 14) }), '下载报告']);

    /* ---------- 组装 ---------- */
    const controlPanel = h('section', { class: 'panel control-panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('sliders', 17) }), '鳞片参数建模'])]),
      h('div', { class: 'panel-body' }, [
        h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '当前标本'), specimenSelect]),
        fLayers.row, fSpacing.row, fChitin.row, fN.row, fTheta.row,
        h('div', { style: { display: 'flex', gap: 8, marginTop: 12 } }, [
          h('button', { class: 'btn btn-primary btn-block', onclick: () => navigate(`#/preview?id=${spec.id}`) }, [h('span', { html: iconSvg('eye', 15) }), '去显色预览']),
        ]),
        h('p', { class: 'hint', style: { marginTop: 10 } }, '参数自动保存到 IndexedDB 标本档案，并实时驱动剖面、光谱与 3D 着色。'),
      ]),
    ]);

    const formulaPanel = h('section', { class: 'panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('spark', 17) }), '干涉峰位公式（与着色器同一实现）'])]),
      h('div', { class: 'panel-body' }, [
        h('div', {
          style: { fontFamily: 'var(--mono)', fontSize: 13.5, lineHeight: 2, color: '#cfe6ff', background: 'rgba(88,199,255,0.07)', border: '1px solid rgba(88,199,255,0.22)', borderRadius: 10, padding: '12px 14px', overflowX: 'auto', whiteSpace: 'nowrap' },
          html: 'λ<sub>peak</sub>(θ) = 2/m · [ n<sub>c</sub>·d<sub>c</sub>·cosθ<sub>c</sub> + n<sub>a</sub>·d·cosθ<sub>a</sub> ]',
        }),
        h('div', { style: { fontFamily: 'var(--mono)', fontSize: 12.5, color: 'var(--fg-dim)', marginTop: 8 } },
          '正入射、nₐ=1 时：λ = 2·( n_c·d_c + d )　⇒　dλ/dd = 2 (nm/nm)'),
        h('div', { class: 'formula-cards', style: { marginTop: 14 } }, [
          h('div', { class: 'formula-card' }, [h('div', { class: 'k' }, 'Bragg 峰位 λ_B'), elPeak]),
          h('div', { class: 'formula-card' }, [h('div', { class: 'k' }, 'TMM 实测峰'), elPeakTmm]),
          h('div', { class: 'formula-card' }, [h('div', { class: 'k' }, '几丁质内折射角 θc'), elThetaC]),
          h('div', { class: 'formula-card' }, [h('div', { class: 'k' }, '理论斜率 dλ/dd'), elSlope]),
        ]),
      ]),
    ]);

    const crossPanel = h('section', { class: 'panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('layers', 17) }), '脊纹多层膜剖面']), h('span', { class: 'spacer' }), h('span', { class: 'hint' }, '改变角度可看到峰位蓝移')]),
      h('div', { class: 'panel-body diagram-wrap', style: { padding: 12 } }, [crossCanvas]),
    ]);

    const chartPanel = h('section', { class: 'panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('eye', 17) }), '反射光谱（特征矩阵法精确解）'])]),
      h('div', { class: 'panel-body chart-wrap', style: { padding: 12 } }, [chartCanvas]),
    ]);

    const colorPanel = h('section', { class: 'panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('camera', 17) }), '当前结构色'])]),
      h('div', { class: 'panel-body' }, [swatchBox]),
    ]);

    const checkPanel = h('section', { class: 'panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('check', 17) }), '公式符合性校验']), h('span', { class: 'spacer' }), runCheckBtn, copyBtn, dlBtn]),
      checkPanelBody,
    ]);

    const grid = h('div', { class: 'struct-grid' }, [
      controlPanel,
      h('div', { class: 'struct-main' }, [formulaPanel, crossPanel, chartPanel, colorPanel, checkPanel]),
    ]);

    const page = h('div', { class: 'page' }, [
      h('div', { class: 'page-scroll' }, [
        h('div', { class: 'page-head' }, [
          h('div', null, [
            h('h2', { class: 'page-title' }, [h('span', { class: 'title-ico', html: iconSvg('layers', 24) }), '鳞片结构 · 多层膜干涉']),
            h('p', { class: 'page-desc' }, '鳞片脊纹由 N 层几丁质薄片与空气间隙交替构成。拖动层数、层间距与角度，可实时看到反射峰位按 Bragg 干涉公式移动；下方用完整传输矩阵（TMM）逐波长求解并与公式逐项比对。'),
          ]),
        ]),
        grid,
      ]),
    ]);
    root.append(page);

    /* ---------- 绘制/刷新 ---------- */
    function refresh(): void {
      const p: ScaleParams = { ...spec.scale };
      const theta = (thetaDeg * Math.PI) / 180;
      const lambdaB = braggPeakNm(p, theta);
      elPeak.textContent = `${lambdaB.toFixed(1)} nm`;
      elThetaC.textContent = `${(Math.asin(Math.sin(theta) / p.nChitin) * 180 / Math.PI).toFixed(1)}°`;
      elSlope.textContent = (2 * Math.cos(0)).toFixed(2);

      drawCrossSection(crossCanvas, p, thetaDeg);

      // 当前参数 TMM 光谱（正入射 + 当前角度）
      const spec0 = reflectanceSpectrum(p, 0, { lMin: 360, lMax: 820, step: 1 });
      const pk0 = findPeakWavelength(spec0.lambda, spec0.r);
      const specA = reflectanceSpectrum(p, theta, { lMin: 360, lMax: 820, step: 1 });
      const pkA = findPeakWavelength(specA.lambda, specA.r);
      elPeakTmm.textContent = `${pkA.peak.toFixed(1)} nm`;

      // 间距游走曲线：d-35 / d / d+35（夹在 50..250）
      const dVals = [Math.max(50, p.spacing - 35), p.spacing, Math.min(250, p.spacing + 35)];
      const colors = ['#7c8cff', '#58c7ff', '#e9b86b'];
      const curves = dVals.map((d, i) => {
        const pp = { ...p, spacing: d };
        const sp = reflectanceSpectrum(pp, 0, { lMin: 360, lMax: 820, step: 2 });
        const pk = findPeakWavelength(sp.lambda, sp.r);
        return { label: `d=${d}`, color: colors[i], lambda: sp.lambda, r: sp.r, peak: pk.peak, peakValue: pk.value };
      });
      // 当前角度曲线（紫色，叠加）
      curves.push({ label: `θ=${thetaDeg}°`, color: '#b79cff', lambda: specA.lambda.filter((_, i) => i % 2 === 0), r: specA.r.filter((_, i) => i % 2 === 0), peak: pkA.peak, peakValue: pkA.value });

      drawSpectrumChart(chartCanvas, {
        curves,
        lMin: 380, lMax: 780,
        braggMarks: [
          { x: braggPeakNm(p, 0), label: `Bragg ${braggPeakNm(p, 0).toFixed(0)}`, color: '#e9b86b' },
          { x: lambdaB, label: `θ ${thetaDeg}°`, color: '#b79cff' },
        ],
        height: 320,
      });

      // 色板：TMM 当前角度光谱积分色
      const hex = colorFromSpectrum(specA.lambda, specA.r);
      swatch.style.background = hex;
      swatchHex.textContent = hex.toUpperCase();
      // 同时给一个 LUT 模型色参考（直接用 optics 的 band 积分）
      const modelHex = structuralColorHex(p, theta);
      swatch.title = `LUT 模型色 ${modelHex}`;
    }

    function runCheck(): void {
      report = runFormulaCheck({ ...spec.scale });
      const r = report;
      banner.className = `pass-banner ${r.pass ? 'pass' : 'fail'}`;
      banner.replaceChildren(
        h('span', { class: 'big-icon', html: r.pass ? iconSvg('check', 28) : iconSvg('x', 28) }),
        h('div', null, [
          h('strong', { style: { fontSize: 15 } }, r.pass ? '校验通过：峰值波长随层间距符合干涉公式' : '校验未通过'),
          h('div', { style: { fontSize: 12.5, marginTop: 2, opacity: 0.9 } },
            `13 个间距点（60–180nm）× 完整 TMM 光谱 · 最大偏差 ${r.maxAbsErrorNm.toFixed(2)}nm · 斜率 ${r.slope.toFixed(4)}（理论 2.0000）· R²=${r.r2.toFixed(6)}`),
        ]),
      );
      tableBody.replaceChildren(...r.rows.map((row) => {
        const cls = Math.abs(row.errorNm) <= 5 ? 'err-ok' : 'err-warn';
        return h('tr', null, [
          h('td', null, String(row.spacing)),
          h('td', null, row.peakTmm.toFixed(2)),
          h('td', null, row.peakBragg.toFixed(2)),
          h('td', { class: cls }, `${row.errorNm >= 0 ? '+' : ''}${row.errorNm.toFixed(2)}`),
          h('td', null, row.reflectancePeak.toFixed(3)),
        ]);
      }));
      reportStats.replaceChildren(
        statCard('拟合斜率', r.slope.toFixed(4), '理论 2.0000'),
        statCard('决定系数 R²', r.r2.toFixed(6), '≥ 0.999'),
        statCard('最大峰位偏差', `${r.maxAbsErrorNm.toFixed(2)} nm`, '容差 14 nm'),
        statCard('40° 蓝移', `${r.angleBlueShiftNm.toFixed(1)} nm`, r.angleCheckPass ? '角度校验通过' : '角度异常'),
      );
      msgList.replaceChildren(...r.messages.map((m) => h('li', null, m)));
      if (r.pass) console.log('[structure] 公式校验通过\n' + reportToText(spec, r));
    }

    function statCard(k: string, v: string, sub: string): HTMLElement {
      return h('div', { class: 'formula-card' }, [h('div', { class: 'k' }, k), h('div', { class: 'v', style: { fontSize: 15 } }, v), h('div', { class: 'hint', style: { marginTop: 2 } }, sub)]);
    }

    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(refresh, 150);
    };
    window.addEventListener('resize', onResize);

    refresh();
    runCheck();

    return {
      destroy() {
        window.removeEventListener('resize', onResize);
        window.clearTimeout(saveTimer);
        window.clearTimeout(resizeTimer);
      },
    };
  },
};
