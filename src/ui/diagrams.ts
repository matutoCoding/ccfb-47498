/** diagrams.ts — 鳞片脊纹多层膜剖面示意图（Canvas2D，随参数/角度实时重绘） */
import type { ScaleParams } from '../core/optics';
import { snellAngle, braggPeakNm } from '../core/optics';

/**
 * 绘制脊纹横截面：N 层几丁质薄片（琥珀色）与空气间隙（深蓝）交替，
 * 标注层间距 d、片层厚度 d_c、入射角 θ、折射角 θ_c 与反射方向。
 */
export function drawCrossSection(canvas: HTMLCanvasElement, p: ScaleParams, thetaDeg: number): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 560;
  const cssH = canvas.clientHeight || 300;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  // 背景
  const bg = ctx.createLinearGradient(0, 0, 0, cssH);
  bg.addColorStop(0, '#0d1420'); bg.addColorStop(1, '#0a0e16');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, cssW, cssH);

  const theta = (thetaDeg * Math.PI) / 180;
  const thetaC = snellAngle(1, theta, p.nChitin);

  // 几何布局：把 nm 厚度映射到像素（按总厚度自适应）
  const totalNm = p.layers * p.chitinNm + (p.layers - 1) * p.spacing;
  const stackH = cssH * 0.62;
  const pxPerNm = stackH / totalNm;
  const slabW = cssW * 0.46;
  const x0 = cssW * 0.30;
  let y = cssH * 0.16;

  // 法线（竖直虚线）
  const nx = x0 + slabW * 0.5;
  ctx.strokeStyle = 'rgba(226,232,240,0.35)';
  ctx.setLineDash([4, 5]); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(nx, 12); ctx.lineTo(nx, cssH - 14); ctx.stroke();
  ctx.setLineDash([]);

  // 画多层膜（从上到下：空气→几丁质→空气→…→几丁质→脊核）
  const drawSlab = (thicknessNm: number, chitin: boolean, yTop: number): number => {
    const h = thicknessNm * pxPerNm;
    const g = ctx.createLinearGradient(x0, yTop, x0 + slabW, yTop);
    if (chitin) {
      g.addColorStop(0, '#8a5a24'); g.addColorStop(0.5, '#e0a84e'); g.addColorStop(1, '#7a4d1c');
    } else {
      g.addColorStop(0, '#16324f'); g.addColorStop(0.5, '#27567f'); g.addColorStop(1, '#122a44');
    }
    ctx.fillStyle = g;
    ctx.fillRect(x0, yTop, slabW, Math.max(2, h));
    ctx.strokeStyle = chitin ? 'rgba(255,214,140,0.55)' : 'rgba(140,200,255,0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, yTop, slabW, Math.max(2, h));
    return yTop + h;
  };

  const gapMarks: Array<{ y1: number; y2: number }> = [];
  const chitinMarks: Array<{ y1: number; y2: number }> = [];
  for (let i = 0; i < p.layers; i++) {
    const y1 = y;
    y = drawSlab(p.chitinNm, true, y);
    chitinMarks.push({ y1, y2: y });
    if (i < p.layers - 1) {
      const gy1 = y;
      y = drawSlab(p.spacing, false, y);
      gapMarks.push({ y1: gy1, y2: y });
    }
  }
  // 脊核基底
  ctx.fillStyle = '#241708';
  ctx.fillRect(x0 - 10, y, slabW + 20, cssH - y - 12);
  ctx.fillStyle = 'rgba(224,168,78,0.85)';
  ctx.font = '12px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('脊核（几丁质）', x0 + 8, y + 12);

  // 尺寸标注：层间距 d（取第一个空气层）
  if (gapMarks[0]) {
    const m = gapMarks[0];
    const ax = x0 + slabW + 18;
    ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(ax, m.y1); ctx.lineTo(ax, m.y2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax - 5, m.y1); ctx.lineTo(ax + 5, m.y1); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax - 5, m.y2); ctx.lineTo(ax + 5, m.y2); ctx.stroke();
    ctx.fillStyle = '#7dd3fc'; ctx.font = 'bold 13px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`d = ${p.spacing} nm`, ax + 8, (m.y1 + m.y2) / 2);
  }
  // 片层厚度 d_c
  if (chitinMarks[0]) {
    const m = chitinMarks[0];
    const ax = x0 - 18;
    ctx.strokeStyle = '#f0c674'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(ax, m.y1); ctx.lineTo(ax, m.y2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax - 5, m.y1); ctx.lineTo(ax + 5, m.y1); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax - 5, m.y2); ctx.lineTo(ax + 5, m.y2); ctx.stroke();
    ctx.fillStyle = '#f0c674'; ctx.font = 'bold 12px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`dc=${p.chitinNm}nm`, ax - 8, (m.y1 + m.y2) / 2);
  }

  // 入射光 / 反射光（在膜上方）
  const surfaceY = cssH * 0.16;
  const rayLen = Math.min(cssW * 0.30, 150);
  const ix = nx - Math.sin(theta) * rayLen;
  const iy = surfaceY - Math.cos(theta) * rayLen;
  const rx = nx + Math.sin(theta) * rayLen * 0.9;
  const ry = surfaceY - Math.cos(theta) * rayLen * 0.9;
  const drawRay = (x1: number, y1: number, x2: number, y2: number, color: string, width: number, arrowAtEnd: boolean) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    if (arrowAtEnd) {
      const a = Math.atan2(y2 - y1, x2 - x1);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 10 * Math.cos(a - 0.4), y2 - 10 * Math.sin(a - 0.4));
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 10 * Math.cos(a + 0.4), y2 - 10 * Math.sin(a + 0.4));
      ctx.stroke();
    }
  };
  drawRay(ix, iy, nx, surfaceY, 'rgba(125,211,252,0.95)', 2.4, true);
  drawRay(nx, surfaceY, rx, ry, 'rgba(255,224,138,0.95)', 2.4, true);
  ctx.fillStyle = '#bae6fd'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('入射光', ix - 14, iy - 6);
  ctx.fillStyle = '#fde68a';
  ctx.fillText('反射光（结构色）', rx + 26, ry - 6);

  // 角度弧
  const arcR = 26;
  ctx.strokeStyle = 'rgba(226,232,240,0.7)'; ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(nx, surfaceY, arcR, -Math.PI / 2 - theta, -Math.PI / 2, false);
  ctx.stroke();
  ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 12px ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`θ=${thetaDeg}°`, nx + 12, surfaceY - arcR - 6);
  ctx.fillStyle = 'rgba(148,163,184,0.9)'; ctx.font = '11px ui-monospace, monospace';
  ctx.fillText(`θc=${(thetaC * 180 / Math.PI).toFixed(1)}° · nc=${p.nChitin}`, x0 + 6, cssH - 12);

  // 公式读数
  const peak = braggPeakNm(p, theta);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#7dd3fc'; ctx.font = 'bold 13px ui-monospace, monospace';
  ctx.fillText(`λ峰 ≈ ${peak.toFixed(1)} nm`, cssW - 14, 22);
}
