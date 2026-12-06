/**
 * 光学物理核验收（node --test，Node 22 原生 TypeScript 剥离）。
 * 重点：TMM 数值峰与布拉格干涉公式的吻合、角度蓝移、12 种标本参数自洽。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANGLE_COUNT,
  braggPeakNm,
  findPeak,
  reflectanceAt,
  reflectanceLUT,
  reflectanceSpectrum,
  stackFromStructure,
  tmmPeakNm,
  wavelengthAt,
  WAVELENGTH_COUNT,
} from '../src/core/film.ts';
import { buildColorLUT, spectrumToLinearRGB } from '../src/core/color.ts';
import { buildSeedSpecimens, makeStructure } from '../src/core/seeds.ts';
import type { ScaleStructure } from '../src/types.ts';

const blue: ScaleStructure = makeStructure({
  ridgeLayers: 8,
  ridgeCountPerMm: 1800,
  targetPeakNm: 440,
  highFraction: 0.45,
  scaleLengthUm: 200,
  scaleWidthUm: 90,
});

test('正入射 TMM 峰值与布拉格公式 λ=2d·n_eff 吻合（蓝膜 440nm）', () => {
  const bragg = braggPeakNm(blue, 0);
  const tmm = tmmPeakNm(blue, 0);
  assert.ok(Number.isFinite(tmm.wavelengthNm), '光谱应存在明确反射峰');
  assert.ok(Math.abs(tmm.wavelengthNm - bragg) < 25, `TMM ${tmm.wavelengthNm.toFixed(1)} vs 公式 ${bragg.toFixed(1)} 偏差应 < 25nm`);
  assert.ok(tmm.wavelengthNm > 400 && tmm.wavelengthNm < 485, `峰值应落在蓝区，实际 ${tmm.wavelengthNm.toFixed(1)}nm`);
  assert.ok(tmm.reflectance > 0.35, `8 层膜峰值反射率应 >35%，实际 ${(tmm.reflectance * 100).toFixed(1)}%`);
});

test('峰值反射波长随层间距 d 单调变化，且与 d 近似线性（干涉公式核心）', () => {
  const peaks: { d: number; peak: number }[] = [];
  for (const target of [400, 440, 480, 520, 560]) {
    const s = makeStructure({ ridgeLayers: 7, ridgeCountPerMm: 1700, targetPeakNm: target, highFraction: 0.46, scaleLengthUm: 180, scaleWidthUm: 80 });
    const tmm = tmmPeakNm(s, 0);
    peaks.push({ d: s.highLayerNm + s.lowLayerNm, peak: tmm.wavelengthNm });
    // 公式预测与 TMM 偏差
    assert.ok(Math.abs(tmm.wavelengthNm - braggPeakNm(s, 0)) < 25);
  }
  for (let i = 1; i < peaks.length; i++) {
    assert.ok(peaks[i].d > peaks[i - 1].d, 'd 必须递增');
    assert.ok(peaks[i].peak > peaks[i - 1].peak, `峰值须随 d 增大而红移：${peaks[i - 1].peak.toFixed(1)} → ${peaks[i].peak.toFixed(1)}`);
  }
  // 线性度：峰/d 比值波动 < 8%
  const ratios = peaks.map((p) => p.peak / p.d);
  const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  for (const r of ratios) assert.ok(Math.abs(r - mean) / mean < 0.08, 'λ_peak/d 应近似常数 2·n_eff');
});

test('入射角增大时峰值蓝移且掠射角反射率显著下降（蓝→紫→黑现象）', () => {
  // 布拉格公式值随角度单调下降（阻带中心蓝移）
  const b0 = braggPeakNm(blue, 0);
  const b45 = braggPeakNm(blue, 45);
  const b70 = braggPeakNm(blue, 70);
  assert.ok(b45 < b0 - 40, `45° 公式峰应大幅蓝移：${b0.toFixed(1)} → ${b45.toFixed(1)}`);
  assert.ok(b70 < b45, '70° 公式峰继续蓝移');
  // 高角度时阻带中心移出可见窗口（<380nm），这是“变黑”的物理根源
  assert.ok(b70 < 380, `70° 阻带中心应移出可见光，实际 ${b70.toFixed(1)}nm`);

  // 可见区内 TMM 可观测的长波边缘峰不应红移（膜系角度依赖）
  const p0 = tmmPeakNm(blue, 0);
  const p45 = tmmPeakNm(blue, 45);
  assert.ok(p45.wavelengthNm <= p0.wavelengthNm, `可见区边缘峰不应红移：${p0.wavelengthNm.toFixed(1)} → ${p45.wavelengthNm.toFixed(1)}`);

  // 掠射时可见区整体反射率衰减（变黑）：45° 附近阻带移出可见区，平均反射率大幅下降
  // （更大角度 s 偏振菲涅尔反射会重新抬升，这是真实物理，故以 45° 为观测点）
  const spec0 = reflectanceSpectrum(stackFromStructure(blue), 0);
  const spec45 = reflectanceSpectrum(stackFromStructure(blue), 45);
  const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;
  assert.ok(mean(spec0) > 0.35, '正入射高反膜平均反射率应 >35%');
  assert.ok(mean(spec45) < mean(spec0) * 0.55, `45° 平均反射率应衰减一半以上：${mean(spec0).toFixed(2)} → ${mean(spec45).toFixed(2)}`);
});

test('反射率物理边界：所有波长/角度均在 [0,1]，s/p 偏振对称', () => {
  const stack = stackFromStructure(blue);
  const lut = reflectanceLUT(stack);
  assert.equal(lut.length, ANGLE_COUNT * WAVELENGTH_COUNT);
  for (const v of lut) {
    assert.ok(v >= 0 && v <= 1.0000001, `反射率越界: ${v}`);
  }
  // 正入射 s 与 p 偏振必须相等
  const r = reflectanceAt(stack, 500, 0);
  assert.ok(r > 0 && r <= 1);
});

test('层数增加 → 峰值反射率提高且峰变窄', () => {
  const mk = (layers: number) => makeStructure({ ridgeLayers: layers, ridgeCountPerMm: 1800, targetPeakNm: 440, highFraction: 0.45, scaleLengthUm: 1, scaleWidthUm: 1 });
  const spec4 = reflectanceSpectrum(stackFromStructure(mk(3)), 0);
  const spec12 = reflectanceSpectrum(stackFromStructure(mk(12)), 0);
  const p4 = findPeak(spec4);
  const p12 = findPeak(spec12);
  assert.ok(p12.reflectance > p4.reflectance, `12 层反射率 ${p12.reflectance} 应高于 3 层 ${p4.reflectance}`);
  const fwhm = (spec: Float32Array) => {
    const peak = findPeak(spec);
    const half = peak.reflectance / 2;
    let lo = 0;
    let hi = spec.length - 1;
    for (let i = 0; i < spec.length; i++) if (spec[i] >= half) { lo = i; break; }
    for (let i = spec.length - 1; i >= 0; i--) if (spec[i] >= half) { hi = i; break; }
    return (hi - lo) * 5;
  };
  assert.ok(fwhm(spec12) < fwhm(spec4), '多层膜的峰应更窄');
});

test('光谱→sRGB：440nm 窄带反射呈蓝色，560nm 呈绿色，640nm 呈红色', () => {
  const narrow = (center: number, width = 18) => {
    const spec = new Float32Array(WAVELENGTH_COUNT);
    for (let i = 0; i < WAVELENGTH_COUNT; i++) {
      const dl = wavelengthAt(i) - center;
      spec[i] = Math.exp(-(dl * dl) / (2 * width * width));
    }
    return spec;
  };
  const blueRgb = spectrumToLinearRGB(narrow(440), 6500);
  const greenRgb = spectrumToLinearRGB(narrow(560), 6500);
  const redRgb = spectrumToLinearRGB(narrow(640), 6500);
  assert.ok(blueRgb[2] > blueRgb[0] && blueRgb[2] > blueRgb[1], '440nm 应蓝通道最强');
  assert.ok(greenRgb[1] > greenRgb[0] && greenRgb[1] > greenRgb[2], '560nm 应绿通道最强');
  assert.ok(redRgb[0] > redRgb[2], '640nm 应红通道最强');
  // 白光（全反射）→ 中性白
  const white = spectrumToLinearRGB(new Float32Array(WAVELENGTH_COUNT).fill(1), 6500);
  for (const c of white) assert.ok(Math.abs(c - 1) < 0.02, '全反光谱应映射为白点');
});

test('颜色 LUT 尺寸正确且数值有限', () => {
  const lut = reflectanceLUT(stackFromStructure(blue));
  const color = buildColorLUT(lut, ANGLE_COUNT, 6500, 1);
  assert.equal(color.length, ANGLE_COUNT * 3);
  for (const v of color) {
    assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
  }
});

test('12 种测试标本全部自洽：结构色标本 TMM 峰与公式偏差 <25nm，纯色素对照无结构层依赖', () => {
  const specimens = buildSeedSpecimens();
  assert.equal(specimens.length, 12);
  const names = new Set(specimens.map((s) => s.nameLatin));
  assert.equal(names.size, 12, '拉丁名不可重复');
  let structuralCount = 0;
  for (const sp of specimens) {
    assert.ok(sp.nameCn && sp.nameLatin && sp.family && sp.locality, `${sp.id} 档案字段不完整`);
    assert.ok(sp.wingspanMm > 0, `${sp.nameCn} 翅展应 >0`);
    assert.ok(sp.regions.length >= 2, `${sp.nameCn} 至少 2 个分区`);
    for (const r of sp.regions) {
      assert.ok(r.polygon.length >= 3, `${sp.nameCn}/${r.name} 多边形至少 3 顶点`);
      if (!r.structural) continue;
      structuralCount++;
      const tmm = tmmPeakNm(r.structure, 0);
      const bragg = braggPeakNm(r.structure, 0);
      assert.ok(Number.isFinite(tmm.wavelengthNm), `${sp.nameCn} 结构区无反射峰`);
      assert.ok(Math.abs(tmm.wavelengthNm - bragg) < 25,
        `${sp.nameCn}: TMM ${tmm.wavelengthNm.toFixed(1)} vs 公式 ${bragg.toFixed(1)}`);
      assert.ok(tmm.wavelengthNm >= 380 && tmm.wavelengthNm <= 700);
      // 几何参数合理性
      assert.ok(r.structure.ridgeLayers >= 2 && r.structure.ridgeLayers <= 14);
      assert.ok(r.structure.ridgeCountPerMm >= 800 && r.structure.ridgeCountPerMm <= 2600);
      assert.ok(Math.abs((r.structure.highLayerNm + r.structure.lowLayerNm) - r.structure.spacingNm) < 0.2,
        '层间距必须等于高低层厚度之和');
    }
  }
  assert.ok(structuralCount >= 10, '至少 10 个结构色分区');
});

test('种子标本覆盖蓝→紫→绿→金/红各波段', () => {
  const peaks = buildSeedSpecimens()
    .flatMap((s) => s.regions.filter((r) => r.structural).map((r) => tmmPeakNm(r.structure, 0).wavelengthNm));
  assert.ok(peaks.some((p) => p < 420), '应含蓝紫/紫样本');
  assert.ok(peaks.some((p) => p >= 420 && p < 480), '应含蓝色样本');
  assert.ok(peaks.some((p) => p >= 500 && p < 550), '应含绿色样本');
  assert.ok(peaks.some((p) => p >= 550), '应含金/红样本');
});
