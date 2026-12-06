/**
 * 测试标本数据（12 种）—— 结构参数按目标峰值波长反算，
 * 正入射 TMM 数值峰与布拉格公式 λ=2d·n_eff 对齐（见 test/optics.test.ts 校验）。
 * 10 种结构色标本 + 2 种纯色素对照标本。
 */
import type { Pigment, ScaleStructure, Specimen, WingRegion } from '../types.ts';
import { uid } from './util.ts';

const CHITIN = 1.56;
const AIR = 1.0;

export interface StructureSeed {
  ridgeLayers: number;
  ridgeCountPerMm: number;
  targetPeakNm: number;
  /** 高折射率层占层间距比例 */
  highFraction: number;
  scaleLengthUm: number;
  scaleWidthUm: number;
}

/** 按目标峰值波长反算层间距 d：λ = 2d·n_eff → d = λ/(2 n_eff)。 */
export function makeStructure(seed: StructureSeed): ScaleStructure {
  const f = seed.highFraction;
  // n_eff² = f·nH² + (1−f)·nL²
  const nEffSq = f * CHITIN * CHITIN + (1 - f) * AIR * AIR;
  const nEff = Math.sqrt(nEffSq);
  const spacing = seed.targetPeakNm / (2 * nEff);
  return {
    ridgeLayers: seed.ridgeLayers,
    ridgeCountPerMm: seed.ridgeCountPerMm,
    spacingNm: Math.round(spacing * 10) / 10,
    highLayerNm: Math.round(spacing * f * 10) / 10,
    lowLayerNm: Math.round(spacing * (1 - f) * 10) / 10,
    highIndex: CHITIN,
    lowIndex: AIR,
    scaleLengthUm: seed.scaleLengthUm,
    scaleWidthUm: seed.scaleWidthUm,
  };
}

const MELANIN: Pigment = {
  name: '黑色素',
  albedo: [0.022, 0.02, 0.028],
};

const BROWN: Pigment = {
  name: '眼黄素',
  albedo: [0.42, 0.17, 0.045],
};

const YELLOW: Pigment = {
  name: '蝶呤黄',
  albedo: [0.62, 0.52, 0.08],
};

const DEEP: Pigment = {
  name: '深褐素',
  albedo: [0.06, 0.035, 0.025],
};

// 归一化翅面坐标（y 向上）的常用分区多边形
const MAIN_PANEL = [
  { x: 0.1, y: 0.22 },
  { x: 0.9, y: 0.22 },
  { x: 0.94, y: 0.62 },
  { x: 0.72, y: 0.94 },
  { x: 0.3, y: 0.96 },
  { x: 0.08, y: 0.66 },
];
const OUTER_BAND = [
  { x: 0.06, y: 0.02 },
  { x: 0.94, y: 0.02 },
  { x: 0.92, y: 0.24 },
  { x: 0.1, y: 0.24 },
];
const APICAL_PATCH = [
  { x: 0.66, y: 0.7 },
  { x: 0.93, y: 0.62 },
  { x: 0.72, y: 0.94 },
  { x: 0.58, y: 0.86 },
];

let regionSeq = 0;
function region(
  name: string,
  polygon: { x: number; y: number }[],
  structure: ScaleStructure | null,
  pigment: Pigment,
  mix: number,
): WingRegion {
  regionSeq += 1;
  const t = Date.now();
  return {
    id: `seed_region_${regionSeq}`,
    name,
    polygon,
    structural: structure !== null,
    structure: structure ?? makeStructure({ ridgeLayers: 6, ridgeCountPerMm: 1700, targetPeakNm: 440, highFraction: 0.45, scaleLengthUm: 180, scaleWidthUm: 80 }),
    pigment,
    mix,
    createdAt: t,
    updatedAt: t,
  };
}

interface SpecSeed {
  id: string;
  nameCn: string;
  nameLatin: string;
  family: string;
  locality: string;
  collectedAt: string;
  wingspanMm: number;
  notes: string;
  regions: WingRegion[];
}

function buildSpecimen(s: SpecSeed): Specimen {
  const t = Date.now();
  return {
    id: s.id,
    nameCn: s.nameCn,
    nameLatin: s.nameLatin,
    family: s.family,
    locality: s.locality,
    collectedAt: s.collectedAt,
    wingspanMm: s.wingspanMm,
    recorder: '馆藏品数字化组',
    notes: s.notes,
    regions: s.regions,
    createdAt: t,
    updatedAt: t,
  };
}

export function buildSeedSpecimens(): Specimen[] {
  regionSeq = 0;
  const defs: SpecSeed[] = [
    {
      id: 'seed_morpho_didius',
      nameCn: '大蓝闪蝶',
      nameLatin: 'Morpho didius',
      family: '蛱蝶科 Nymphalidae',
      locality: '秘鲁 · 马努国家公园',
      collectedAt: '2021-08-14',
      wingspanMm: 150,
      notes: '镇馆标本。脊纹“圣诞树”状多层膜，转动时蓝→紫→黑，本系统核心演示物种。',
      regions: [
        region('翅面主蓝区', MAIN_PANEL, makeStructure({ ridgeLayers: 8, ridgeCountPerMm: 1800, targetPeakNm: 440, highFraction: 0.45, scaleLengthUm: 200, scaleWidthUm: 90 }), MELANIN, 0.92),
        region('外缘黑带', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_morpho_rhetenor',
      nameCn: '尖翅蓝闪蝶',
      nameLatin: 'Morpho rhetenor',
      family: '蛱蝶科 Nymphalidae',
      locality: '圭亚那 · 卡奈马',
      collectedAt: '2019-03-02',
      wingspanMm: 140,
      notes: '脊纹层数最多、反射率最高的闪蝶之一，镜面般钴蓝色。',
      regions: [
        region('亮蓝主区', MAIN_PANEL, makeStructure({ ridgeLayers: 10, ridgeCountPerMm: 2100, targetPeakNm: 425, highFraction: 0.42, scaleLengthUm: 170, scaleWidthUm: 75 }), MELANIN, 0.95),
        region('外缘黑带', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_morpho_helena',
      nameCn: '光明女神闪蝶',
      nameLatin: 'Morpho helena',
      family: '蛱蝶科 Nymphalidae',
      locality: '秘鲁 · 瓦努科',
      collectedAt: '2020-11-20',
      wingspanMm: 110,
      notes: '钻石般蓝紫光，层间距偏小，峰值落在蓝紫边界。',
      regions: [
        region('蓝紫主区', MAIN_PANEL, makeStructure({ ridgeLayers: 8, ridgeCountPerMm: 1950, targetPeakNm: 405, highFraction: 0.45, scaleLengthUm: 160, scaleWidthUm: 70 }), MELANIN, 0.93),
        region('外缘黑带', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_morpho_cypris',
      nameCn: '塞浦路斯闪蝶',
      nameLatin: 'Morpho cypris',
      family: '蛱蝶科 Nymphalidae',
      locality: '哥伦比亚 · 乔科省',
      collectedAt: '2018-06-11',
      wingspanMm: 125,
      notes: '亮天蓝金属光泽，白斑与蓝区相间（本档案以蓝区为主）。',
      regions: [
        region('天蓝主区', MAIN_PANEL, makeStructure({ ridgeLayers: 7, ridgeCountPerMm: 1750, targetPeakNm: 455, highFraction: 0.47, scaleLengthUm: 175, scaleWidthUm: 80 }), MELANIN, 0.92),
        region('外缘黑带', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_morpho_menelaus',
      nameCn: '蓝摩尔福蝶',
      nameLatin: 'Morpho menelaus',
      family: '蛱蝶科 Nymphalidae',
      locality: '巴西 · 亚马逊州',
      collectedAt: '2022-01-09',
      wingspanMm: 138,
      notes: '最常见的展览闪蝶，正入射标准蓝 430nm。',
      regions: [
        region('标准蓝主区', MAIN_PANEL, makeStructure({ ridgeLayers: 8, ridgeCountPerMm: 1850, targetPeakNm: 430, highFraction: 0.45, scaleLengthUm: 190, scaleWidthUm: 85 }), MELANIN, 0.92),
        region('外缘黑带', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_morpho_hecuba',
      nameCn: '太阳闪蝶',
      nameLatin: 'Morpho hecuba',
      family: '蛱蝶科 Nymphalidae',
      locality: '厄瓜多尔 · 纳波河',
      collectedAt: '2017-09-25',
      wingspanMm: 170,
      notes: '结构色与橙色素大面积混合的典型案例，用于演示结构/色素混合显示。',
      regions: [
        region('橙色素主区', MAIN_PANEL, makeStructure({ ridgeLayers: 6, ridgeCountPerMm: 1500, targetPeakNm: 470, highFraction: 0.46, scaleLengthUm: 210, scaleWidthUm: 95 }), BROWN, 0.35),
        region('外缘深褐带', OUTER_BAND, null, DEEP, 0),
      ],
    },
    {
      id: 'seed_papilio_palinurus',
      nameCn: '绿带翠凤蝶',
      nameLatin: 'Papilio palinurus',
      family: '凤蝶科 Papilionidae',
      locality: '马来西亚 · 大汉山',
      collectedAt: '2020-05-18',
      wingspanMm: 120,
      notes: '碗状鳞片内多层膜，空间混合出绿色；模型以等效平面多层膜近似。',
      regions: [
        region('翠绿宽带', MAIN_PANEL, makeStructure({ ridgeLayers: 7, ridgeCountPerMm: 1600, targetPeakNm: 520, highFraction: 0.5, scaleLengthUm: 150, scaleWidthUm: 70 }), DEEP, 0.85),
        region('外缘黑带', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_ornithoptera_croesus',
      nameCn: '红颈鸟翼凤蝶',
      nameLatin: 'Ornithoptera croesus',
      family: '凤蝶科 Papilionidae',
      locality: '印度尼西亚 · 北马鲁古',
      collectedAt: '2016-12-03',
      wingspanMm: 165,
      notes: '雄蝶金绿色结构鳞，受保护物种，馆藏为旧登记标本。',
      regions: [
        region('金绿主区', MAIN_PANEL, makeStructure({ ridgeLayers: 9, ridgeCountPerMm: 1700, targetPeakNm: 545, highFraction: 0.52, scaleLengthUm: 185, scaleWidthUm: 85 }), DEEP, 0.88),
        region('前缘金斑', APICAL_PATCH, makeStructure({ ridgeLayers: 8, ridgeCountPerMm: 1650, targetPeakNm: 575, highFraction: 0.52, scaleLengthUm: 180, scaleWidthUm: 80 }), YELLOW, 0.6),
        region('外缘黑带', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_apatura_iris',
      nameCn: '紫闪蛱蝶',
      nameLatin: 'Apatura iris',
      family: '蛱蝶科 Nymphalidae',
      locality: '中国 · 吉林长白山',
      collectedAt: '2023-07-02',
      wingspanMm: 78,
      notes: '雄蝶紫虹光仅在掠射角显现，正入射近黑——演示角度依赖的好材料。',
      regions: [
        region('紫虹主区', MAIN_PANEL, makeStructure({ ridgeLayers: 6, ridgeCountPerMm: 1450, targetPeakNm: 395, highFraction: 0.44, scaleLengthUm: 120, scaleWidthUm: 55 }), DEEP, 0.8),
        region('外缘暗带', OUTER_BAND, null, DEEP, 0),
      ],
    },
    {
      id: 'seed_chrysochroa_fulgidissima',
      nameCn: '彩虹吉丁虫',
      nameLatin: 'Chrysochroa fulgidissima',
      family: '吉丁虫科 Buprestidae',
      locality: '日本 · 奈良',
      collectedAt: '2019-06-30',
      wingspanMm: 40,
      notes: '甲虫鞘翅多层膜（非鳞片），纵向绿、横向红的虹彩代表，同馆昆虫纲对照藏品。',
      regions: [
        region('鞘翅绿区', MAIN_PANEL, makeStructure({ ridgeLayers: 8, ridgeCountPerMm: 1300, targetPeakNm: 560, highFraction: 0.55, scaleLengthUm: 90, scaleWidthUm: 40 }), DEEP, 0.9),
        region('鞘翅红纵纹', OUTER_BAND, makeStructure({ ridgeLayers: 8, ridgeCountPerMm: 1300, targetPeakNm: 640, highFraction: 0.55, scaleLengthUm: 90, scaleWidthUm: 40 }), DEEP, 0.85),
      ],
    },
    {
      id: 'seed_troides_aeacus',
      nameCn: '金裳凤蝶',
      nameLatin: 'Troides aeacus',
      family: '凤蝶科 Papilionidae',
      locality: '中国 · 海南尖峰岭',
      collectedAt: '2022-04-16',
      wingspanMm: 145,
      notes: '纯色素对照：金黄后翅来自蝶呤色素，任何角度颜色不变，与结构色形成对比。',
      regions: [
        region('金黄后翅', MAIN_PANEL, null, YELLOW, 0),
        region('黑色前缘', OUTER_BAND, null, MELANIN, 0),
      ],
    },
    {
      id: 'seed_argynnis_paphia',
      nameCn: '银豹蛱蝶',
      nameLatin: 'Argynnis paphia',
      family: '蛱蝶科 Nymphalidae',
      locality: '中国 · 浙江天目山',
      collectedAt: '2023-08-21',
      wingspanMm: 72,
      notes: '纯色素对照：橙褐斑纹为眼黄素沉积，无多层膜结构，导览中用于解释“为什么它不闪”。',
      regions: [
        region('橙褐主区', MAIN_PANEL, null, BROWN, 0),
        region('深褐外缘', OUTER_BAND, null, DEEP, 0),
      ],
    },
  ];
  return defs.map(buildSpecimen);
}

/** 新建分区时的默认结构（440nm 蓝）。 */
export function defaultStructure(): ScaleStructure {
  return makeStructure({ ridgeLayers: 7, ridgeCountPerMm: 1800, targetPeakNm: 440, highFraction: 0.45, scaleLengthUm: 180, scaleWidthUm: 80 });
}

export function defaultPigment(): Pigment {
  return structuredClone(MELANIN);
}

/** 标本页新建空白标本。 */
export function emptySpecimen(): Specimen {
  const t = Date.now();
  return {
    id: uid('sp'),
    nameCn: '',
    nameLatin: '',
    family: '',
    locality: '',
    collectedAt: new Date().toISOString().slice(0, 10),
    wingspanMm: 0,
    recorder: '',
    notes: '',
    regions: [],
    createdAt: t,
    updatedAt: t,
  };
}
