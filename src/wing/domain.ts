/**
 * domain.ts — 翅面几何域（2D 分区坐标 ↔ 3D 世界坐标）与鳞片排布
 *
 * 逻辑画布固定 1000×1000（y 向下），描述蝴蝶**右侧**翅面（前翅+后翅），
 * 体轴位于 BODY_X。3D 场景以 x=0 为体轴，左侧由镜像绘制得到。
 * 翅面分区多边形、导入照片、2D 分区编辑器与 3D 鳞片实例共用同一套坐标。
 */
import type { Specimen, WingRegion } from '../core/types';
import { braggPeakNm, structuralColorHex, type ScaleParams } from '../core/optics';

export const CANVAS_SIZE = 1000;
export const BODY_X = 250;
/** 画布像素 → 世界单位的缩放（1000 画布约对应 3.6 个世界单位的右翅展） */
export const WORLD_SCALE = 280;
export const WORLD_CY = 520;

export type Pt = [number, number];

/** 前翅轮廓（右侧，画布坐标，顺时针） */
export const FOREWING_OUTLINE: Pt[] = [
  [252, 402], [300, 300], [430, 205], [600, 148], [760, 128], [880, 150],
  [932, 205], [928, 280], [890, 360], [830, 430], [740, 486], [600, 505],
  [450, 492], [330, 462], [262, 438],
];

/** 后翅轮廓（右侧） */
export const HINDWING_OUTLINE: Pt[] = [
  [252, 470], [330, 470], [470, 505], [610, 560], [700, 640], [742, 720],
  [720, 800], [640, 862], [530, 892], [420, 880], [330, 830], [272, 740],
  [248, 620], [246, 520],
];

export const WING_PARTS = [
  { key: 'fore', name: '前翅', outline: FOREWING_OUTLINE, root: [268, 420] as Pt },
  { key: 'hind', name: '后翅', outline: HINDWING_OUTLINE, root: [262, 500] as Pt },
];

/** 坐标变换：画布 → 3D 世界（y 翻转） */
export function canvasToWorld(x: number, y: number): [number, number] {
  return [(x - BODY_X) / WORLD_SCALE, (WORLD_CY - y) / WORLD_SCALE];
}

export function worldToCanvas(wx: number, wy: number): [number, number] {
  return [wx * WORLD_SCALE + BODY_X, WORLD_CY - wy * WORLD_SCALE];
}

export function pointInPolygon(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function polygonCentroid(poly: Pt[]): Pt {
  let x = 0, y = 0;
  for (const p of poly) { x += p[0]; y += p[1]; }
  return [x / poly.length, y / poly.length];
}

export function polygonRadius(poly: Pt[], center?: Pt): number {
  const c = center ?? polygonCentroid(poly);
  let r = 0;
  for (const p of poly) r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1]));
  return r;
}

function circlePoints(cx: number, cy: number, r: number, n = 28): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

/**
 * 默认六分区模板（与程序生成翅图、3D 排布严格对齐）。
 * 顺序即默认层级；眼斑用高 priority 覆盖外缘带。
 */
export function zonePolygons(eyespotRadius = 34): Record<string, { name: string; kind: WingRegion['kind']; points: Pt[]; priority: number }> {
  return {
    'z-fore-base': {
      name: '前翅基部', kind: 'mixed', priority: 2,
      points: [[252, 402], [300, 300], [430, 250], [470, 330], [420, 430], [330, 462], [262, 438]],
    },
    'z-fore-disk': {
      name: '前翅中域', kind: 'structural', priority: 1,
      points: [[330, 330], [560, 230], [760, 210], [820, 300], [760, 420], [560, 455], [380, 430]],
    },
    'z-fore-margin': {
      name: '前翅外缘带', kind: 'pigment', priority: 5,
      points: [[760, 150], [880, 150], [932, 205], [928, 280], [890, 360], [830, 430], [740, 486], [640, 498], [700, 440], [790, 380], [845, 300], [850, 235], [800, 190]],
    },
    'z-hind-disk': {
      name: '后翅中域', kind: 'structural', priority: 1,
      points: [[330, 520], [470, 520], [610, 575], [680, 650], [660, 740], [560, 800], [450, 790], [360, 720], [300, 620]],
    },
    'z-hind-margin': {
      name: '后翅外缘带', kind: 'pigment', priority: 5,
      points: [[610, 560], [700, 640], [742, 720], [720, 800], [640, 862], [530, 892], [420, 880], [360, 830], [420, 800], [520, 830], [610, 800], [660, 740], [680, 650]],
    },
    'z-eyespot': {
      name: '后翅眼斑', kind: 'eyespot', priority: 10,
      points: circlePoints(636, 752, eyespotRadius),
    },
  };
}

/** 由模板生成某标本的默认分区（带物种特异的色素/混合度） */
export function buildDefaultRegions(spec: Pick<Specimen, 'id'> & { eyespotRadius?: number; style?: RegionStyle }): WingRegion[] {
  const zones = zonePolygons(spec.eyespotRadius ?? 34);
  const style = spec.style ?? DEFAULT_REGION_STYLE;
  const order = ['z-fore-base', 'z-fore-disk', 'z-fore-margin', 'z-hind-disk', 'z-hind-margin', 'z-eyespot'] as const;
  return order.map((id) => {
    const z = zones[id];
    const st = style[id] ?? {};
    return {
      id: `${spec.id}-${id}`,
      name: z.name,
      kind: z.kind,
      points: z.points.map((p) => [...p] as Pt),
      pigment: st.pigment ?? '#14100c',
      pigmentMix: st.mix ?? 0.2,
      priority: z.priority,
      scaleOverride: st.scaleOverride,
      note: st.note,
    };
  });
}

export interface RegionStyle {
  [zoneKey: string]: { pigment?: string; mix?: number; scaleOverride?: Partial<ScaleParams>; note?: string };
}

export const DEFAULT_REGION_STYLE: RegionStyle = {
  'z-fore-base': { pigment: '#171019', mix: 0.78 },
  'z-fore-disk': { pigment: '#0c0a12', mix: 0.14 },
  'z-fore-margin': { pigment: '#070608', mix: 0.97 },
  'z-hind-disk': { pigment: '#0c0a12', mix: 0.16 },
  'z-hind-margin': { pigment: '#070608', mix: 0.96 },
  'z-eyespot': { pigment: '#241608', mix: 0.92 },
};

/** 合并标本默认参数与分区覆盖 */
export function effectiveScale(spec: Specimen, region: WingRegion | undefined): ScaleParams {
  return { ...spec.scale, ...(region?.scaleOverride ?? {}) };
}

/** 命中的分区索引（优先级最高；同级取靠后者） */
export function pickRegionIndex(x: number, y: number, regions: WingRegion[]): number {
  let best = -1;
  let bestPri = -Infinity;
  regions.forEach((r, i) => {
    if (pointInPolygon(x, y, r.points)) {
      const pri = r.priority ?? 0;
      if (pri >= bestPri) { bestPri = pri; best = i; }
    }
  });
  return best;
}

/* ------------------------- 鳞片实例排布 ------------------------- */

export interface ScaleInstance {
  /** 根部锚点（画布坐标） */
  x: number; y: number;
  /** 鳞片长轴方向（画布坐标系弧度，y 向下；指向翅缘） */
  angleCanvas: number;
  lengthPx: number;
  widthPx: number;
  /** 绕宽度轴抬起的倾角（弧度），形成覆瓦层次 */
  tilt: number;
  /** 轻微随机滚转 */
  roll: number;
  regionIndex: number;
  seed: number;
  partIndex: number;
}

/** 确定性伪随机（同一标本每次排布一致，便于对照） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 鳞片在某点的生长方向（画布角）：从翅根放射向翅缘 */
export function flowAngleAt(partIndex: number, x: number, y: number): number {
  const root = WING_PARTS[partIndex].root;
  return Math.atan2(y - root[1], x - root[0]);
}

export interface PlacementOptions {
  /** 密度 0..1：越大越密（网格间距越小） */
  density?: number;
  /** 最多生成多少枚（安全上限） */
  maxInstances?: number;
}

/**
 * 在右侧翅面按错列网格 + 抖动生成覆瓦状鳞片实例。
 * 只生成右侧；3D 场景以镜像绘制左侧。
 */
export function generateScaleInstances(spec: Specimen, opts: PlacementOptions = {}): ScaleInstance[] {
  const density = opts.density ?? 0.85;
  const maxInstances = opts.maxInstances ?? 6000;
  const rnd = mulberry32(hashString(spec.id) ^ 0x9e3779b9);
  const grid = 23 - density * 11; // 23px(稀) → 12px(密)
  const out: ScaleInstance[] = [];

  WING_PARTS.forEach((part, partIndex) => {
    const poly = part.outline;
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    let row = 0;
    for (let y = minY + 6; y <= maxY - 4; y += grid * 0.82) {
      const stagger = (row % 2) * grid * 0.5;
      for (let x = minX + 6 + stagger; x <= maxX - 4; x += grid) {
        const jx = x + (rnd() - 0.5) * grid * 0.35;
        const jy = y + (rnd() - 0.5) * grid * 0.35;
        if (!pointInPolygon(jx, jy, poly)) continue;
        // 边缘少量省略，避免轮廓机械感
        if (rnd() < 0.04) continue;
        const regionIndex = pickRegionIndex(jx, jy, spec.regions);
        const angle = flowAngleAt(partIndex, jx, jy) + (rnd() - 0.5) * 0.16;
        const len = 19 + rnd() * 10;          // 鳞片长 19–29px
        const wid = len * (0.40 + rnd() * 0.13);
        out.push({
          x: jx, y: jy,
          angleCanvas: angle,
          lengthPx: len,
          widthPx: wid,
          tilt: 0.06 + rnd() * 0.20,
          roll: (rnd() - 0.5) * 0.10,
          regionIndex: regionIndex < 0 ? 0 : regionIndex,
          seed: rnd(),
          partIndex,
        });
      }
      row++;
    }
  });

  // 稳定地截断到上限（按种子抽样）
  if (out.length > maxInstances) {
    const stride = out.length / maxInstances;
    const kept: ScaleInstance[] = [];
    for (let i = 0; i < maxInstances; i++) kept.push(out[Math.floor(i * stride)]);
    return kept;
  }
  return out;
}

/** 某分区在正入射下的展示色（CSS hex），供 2D 绘图/色板使用 */
export function regionDisplayHex(spec: Specimen, region: WingRegion, thetaDeg = 0): string {
  const eff = effectiveScale(spec, region);
  const structural = structuralColorHex(eff, (thetaDeg * Math.PI) / 180);
  return blendHex(structural, region.pigment, region.pigmentMix);
}

/** sRGB 空间线性插值混合两个 hex（绘图用，足够视觉一致） */
export function blendHex(a: string, b: string, t: number): string {
  const pa = parseHex(a), pb = parseHex(b);
  const k = Math.min(1, Math.max(0, t));
  const r = Math.round(pa[0] + (pb[0] - pa[0]) * k);
  const g = Math.round(pa[1] + (pb[1] - pa[1]) * k);
  const bl = Math.round(pa[2] + (pb[2] - pa[2]) * k);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(v, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 当前视角下某分区的 Bragg 峰位（nm），供 HUD 读数 */
export function regionPeakAtView(spec: Specimen, region: WingRegion | undefined, thetaDeg: number): number {
  return braggPeakNm(effectiveScale(spec, region), (thetaDeg * Math.PI) / 180);
}
