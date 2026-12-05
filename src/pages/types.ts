/** pages/types.ts — 页面模块契约 */

export interface PageHandle {
  destroy(): void;
}

export interface PageMountCtx {
  root: HTMLElement;
  query: URLSearchParams;
  navigate: (hash: string) => void;
}

export interface PageModule {
  mount(ctx: PageMountCtx): PageHandle | void;
}
