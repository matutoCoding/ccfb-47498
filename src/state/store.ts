/**
 * store.ts — 轻量全局状态（发布订阅）
 * 持有标本列表、当前标本、全局视图参数；所有页面共享同一份数据。
 */
import type { Specimen } from '../core/types';
import { db, attachImageUrl } from '../data/db';
import { ensureSeedData } from '../data/seed';

type Listener = () => void;

class AppStore {
  specimens: Specimen[] = [];
  loaded = false;
  seeding = false;
  seedProgress = { done: 0, total: 12, name: '' };
  currentId: string | null = null;
  /** 视图/渲染共享参数（预览/显微/导览场景读取） */
  view = {
    autoRotate: true,
    rotateSpeed: 0.35,
    lightAzimuth: -0.6,
    lightElevation: 0.9,
    exposure: 1.05,
    structGain: 1.0,
    density: 0.85,
    dprCap: 1.75,
  };

  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) fn();
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    this.seeding = true;
    this.emit();
    try {
      const list = await ensureSeedData((done, total, name) => {
        this.seedProgress = { done, total, name };
        this.emit();
      });
      this.specimens = list;
      if (!this.currentId && list.length) this.currentId = list[0].id;
    } catch (err) {
      console.error('[store] 数据初始化失败', err);
      this.specimens = await db.getAllSpecimens().then((l) => l.map(attachImageUrl));
      if (!this.currentId && this.specimens.length) this.currentId = this.specimens[0].id;
    } finally {
      this.seeding = false;
      this.loaded = true;
      this.emit();
    }
  }

  current(): Specimen | undefined {
    return this.specimens.find((s) => s.id === this.currentId) ?? this.specimens[0];
  }

  getById(id: string | null | undefined): Specimen | undefined {
    if (!id) return this.current();
    return this.specimens.find((s) => s.id === id) ?? this.current();
  }

  select(id: string): void {
    if (this.currentId === id) return;
    this.currentId = id;
    this.emit();
  }

  /** 持久化并更新内存中的标本 */
  async save(spec: Specimen): Promise<void> {
    spec.updatedAt = Date.now();
    await db.putSpecimen(spec);
    const idx = this.specimens.findIndex((s) => s.id === spec.id);
    const withUrl = attachImageUrl(spec);
    if (idx >= 0) this.specimens[idx] = withUrl;
    else this.specimens = [...this.specimens, withUrl].sort((a, b) => a.code.localeCompare(b.code, 'zh-Hans-CN'));
    this.emit();
  }

  async remove(id: string): Promise<void> {
    await db.deleteSpecimen(id);
    this.specimens = this.specimens.filter((s) => s.id !== id);
    if (this.currentId === id) this.currentId = this.specimens[0]?.id ?? null;
    this.emit();
  }

  setView(patch: Partial<AppStore['view']>): void {
    Object.assign(this.view, patch);
    this.emit();
  }
}

export const store = new AppStore();
