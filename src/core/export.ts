/** 标本档案导出/导入：JSON + 内嵌照片 dataURL。 */
import type { Specimen, SpecimenArchive } from '../types.ts';
import { blobToDataUrl, dataUrlToBlob, downloadBlob, uid } from './util.ts';

export async function exportArchive(specimen: Specimen): Promise<void> {
  const photoDataUrl = specimen.photo ? await blobToDataUrl(specimen.photo.blob) : null;
  // 档案里的 specimen 不带 Blob，照片以 dataURL 平级存放
  const copy = structuredClone(specimen);
  delete copy.photo;
  const archive: SpecimenArchive = {
    format: 'morpho-lab-archive',
    version: 1,
    exportedAt: new Date().toISOString(),
    specimen: copy,
    photoDataUrl,
  };
  const safe = specimen.nameLatin.replace(/[^A-Za-z0-9]+/g, '_') || specimen.id;
  downloadBlob(JSON.stringify(archive, null, 2), `${safe}.morpho.json`, 'application/json');
}

export function validateArchive(v: unknown): v is SpecimenArchive {
  if (typeof v !== 'object' || v === null) return false;
  const a = v as Record<string, unknown>;
  return a.format === 'morpho-lab-archive' && typeof a.specimen === 'object' && a.specimen !== null;
}

/** 导入档案，生成新 id 避免覆盖；返回可入库的标本。 */
export function importArchive(data: unknown): Specimen {
  if (!validateArchive(data)) throw new Error('档案格式不正确：缺少 morpho-lab-archive 标识');
  const specimen = structuredClone(data.specimen) as Specimen;
  specimen.id = uid('sp');
  specimen.createdAt = Date.now();
  specimen.updatedAt = Date.now();
  if (data.photoDataUrl) {
    try {
      const blob = dataUrlToBlob(data.photoDataUrl);
      specimen.photo = {
        blob,
        mime: blob.type,
        thumbDataUrl: data.photoDataUrl,
        width: 0,
        height: 0,
      };
    } catch {
      // 照片损坏不阻断结构数据导入
    }
  }
  return specimen;
}

export async function readArchiveFile(file: File): Promise<Specimen> {
  const text = await file.text();
  return importArchive(JSON.parse(text));
}
