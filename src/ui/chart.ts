/** chart.ts — Canvas2D 反射光谱图（TMM 曲线 + 峰位/Bragg 标记） */

export interface SpectrumCurve {
  label: string;
  color: string;
  lambda: number[];
  r: number[];
  peak?: number;
  peakValue?: number;
}

export interface SpectrumChartOptions {
  curves: SpectrumCurve[];
  lMin?: number; lMax?: number;
  /** 额外的 Bragg 理论峰竖线 */
  braggMarks?: { x: number; label: string; color: string }[];
  height?: number;
}

/** 波长 → 可见光谱近似色（用于背景条） */
export function wavelengthColor(wl: number, alpha = 1): string {
  let r = 0, g = 0, b = 0;
  if (wl >= 380 && wl < 440) { r = -(wl - 440) / 60; b = 1; }
  else if (wl < 490) { g = (wl - 440) / 50; b = 1; }
  else if (wl < 510) { g = 1; b = -(wl - 510) / 20; }
  else if (wl < 580) { r = (wl - 510) / 70; g = 1; }
  else if (wl < 645) { r = 1; g = -(wl - 645) / 65; }
  else if (wl <= 780) { r = 1; }
  // 边缘衰减
  let f = 1;
  if (wl < 420) f = 0.3 + 0.7 * ((wl - 380) / 40);
  if (wl > 700) f = 0.3 + 0.7 * ((780 - wl) / 80);
  return `rgba(${Math.round(r * 255 * f)},${Math.round(g * 255 * f)},${Math.round(b * 255 * f)},${alpha})`;
}

export function drawSpectrumChart(canvas: HTMLCanvasElement, opts: SpectrumChartOptions): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || canvas.parentElement?.clientWidth || 720;
  const cssH = opts.height ?? canvas.clientHeight ?? 300;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const M = { l: 52, r: 18, t: 18, b: 38 };
  const W = cssW - M.l - M.r;
  const H = cssH - M.t - M.b;
  const lMin = opts.lMin ?? 380, lMax = opts.lMax ?? 780;
  const xOf = (l: number) => M.l + ((l - lMin) / (lMax - lMin)) * W;
  const yOf = (r: number) => M.t + (1 - Math.min(1, Math.max(0, r))) * H;

  // 光谱背景条
  const grad = ctx.createLinearGradient(M.l, 0, M.l + W, 0);
  for (let l = lMin; l <= lMax; l += 10) grad.addColorStop((l - lMin) / (lMax - lMin), wavelengthColor(l, 0.5));
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = grad;
  ctx.fillRect(M.l, M.t, W, H);
  ctx.restore();

  // 网格与坐标轴
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.fillStyle = 'rgba(203,213,225,0.75)';
  ctx.font = '11px ui-monospace, Consolas, monospace';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const r = i / 5;
    const y = yOf(r);
    ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(M.l + W, y); ctx.stroke();
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(r.toFixed(1), M.l - 8, y);
  }
  for (let l = 400; l <= 760; l += 50) {
    const x = xOf(l);
    ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + H); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(`${l}`, x, M.t + H + 8);
  }
  ctx.strokeStyle = 'rgba(148,163,184,0.5)';
  ctx.beginPath(); ctx.moveTo(M.l, M.t); ctx.lineTo(M.l, M.t + H); ctx.lineTo(M.l + W, M.t + H); ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillText('波长 λ (nm)', M.l + W / 2, cssH - 6);
  ctx.save();
  ctx.translate(14, M.t + H / 2); ctx.rotate(-Math.PI / 2);
  ctx.fillText('反射率 R', 0, 0);
  ctx.restore();

  // Bragg 理论峰竖线
  for (const bm of opts.braggMarks ?? []) {
    if (bm.x < lMin || bm.x > lMax) continue;
    const x = xOf(bm.x);
    ctx.strokeStyle = bm.color;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + H); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = bm.color;
    ctx.font = 'bold 11px ui-monospace, monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(bm.label, x + 4, M.t + 2);
  }

  // 曲线
  for (const curve of opts.curves) {
    if (curve.lambda.length < 2) continue;
    ctx.strokeStyle = curve.color;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = curve.color;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < curve.lambda.length; i++) {
      const l = curve.lambda[i];
      if (l < lMin - 20 || l > lMax + 20) continue;
      const x = xOf(Math.max(lMin, Math.min(lMax, l)));
      const y = yOf(curve.r[i]);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    // 峰点
    if (curve.peak !== undefined && curve.peak >= lMin && curve.peak <= lMax) {
      const x = xOf(curve.peak), y = yOf(curve.peakValue ?? 1);
      ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = curve.color; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = curve.color;
      ctx.font = 'bold 12px ui-monospace, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(`${curve.peak.toFixed(0)}nm`, x, y - 8);
    }
  }
}
