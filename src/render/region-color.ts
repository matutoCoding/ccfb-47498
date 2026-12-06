/**
 * 区域结构色缓存：每个翅面分区缓存一份 TMM 反射率 LUT 与光源相关的颜色 LUT。
 * TMM 计算只在结构参数变化时做；光源变化只重做光谱→RGB（便宜两个量级）。
 */
import { ANGLE_COUNT, reflectanceLUT, stackFromStructure } from '../core/film.ts';
import { buildColorLUT } from '../core/color.ts';
import { linearToByte } from './gl-util.ts';
import type { AppSettings, WingRegion } from '../types.ts';

export interface RegionColorEntry {
  regionId: string;
  /** 90×81 反射率 LUT */
  reflectance: Float32Array;
  /** 90×3 线性 RGB（当前光源） */
  colorLut: Float32Array;
  /** 90×4 RGBA8（当前光源，供纹理上传） */
  colorBytes: Uint8Array;
  structureKey: string;
  lightKey: string;
}

function structureKey(r: WingRegion): string {
  const s = r.structure;
  return [
    s.ridgeLayers,
    s.ridgeCountPerMm,
    s.spacingNm,
    s.highLayerNm,
    s.lowLayerNm,
    s.highIndex,
    s.lowIndex,
  ].join('|');
}

function lightKey(settings: AppSettings): string {
  const l = settings.light;
  return `${l.colorTempK}|${l.intensity.toFixed(3)}`;
}

export class RegionColorCache {
  private entries = new Map<string, RegionColorEntry>();

  /** 按当前分区集合与设置同步缓存，返回受影响条目（顺序与 regions 对齐，含未分区占位 index 0）。 */
  sync(regions: WingRegion[], settings: AppSettings): RegionColorEntry[] {
    const keep = new Set(regions.map((r) => r.id));
    for (const id of this.entries.keys()) {
      if (!keep.has(id)) this.entries.delete(id);
    }
    const lKey = lightKey(settings);
    const out: RegionColorEntry[] = [];
    for (const r of regions) {
      let e = this.entries.get(r.id);
      const sKey = structureKey(r);
      if (!e || e.structureKey !== sKey) {
        const reflectance = reflectanceLUT(stackFromStructure(r.structure));
        const colorLut = buildColorLUT(reflectance, ANGLE_COUNT, settings.light.colorTempK, settings.light.intensity);
        e = {
          regionId: r.id,
          reflectance,
          colorLut,
          colorBytes: toBytes(colorLut),
          structureKey: sKey,
          lightKey: lKey,
        };
        this.entries.set(r.id, e);
      } else if (e.lightKey !== lKey) {
        e.colorLut = buildColorLUT(e.reflectance, ANGLE_COUNT, settings.light.colorTempK, settings.light.intensity);
        e.colorBytes = toBytes(e.colorLut);
        e.lightKey = lKey;
      }
      out.push(e);
    }
    return out;
  }

  get(regionId: string): RegionColorEntry | undefined {
    return this.entries.get(regionId);
  }
}

function toBytes(colorLut: Float32Array): Uint8Array {
  const bytes = new Uint8Array(ANGLE_COUNT * 4);
  for (let a = 0; a < ANGLE_COUNT; a++) {
    bytes[a * 4] = linearToByte(colorLut[a * 3]);
    bytes[a * 4 + 1] = linearToByte(colorLut[a * 3 + 1]);
    bytes[a * 4 + 2] = linearToByte(colorLut[a * 3 + 2]);
    bytes[a * 4 + 3] = 255;
  }
  return bytes;
}
