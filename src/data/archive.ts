/** archive.ts — 标本档案导出/导入（JSON，翅图内嵌 dataURL） */
import type { Specimen } from '../core/types';
import { downloadText, downloadBlob } from '../ui/dom';

export const ARCHIVE_FORMAT = 'scale-chromia-specimen-archive';
export const ARCHIVE_VERSION = 1;

export interface ArchiveFile {
  format: typeof ARCHIVE_FORMAT;
  version: number;
  exportedAt: string;
  specimen: Omit<Specimen, 'wingImage'> & { wingImage: Specimen['wingImage'] };
  wingImageDataUrl: string | null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** 把标本序列化为可下载档案（图片转 dataURL 内嵌） */
export async function buildArchive(spec: Specimen): Promise<ArchiveFile> {
  const { wingImage, ...rest } = spec;
  let dataUrl: string | null = null;
  if (wingImage?.blob) {
    try { dataUrl = await blobToDataUrl(wingImage.blob); } catch { dataUrl = null; }
  }
  return {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    specimen: { ...rest, wingImage: wingImage ? { blob: wingImage.blob, mime: wingImage.mime, width: wingImage.width, height: wingImage.height } : null },
    wingImageDataUrl: dataUrl,
  };
}

export async function exportSpecimenArchive(spec: Specimen): Promise<void> {
  const archive = await buildArchive(spec);
  const filename = `${spec.code}-${spec.nameCn}-鳞片结构色档案.json`;
  downloadText(filename, JSON.stringify(archive, null, 2));
}

export async function exportAllArchives(specimens: Specimen[]): Promise<void> {
  const archives: ArchiveFile[] = [];
  for (const s of specimens) archives.push(await buildArchive(s));
  downloadText(`鳞光-标本档案全集-${specimens.length}件.json`, JSON.stringify({
    format: `${ARCHIVE_FORMAT}-bundle`, version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(), count: archives.length, archives,
  }, null, 2));
}

/** 从导入的档案 JSON 还原标本（dataURL → Blob） */
export async function parseArchiveFile(file: File): Promise<Specimen[]> {
  const text = await file.text();
  const data = JSON.parse(text) as ArchiveFile & { archives?: ArchiveFile[] };
  const files: ArchiveFile[] = data.archives ?? (data.format === ARCHIVE_FORMAT ? [data] : []);
  const out: Specimen[] = [];
  for (const a of files) {
    const s = a.specimen as Specimen;
    let wingImage: Specimen['wingImage'] = s.wingImage ? { ...s.wingImage } : null;
    if (a.wingImageDataUrl) {
      const blob = await (await fetch(a.wingImageDataUrl)).blob();
      wingImage = { blob, mime: blob.type || 'image/jpeg', width: 1000, height: 1000 };
    }
    out.push({ ...s, wingImage });
  }
  return out;
}

export { downloadBlob };
