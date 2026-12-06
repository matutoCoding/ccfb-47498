/** 光源与显示模式共享控件。 */
import type { AppSettings } from '../types.ts';
import { el, sliderRow } from './dom.ts';
import { normalize3 } from '../core/util.ts';
import { store } from './store.ts';

export function lightPanel(onChange: () => void): HTMLElement {
  const s = store.settings;

  const azimuth = sliderRow('光源方位', 22, 0, 360, 1, () => undefined);
  const elevation = sliderRow('光源高度', 38, -20, 85, 1, () => undefined);
  const temp = sliderRow('色温', s.light.colorTempK, 2700, 9000, 100, () => undefined);
  const intensity = sliderRow('光强', s.light.intensity, 0.3, 1.8, 0.05, () => undefined);

  // 用角度控件反推方向向量
  const [azRange, azNum] = rangeInputs(azimuth);
  const [elRange, elNum] = rangeInputs(elevation);
  const initAngles = directionToAngles(s.light.direction);
  azRange.value = azNum.value = String(initAngles.az);
  elRange.value = elNum.value = String(initAngles.el);

  const [tempRange, tempNum] = rangeInputs(temp);
  tempRange.value = tempNum.value = String(s.light.colorTempK);
  const [intRange, intNum] = rangeInputs(intensity);
  intRange.value = intNum.value = String(s.light.intensity);

  const apply = () => {
    const az = (Number(azRange.value) * Math.PI) / 180;
    const el = (Number(elRange.value) * Math.PI) / 180;
    const dir = normalize3([Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)]);
    s.light.direction = dir;
    s.light.colorTempK = Number(tempRange.value);
    s.light.intensity = Number(intRange.value);
    void store.saveSettings();
    onChange();
  };
  [azRange, azNum, elRange, elNum, tempRange, tempNum, intRange, intNum].forEach((i) =>
    i.addEventListener('input', apply),
  );

  const modeGroup = el(
    'div',
    { class: 'seg' },
    ...(['structural', 'mixed', 'pigment'] as const).map((m) =>
      el(
        'button',
        {
          class: `seg-btn ${s.displayMode === m ? 'active' : ''}`,
          text: m === 'structural' ? '结构色' : m === 'pigment' ? '色素色' : '混合',
        },
      ),
    ),
  );
  modeGroup.querySelectorAll('button').forEach((btn, i) => {
    btn.addEventListener('click', () => {
      s.displayMode = (['structural', 'mixed', 'pigment'] as const)[i];
      modeGroup.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      void store.saveSettings();
      onChange();
    });
  });

  return el('section', { class: 'panel light-panel' },
    el('h3', { text: '光源与显示' }),
    modeGroup,
    azimuth,
    elevation,
    temp,
    intensity,
  );
}

function rangeInputs(wrapper: HTMLElement): [HTMLInputElement, HTMLInputElement] {
  const inputs = wrapper.querySelectorAll('input');
  return [inputs[0] as HTMLInputElement, inputs[1] as HTMLInputElement];
}

function directionToAngles(dir: [number, number, number]): { az: number; el: number } {
  const [x, y, z] = dir;
  const el = Math.asin(Math.max(-1, Math.min(1, y))) * (180 / Math.PI);
  const az = Math.atan2(x, z) * (180 / Math.PI);
  return { az: (az + 360) % 360, el };
}

export function emptyState(text: string): HTMLElement {
  return el('div', { class: 'empty-state', text });
}

export type { AppSettings };
