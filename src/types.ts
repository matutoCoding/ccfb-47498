// 领域模型类型定义 —— 全部可结构化克隆，可直接存入 IndexedDB / 导出 JSON。

/** 单层膜材料。realIndex 为该材料折射率（本系统采用无损实数折射率模型）。 */
export interface LayerMaterial {
  name: string;
  /** 折射率 n，实数；空气=1，甲壳素(chitin)≈1.56 */
  realIndex: number;
}

/** 多层膜中的一层。 */
export interface FilmLayer {
  /** 物理厚度，单位纳米(nm) */
  thicknessNm: number;
  /** 折射率 n */
  refractiveIndex: number;
  /** 材料名称，仅用于展示 */
  material: string;
}

/**
 * 鳞片脊纹多层膜结构参数。
 * ridgeCount: 每毫米脊纹条数（鳞翅目典型值 1000–2500 条/mm）
 * ridgeHeightNm: 脊纹总高
 * spacingNm: 相邻高折射率层中心间距（干涉公式中的 d）
 */
export interface ScaleStructure {
  /** 脊纹层数（高折射率层，即“圣诞树”层数） */
  ridgeLayers: number;
  /** 每毫米脊纹条数 */
  ridgeCountPerMm: number;
  /** 层间距 d，单位 nm —— 决定峰值反射波长 */
  spacingNm: number;
  /** 高折射率层厚度 nm（甲壳素） */
  highLayerNm: number;
  /** 低折射率层厚度 nm（空气） */
  lowLayerNm: number;
  /** 高折射率层材料折射率 */
  highIndex: number;
  /** 低折射率层材料折射率 */
  lowIndex: number;
  /** 鳞片长度 µm，显微视图使用 */
  scaleLengthUm: number;
  /** 鳞片宽度 µm */
  scaleWidthUm: number;
}

/** 色素色参数（吸收型，不随角度变化）。 */
export interface Pigment {
  /** 色素名称，如 蝶呤素、黑色素 */
  name: string;
  /** 基础反照率 RGB，0–1（被白光照射时的颜色） */
  albedo: [number, number, number];
  /**
   * 吸收曲线采样（可选）：波长 nm → 反射率 0–1。
   * 缺省时直接使用 albedo 常量。
   */
  absorption?: { wavelengthNm: number; reflectance: number }[];
}

/** 翅面分区。polygon 为归一化翅面坐标 UV（0–1）。 */
export interface WingRegion {
  id: string;
  name: string;
  /** 归一化多边形顶点，x/y ∈ [0,1]，y 向上 */
  polygon: { x: number; y: number }[];
  /** 结构色开关；关闭后该区域只显示色素色 */
  structural: boolean;
  structure: ScaleStructure;
  pigment: Pigment;
  /** 结构色与色素色混合权重 0–1（1 = 完全结构色） */
  mix: number;
  createdAt: number;
  updatedAt: number;
}

/** 标本档案。 */
export interface Specimen {
  id: string;
  /** 中文名 */
  nameCn: string;
  /** 拉丁学名 */
  nameLatin: string;
  /** 科，如 蛱蝶科 Nymphalidae */
  family: string;
  /** 采集地 */
  locality: string;
  /** 采集日期 ISO 字符串 */
  collectedAt: string;
  /** 翅展 mm */
  wingspanMm: number;
  /** 记录者 */
  recorder: string;
  /** 备注 */
  notes: string;
  /** 翅面照片：Blob 存 IndexedDB，档案 JSON 中以占位字段表示 */
  photo?: PhotoBlob;
  regions: WingRegion[];
  createdAt: number;
  updatedAt: number;
}

/** IndexedDB 中独立存放的照片二进制。 */
export interface PhotoBlob {
  blob: Blob;
  mime: string;
  /** 缩略图 dataURL，列表展示用 */
  thumbDataUrl: string;
  width: number;
  height: number;
}

/** 光源参数。 */
export interface LightSetup {
  /** 光照方向（单位向量，世界坐标） */
  direction: [number, number, number];
  /** 色温 K，用于光谱重建 */
  colorTempK: number;
  /** 光强 0–2 */
  intensity: number;
}

/** 导出档案（不含 Blob，照片转为 dataURL 内嵌）。 */
export interface SpecimenArchive {
  format: 'morpho-lab-archive';
  version: 1;
  exportedAt: string;
  specimen: Specimen;
  photoDataUrl: string | null;
}

/** 应用全局设置。 */
export interface AppSettings {
  light: LightSetup;
  /** 显示模式：结构色 / 色素色 / 混合 */
  displayMode: 'structural' | 'pigment' | 'mixed';
  /** 自动降分辨率以维持 45 FPS */
  adaptiveResolution: boolean;
}

export const DEFAULT_LIGHT: LightSetup = {
  direction: [0.3, 0.6, 0.74],
  colorTempK: 6500,
  intensity: 1.0,
};

export const DEFAULT_SETTINGS: AppSettings = {
  light: DEFAULT_LIGHT,
  displayMode: 'mixed',
  adaptiveResolution: true,
};
