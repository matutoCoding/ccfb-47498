/** 极简 DOM 构建助手（无框架）。 */

type Attrs = Record<string, string | number | boolean | undefined | null> | null | undefined;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k.startsWith('data-')) node.setAttribute(k, String(v));
    else node.setAttribute(k, String(v === true ? '' : v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

export interface FieldOptions {
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
}

/** 带标签的数字输入行，返回 input 元素。 */
export function numberField(label: string, value: number, opts: FieldOptions = {}): HTMLLabelElement {
  const input = el('input', {
    type: 'number',
    value: Number.isFinite(value) ? String(value) : '',
    ...(opts.min !== undefined ? { min: opts.min } : {}),
    ...(opts.max !== undefined ? { max: opts.max } : {}),
    ...(opts.step !== undefined ? { step: opts.step } : {}),
  });
  return el('label', { class: 'field' }, el('span', { text: label }), input, opts.suffix ? el('em', { text: opts.suffix }) : null);
}

export function textField(label: string, value: string): HTMLLabelElement {
  const input = el('input', { type: 'text', value });
  return el('label', { class: 'field' }, el('span', { text: label }), input);
}

export function fieldInput(labelEl: HTMLElement): HTMLInputElement {
  return labelEl.querySelector('input') as HTMLInputElement;
}

export function toast(message: string, kind: 'info' | 'error' | 'ok' = 'info'): void {
  const t = el('div', { class: `toast toast-${kind}`, text: message });
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 2600);
}

export function confirmDialog(message: string): boolean {
  return globalThis.confirm(message);
}

/** 滑块 + 数值联动。 */
export function sliderRow(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  onInput: (v: number) => void,
): HTMLElement {
  const range = el('input', { type: 'range', min, max, step, value }) as HTMLInputElement;
  const num = el('input', { type: 'number', min, max, step, value }) as HTMLInputElement;
  // 按 step 精度对齐显示，避免反算方向时出现长浮点
  const decimals = step >= 1 ? 0 : Math.min(4, String(step).split('.')[1]?.length ?? 0);
  const sync = (v: number) => {
    const snapped = Number(v.toFixed(decimals));
    range.value = String(snapped);
    num.value = String(snapped);
    onInput(snapped);
  };
  range.addEventListener('input', () => sync(Number(range.value)));
  num.addEventListener('input', () => sync(Number(num.value)));
  return el('label', { class: 'field field-row' }, el('span', { text: label }), el('div', { class: 'slider-pair' }, range, num));
}
