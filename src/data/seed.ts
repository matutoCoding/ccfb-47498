/**
 * seed.ts — 12 个内置测试标本 + 首次启动 IndexedDB 播种
 *
 * 覆盖蓝/紫/青/绿/金等结构色峰位（间距 67–140nm → Bragg 峰 ~415–561nm），
 * 包含纯结构色闪蝶、色素主导的猫头鹰环蝶、金绿的金斑喙凤蝶等混合情形。
 * 每个标本都会用 paint.ts 生成对齐分区的程序翅图并作为 Blob 入库。
 */
import type { Specimen } from '../core/types';
import { DEFAULT_SCALE_PARAMS, type ScaleParams } from '../core/optics';
import { buildDefaultRegions, DEFAULT_REGION_STYLE, type RegionStyle } from '../wing/domain';
import { renderWingCanvas, canvasToJpegBlob } from '../wing/paint';
import { db, attachImageUrl } from './db';

export const SEED_VERSION = 3;

interface SeedDef {
  id: string;
  code: string;
  nameCn: string;
  nameLa: string;
  family: string;
  locality: string;
  wingspanMm: number;
  collectedYear: number;
  collector: string;
  description: string;
  tags: string[];
  scale: ScaleParams;
  eyespotRadius?: number;
  style?: RegionStyle;
}

/** 12 种测试标本（数据为教学/演示用编录，产地与形态参数参考真实物种） */
export const SEED_DEFS: SeedDef[] = [
  {
    id: 'seed-01-menelaus', code: 'SCM-001', nameCn: '大蓝闪蝶', nameLa: 'Morpho menelaus',
    family: '蛱蝶科 闪蝶亚科', locality: '巴西 · 亚马孙州 · 马瑙斯', wingspanMm: 158,
    collectedYear: 1998, collector: '昆虫馆采集队',
    description: '大闪蝶模式种之一。翅面鳞片刻有 8–10 层几丁质脊纹薄片，正入射反射峰约 465nm 呈饱和钴蓝；转动时峰位向短波移动，经紫而进入紫外，视觉上由蓝变紫、最终近黑。',
    tags: ['闪蝶', '经典蓝', '多层膜', '馆内明星'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 9, spacing: 92, chitinNm: 90, nChitin: 1.56 },
  },
  {
    id: 'seed-02-cypris', code: 'SCM-002', nameCn: '塞浦路斯闪蝶', nameLa: 'Morpho cypris',
    family: '蛱蝶科 闪蝶亚科', locality: '哥伦比亚 · 乔科省 · 基布多', wingspanMm: 128,
    collectedYear: 2003, collector: 'C. Rojas',
    description: '翅色偏紫罗兰，脊纹层间距较小（约 75nm），Bragg 峰约 431nm；斜射时迅速移向 400nm 以下，紫色调格外明显。',
    tags: ['闪蝶', '紫罗兰', '小间距'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 10, spacing: 75, chitinNm: 90, nChitin: 1.57 },
    style: { ...DEFAULT_REGION_STYLE, 'z-fore-disk': { pigment: '#120a18', mix: 0.1 }, 'z-hind-disk': { pigment: '#120a18', mix: 0.12 } },
  },
  {
    id: 'seed-03-helena', code: 'SCM-003', nameCn: '光明女神闪蝶', nameLa: 'Morpho helena',
    family: '蛱蝶科 闪蝶亚科', locality: '秘鲁 · 马德雷德迪奥斯大区', wingspanMm: 118,
    collectedYear: 2007, collector: 'M. Quispe',
    description: '又称海伦娜闪蝶，色泽为明亮的蔚蓝到青蓝，层间距约 100nm，峰位约 481nm；翅缘黑带与蓝色中域形成强对比。',
    tags: ['闪蝶', '蔚蓝', '高反射'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 8, spacing: 100, chitinNm: 90, nChitin: 1.56 },
  },
  {
    id: 'seed-04-rhetenor', code: 'SCM-004', nameCn: '尖翅蓝闪蝶', nameLa: 'Morpho rhetenor',
    family: '蛱蝶科 闪蝶亚科', locality: '法属圭亚那 · 卡宴', wingspanMm: 142,
    collectedYear: 1995, collector: '馆际交换',
    description: '前翅顶角尖出，脊纹层数多达 12 层，反射带窄而峰值接近 1，金属感最强；峰位约 455nm 的深金属蓝，是“像塑料”评价的反面教材——真实颜色随视角剧烈变化。',
    tags: ['闪蝶', '金属蓝', '多层', '窄峰'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 12, spacing: 87, chitinNm: 92, nChitin: 1.58 },
  },
  {
    id: 'seed-05-deidamia', code: 'SCM-005', nameCn: '梦幻闪蝶', nameLa: 'Morpho deidamia',
    family: '蛱蝶科 闪蝶亚科', locality: '玻利维亚 · 贝尼省 · 鲁雷纳瓦克', wingspanMm: 108,
    collectedYear: 2010, collector: 'A. Fernández',
    description: '体型较小，翅色蓝中透紫，层间距约 67nm，峰位约 415nm，已接近紫端；小角度下即呈现紫红变幻。',
    tags: ['闪蝶', '蓝紫', '短波长'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 7, spacing: 67, chitinNm: 88, nChitin: 1.56 },
    style: { ...DEFAULT_REGION_STYLE, 'z-fore-disk': { pigment: '#160a1c', mix: 0.12 } },
  },
  {
    id: 'seed-06-godarti', code: 'SCM-006', nameCn: '晶闪蝶', nameLa: 'Morpho godarti',
    family: '蛱蝶科 闪蝶亚科', locality: '厄瓜多尔 · 纳波省 · 特纳', wingspanMm: 124,
    collectedYear: 2001, collector: 'L. Vargas',
    description: '少见的蓝绿色闪蝶，层间距约 122nm，峰位约 525nm 落在青绿光波段；转动时由青蓝向绿、再向蓝回移，展示干涉峰在可见光内的完整游走。',
    tags: ['闪蝶', '蓝绿', '长间距'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 8, spacing: 122, chitinNm: 90, nChitin: 1.56 },
  },
  {
    id: 'seed-07-aurora', code: 'SCM-007', nameCn: '黎明闪蝶', nameLa: 'Morpho aurora',
    family: '蛱蝶科 闪蝶亚科', locality: '秘鲁 · 库斯科大区 · 马丘比丘附近', wingspanMm: 102,
    collectedYear: 2012, collector: '学生实习队',
    description: '淡蓝色个体，层数较少（6 层）故反射带较宽、光泽柔和；峰位约 495nm。适合观察“层数 → 峰宽/峰高”的关系。',
    tags: ['闪蝶', '淡蓝', '少层宽峰'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 6, spacing: 107, chitinNm: 90, nChitin: 1.55 },
  },
  {
    id: 'seed-08-eurilochus', code: 'SCM-008', nameCn: '猫头鹰环蝶', nameLa: 'Caligo eurilochus',
    family: '蛱蝶科 猫头鹰蝶亚科', locality: '哥斯达黎加 · 埃雷迪亚省 · 布拉瓦里奥卡里略', wingspanMm: 152,
    collectedYear: 1999, collector: '馆方采集队',
    description: '后翅有巨型猫头鹰眼斑，翅面以棕褐色素色鳞片为主（色素混合度高），仅在侧光下露出底层结构紫蓝。是“结构色与色素色混合”的典型标本。',
    tags: ['环蝶', '眼斑', '色素主导', '混合'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 6, spacing: 80, chitinNm: 90, nChitin: 1.56 },
    eyespotRadius: 68,
    style: {
      'z-fore-base': { pigment: '#5d3f24', mix: 0.9 },
      'z-fore-disk': { pigment: '#7a5230', mix: 0.72 },
      'z-fore-margin': { pigment: '#2e1d10', mix: 0.96 },
      'z-hind-disk': { pigment: '#6e4a2a', mix: 0.78 },
      'z-hind-margin': { pigment: '#2a1a0e', mix: 0.97 },
      'z-eyespot': { pigment: '#3a2412', mix: 0.95 },
    },
  },
  {
    id: 'seed-09-priamus', code: 'SCM-009', nameCn: '绿鸟翼凤蝶', nameLa: 'Ornithoptera priamus',
    family: '凤蝶科 鸟凤蝶属', locality: '巴布亚新几内亚 · 北部省 · 波蓬德塔', wingspanMm: 168,
    collectedYear: 1996, collector: 'J. McConnell',
    description: '雄蝶后翅与前翅中域为金属绿结构色，峰位约 531nm（层间距约 125nm），并与黄绿素色鳞片混合；黑色翅脉与外缘将绿色衬得更加浓烈。',
    tags: ['凤蝶', '金属绿', '结构+色素'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 9, spacing: 125, chitinNm: 92, nChitin: 1.57 },
    style: {
      'z-fore-base': { pigment: '#0c0f08', mix: 0.85 },
      'z-fore-disk': { pigment: '#8a9a2c', mix: 0.32 },
      'z-fore-margin': { pigment: '#05070a', mix: 0.98 },
      'z-hind-disk': { pigment: '#9aa832', mix: 0.28 },
      'z-hind-margin': { pigment: '#05070a', mix: 0.98 },
      'z-eyespot': { pigment: '#1a1408', mix: 0.9 },
    },
  },
  {
    id: 'seed-10-ulysses', code: 'SCM-010', nameCn: '天堂凤蝶', nameLa: 'Papilio ulysses',
    family: '凤蝶科 凤蝶属', locality: '澳大利亚 · 昆士兰州 · 凯恩斯', wingspanMm: 122,
    collectedYear: 2005, collector: '澳方交换',
    description: '又名英雄翠凤蝶，耀眼的电光蓝，峰位约 479nm、10 层膜使反射峰窄而亮；翅形具尾突，导览中常作为“蓝色时刻”的代表。',
    tags: ['凤蝶', '电光蓝', '窄峰'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 10, spacing: 99, chitinNm: 90, nChitin: 1.56 },
  },
  {
    id: 'seed-11-diores', code: 'SCM-011', nameCn: '紫斑环蝶', nameLa: 'Thaumantis diores',
    family: '蛱蝶科 环蝶亚科', locality: '中国 · 云南 · 西双版纳勐腊', wingspanMm: 96,
    collectedYear: 2014, collector: '本馆云南考察队',
    description: '翅面深褐近黑，中域有大块紫蓝色结构色斑，峰位约 421nm；在密林散射光下呈幽紫，侧转时蓝色一闪即逝——与大闪蝶的“变角度”机制相同而底色更暗。',
    tags: ['国产', '紫蓝斑', '暗底'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 9, spacing: 70, chitinNm: 90, nChitin: 1.56 },
    style: {
      'z-fore-base': { pigment: '#1a120c', mix: 0.92 },
      'z-fore-disk': { pigment: '#100a18', mix: 0.30 },
      'z-fore-margin': { pigment: '#0d0906', mix: 0.98 },
      'z-hind-disk': { pigment: '#120a1c', mix: 0.34 },
      'z-hind-margin': { pigment: '#0d0906', mix: 0.98 },
      'z-eyespot': { pigment: '#241608', mix: 0.92 },
    },
  },
  {
    id: 'seed-12-aureus', code: 'SCM-012', nameCn: '金斑喙凤蝶', nameLa: 'Teinopalpus aureus',
    family: '凤蝶科 喙凤蝶属', locality: '中国 · 广西 · 大瑶山国家级自然保护区', wingspanMm: 106,
    collectedYear: 2008, collector: '本馆广西考察队',
    description: '中国特有珍稀凤蝶（国家一级保护野生动物，本数据为馆藏标本编录与科普演示）。翅面金绿色结构反光（峰位约 561nm）与金黄色素斑交织，层间距约 140nm，是长波端结构色的代表。',
    tags: ['国产珍稀', '金绿', '长波', '保护'],
    scale: { ...DEFAULT_SCALE_PARAMS, layers: 11, spacing: 140, chitinNm: 92, nChitin: 1.58 },
    style: {
      'z-fore-base': { pigment: '#2a1e08', mix: 0.7 },
      'z-fore-disk': { pigment: '#c9a227', mix: 0.38 },
      'z-fore-margin': { pigment: '#0a0805', mix: 0.97 },
      'z-hind-disk': { pigment: '#d4af37', mix: 0.34 },
      'z-hind-margin': { pigment: '#0a0805', mix: 0.97 },
      'z-eyespot': { pigment: '#3a2a08', mix: 0.9 },
    },
  },
];

const EPOCH = Date.UTC(2024, 0, 1);

/** 构造 12 个标本对象（不含翅图 Blob，翅图在播种时生成） */
export function buildSeedSpecimens(): Specimen[] {
  return SEED_DEFS.map((d, i) => {
    const now = EPOCH + i * 86400000;
    const spec: Specimen = {
      id: d.id,
      code: d.code,
      nameCn: d.nameCn,
      nameLa: d.nameLa,
      family: d.family,
      locality: d.locality,
      wingspanMm: d.wingspanMm,
      collectedYear: d.collectedYear,
      collector: d.collector,
      description: d.description,
      tags: d.tags,
      seed: true,
      scale: d.scale,
      regions: buildDefaultRegions({ id: d.id, eyespotRadius: d.eyespotRadius, style: d.style ?? DEFAULT_REGION_STYLE }),
      wingImage: null,
      createdAt: now,
      updatedAt: now,
    };
    return spec;
  });
}

/** 首次启动（或版本升级）时播种：生成程序翅图并写入 IndexedDB */
export async function ensureSeedData(onProgress?: (done: number, total: number, name: string) => void): Promise<Specimen[]> {
  const version = await db.getMeta<number>('seedVersion');
  let existing = await db.getAllSpecimens();

  if (version === SEED_VERSION && existing.length >= SEED_DEFS.length) {
    return existing.map(attachImageUrl);
  }

  // 版本不符或库为空：写入/刷新内置标本（保留用户自建标本）
  const seeds = buildSeedSpecimens();
  for (let i = 0; i < seeds.length; i++) {
    const spec = seeds[i];
    try {
      const canvas = renderWingCanvas(spec, 1000);
      const blob = await canvasToJpegBlob(canvas, 0.92);
      spec.wingImage = { blob, mime: 'image/jpeg', width: 1000, height: 1000 };
    } catch (err) {
      console.warn('[seed] 翅图生成失败', spec.id, err);
      spec.wingImage = null;
    }
    await db.putSpecimen(spec);
    onProgress?.(i + 1, seeds.length, spec.nameCn);
  }
  await db.setMeta('seedVersion', SEED_VERSION);
  existing = await db.getAllSpecimens();
  return existing.map(attachImageUrl);
}

/** 重置为出厂演示数据（清空库后重新播种） */
export async function resetSeedData(onProgress?: (done: number, total: number, name: string) => void): Promise<Specimen[]> {
  await db.clearAll();
  return ensureSeedData(onProgress);
}

/** 为新建标本构造默认档案 */
export function createBlankSpecimen(input: {
  nameCn: string; nameLa: string; locality: string; wingspanMm: number;
  family?: string; collectedYear?: number; collector?: string; description?: string;
  code?: string;
}): Specimen {
  const id = `user-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  const now = Date.now();
  const scale: ScaleParams = { ...DEFAULT_SCALE_PARAMS };
  const spec: Specimen = {
    id,
    code: input.code ?? `SCM-U${now.toString(36).toUpperCase()}`,
    nameCn: input.nameCn.trim(),
    nameLa: input.nameLa.trim() || '—',
    family: input.family?.trim() || '未分科',
    locality: input.locality.trim(),
    wingspanMm: Number(input.wingspanMm) || 0,
    collectedYear: input.collectedYear ?? new Date().getFullYear(),
    collector: input.collector?.trim() || '馆内录入',
    description: input.description?.trim() || '新建标本，待补充形态与生态描述。',
    tags: ['用户录入'],
    scale,
    regions: buildDefaultRegions({ id }),
    wingImage: null,
    createdAt: now,
    updatedAt: now,
  };
  return spec;
}
