/** 几何生成：翅面网格（SDF 外形 + 弧形隆起）、点在多边形内、膜层截面。 */

export interface WingMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  indexCount: number;
}

/** 蝴蝶翅外形 SDF（局部坐标 x∈[-1,1], y∈[-1,1]，归一化 UV 映射见 uvToLocal）。 */
function wingSdf(x: number, y: number): number {
  // 椭圆主体 + 前缘肩部凸起，组合成不对称翅形
  const ex = x / 0.92;
  const ey = (y + 0.08) / 0.95;
  const ellipse = Math.hypot(ex, ey) - 1;
  const shoulder = Math.hypot((x - 0.35) / 0.55, (y - 0.45) / 0.42) - 1;
  return Math.min(ellipse, shoulder);
}

export function uvToLocal(u: number, v: number): [number, number] {
  return [(u - 0.5) * 2, (v - 0.5) * 2];
}

export function localToUv(x: number, y: number): [number, number] {
  return [x * 0.5 + 0.5, y * 0.5 + 0.5];
}

/** 翅面弧形隆起高度。 */
function wingHeight(x: number, y: number): number {
  const r2 = x * x + y * y;
  return 0.22 * Math.max(0, 1 - r2 * 0.85) + 0.03 * Math.sin(x * 3.1 + y * 2.3);
}

export function createWingMesh(nx = 72, ny = 56): WingMesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= ny; j++) {
    const v = j / ny;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const [x, y] = uvToLocal(u, v);
      positions.push(x, y, wingHeight(x, y));
      uvs.push(u, v);
    }
  }
  const row = nx + 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = ((i + 0.5) / nx - 0.5) * 2;
      const cy = ((j + 0.5) / ny - 0.5) * 2;
      if (wingSdf(cx, cy) > 0.03) continue;
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const pos = new Float32Array(positions);
  const normals = new Float32Array(pos.length);
  // 有限差分法线
  const eps = 0.02;
  for (let k = 0; k < pos.length; k += 3) {
    const x = pos[k];
    const y = pos[k + 1];
    const dzdx = (wingHeight(x + eps, y) - wingHeight(x - eps, y)) / (2 * eps);
    const dzdy = (wingHeight(x, y + eps) - wingHeight(x, y - eps)) / (2 * eps);
    const len = Math.hypot(-dzdx, -dzdy, 1) || 1;
    normals[k] = -dzdx / len;
    normals[k + 1] = -dzdy / len;
    normals[k + 2] = 1 / len;
  }
  return { positions: pos, normals, uvs: new Float32Array(uvs), indices: new Uint32Array(indices), indexCount: indices.length };
}

/** 射线（射线法）判断点是否在多边形内，polygon 为归一化 UV。 */
export function pointInPolygon(u: number, v: number, polygon: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect = yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface RegionMask {
  /** 单通道：像素值 = 区域索引+1（0 表示未分区），供 R8 纹理使用 */
  pixels: Uint8Array;
  width: number;
  height: number;
}

/** 把分区多边形栅格化成区域索引纹理（CPU，翅面结构变化时重建）。 */
export function rasterizeRegions(polygons: { x: number; y: number }[][], width = 512, height = 384): RegionMask {
  const pixels = new Uint8Array(width * height);
  for (let py = 0; py < height; py++) {
    const v = 1 - (py + 0.5) / height; // 纹理像素 y 向下，UV y 向上
    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;
      for (let r = polygons.length - 1; r >= 0; r--) {
        if (pointInPolygon(u, v, polygons[r])) {
          pixels[py * width + px] = r + 1;
          break;
        }
      }
    }
  }
  return { pixels, width, height };
}

export interface CrossSectionLayer {
  y0: number;
  y1: number;
  color: [number, number, number];
  label: string;
}

/** 由鳞片结构生成截面层（用于显微视图的脊纹剖面），单位按 nm 等比缩放。 */
export function crossSectionLayers(s: {
  ridgeLayers: number;
  highLayerNm: number;
  lowLayerNm: number;
  highIndex: number;
  lowIndex: number;
}): CrossSectionLayer[] {
  const out: CrossSectionLayer[] = [];
  let y = 0;
  for (let k = 0; k < s.ridgeLayers; k++) {
    out.push({ y0: y, y1: y + s.highLayerNm, color: [0.72, 0.55, 0.3], label: `甲壳素 n=${s.highIndex}` });
    y += s.highLayerNm;
    out.push({ y0: y, y1: y + s.lowLayerNm, color: [0.78, 0.9, 1.0], label: `空气 n=${s.lowIndex}` });
    y += s.lowLayerNm;
  }
  return out;
}
