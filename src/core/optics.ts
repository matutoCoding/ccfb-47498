/**
 * optics.ts — 鳞片多层膜结构色核心（纯函数，无 DOM 依赖）
 *
 * 物理模型：
 *  - 大闪蝶脊纹（ridge）横截面是若干层「几丁质薄片 / 空气间隙」交替的一维多层膜。
 *  - 反射光谱用**特征矩阵（传输矩阵）法**逐波长精确求解（支持 s/p 偏振与入射角）。
 *  - 一阶 Bragg 峰值波长（本模块与 GLSL 着色器共用同一公式）：
 *      λ_B(θ) = 2 / m · ( n_c·d_c·cosθ_c + n_a·d_a·cosθ_a )
 *    其中 θ_c 为几丁质层内折射角，θ_a 为空气层内折射角，由 Snell 定律给出。
 *    正入射、空气间隙厚度 = spacing、空气折射率 1 时：
 *      λ_B = 2·( n_chitin·chitinNm + spacing )
 *    因此峰值波长随层间距 d 的变化斜率严格为 2（nm/nm）。
 *
 * 浏览器端的实时着色用「Bragg 峰位 + 高斯反射带 + 预积分结构色 LUT」近似
 * （LUT 由本模块的 CIE 积分生成，与图表取色一致）；校验脚本与结构页自检则直接
 * 对完整传输矩阵光谱做峰值提取，与 Bragg 公式比对。
 */

export interface ScaleParams {
  /** 脊纹内几丁质片层（多层膜周期中的高折射率层）层数 N，2..20 */
  layers: number;
  /** 相邻几丁质片层之间的空气层厚度 d，单位 nm（用户所说的“层间距”） */
  spacing: number;
  /** 单片几丁质薄片厚度 d_c，单位 nm */
  chitinNm: number;
  /** 几丁质折射率 n_c（约 1.5~1.6） */
  nChitin: number;
}

export const DEFAULT_SCALE_PARAMS: ScaleParams = {
  layers: 8,
  spacing: 104,
  chitinNm: 90,
  nChitin: 1.56,
};

export interface Layer {
  /** 折射率 */
  n: number;
  /** 几何厚度 nm */
  d: number;
}

export interface Complex {
  re: number;
  im: number;
}

const c = (re: number, im = 0): Complex => ({ re, im });
const cMul = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
const cAdd = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });
const cScale = (a: Complex, s: number): Complex => ({ re: a.re * s, im: a.im * s });
const cDiv = (a: Complex, b: Complex): Complex => {
  const den = b.re * b.re + b.im * b.im || 1e-30;
  return { re: (a.re * b.re + a.im * b.im) / den, im: (a.im * b.re - a.re * b.im) / den };
};

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Snell 折射角：n0·sinθ0 = n1·sinθ1（入射角/折射角均相对法线，弧度） */
export function snellAngle(n0: number, theta0: number, n1: number): number {
  const s = (n0 * Math.sin(theta0)) / n1;
  return Math.asin(clamp(s, -1, 1));
}

export type Polarization = 's' | 'p' | 'avg';

/**
 * 多层膜反射率（特征矩阵法）。
 * @param layers    沿光传播方向排列的各膜层
 * @param lambdaNm 波长 nm
 * @param thetaInc  入射介质中的入射角（弧度，相对法线）
 * @param nIncident 入射介质折射率（空气=1）
 * @param nExit     出射（基底）介质折射率（脊核几丁质=nChitin）
 */
export function multilayerReflectance(
  layers: Layer[],
  lambdaNm: number,
  thetaInc: number,
  nIncident = 1,
  nExit = 1.56,
  pol: Polarization = 'avg',
): number {
  if (pol === 'avg') {
    return 0.5 * (
      multilayerReflectance(layers, lambdaNm, thetaInc, nIncident, nExit, 's') +
      multilayerReflectance(layers, lambdaNm, thetaInc, nIncident, nExit, 'p')
    );
  }

  const cos0 = Math.cos(thetaInc);
  const thetaS = snellAngle(nIncident, thetaInc, nExit);
  // 光学导纳 η：s 偏振 η=n·cosθ；p 偏振 η=n/cosθ（Macleod 约定）
  const eta0 = pol === 's' ? nIncident * cos0 : nIncident / cos0;
  const etaS = pol === 's' ? nExit * Math.cos(thetaS) : nExit / Math.cos(thetaS);

  // 总特征矩阵 M = M1·M2·…·Mk，元素为复数
  let m11: Complex = c(1), m12: Complex = c(0);
  let m21: Complex = c(0), m22: Complex = c(1);

  for (const layer of layers) {
    const thetaJ = snellAngle(nIncident, thetaInc, layer.n);
    const cosJ = Math.cos(thetaJ);
    const etaJ = pol === 's' ? layer.n * cosJ : layer.n / cosJ;
    // 相位厚度 δ = 2π·n·d·cosθ / λ
    const delta = (2 * Math.PI * layer.n * layer.d * cosJ) / lambdaNm;
    const cd = Math.cos(delta);
    const sd = Math.sin(delta);
    // Mj = [[cosδ, i·sinδ/η],[i·η·sinδ, cosδ]]
    const mj11 = c(cd);
    const mj12 = c(0, sd / etaJ);
    const mj21 = c(0, etaJ * sd);
    const mj22 = c(cd);
    // M <- M · Mj
    const n11 = cAdd(cMul(m11, mj11), cMul(m12, mj21));
    const n12 = cAdd(cMul(m11, mj12), cMul(m12, mj22));
    const n21 = cAdd(cMul(m21, mj11), cMul(m22, mj21));
    const n22 = cAdd(cMul(m21, mj12), cMul(m22, mj22));
    m11 = n11; m12 = n12; m21 = n21; m22 = n22;
  }

  // B = M11 + M12·ηS ; C = M21 + M22·ηS ; Y = C/B（输入导纳）
  const B = cAdd(m11, cScale(m12, etaS));
  const C = cAdd(m21, cScale(m22, etaS));
  const Y = cDiv(C, B);
  // r = (η0 − Y)/(η0 + Y)，R = |r|²
  const r = cDiv(c(eta0 - Y.re, -Y.im), c(eta0 + Y.re, Y.im));
  return clamp(r.re * r.re + r.im * r.im, 0, 1);
}

/** 由鳞片参数构造脊纹多层膜：N 层几丁质薄片，之间 N-1 个空气间隙；外侧空气、内侧脊核（几丁质） */
export function ridgeStack(p: ScaleParams): Layer[] {
  const layers: Layer[] = [];
  for (let i = 0; i < p.layers; i++) {
    layers.push({ n: p.nChitin, d: p.chitinNm });
    if (i < p.layers - 1) layers.push({ n: 1, d: p.spacing });
  }
  return layers;
}

/**
 * Bragg 一阶峰值波长（nm）——与 GLSL `braggPeakNm` 严格对应。
 * @param thetaInc 入射角（弧度，相对鳞片法线，入射介质空气）
 * @param order    干涉级数 m（默认 1）
 */
export function braggPeakNm(p: ScaleParams, thetaInc = 0, order = 1): number {
  const nc = p.nChitin;
  const tc = p.chitinNm;
  const d = p.spacing;
  const thetaC = snellAngle(1, thetaInc, nc);
  // 空气间隙中的折射角：nc·sinθc = 1·sinθa，而入射时 sinθInc = nc·sinθc ⇒ θa = θInc
  const thetaA = snellAngle(nc, thetaC, 1);
  return ((2 / order) * (nc * tc * Math.cos(thetaC) + 1 * d * Math.cos(thetaA))) ;
}

/** 反射光谱采样（默认 360–820nm，1nm 步长，便于覆盖大间距/斜入射） */
export function reflectanceSpectrum(
  p: ScaleParams,
  thetaInc = 0,
  opts: { lMin?: number; lMax?: number; step?: number; pol?: Polarization } = {},
): { lambda: number[]; r: number[] } {
  const lMin = opts.lMin ?? 360;
  const lMax = opts.lMax ?? 820;
  const step = opts.step ?? 1;
  const layers = ridgeStack(p);
  const lambda: number[] = [];
  const r: number[] = [];
  for (let l = lMin; l <= lMax + 1e-9; l += step) {
    const wl = Math.round(l * 1000) / 1000;
    lambda.push(wl);
    r.push(multilayerReflectance(layers, wl, thetaInc, 1, p.nChitin, opts.pol ?? 'avg'));
  }
  return { lambda, r };
}

/** 在光谱上找峰值波长（最大值 + 抛物线亚步长插值） */
export function findPeakWavelength(lambda: number[], r: number[]): { peak: number; value: number; index: number } {
  let iMax = 0;
  for (let i = 1; i < r.length; i++) if (r[i] > r[iMax]) iMax = i;
  const step = lambda.length > 1 ? lambda[1] - lambda[0] : 1;
  let peak = lambda[iMax];
  if (iMax > 0 && iMax < r.length - 1) {
    const y0 = r[iMax - 1], y1 = r[iMax], y2 = r[iMax + 1];
    const denom = y0 - 2 * y1 + y2;
    if (Math.abs(denom) > 1e-12) {
      const delta = 0.5 * (y0 - y2) / denom; // 相对步长的偏移
      peak = lambda[iMax] + clamp(delta, -1, 1) * step;
    }
  }
  return { peak, value: r[iMax], index: iMax };
}

/* ------------------------------------------------------------------ */
/*  CIE 1931 配色（Wyman / Sloan / Shirley 2013 解析近似）+ 光谱积分    */
/* ------------------------------------------------------------------ */

function gaussWL(wl: number, mu: number, sLeft: number, sRight: number): number {
  const s = wl < mu ? sLeft : sRight;
  const t = (wl - mu) / s;
  return Math.exp(-0.5 * t * t);
}

/** CIE 1931 2° 标准观察者色匹配函数近似 [x̄, ȳ, z̄] */
export function cieXYZ(wl: number): [number, number, number] {
  const x =
    1.056 * gaussWL(wl, 599.8, 37.9, 31.0) +
    0.362 * gaussWL(wl, 442.0, 16.0, 26.7) -
    0.065 * gaussWL(wl, 501.1, 20.4, 26.2);
  const y = 0.821 * gaussWL(wl, 568.8, 46.9, 40.5) + 0.286 * gaussWL(wl, 530.9, 16.3, 31.1);
  const z =
    1.217 * gaussWL(wl, 437.0, 11.8, 36.0) + 0.681 * gaussWL(wl, 459.0, 26.0, 13.8);
  return [Math.max(0, x), Math.max(0, y), Math.max(0, z)];
}

/** CIE XYZ（D65 矩阵）→ 线性 sRGB（可能超出 [0,1]，由调用方色调映射） */
export function xyzToLinearSrgb(X: number, Y: number, Z: number): [number, number, number] {
  return [
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  ];
}

export function linearToSrgbChannel(c: number): number {
  const v = clamp(c, 0, 1);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function srgbToLinearChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((ch) => ch + ch).join('') : h;
  const n = parseInt(v, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgb01ToHex(r: number, g: number, b: number): string {
  const to = (x: number) => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function srgbHexToLinear(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb01(hex);
  return [srgbToLinearChannel(r), srgbToLinearChannel(g), srgbToLinearChannel(b)];
}

/** 对等能白光归一化后的光谱积分颜色（返回线性 sRGB，未做色调映射） */
export function integrateSpectrumLinear(
  reflectanceAt: (lambdaNm: number) => number,
  lMin = 380,
  lMax = 780,
  step = 2,
): [number, number, number] {
  let X = 0, Y = 0, Z = 0, WX = 0, WY = 0, WZ = 0;
  for (let l = lMin; l <= lMax + 1e-9; l += step) {
    const [x, y, z] = cieXYZ(l);
    const R = clamp(reflectanceAt(l), 0, 1);
    X += R * x; Y += R * y; Z += R * z;
    WX += x; WY += y; WZ += z;
  }
  // 以等能白为参考归一化：R≡1 时得到白光
  return xyzToLinearSrgb(X / WX, Y / WY, Z / WZ);
}

/** 把线性 sRGB 做 Reinhard 色调映射 + gamma，得到 CSS hex（供色板/图表） */
export function linearToDisplayHex(rgb: [number, number, number], exposure = 1): string {
  const toned = rgb.map((c) => {
    const v = c * exposure;
    return v / (1 + v);
  }) as [number, number, number];
  return rgb01ToHex(linearToSrgbChannel(toned[0]), linearToSrgbChannel(toned[1]), linearToSrgbChannel(toned[2]));
}

/* --------------------- 实时着色用的高斯反射带模型 --------------------- */

/** 反射带宽度 σ(nm)：层数越多 → 峰越窄（与多层膜 TMM 趋势一致） */
export function bandSigmaNm(layers: number): number {
  const t = clamp((layers - 2) / 14, 0, 1);
  return 72 - 58 * t; // 72nm (N=2) → 14nm (N=16+)
}

/** 峰值反射率幅度：层数越多 → 反射越强 */
export function bandAmp(layers: number): number {
  return clamp(0.34 + 0.055 * layers, 0.5, 0.97);
}

export function bandReflectance(lambdaNm: number, peakNm: number, sigmaNm: number, amp = 1): number {
  const z = (lambdaNm - peakNm) / sigmaNm;
  return amp * Math.exp(-0.5 * z * z);
}

export const STRUCT_LUT_PEAK_MIN = 360;
export const STRUCT_LUT_PEAK_MAX = 800;
export const STRUCT_LUT_WIDTH = 256;
export const STRUCT_LUT_ROWS = 19; // N = 2..20

export interface StructLut {
  /** RGBA32F 数据，行 = N-2，列 = 峰位分箱；rgb 为线性 sRGB（amp=1），a=1 */
  data: Float32Array;
  width: number;
  height: number;
  peakMin: number;
  peakMax: number;
}

/**
 * 预计算「峰位 × 层数」→ 结构色（线性 sRGB）LUT。
 * WebGL 片元中一次 texelFetch 即可得到与 CPU 积分一致的颜色，保证 45+ FPS。
 */
export function buildStructLut(): StructLut {
  const { width, height, peakMin, peakMax } = {
    width: STRUCT_LUT_WIDTH,
    height: STRUCT_LUT_ROWS,
    peakMin: STRUCT_LUT_PEAK_MIN,
    peakMax: STRUCT_LUT_PEAK_MAX,
  };
  const data = new Float32Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const N = row + 2;
    const sigma = bandSigmaNm(N);
    for (let col = 0; col < width; col++) {
      const peak = peakMin + ((col + 0.5) / width) * (peakMax - peakMin);
      const rgb = integrateSpectrumLinear((l) => bandReflectance(l, peak, sigma, 1), 380, 780, 2);
      const o = (row * width + col) * 4;
      data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = 1;
    }
  }
  return { data, width, height, peakMin, peakMax };
}

/** 直接由当前参数计算结构色 hex（UI 色板用；与 LUT 同源） */
export function structuralColorHex(p: ScaleParams, thetaInc = 0): string {
  const peak = braggPeakNm(p, thetaInc);
  const sigma = bandSigmaNm(p.layers);
  const rgb = integrateSpectrumLinear((l) => bandReflectance(l, peak, sigma, bandAmp(p.layers)), 380, 780, 2);
  return linearToDisplayHex(rgb, 1.15);
}

/* --------------------------- 公式校验报告 --------------------------- */

export interface SpacingCheckRow {
  spacing: number;
  peakTmm: number;
  peakBragg: number;
  errorNm: number;
  reflectancePeak: number;
}

export interface FormulaReport {
  rows: SpacingCheckRow[];
  /** TMM 峰位对间距的线性拟合 λ = slope·d + intercept */
  slope: number;
  intercept: number;
  r2: number;
  /** Bragg 理论斜率（正入射 = 2·n_air = 2） */
  braggSlope: number;
  maxAbsErrorNm: number;
  maxSlopeDeviation: number;
  angleBlueShiftNm: number;
  angleCheckPass: boolean;
  pass: boolean;
  messages: string[];
}

function linearFit(xs: number[], ys: number[]): { slope: number; intercept: number; r2: number } {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = syy > 0 ? (sxy * sxy) / (sxx * syy) : 1;
  return { slope, intercept, r2 };
}

/**
 * 运行「峰值反射波长 ~ 层间距」干涉公式校验（结构页自检与 Node 脚本共用）。
 * 判据：
 *  1) 每个间距下 TMM 精确峰位与 Bragg 公式偏差 ≤ toleranceNm（有限层数展宽/相位差）；
 *  2) 线性拟合斜率落在 [2-0.08, 2+0.08]（即 dλ/dd = 2 n_air cosθ ≈ 2）；
 *  3) R² ≥ 0.999；
 *  4) 斜入射（40°）峰位相对正入射蓝移且与角度公式趋势一致。
 */
export function runFormulaCheck(
  base: ScaleParams = DEFAULT_SCALE_PARAMS,
  spacingValues: number[] = [60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180],
  toleranceNm = 14,
): FormulaReport {
  const rows: SpacingCheckRow[] = spacingValues.map((spacing) => {
    const p: ScaleParams = { ...base, spacing };
    const spec = reflectanceSpectrum(p, 0, { lMin: 360, lMax: 820, step: 1, pol: 'avg' });
    const pk = findPeakWavelength(spec.lambda, spec.r);
    const peakBragg = braggPeakNm(p, 0);
    return {
      spacing,
      peakTmm: pk.peak,
      peakBragg,
      errorNm: pk.peak - peakBragg,
      reflectancePeak: pk.value,
    };
  });

  const fit = linearFit(rows.map((r) => r.spacing), rows.map((r) => r.peakTmm));
  const maxAbsErrorNm = Math.max(...rows.map((r) => Math.abs(r.errorNm)));
  const braggSlope = 2 * 1 * Math.cos(0); // 正入射空气层
  const maxSlopeDeviation = Math.abs(fit.slope - braggSlope);

  // 角度蓝移检查（取中间间距）
  const pMid = { ...base, spacing: spacingValues[Math.floor(spacingValues.length / 2)] };
  const spec0 = reflectanceSpectrum(pMid, 0, { lMin: 360, lMax: 820, step: 1 });
  const pk0 = findPeakWavelength(spec0.lambda, spec0.r).peak;
  const theta = (40 * Math.PI) / 180;
  const specA = reflectanceSpectrum(pMid, theta, { lMin: 360, lMax: 820, step: 1 });
  const pkA = findPeakWavelength(specA.lambda, specA.r).peak;
  const angleBlueShiftNm = pk0 - pkA;
  const braggShift = braggPeakNm(pMid, 0) - braggPeakNm(pMid, theta);
  const angleCheckPass = angleBlueShiftNm > 12 && Math.abs(angleBlueShiftNm - braggShift) < 18;

  const messages: string[] = [];
  if (maxAbsErrorNm <= toleranceNm) messages.push(`TMM 峰位与 Bragg 公式最大偏差 ${maxAbsErrorNm.toFixed(1)} nm ≤ ${toleranceNm} nm`);
  else messages.push(`偏差 ${maxAbsErrorNm.toFixed(1)} nm 超过容差 ${toleranceNm} nm`);
  if (maxSlopeDeviation <= 0.08) messages.push(`拟合斜率 dλ/dd = ${fit.slope.toFixed(4)}，符合干涉公式理论值 2.0000`);
  else messages.push(`斜率 ${fit.slope.toFixed(4)} 偏离理论值 2 超过 0.08`);
  if (fit.r2 >= 0.999) messages.push(`线性度 R² = ${fit.r2.toFixed(6)}`);
  else messages.push(`R² = ${fit.r2.toFixed(5)} 低于 0.999`);
  messages.push(`40° 斜入射蓝移 ${angleBlueShiftNm.toFixed(1)} nm（公式预测 ${braggShift.toFixed(1)} nm）`);

  const pass =
    maxAbsErrorNm <= toleranceNm &&
    maxSlopeDeviation <= 0.08 &&
    fit.r2 >= 0.999 &&
    angleCheckPass;

  return {
    rows, slope: fit.slope, intercept: fit.intercept, r2: fit.r2,
    braggSlope, maxAbsErrorNm, maxSlopeDeviation,
    angleBlueShiftNm, angleCheckPass, pass, messages,
  };
}
