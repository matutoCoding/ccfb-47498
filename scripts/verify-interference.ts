/**
 * verify-interference.ts — 干涉公式数值校验（Node 直接运行，无需浏览器）
 *
 * 运行：npm run verify
 * 用完整特征矩阵（传输矩阵）法计算不同层间距下的真实反射峰，
 * 与 Bragg 公式 λ = 2(n_c·d_c·cosθ_c + n_a·d·cosθ_a) 比对，
 * 并检查斜率 dλ/dd ≈ 2、线性度 R²、斜入射蓝移。
 * 全部通过则进程退出码 0，否则 1（可接入 CI）。
 */
import {
  DEFAULT_SCALE_PARAMS,
  runFormulaCheck,
  braggPeakNm,
  reflectanceSpectrum,
  findPeakWavelength,
  type ScaleParams,
} from '../src/core/optics.ts';

const line = '─'.repeat(78);

console.log('\n鳞光 ScaleChromia · 多层膜干涉公式校验');
console.log(line);
console.log(`模型: N=${DEFAULT_SCALE_PARAMS.layers} 层几丁质, d_c=${DEFAULT_SCALE_PARAMS.chitinNm}nm, n_c=${DEFAULT_SCALE_PARAMS.nChitin}, 空气 n=1`);
console.log(`Bragg 正入射公式: λ_peak = 2·(n_c·d_c + d) = ${(2 * (DEFAULT_SCALE_PARAMS.nChitin * DEFAULT_SCALE_PARAMS.chitinNm)).toFixed(1)} + 2·d  (nm)`);
console.log(line);

const report = runFormulaCheck(DEFAULT_SCALE_PARAMS);

console.log('层间距 d(nm) | TMM 峰位 λ(nm) | Bragg λ(nm) | 偏差(nm) | 峰值R');
console.log('-'.repeat(78));
for (const row of report.rows) {
  console.log(
    `${String(row.spacing).padStart(10)}  | ${row.peakTmm.toFixed(2).padStart(12)} | ${row.peakBragg.toFixed(2).padStart(11)} | ${row.errorNm >= 0 ? '+' : ''}${row.errorNm.toFixed(2).padStart(8)} | ${row.reflectancePeak.toFixed(3)}`,
  );
}
console.log(line);
console.log(`线性拟合  λ_TMM = ${report.slope.toFixed(4)}·d + ${report.intercept.toFixed(2)}   R² = ${report.r2.toFixed(6)}`);
console.log(`理论斜率  dλ/dd = ${report.braggSlope.toFixed(4)} ( = 2·n_air·cos0° )`);
console.log(`最大绝对偏差     = ${report.maxAbsErrorNm.toFixed(2)} nm (容差 14 nm)`);
console.log(`斜率偏差         = ${report.maxSlopeDeviation.toFixed(4)} (容差 0.08)`);
console.log(`40° 斜入射蓝移   = ${report.angleBlueShiftNm.toFixed(2)} nm，角度校验 ${report.angleCheckPass ? '通过' : '未通过'}`);
console.log(line);
for (const m of report.messages) console.log(`  · ${m}`);
console.log(line);

// 额外抽查：不同层数只影响峰宽/峰高，不应移动峰位（周期厚度不变）
const p6: ScaleParams = { ...DEFAULT_SCALE_PARAMS, layers: 4, spacing: 120 };
const p16: ScaleParams = { ...DEFAULT_SCALE_PARAMS, layers: 16, spacing: 120 };
const spec6 = reflectanceSpectrum(p6, 0, { step: 1 });
const pk6 = findPeakWavelength(spec6.lambda, spec6.r);
const spec16 = reflectanceSpectrum(p16, 0, { step: 1 });
const pk16 = findPeakWavelength(spec16.lambda, spec16.r);
const layersShift = Math.abs(pk6.peak - pk16.peak);
console.log(`层数不变性: N=4 峰 ${pk6.peak.toFixed(1)}nm (R=${pk6.value.toFixed(3)}) / N=16 峰 ${pk16.peak.toFixed(1)}nm (R=${pk16.value.toFixed(3)})，峰位差 ${layersShift.toFixed(2)}nm；N 越大峰越窄越强`);

// 角度连续扫描：蓝移单调
let prev = Infinity; let monotonic = true;
for (const deg of [0, 10, 20, 30, 40, 50, 60]) {
  const p = { ...DEFAULT_SCALE_PARAMS, spacing: 110 };
  const spec = reflectanceSpectrum(p, (deg * Math.PI) / 180, { step: 1 });
  const pk = findPeakWavelength(spec.lambda, spec.r).peak;
  const br = braggPeakNm(p, (deg * Math.PI) / 180);
  if (pk > prev + 0.5) monotonic = false;
  prev = pk;
  console.log(`  θ=${String(deg).padStart(2)}°  TMM峰=${pk.toFixed(1).padStart(7)}nm  Bragg=${br.toFixed(1).padStart(7)}nm`);
}

console.log(line);
if (report.pass && layersShift < 6 && monotonic) {
  console.log('✅ 校验通过：峰值反射波长随层间距严格符合干涉公式，角度蓝移正确。\n');
  process.exit(0);
} else {
  console.log('❌ 校验未通过，请检查 optics.ts。\n');
  process.exit(1);
}
