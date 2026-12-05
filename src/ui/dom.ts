/** dom.ts — 极简 DOM/UI 辅助 */

export type ElChild = Node | string | false | null | undefined;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, unknown> | null = null,
  children: ElChild[] | ElChild = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'dataset') Object.assign(el.dataset, v as Record<string, string>);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v as CSSStyleDeclaration);
      else if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === 'html') el.innerHTML = String(v);
      else el.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const ch of list) {
    if (ch === false || ch === null || ch === undefined) continue;
    el.append(ch instanceof Node ? ch : document.createTextNode(ch));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

/** 滑块行：标签 + 数值 + range，返回输入元素与取值函数 */
export function sliderField(opts: {
  label: string;
  min: number; max: number; step?: number; value: number;
  unit?: string;
  format?: (v: number) => string;
  onInput?: (v: number) => void;
}): { row: HTMLElement; input: HTMLInputElement; valueEl: HTMLElement; set: (v: number) => void } {
  const valueEl = h('span', { class: 'slider-value' }, opts.format ? opts.format(opts.value) : `${opts.value}${opts.unit ?? ''}`);
  const input = h('input', {
    type: 'range', min: opts.min, max: opts.max, step: opts.step ?? 1, value: opts.value,
    'aria-label': opts.label,
  }) as HTMLInputElement;
  const row = h('label', { class: 'slider-field' }, [
    h('span', { class: 'slider-label' }, [opts.label]),
    valueEl,
    input,
  ]);
  const set = (v: number) => {
    input.value = String(v);
    valueEl.textContent = opts.format ? opts.format(v) : `${v}${opts.unit ?? ''}`;
  };
  input.addEventListener('input', () => {
    const v = Number(input.value);
    valueEl.textContent = opts.format ? opts.format(v) : `${v}${opts.unit ?? ''}`;
    opts.onInput?.(v);
  });
  return { row, input, valueEl, set };
}

let toastTimer: number | undefined;
export function toast(message: string, kind: 'info' | 'ok' | 'error' = 'info'): void {
  let host = document.getElementById('toast-host');
  if (!host) {
    host = h('div', { id: 'toast-host' });
    document.body.append(host);
  }
  const t = h('div', { class: `toast toast-${kind}` }, message);
  host.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  window.setTimeout(() => {
    t.classList.remove('show');
    window.setTimeout(() => t.remove(), 300);
  }, 2600);
}

/** 模态对话框（返回关闭函数；内容可自定义） */
export function modal(opts: { title: string; body: HTMLElement; footer?: HTMLElement; width?: number }): () => void {
  const overlay = h('div', { class: 'modal-overlay' });
  const dialog = h('div', { class: 'modal-dialog', style: { maxWidth: `${opts.width ?? 640}px` }, role: 'dialog', 'aria-modal': 'true' }, [
    h('header', { class: 'modal-head' }, [
      h('h3', null, opts.title),
      h('button', { class: 'icon-btn', 'aria-label': '关闭', onclick: () => close() }, '✕'),
    ]),
    h('div', { class: 'modal-body' }, opts.body),
    opts.footer ? h('footer', { class: 'modal-foot' }, opts.footer) : null,
  ]);
  overlay.append(dialog);
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(); });
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  function close() {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  }
  return close;
}

export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 简单确认弹窗，返回 Promise<boolean> */
export function confirmDialog(message: string, confirmText = '确认删除'): Promise<boolean> {
  return new Promise((resolve) => {
    const body = h('p', { class: 'confirm-text' }, message);
    const cancel = h('button', { class: 'btn btn-ghost' }, '取消');
    const ok = h('button', { class: 'btn btn-danger' }, confirmText);
    const footer = h('div', { class: 'modal-actions' }, [cancel, ok]);
    const close = modal({ title: '请确认', body, footer, width: 420 });
    cancel.onclick = () => { close(); resolve(false); };
    ok.onclick = () => { close(); resolve(true); };
  });
}

export function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
