/** 全局领域类型 */
import type { ScaleParams } from './optics';

/** 分区类型：结构色区 / 色素色区 / 混合区 / 眼斑 */
export type RegionKind = 'structural' | 'pigment' | 'mixed' | 'eyespot';

export interface WingRegion {
  id: string;
  name: string;
  kind: RegionKind;
  /** 多边形顶点，坐标空间为 1000×1000 的翅面逻辑画布（y 向下） */
  points: Array<[number, number]>;
  /** 色素色 sRGB hex（黑色素/棕素/黄素等） */
  pigment: string;
  /** 色素混合权重 0=纯结构色 … 1=纯色素色 */
  pigmentMix: number;
  /** 区域级鳞片参数覆盖；缺省字段回退到标本默认 scale */
  scaleOverride?: Partial<ScaleParams>;
  /** 命中优先级（眼斑等小区域应高于大分区），越大越优先 */
  priority?: number;
  note?: string;
}

export interface WingImageAsset {
  /** 持久化在 IndexedDB 中的照片/程序生成翅图（Blob 可结构化克隆） */
  blob: Blob;
  mime: string;
  width: number;
  height: number;
  /** 运行时对象 URL，不写入数据库 */
  url?: string;
}

export interface Specimen {
  id: string;
  /** 馆藏编号，如 SCM-001 */
  code: string;
  nameCn: string;
  nameLa: string;
  family: string;
  locality: string;
  /** 翅展 mm */
  wingspanMm: number;
  collectedYear: number;
  collector: string;
  description: string;
  tags: string[];
  /** 内置测试标本标记（可一键重置） */
  seed?: boolean;
  /** 该标本默认鳞片结构参数 */
  scale: ScaleParams;
  /** 翅面分区（坐标空间 1000×1000） */
  regions: WingRegion[];
  /** 翅面照片（导入或程序生成） */
  wingImage: WingImageAsset | null;
  createdAt: number;
  updatedAt: number;
}

/** 导览脚本步骤 */
export interface TourStep {
  id: string;
  title: string;
  /** 讲解词（同时用于字幕与语音合成） */
  narration: string;
  durationMs: number;
  /** 相机/场景预设（与 WingScene.CamState 同构） */
  camera: {
    az: number;
    el: number;
    r: number;
    tx?: number;
    ty?: number;
    tz?: number;
  };
  /** 高亮分区索引（-1 不高亮） */
  highlightRegion?: number;
  /** 场景动作 */
  action?: 'none' | 'rotate' | 'zoom-micro' | 'angle-sweep' | 'pullback';
}

export interface DebugApi {
  version: string;
  getSpecimens: () => Promise<Specimen[]>;
  /** 当前 WebGL 场景实时统计（FPS 等） */
  getSceneStats: () => { fps: number; frameMs: number; instances: number; drawCalls: number; quality: string } | null;
  /** 供自动化校验：按间距直接算 Bragg 峰与 TMM 峰 */
  optics: {
    bragg: (spacing: number, layers?: number, thetaDeg?: number) => number;
    tmmPeak: (spacing: number, layers?: number) => number;
    check: () => ReturnType<typeof import('./optics').runFormulaCheck>;
  };
}

declare global {
  interface Window {
    __SCALE_CHROMIA__?: DebugApi;
  }
}
