/** 导览页：自动转动 + 语音/文字讲解，按步骤推进，标本轮播。 */
import { el, toast } from '../dom.ts';
import { bindOrbitControls, OrbitCamera } from '../../render/camera.ts';
import { WingRenderer } from '../../render/wing-renderer.ts';
import { renderLoop, type FrameClient } from '../render-loop.ts';
import { store } from '../store.ts';
import { braggPeakNm, tmmPeakNm } from '../../core/film.ts';
import { emptyState } from '../shared.ts';
import type { Specimen } from '../../types.ts';

interface NarrationStep {
  title: string;
  text: (sp: Specimen) => string;
  yaw: number;
  pitch: number;
}

const STEPS: NarrationStep[] = [
  {
    title: '① 欢迎观察',
    yaw: 0.5,
    pitch: 0.3,
    text: (sp) =>
      `您正在观察 ${sp.nameCn}（${sp.nameLatin}），${sp.family}。翅展 ${sp.wingspanMm} 毫米，采集于${sp.locality || '记录不详'}。请留意：它的蓝色并非色素。`,
  },
  {
    title: '② 转动中的变色',
    yaw: 1.3,
    pitch: 0.35,
    text: () =>
      '翅面正在自动转动。随着观察角度增大，多层膜的光程差减小，反射峰向短波方向移动，蓝色依次滑向蓝紫、紫色，掠射角时反射峰移出可见光，翅面看起来变黑——这就是标本“拍不出来”的原因。',
  },
  {
    title: '③ 鳞片里的多层膜',
    yaw: 2.0,
    pitch: 0.55,
    text: (sp) => {
      const r = sp.regions.find((x) => x.structural);
      if (!r) return '这件标本没有结构色分区，它的颜色来自色素，任何角度都保持不变。';
      const s = r.structure;
      return `放大到纳米尺度，每枚鳞片表面的脊纹由 ${s.ridgeLayers} 层甲壳素（n=${s.highIndex}）与空气（n=${s.lowIndex}）交替叠成，层间距 d=${(s.highLayerNm + s.lowLayerNm).toFixed(1)} 纳米。`;
    },
  },
  {
    title: '④ 干涉公式',
    yaw: 2.6,
    pitch: 0.4,
    text: (sp) => {
      const r = sp.regions.find((x) => x.structural);
      if (!r) return '纯色素标本不产生干涉峰，可与结构色标本对比观察。';
      const formula = braggPeakNm(r.structure, 0);
      const tmm = tmmPeakNm(r.structure, 0);
      return `正入射时，一级布拉格条件给出峰值 λ=2d·n_eff=${formula.toFixed(1)} 纳米；转移矩阵法的数值峰为 ${Number.isFinite(tmm.wavelengthNm) ? tmm.wavelengthNm.toFixed(1) : '—'} 纳米，两者吻合。转动时公式中的 sin²θ 项使峰值持续蓝移。`;
    },
  },
  {
    title: '⑤ 结构色与色素色',
    yaw: 3.4,
    pitch: 0.25,
    text: (sp) =>
      `结构色负责闪亮的虹彩，基底的${sp.regions.map((r) => r.pigment.name).filter((v, i, a) => a.indexOf(v) === i).join('、') || '色素'}负责吸收杂散光、提高饱和度。本系统支持结构色、色素色与混合三种显示模式，可在显色预览页切换。`,
  },
  {
    title: '⑥ 导览结束',
    yaw: 4.2,
    pitch: 0.3,
    text: () => '感谢参观。您可以退出导览，进入显微视图亲手调整层间距，观察峰值波长如何随 d 线性变化。',
  },
];

export function guidePage(container: HTMLElement): () => void {
  if (!store.specimens.length) {
    container.append(emptyState('馆藏为空，无法开始导览'));
    return () => container.replaceChildren();
  }

  const wrap = el('div', { class: 'page guide-page' });
  const canvas = el('canvas', { class: 'gl-canvas' }) as HTMLCanvasElement;
  let spIndex = Math.max(0, store.specimens.findIndex((s) => s.id === store.selectedId));
  let sp = store.specimens[spIndex];

  let renderer: WingRenderer;
  try {
    renderer = new WingRenderer(canvas, store.settings);
  } catch (e) {
    container.append(el('div', { class: 'panel error-panel', text: (e as Error).message }));
    return () => container.replaceChildren();
  }
  renderer.updateSpecimen(sp, store.settings);

  const camera = new OrbitCamera();
  const unbind = bindOrbitControls(canvas, camera);
  let disposed = false;
  let stepIdx = 0;
  let playing = false;
  let stepTimer = 0;
  const STEP_SECONDS = 7;

  const titleEl = el('h3', { text: STEPS[0].title });
  const textEl = el('p', { class: 'narration', text: STEPS[0].text(sp) });
  const nameEl = el('div', { class: 'guide-name' },
    el('strong', { text: sp.nameCn }),
    el('span', { class: 'latin', text: sp.nameLatin }),
  );
  const progress = el('div', { class: 'progress-dots' });
  STEPS.forEach((_, i) => progress.append(el('span', { class: `dot ${i === 0 ? 'active' : ''}` })));

  const playBtn = el('button', { class: 'btn btn-primary', text: '▶ 开始自动导览' });
  const prevBtn = el('button', { class: 'btn', text: '上一步' });
  const nextBtn = el('button', { class: 'btn', text: '下一步' });
  const spBtn = el('button', { class: 'btn btn-ghost', text: '换下一件标本' });

  function setStep(i: number): void {
    stepIdx = (i + STEPS.length) % STEPS.length;
    const st = STEPS[stepIdx];
    titleEl.textContent = st.title;
    textEl.textContent = st.text(sp);
    progress.querySelectorAll('.dot').forEach((d, di) => d.classList.toggle('active', di === stepIdx));
    stepTimer = 0;
  }

  playBtn.addEventListener('click', () => {
    playing = !playing;
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 继续导览';
    stepTimer = 0;
  });
  prevBtn.addEventListener('click', () => setStep(stepIdx - 1));
  nextBtn.addEventListener('click', () => setStep(stepIdx + 1));
  spBtn.addEventListener('click', () => {
    spIndex = (spIndex + 1) % store.specimens.length;
    sp = store.specimens[spIndex];
    store.select(sp.id);
    renderer.updateSpecimen(sp, store.settings);
    nameEl.replaceChildren(el('strong', { text: sp.nameCn }), el('span', { class: 'latin', text: sp.nameLatin }));
    setStep(0);
    toast(`切换到：${sp.nameCn}`, 'info');
  });

  const narrationPanel = el('section', { class: 'panel narration-panel' },
    nameEl,
    titleEl,
    textEl,
    progress,
    el('div', { class: 'btn-row' }, prevBtn, playBtn, nextBtn),
    spBtn,
  );

  const shell = el('div', { class: 'gl-shell guide-shell' }, canvas);
  wrap.append(shell, narrationPanel);
  container.append(wrap);

  const client: FrameClient = {
    frame(dt) {
      if (disposed) return;
      const st = STEPS[stepIdx];
      if (playing) {
        camera.yaw += dt * 0.35;
        stepTimer += dt;
        if (stepTimer >= STEP_SECONDS) {
          if (stepIdx === STEPS.length - 1) {
            playing = false;
            playBtn.textContent = '▶ 重新播放';
          } else {
            setStep(stepIdx + 1);
          }
        }
      }
      // 非播放时也平滑趋近当前步骤的建议俯仰角
      camera.pitch += (st.pitch - camera.pitch) * Math.min(1, dt * 2);
      renderer.render(camera, store.settings);
    },
  };
  renderLoop.add(client);

  return () => {
    disposed = true;
    renderLoop.remove(client);
    unbind();
    renderer.dispose();
    container.replaceChildren();
  };
}
