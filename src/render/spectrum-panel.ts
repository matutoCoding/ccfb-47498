/** 反射率光谱面板（Canvas 2D）：TMM 曲线 + 峰值标注 + 布拉格公式对照。 */
import { braggPeakNm, findPeak, reflectanceSpectrum, stackFromStructure, WAVELENGTH_MAX, WAVELENGTH_MIN } from '../core/film.ts';
import type { ScaleStructure } from '../types.ts';

const VISIBLE_BANDS: { from: number; to: string }[] = [
  { from: 380, to: '#5a2d82' },
  { from: 450, to: '#2b4fd6' },
  { from: 495, to: '#1e9aa8' },
  { from: 570, to: '#3aa64a' },
  { from: 590, to: '#d8b829' },
  { from: 620, to: '#d4601f' },
  { from: 750, to: '#7a1f1f' },
];

export class SpectrumPanel {
  private ctx: CanvasRenderingContext2D;
  private theta = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 不可用');
    this.ctx = ctx;
  }

  setAngle(thetaDeg: number): void {
    this.theta = thetaDeg;
  }

  draw(structure: ScaleStructure): { tmmPeak: number; braggPeak: number; reflectance: number } {
    const canvas = this.canvas;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padL = 44;
    const padR = 12;
    const padT = 14;
    const padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const xOf = (lam: number) => padL + ((lam - WAVELENGTH_MIN) / (WAVELENGTH_MAX - WAVELENGTH_MIN)) * plotW;
    const yOf = (r: number) => padT + (1 - Math.min(1, r)) * plotH;

    // 可见光谱底色
    for (let i = 0; i < VISIBLE_BANDS.length; i++) {
      const x0 = xOf(VISIBLE_BANDS[i].from);
      const x1 = xOf(i + 1 < VISIBLE_BANDS.length ? VISIBLE_BANDS[i + 1].from : WAVELENGTH_MAX);
      ctx.fillStyle = VISIBLE_BANDS[i].to + '22';
      ctx.fillRect(x0, padT, x1 - x0, plotH);
    }

    // 网格与轴
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = '11px system-ui';
    ctx.lineWidth = 1;
    for (let r = 0; r <= 1.0001; r += 0.25) {
      const y = yOf(r);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillText(`${Math.round(r * 100)}%`, 6, y + 4);
    }
    for (let lam = 400; lam <= 760; lam += 50) {
      const x = xOf(lam);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.fillText(`${lam}`, x - 12, padT + plotH + 16);
    }

    const spectrum = reflectanceSpectrum(stackFromStructure(structure), this.theta);
    const peak = findPeak(spectrum);
    const bragg = braggPeakNm(structure, this.theta);

    // TMM 曲线
    ctx.strokeStyle = '#7fd4ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    spectrum.forEach((r, i) => {
      const lam = WAVELENGTH_MIN + i * 5;
      const x = xOf(lam);
      const y = yOf(r);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // 峰值竖线：TMM（实线）vs 布拉格公式（虚线）
    if (Number.isFinite(peak.wavelengthNm)) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 1.5;
      const xp = xOf(peak.wavelengthNm);
      ctx.beginPath();
      ctx.moveTo(xp, padT);
      ctx.lineTo(xp, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = '#ffd166';
      ctx.fillText(`TMM峰 ${peak.wavelengthNm.toFixed(1)}nm`, xp + 5, padT + 12);
    }
    if (bragg >= WAVELENGTH_MIN && bragg <= WAVELENGTH_MAX) {
      ctx.strokeStyle = '#ff7b9c';
      ctx.setLineDash([5, 4]);
      const xb = xOf(bragg);
      ctx.beginPath();
      ctx.moveTo(xb, padT);
      ctx.lineTo(xb, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ff7b9c';
      ctx.fillText(`公式 ${bragg.toFixed(1)}nm`, xb + 5, padT + 26);
    }

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '12px system-ui';
    ctx.fillText(`入射角 ${this.theta.toFixed(0)}° · 峰值反射率 ${(peak.reflectance * 100).toFixed(1)}%`, padL, padT + plotH - 8);

    return { tmmPeak: peak.wavelengthNm, braggPeak: bragg, reflectance: peak.reflectance };
  }
}
