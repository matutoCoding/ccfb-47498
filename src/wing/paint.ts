/**
 * paint.ts — 程序化生成「翅面照片」（Canvas2D）
 *
 * 内置 12 个测试标本没有外部照片，这里按 domain.ts 的同一套轮廓/分区坐标
 * 绘制带结构色渐变、脉纹、鳞片颗粒、眼斑与虫体的翅面图，导出 JPEG Blob
 * 存入 IndexedDB。用户也可以在翅面页导入自己的照片（cover 到 1000×1000）。
 */
import type { Specimen, WingRegion } from '../core/types';
import {
  CANVAS_SIZE, WING_PARTS, FOREWING_OUTLINE, HINDWING_OUTLINE,
  pointInPolygon, polygonCentroid, polygonRadius, flowAngleAt, mulberry32, hashString,
  regionDisplayHex, blendHex, parseHex, type Pt,
} from './domain';

function pathFrom(ctx: CanvasRenderingContext2D, poly: Pt[]) {
  ctx.beginPath();
  ctx.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
  ctx.closePath();
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 绘制单块翅膜底色 + 分区填色 + 明暗渐变 */
function paintRegions(ctx: CanvasRenderingContext2D, spec: Specimen) {
  // 翅膜基底（鳞片下的膜，深色）
  for (const part of WING_PARTS) {
    pathFrom(ctx, part.outline);
    ctx.fillStyle = '#0a0807';
    ctx.fill();
  }

  // 先画大区域（中域/基部），再画外缘带，最后眼斑
  const ordered = [...spec.regions].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
  for (const region of ordered) {
    if (region.points.length < 3) continue;
    const center = polygonCentroid(region.points);
    const radius = Math.max(60, polygonRadius(region.points));
    const baseHex = regionDisplayHex(spec, region, 0);
    const sheenHex = regionDisplayHex(spec, region, 38);

    ctx.save();
    pathFrom(ctx, region.points);
    ctx.clip();

    // 主体渐变：中心偏亮 → 边缘压暗
    const g = ctx.createRadialGradient(center[0] - radius * 0.25, center[1] - radius * 0.3, radius * 0.1, center[0], center[1], radius * 1.25);
    g.addColorStop(0, blendHex(baseHex, '#ffffff', 0.16 * (1 - region.pigmentMix * 0.6)));
    g.addColorStop(0.55, baseHex);
    g.addColorStop(1, blendHex(baseHex, '#000000', 0.42));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // 斜向角度变色光泽（模拟某个观察角下的蓝→紫偏移）
    if (region.kind === 'structural' || region.kind === 'mixed') {
      const lg = ctx.createLinearGradient(center[0] - radius, center[1] + radius, center[0] + radius, center[1] - radius);
      lg.addColorStop(0, rgba(sheenHex, 0.0));
      lg.addColorStop(0.5, rgba(sheenHex, 0.30 * (1 - region.pigmentMix)));
      lg.addColorStop(1, rgba(sheenHex, 0.0));
      ctx.fillStyle = lg;
      ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    }

    // 分区内细鳞片颗粒
    const rnd = mulberry32(hashString(spec.id + region.id));
    const count = region.kind === 'eyespot' ? 260 : 1500;
    for (let i = 0; i < count; i++) {
      const x = rnd() * CANVAS_SIZE;
      const y = rnd() * CANVAS_SIZE;
      if (!pointInPolygon(x, y, region.points)) continue;
      const partIndex = y < 520 && x < 880 ? 0 : 1;
      const ang = flowAngleAt(partIndex, x, y) + (rnd() - 0.5) * 0.3;
      const light = rnd();
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang + Math.PI / 2);
      if (light > 0.82) {
        ctx.fillStyle = `rgba(255,244,220,${0.05 + rnd() * 0.08})`;
      } else {
        ctx.fillStyle = rgba(light > 0.5 ? baseHex : blendHex(baseHex, '#000000', 0.35), 0.10 + rnd() * 0.14);
      }
      ctx.beginPath();
      ctx.ellipse(0, 0, 1.5 + rnd() * 1.1, 3.6 + rnd() * 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // 眼斑同心环
    if (region.kind === 'eyespot') drawEyespot(ctx, region, spec);
  }
}

function drawEyespot(ctx: CanvasRenderingContext2D, region: WingRegion, spec: Specimen) {
  const c = polygonCentroid(region.points);
  const r = polygonRadius(region.points);
  const structural = regionDisplayHex(spec, { ...region, pigmentMix: 0.1 } as WingRegion, 20);
  const rings: Array<[number, string]> = [
    [1.0, '#050403'],
    [0.82, '#1c1208'],
    [0.66, spec.tags.includes('owl') ? '#c9963f' : '#b98a3e'],
    [0.5, '#241608'],
    [0.34, '#0a0705'],
    [0.2, structural],
    [0.1, '#050403'],
  ];
  for (const [k, color] of rings) {
    ctx.beginPath();
    ctx.arc(c[0], c[1], r * k, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  // 高光点
  ctx.beginPath();
  ctx.arc(c[0] - r * 0.08, c[1] - r * 0.1, r * 0.05, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fill();
}

/** 翅脉：从翅根向轮廓放射的弧形脉 */
function paintVeins(ctx: CanvasRenderingContext2D) {
  WING_PARTS.forEach((part, partIndex) => {
    const root = part.root;
    const outline = part.outline;
    ctx.save();
    pathFrom(ctx, outline);
    ctx.clip();
    const targets = partIndex === 0
      ? [[880, 150], [928, 250], [900, 350], [820, 440], [700, 490], [560, 498], [420, 470]]
      : [[700, 640], [730, 740], [660, 850], [530, 885], [420, 870], [340, 820], [280, 720]];
    targets.forEach((t, i) => {
      const mx = (root[0] + t[0]) / 2 + (i % 2 ? 26 : -26);
      const my = (root[1] + t[1]) / 2 - 18;
      ctx.beginPath();
      ctx.moveTo(root[0] + 6, root[1]);
      ctx.quadraticCurveTo(mx, my, t[0], t[1]);
      ctx.strokeStyle = 'rgba(0,0,0,0.42)';
      ctx.lineWidth = partIndex === 0 ? 4.2 : 3.6;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(root[0] + 6, root[1] - 1);
      ctx.quadraticCurveTo(mx, my - 2, t[0], t[1] - 1);
      ctx.strokeStyle = 'rgba(255,226,170,0.10)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    });
    ctx.restore();
  });
}

/** 虫体（胸/腹/头/触角），位于体轴 BODY_X 附近 */
function paintBody(ctx: CanvasRenderingContext2D, spec: Specimen) {
  const rnd = mulberry32(hashString(spec.id + 'body'));
  // 腹部
  const ab = ctx.createLinearGradient(232, 0, 272, 0);
  ab.addColorStop(0, '#0a0705'); ab.addColorStop(0.5, '#2a1d12'); ab.addColorStop(1, '#0a0705');
  ctx.beginPath();
  ctx.ellipse(252, 650, 17, 118, 0, 0, Math.PI * 2);
  ctx.fillStyle = ab; ctx.fill();
  for (let y = 560; y < 760; y += 22) {
    ctx.beginPath();
    ctx.ellipse(252, y, 16, 5, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  }
  // 胸部
  const th = ctx.createRadialGradient(246, 455, 6, 252, 470, 100);
  th.addColorStop(0, '#3a2a1a'); th.addColorStop(1, '#120c07');
  ctx.beginPath();
  ctx.ellipse(252, 470, 27, 96, 0, 0, Math.PI * 2);
  ctx.fillStyle = th; ctx.fill();
  // 绒毛
  for (let i = 0; i < 260; i++) {
    const a = rnd() * Math.PI * 2;
    const yy = 470 + (rnd() - 0.5) * 180;
    const ex = 252 + Math.cos(a) * (20 + rnd() * 12);
    const ey = yy + Math.sin(a) * 8;
    ctx.beginPath();
    ctx.moveTo(252 + Math.cos(a) * 22, yy);
    ctx.lineTo(ex, ey);
    ctx.strokeStyle = `rgba(${120 + rnd() * 60},${90 + rnd() * 40},${55 + rnd() * 30},${0.10 + rnd() * 0.18})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // 头
  ctx.beginPath(); ctx.arc(252, 352, 17, 0, Math.PI * 2);
  ctx.fillStyle = '#1c130b'; ctx.fill();
  ctx.beginPath(); ctx.arc(245, 348, 4, 0, Math.PI * 2); ctx.fillStyle = '#050403'; ctx.fill();
  ctx.beginPath(); ctx.arc(259, 348, 4, 0, Math.PI * 2); ctx.fill();
  // 触角
  ctx.strokeStyle = '#17100a'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(246, 340); ctx.quadraticCurveTo(214, 250, 196, 168); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(258, 340); ctx.quadraticCurveTo(292, 250, 318, 158); ctx.stroke();
  for (const [x, y] of [[196, 168], [318, 158]] as Pt[]) {
    ctx.beginPath(); ctx.ellipse(x, y, 5, 9, 0.4, 0, Math.PI * 2);
    ctx.fillStyle = '#24180d'; ctx.fill();
  }
}

/** 背景（标本摄影底）+ 暗角 + 颗粒 */
function paintBackdrop(ctx: CanvasRenderingContext2D, rnd: () => number) {
  const bg = ctx.createRadialGradient(560, 470, 120, 500, 500, 780);
  bg.addColorStop(0, '#2a221a');
  bg.addColorStop(0.55, '#17120d');
  bg.addColorStop(1, '#070504');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  // 颗粒
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * CANVAS_SIZE, y = rnd() * CANVAS_SIZE;
    const v = rnd() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${0.012 + rnd() * 0.02})`;
    ctx.fillRect(x, y, 1.4, 1.4);
  }
  // 顶部展陈光
  const top = ctx.createLinearGradient(0, 0, 0, 320);
  top.addColorStop(0, 'rgba(180,200,255,0.07)');
  top.addColorStop(1, 'rgba(180,200,255,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, CANVAS_SIZE, 320);
}

/** 渲染标本翅面到离屏 canvas（逻辑 1000×1000，可指定输出尺寸） */
export function renderWingCanvas(spec: Specimen, size = CANVAS_SIZE): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(size / CANVAS_SIZE, size / CANVAS_SIZE);
  const rnd = mulberry32(hashString(spec.id + 'bg'));

  paintBackdrop(ctx, rnd);
  paintRegions(ctx, spec);
  paintVeins(ctx);
  paintBody(ctx, spec);

  // 整体暗角
  const vig = ctx.createRadialGradient(500, 500, 380, 500, 500, 760);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.5)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  return canvas;
}

export function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas.toBlob 失败'))), 'image/jpeg', quality);
  });
}

/** 把用户导入的照片 cover 绘制到 1000×1000，返回可持久化资源 */
export async function processImportedImage(file: File): Promise<{ blob: Blob; width: number; height: number; mime: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('图片加载失败'));
      im.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = CANVAS_SIZE;
    canvas.height = CANVAS_SIZE;
    const ctx = canvas.getContext('2d')!;
    // cover 居中裁剪
    const scale = Math.max(CANVAS_SIZE / img.width, CANVAS_SIZE / img.height);
    const w = img.width * scale, h = img.height * scale;
    ctx.drawImage(img, (CANVAS_SIZE - w) / 2, (CANVAS_SIZE - h) / 2, w, h);
    const blob = await canvasToJpegBlob(canvas, 0.92);
    return { blob, width: CANVAS_SIZE, height: CANVAS_SIZE, mime: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}
