/**
 * 光谱色度学：反射光谱 → 线性 sRGB。
 *
 * CIE 1931 2° 标准观察者色匹配函数采用 Wyman, Sloan & Shirley (2013,
 * J. Comp. Graph. Tech.) 的多高斯解析近似（x̄ RMS≈1.4%, ȳ≈0.4%, z̄≈2.4%），
 * 光源为普朗克黑体谱（色温可调），输出经白点归一的线性 sRGB。
 */
import { WAVELENGTH_COUNT, wavelengthAt } from './film.ts';
import { clamp01 } from './util.ts';

interface GaussianLobe {
  a: number;
  b: number;
  c: number;
}

// Wyman 2013 多瓣拟合系数（d=0 项略去）
const X_LOBES: GaussianLobe[] = [
  { a: 1.065, b: 595.8, c: 33.33 },
  { a: 0.366, b: 697.8, c: 39.95 },
  { a: -0.065, b: 446.8, c: 18.87 },
];
const Y_LOBES: GaussianLobe[] = [{ a: 1.014, b: 556.3, c: 45.17 }];
const Z_LOBES: GaussianLobe[] = [
  { a: 1.839, b: 449.8, c: 19.98 },
  { a: 1.041, b: 542.0, c: 32.54 },
];

function lobeSum(lam: number, lobes: GaussianLobe[]): number {
  let s = 0;
  for (const g of lobes) {
    const t = (lam - g.b) / g.c;
    s += g.a * Math.exp(-0.5 * t * t);
  }
  return s;
}

/** CIE 1931 色匹配函数 [x̄, ȳ, z̄]。 */
export function cieCMF(wavelengthNm: number): [number, number, number] {
  return [
    Math.max(0, lobeSum(wavelengthNm, X_LOBES)),
    Math.max(0, lobeSum(wavelengthNm, Y_LOBES)),
    Math.max(0, lobeSum(wavelengthNm, Z_LOBES)),
  ];
}

/**
 * 普朗克黑体辐射谱（按 560nm 归一）。
 * B(λ,T) ∝ λ⁻⁵ / (exp(c₂ / λT) − 1)，第二辐射常数 c₂ = 1.4388×10⁷ nm·K。
 */
export function blackbodySpectrum(tempK: number): Float32Array {
  const C2 = 1.4388e7;
  const out = new Float32Array(WAVELENGTH_COUNT);
  const normLam = 560;
  const norm = 1 / (Math.pow(normLam, -5) / (Math.exp(C2 / (normLam * tempK)) - 1));
  for (let i = 0; i < WAVELENGTH_COUNT; i++) {
    const lam = wavelengthAt(i);
    out[i] = norm * Math.pow(lam, -5) / (Math.exp(C2 / (lam * tempK)) - 1);
  }
  return out;
}

// sRGB(D65) 线性变换矩阵
const M = [
  [3.2406, -1.5372, -0.4986],
  [-0.9689, 1.8758, 0.0415],
  [0.0557, -0.204, 1.057],
] as const;

/** 反射光谱（与光源、积分步长无关的归一输出）→ 线性 sRGB 三元组。 */
export function spectrumToLinearRGB(reflectance: Float32Array, tempK: number, intensity = 1): [number, number, number] {
  const illum = blackbodySpectrum(tempK);
  let X = 0;
  let Y = 0;
  let Z = 0;
  let Xw = 0;
  let Yw = 0;
  let Zw = 0;
  for (let i = 0; i < WAVELENGTH_COUNT; i++) {
    const [x, y, z] = cieCMF(wavelengthAt(i));
    const e = illum[i];
    X += reflectance[i] * e * x;
    Y += reflectance[i] * e * y;
    Z += reflectance[i] * e * z;
    Xw += e * x;
    Yw += e * y;
    Zw += e * z;
  }
  // 白点归一：先除以光源自身的三刺激值
  const xn = Yw === 0 ? 0 : X / Xw;
  const yn = Yw === 0 ? 0 : Y / Yw;
  const zn = Yw === 0 ? 0 : Z / Zw;
  const raw: [number, number, number] = [
    M[0][0] * xn + M[0][1] * yn + M[0][2] * zn,
    M[1][0] * xn + M[1][1] * yn + M[1][2] * zn,
    M[2][0] * xn + M[2][1] * yn + M[2][2] * zn,
  ];
  // von Kries 色适应：把光源白点也过一遍矩阵，再通道对齐到中性白
  const white: [number, number, number] = [
    M[0][0] + M[0][1] + M[0][2],
    M[1][0] + M[1][1] + M[1][2],
    M[2][0] + M[2][1] + M[2][2],
  ];
  const rgb: [number, number, number] = [
    raw[0] / white[0],
    raw[1] / white[1],
    raw[2] / white[2],
  ];
  return rgb.map((v) => clamp01(v * intensity)) as [number, number, number];
}

/**
 * 由全角度反射率 LUT 构建颜色 LUT：每个入射角一条线性 sRGB。
 * 输出 90×3 的 Float32Array（线性光，渲染端与色素色在线性空间混合）。
 */
export function buildColorLUT(reflectanceLut: Float32Array, angleCount: number, tempK: number, intensity: number): Float32Array {
  const out = new Float32Array(angleCount * 3);
  const spec = new Float32Array(WAVELENGTH_COUNT);
  for (let a = 0; a < angleCount; a++) {
    spec.set(reflectanceLut.subarray(a * WAVELENGTH_COUNT, (a + 1) * WAVELENGTH_COUNT));
    const [r, g, b] = spectrumToLinearRGB(spec, tempK, intensity);
    out[a * 3] = r;
    out[a * 3 + 1] = g;
    out[a * 3 + 2] = b;
  }
  return out;
}
