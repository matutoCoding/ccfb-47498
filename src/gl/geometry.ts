/** geometry.ts — 程序化网格：单片鳞片、翅膜、虫体、触角 */
import { FOREWING_OUTLINE, HINDWING_OUTLINE, CANVAS_SIZE, BODY_X, WORLD_SCALE, WORLD_CY, pointInPolygon, type Pt } from '../wing/domain';

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs?: Float32Array;
  colors?: Float32Array;
  indices: Uint16Array | Uint32Array;
}

/** 由索引累积面法线 → 顶点平滑法线 */
export function computeNormals(pos: Float32Array, idx: ArrayLike<number>): Float32Array {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
    n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
    n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/**
 * 单片鳞片网格（归一化尺寸）：
 *  - 长轴 +Y（根部 y=0 → 尖端 y=1），宽轴 X（总宽约 1），法向 +Z；
 *  - 宽度轮廓呈鳞片形（根窄、中宽、尾圆）；
 *  - z 含纵向拱曲、横向杯曲与 9 条纵向脊纹的正弦起伏（法线烘焙）。
 */
export function buildScaleMesh(lSeg = 8, wSeg = 40, ridges = 9): MeshData {
  const cols = wSeg + 1;
  const rows = lSeg + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  let p = 0, uv = 0;
  for (let iy = 0; iy <= lSeg; iy++) {
    const v = iy / lSeg;
    const hw = 0.5 * (0.10 + 0.90 * Math.pow(Math.sin(Math.PI * Math.pow(v, 0.92)), 0.75));
    for (let ix = 0; ix <= wSeg; ix++) {
      const u = ix / wSeg;
      const x = (u - 0.5) * 2 * hw;
      const y = v;
      const bow = 0.055 * Math.sin(Math.PI * v);
      const cup = 0.045 * (2 * u - 1) * (2 * u - 1) * Math.sin(Math.PI * v);
      const ridge = 0.022 * Math.cos(u * Math.PI * 2 * ridges) * (0.35 + 0.65 * Math.sin(Math.PI * v));
      const z = bow + cup + ridge;
      positions[p++] = x; positions[p++] = y; positions[p++] = z;
      uvs[uv++] = u; uvs[uv++] = v;
    }
  }
  // 绕序保证几何法线朝 +Z（鳞片背面）
  const indices = new Uint16Array(lSeg * wSeg * 6);
  let ii = 0;
  for (let iy = 0; iy < lSeg; iy++) {
    for (let ix = 0; ix < wSeg; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[ii++] = a; indices[ii++] = b; indices[ii++] = d;
      indices[ii++] = a; indices[ii++] = d; indices[ii++] = c;
    }
  }
  const normals = computeNormals(positions, indices);
  return { positions, normals, uvs, indices };
}

/** 翅面在世界坐标下的轻微拱起 z（鳞片根部与翅膜共用） */
export function wingSurfaceZ(wx: number, wy: number): number {
  const dome = 0.10 * Math.exp(-((wx - 0.9) ** 2) / 3.2 - ((wy - 0.05) ** 2) / 2.4);
  const sweep = 0.03 * Math.sin((wx + 1.2) * 1.4) * Math.cos(wy * 1.1);
  return 0.02 + dome + sweep;
}

/** 画布坐标 → 世界坐标（与 domain.canvasToWorld 一致，附带 z） */
export function canvasRootToWorld(x: number, y: number): [number, number, number] {
  const wx = (x - BODY_X) / WORLD_SCALE;
  const wy = (WORLD_CY - y) / WORLD_SCALE;
  return [wx, wy, wingSurfaceZ(wx, wy)];
}

/**
 * 翅膜网格：在轮廓包围盒上铺细网格，保留中心落在多边形内的单元，
 * 每单元两个三角形；z 用 wingSurfaceZ 拱起。稳健支持任意简单多边形。
 */
export function buildMembraneMesh(outline: Pt[], cell = 22): MeshData {
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const pushVertex = (cx: number, cy: number): number => {
    const [wx, wy] = [(cx - BODY_X) / WORLD_SCALE, (WORLD_CY - cy) / WORLD_SCALE];
    const z = wingSurfaceZ(wx, wy) - 0.012;
    pos.push(wx, wy, z);
    // 深褐黑翅膜（sRGB 近似值，Lit 着色器直接使用）
    const shade = 0.05 + 0.02 * Math.sin(cx * 0.05) * Math.cos(cy * 0.04);
    col.push(shade * 1.15, shade * 0.82, shade * 0.6);
    return pos.length / 3 - 1;
  };
  for (let y = minY; y < maxY; y += cell) {
    for (let x = minX; x < maxX; x += cell) {
      const cx = x + cell / 2, cy = y + cell / 2;
      if (!pointInPolygon(cx, cy, outline)) continue;
      // 四角至少三个在内部则保留（边界平滑由后续鳞片覆盖）
      const v00 = pushVertex(x, y);
      const v10 = pushVertex(x + cell, y);
      const v01 = pushVertex(x, y + cell);
      const v11 = pushVertex(x + cell, y + cell);
      idx.push(v00, v01, v10, v10, v01, v11);
    }
  }
  const positions = new Float32Array(pos);
  const colors = new Float32Array(col);
  const indices = new Uint32Array(idx);
  const normals = computeNormals(positions, indices);
  return { positions, normals, colors, indices };
}

function ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: [number, number, number], segU = 18, segV = 14, stripe = false): { pos: number[]; col: number[]; idx: number[] } {  const pos: number[] = []; const col: number[] = []; const idx: number[] = [];
  for (let iv = 0; iv <= segV; iv++) {
    const phi = (iv / segV) * Math.PI;
    for (let iu = 0; iu <= segU; iu++) {
      const theta = (iu / segU) * Math.PI * 2;
      const sx = Math.sin(phi) * Math.cos(theta);
      const sy = Math.cos(phi);
      const sz = Math.sin(phi) * Math.sin(theta);
      pos.push(cx + rx * sx, cy + ry * sy, cz + rz * sz);
      let c = color;
      if (stripe) {
        const band = 0.75 + 0.25 * Math.sin(cy * 40 + ry * sy * 12);
        c = [color[0] * band, color[1] * band, color[2] * band];
      }
      col.push(c[0], c[1], c[2]);
    }
  }
  const cols = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * cols + iu, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return { pos, col, idx };
}

/** 合并的虫体网格（胸/腹/头/触角端球），位于体轴 x=0；颜色按 sRGB  authored，Lit 着色器内转线性 */
export function buildBodyMesh(): MeshData {
  const parts = [
    ellipsoid(0, 0.16, 0.06, 0.135, 0.40, 0.13, [0.17, 0.11, 0.062]),
    ellipsoid(0, -0.60, 0.04, 0.088, 0.60, 0.092, [0.11, 0.07, 0.04], 16, 16, true),
    ellipsoid(0, 0.62, 0.07, 0.105, 0.105, 0.10, [0.13, 0.08, 0.045]),
    // 触角端球
    ellipsoid(0.30, 1.42, 0.10, 0.032, 0.055, 0.032, [0.10, 0.06, 0.03], 10, 8),
    ellipsoid(-0.30, 1.42, 0.10, 0.032, 0.055, 0.032, [0.10, 0.06, 0.03], 10, 8),
  ];
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  let offset = 0;
  for (const part of parts) {
    pos.push(...part.pos);
    col.push(...part.col);
    for (const i of part.idx) idx.push(i + offset);
    offset += part.pos.length / 3;
  }
  const positions = new Float32Array(pos);
  const colors = new Float32Array(col);
  const indices = new Uint32Array(idx);
  const normals = computeNormals(positions, indices);
  return { positions, normals, colors, indices };
}

/** 两条对称触角折线（线段对），世界坐标 */
export function buildAntennaLines(): Float32Array {
  const segs: number[] = [];
  const curve = (side: number) => {
    const pts: [number, number, number][] = [];
    const p0: [number, number, number] = [side * 0.06, 0.74, 0.08];
    const p1: [number, number, number] = [side * 0.16, 1.08, 0.12];
    const p2: [number, number, number] = [side * 0.30, 1.40, 0.10];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
      pts.push([
        a * p0[0] + b * p1[0] + c * p2[0],
        a * p0[1] + b * p1[1] + c * p2[1],
        a * p0[2] + b * p1[2] + c * p2[2],
      ]);
    }
    for (let i = 0; i < pts.length - 1; i++) segs.push(...pts[i], ...pts[i + 1]);
  };
  curve(1); curve(-1);
  return new Float32Array(segs);
}

export { CANVAS_SIZE };
