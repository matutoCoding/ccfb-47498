/** 应用内存状态：当前标本、设置，变更通知。 */
import { DEFAULT_SETTINGS, type AppSettings, type Specimen } from '../types.ts';
import { specimenDb } from '../core/db.ts';
import { deepClone } from '../core/util.ts';

type Listener = () => void;

class AppStore {
  specimens: Specimen[] = [];
  selectedId: string | null = null;
  settings: AppSettings = deepClone(DEFAULT_SETTINGS);
  private listeners = new Set<Listener>();

  async load(): Promise<void> {
    await specimenDb.seedIfEmpty();
    this.specimens = await specimenDb.listAll();
    this.settings = await specimenDb.getSettings();
    if (!this.selectedId && this.specimens.length) this.selectedId = this.specimens[0].id;
    this.emit();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get selected(): Specimen | undefined {
    return this.specimens.find((s) => s.id === this.selectedId);
  }

  select(id: string): void {
    this.selectedId = id;
    this.emit();
  }

  async saveSpecimen(specimen: Specimen): Promise<void> {
    specimen.updatedAt = Date.now();
    await specimenDb.put(specimen);
    const i = this.specimens.findIndex((s) => s.id === specimen.id);
    if (i >= 0) this.specimens[i] = specimen;
    else this.specimens.unshift(specimen);
    this.selectedId = specimen.id;
    this.emit();
  }

  async deleteSpecimen(id: string): Promise<void> {
    await specimenDb.remove(id);
    this.specimens = this.specimens.filter((s) => s.id !== id);
    if (this.selectedId === id) this.selectedId = this.specimens[0]?.id ?? null;
    this.emit();
  }

  async addSpecimen(specimen: Specimen): Promise<void> {
    await this.saveSpecimen(specimen);
  }

  async saveSettings(): Promise<void> {
    await specimenDb.saveSettings(this.settings);
    this.emit();
  }

  async resetData(): Promise<void> {
    await specimenDb.resetToSeeds();
    this.specimens = await specimenDb.listAll();
    this.selectedId = this.specimens[0]?.id ?? null;
    this.emit();
  }
}

export const store = new AppStore();
