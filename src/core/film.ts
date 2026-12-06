/**
 * 多层膜干涉物理核 —— 转移矩阵法 (Transfer Matrix Method, TMM)
 *
 * 模型：无损实数折射率薄膜叠层，两侧为空气(n=1)。
 * 对每个波长、入射角分别计算 s/p 偏振的振幅反射系数，取非偏振平均。
 *
 * 参考：Born & Wolf, Principles of Optics，第 1.6 节特征矩阵；
 *       蝴蝶鳞片结构色的标准建模方式见 Kinoshita et al. (2008), Rep. Prog. Phys. 71。
 */
import type { FilmLayer, ScaleStructure } from '../types.ts';

export const WAVELENGTH_MIN = 380;
export const WAVELENGTH_MAX = 780;
export const WAVELENGTH_STEP = 5;
/** 可见光采样点数 (380..780, 步长 5nm) */
export const WAVELENGTH_COUNT = Math.round((WAVELENGTH_MAX - WAVELENGTH_MIN) / WAVELENGTH_STEP) + 1;

export const ANGLE_MIN = 0;
export const ANGLE_MAX = 89;
export const ANGLE_STEP = 1;
/** 入射角采样点数 (0..89°) */
export const ANGLE_COUNT = ANGLE_MAX - ANGLE_MIN + 1;

export function wavelengthAt(i: number): number {
  return WAVELENGTH_MIN + i * WAVELENGTH_STEP;
}

export function angleAt(i: number): number {
  return ANGLE_MIN + i * ANGLE_STEP;
}

/** 由鳞片结构参数生成膜层叠（高/低折射率交替，两侧空气为外部介质，不放进数组）。 */
export function stackFromStructure(s: ScaleStructure): FilmLayer[] {
  const layers: FilmLayer[] = [];
  for (let k = 0; k < s.ridgeLayers; k++) {
    layers.push({ thicknessNm: s.highLayerNm, refractiveIndex: s.highIndex, material: '甲壳素' });
    layers.push({ thicknessNm: s.lowLayerNm, refractiveIndex: s.lowIndex, material: '空气' });
  }
  return layers;
}

// ---------- 复数（实数折射率下矩阵元只含纯实/纯虚，用二元组 [re, im] 即可） ----------
type C = [number, number];
const cAdd = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]];
const cMul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cDiv = (a: C, b: C): C => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const cAbs2 = (a: C): number => a[0] * a[0] + a[1] * a[1];

/** 2x2 复数矩阵，按 [m11, m12, m21, m22] 存储。 */
type M2 = [C, C, C, C];
const I2: M2 = [[1, 0], [0, 0], [0, 0], [1, 0]];

function matMul(a: M2, b: M2): M2 {
  return [
    cAdd(cMul(a[0], b[0]), cMul(a[1], b[2])),
    cAdd(cMul(a[0], b[1]), cMul(a[1], b[3])),
    cAdd(cMul(a[2], b[0]), cMul(a[3], b[2])),
    cAdd(cMul(a[2], b[1]), cMul(a[3], b[3])),
  ];
}

/**
 * 单偏振反射率。
 * @param n0 入射介质折射率（空气=1）
 * @param ns 出射介质折射率（脊纹背面仍是空气=1）
 */
function reflectancePolarized(
  stack: FilmLayer[],
  wavelengthNm: number,
  thetaExternalDeg: number,
  n0: number,
  ns: number,
  polarized: 's' | 'p',
): number {
  const sinTheta0 = Math.sin((thetaExternalDeg * Math.PI) / 180);
  const k0 = (2 * Math.PI) / wavelengthNm;

  // 光学导纳 η：s 偏振 η = n cosθ；p 偏振 η = n / cosθ（真空导纳 Y0 作为公因子略去）
  const admittance = (n: number): number => {
    const sin2 = (n0 * sinTheta0) / n;
    const cosT = Math.sqrt(Math.max(0, 1 - sin2 * sin2));
    return polarized === 's' ? n * cosT : n / cosT;
  };

  const eta0 = admittance(n0);
  const etaS = admittance(ns);

  let M: M2 = I2;
  for (const layer of stack) {
    const n = layer.refractiveIndex;
    const sin2 = (n0 * sinTheta0) / n;
    const cosT = Math.sqrt(Math.max(0, 1 - sin2 * sin2));
    const delta = k0 * n * layer.thicknessNm * cosT;
    const eta = admittance(n);
    const cosD = Math.cos(delta);
    const sinD = Math.sin(delta);
    // M_j = [[cosδ, i sinδ/η], [i η sinδ, cosδ]]
    const Mj: M2 = [
      [cosD, 0],
      [0, sinD / eta],
      [0, eta * sinD],
      [cosD, 0],
    ];
    M = matMul(M, Mj);
  }

  // [B; C] = M · [1; η_s]，r = (η0 B − C)/(η0 B + C)
  const B = cAdd(M[0], cMul(M[1], [etaS, 0]));
  const Cc = cAdd(M[2], cMul(M[3], [etaS, 0]));
  const num = cSub(cMul([eta0, 0], B), Cc);
  const den = cAdd(cMul([eta0, 0], B), Cc);
  const r = cDiv(num, den);
  return cAbs2(r);
}

const cSub = (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]];

/** 非偏振光反射率 = (Rs + Rp) / 2。 */
export function reflectanceAt(stack: FilmLayer[], wavelengthNm: number, thetaExternalDeg: number): number {
  const rs = reflectancePolarized(stack, wavelengthNm, thetaExternalDeg, 1, 1, 's');
  const rp = reflectancePolarized(stack, wavelengthNm, thetaExternalDeg, 1, 1, 'p');
  return (rs + rp) * 0.5;
}

/** 计算某入射角下的完整可见光谱（81 点）。 */
export function reflectanceSpectrum(stack: FilmLayer[], thetaExternalDeg: number): Float32Array {
  const out = new Float32Array(WAVELENGTH_COUNT);
  for (let i = 0; i < WAVELENGTH_COUNT; i++) {
    out[i] = reflectanceAt(stack, wavelengthAt(i), thetaExternalDeg);
  }
  return out;
}

/**
 * 全角度反射率查找表：lut[angleIndex * WAVELENGTH_COUNT + wavelengthIndex]
 * 90 × 81，运行时渲染直接采样，GPU 着色器不做 TMM，保证帧率。
 */
export function reflectanceLUT(stack: FilmLayer[]): Float32Array {
  const lut = new Float32Array(ANGLE_COUNT * WAVELENGTH_COUNT);
  for (let a = 0; a < ANGLE_COUNT; a++) {
    const theta = angleAt(a);
    const off = a * WAVELENGTH_COUNT;
    for (let w = 0; w < WAVELENGTH_COUNT; w++) {
      lut[off + w] = reflectanceAt(stack, wavelengthAt(w), theta);
    }
  }
  return lut;
}

/**
 * 一级布拉格反射峰值波长（θ 为空气中的外部入射角）：
 *   mλ = 2 d · sqrt(n_eff² − sin²θ)，  m=1
 * 其中 d = 高/低层厚度之和（层间距），
 * n_eff² = (n_H² d_H + n_L² d_L) / d 为膜系平均光学密度。
 *
 * 角度项由切向波矢守恒（Snell 定律）导出：膜内传播角满足
 * n_eff·sinθ_内 = sinθ_外，故 n_eff·cosθ_内 = sqrt(n_eff² − sin²θ_外)。
 * 这是展品说明牌上的公式，TMM 数值峰应与它吻合，偏差来自有限层数与界面相位。
 */
export function braggPeakNm(s: ScaleStructure, thetaExternalDeg = 0): number {
  const d = s.highLayerNm + s.lowLayerNm;
  const nEffSq = (s.highIndex * s.highIndex * s.highLayerNm + s.lowIndex * s.lowIndex * s.lowLayerNm) / d;
  const sin2 = Math.sin((thetaExternalDeg * Math.PI) / 180);
  return 2 * d * Math.sqrt(Math.max(0, nEffSq - sin2 * sin2));
}

/**
 * 在 TMM 光谱中找峰值波长，抛物线亚采样插值。
 * 高角度下主峰减弱、旁瓣噪声增强，因此要求候选峰达到全谱最大值的 25% 以上，
 * 避免把界面反射小起伏误判为主峰。
 * 返回 { wavelengthNm, reflectance }；光谱平坦无峰时 wavelengthNm 返回 NaN。
 */
export function findPeak(spectrum: Float32Array): { wavelengthNm: number; reflectance: number } {
  let globalMax = 0;
  for (let i = 0; i < spectrum.length; i++) globalMax = Math.max(globalMax, spectrum[i]);
  let idx = -1;
  let best = -1;
  const gate = Math.max(0.02, globalMax * 0.25);
  for (let i = 1; i < spectrum.length - 1; i++) {
    if (spectrum[i] < gate) continue;
    if (spectrum[i] > best && spectrum[i] >= spectrum[i - 1] && spectrum[i] >= spectrum[i + 1]) {
      best = spectrum[i];
      idx = i;
    }
  }
  if (idx < 0 || best <= 0.02) {
    return { wavelengthNm: Number.NaN, reflectance: globalMax };
  }
  const y0 = spectrum[idx - 1];
  const y1 = spectrum[idx];
  const y2 = spectrum[idx + 1];
  const denom = y0 - 2 * y1 + y2;
  // 抛物线顶点偏移（单位 = 一个采样步长）
  const shift = Math.abs(denom) < 1e-12 ? 0 : 0.5 * (y0 - y2) / denom;
  const peakWl = wavelengthAt(idx) + shift * WAVELENGTH_STEP;
  return { wavelengthNm: peakWl, reflectance: y1 };
}

/** 便捷封装：结构参数 → 正入射 TMM 峰值。 */
export function tmmPeakNm(s: ScaleStructure, thetaExternalDeg = 0): { wavelengthNm: number; reflectance: number } {
  const spec = reflectanceSpectrum(stackFromStructure(s), thetaExternalDeg);
  return findPeak(spec);
}
