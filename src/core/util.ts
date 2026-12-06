/** 通用小工具：ID、限幅、颜色、下载。 */

export function uid(prefix = 'id'): string {
  const rnd = (globalThis.crypto?.randomUUID?.() ??
    `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`);
  return `${prefix}_${rnd}`;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function clamp01(x: number): number {
  return clamp(x, 0, 1);
}

export function deg2rad(d: number): number {
  return (d * Math.PI) / 180;
}

export function rad2deg(r: number): number {
  return (r * 180) / Math.PI;
}

export function now(): number {
  return Date.now();
}

/** 归一化向量 */
export function normalize3(v: [number, number, number]): [number, number, number] {
  const [x, y, z] = v;
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 0–1 线性值转 CSS sRGB 十六进制（内部渲染统一线性，UI 显示时转 gamma） */
export function linearToSrgbByte(c: number): number {
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp01(s) * 255);
}

export function srgbByteToLinear(b: number): number {
  const s = b / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function rgbToCss(r: number, g: number, b: number): string {
  return `rgb(${linearToSrgbByte(r)}, ${linearToSrgbByte(g)}, ${linearToSrgbByte(b)})`;
}

/** 触发浏览器下载文本/二进制文件。 */
export function downloadBlob(data: BlobPart, filename: string, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 把 Blob 读成 dataURL（导出档案内嵌照片用）。 */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(',');
  const mime = /data:(.*?);/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** 生成照片缩略图 dataURL。 */
export async function makeThumb(blob: Blob, maxSize = 240): Promise<{ dataUrl: string; width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.82), width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 深拷贝（全部数据都是结构化克隆兼容的纯对象）。 */
export function deepClone<T>(v: T): T {
  return structuredClone(v);
}

/** 表单数字输入解析，空/NaN 返回 fallback。 */
export function parseNumber(v: string | null | undefined, fallback: number): number {
  if (v === null || v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function formatDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
