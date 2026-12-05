/** pages/tour.ts — 导览模式页：自动运镜 + 分镜讲解 + 角度变色演示 + 语音 */
import { h, toast } from '../ui/dom';
import { iconSvg } from '../ui/icons';
import { store } from '../state/store';
import { sceneRuntime } from '../state/runtime';
import { WingScene, type SceneStats, type CameraPreset } from '../gl/WingScene';
import { exportSpecimenArchive } from '../data/archive';
import type { Specimen, TourStep } from '../core/types';
import type { PageModule } from './types';

function buildSteps(s: Specimen): TourStep[] {
  const structuralIdx = Math.max(0, s.regions.findIndex((r) => r.kind === 'structural' || r.kind === 'mixed'));
  const pigmentIdx = Math.max(0, s.regions.findIndex((r) => r.kind === 'pigment' || r.kind === 'eyespot'));
  const cn = s.nameCn, la = s.nameLa;
  return [
    {
      id: 'open', title: '开场 · 一只会变色的蝴蝶', durationMs: 9000,
      narration: `欢迎来到鳞片结构色展厅。今天的主角是${cn}（${la}）。它的蓝色不是颜料，而是翅膀上数亿枚鳞片里的多层膜干涉——请转动视角，注意颜色如何随角度变化。`,
      camera: { az: 0.2, el: 0.32, r: 6.6 }, highlightRegion: -1, action: 'rotate',
    },
    {
      id: 'record', title: '标本档案', durationMs: 10000,
      narration: `这件标本编号 ${s.code}，${s.family}，采集自${s.locality}，翅展 ${s.wingspanMm} 毫米，${s.collectedYear} 年由${s.collector}采集入藏。所有编录信息、翅面分区与鳞片参数都保存在馆内终端的 IndexedDB 中，可随时导出档案。`,
      camera: { az: 0.2, el: 0.32, r: 6.6 }, highlightRegion: -1, action: 'rotate',
    },
    {
      id: 'zones', title: '翅面分区 · 照片与区域', durationMs: 10000,
      narration: `我们把翅面划分为前翅中域、外缘带、后翅中域和眼斑等区域。中域是结构色的主场，外缘黑带由黑色素鳞片构成。在「翅面分区」页可以导入实拍照片，亲手勾画和调整这些分区。`,
      camera: { az: 0.4, el: 0.72, r: 3.6, tx: 0.35, ty: 0.1 }, highlightRegion: structuralIdx, action: 'none',
    },
    {
      id: 'arrange', title: '显微层级 · 鳞片排列', durationMs: 9500,
      narration: `放大到显微层级：鳞片像屋瓦一样错列、覆瓦状排列，每枚鳞片长约两百微米，表面有平行的纵向脊纹。正是这些脊纹，把光线送进一层层几丁质与空气交替的薄膜。`,
      camera: { az: 0.3, el: 0.85, r: 1.5, tx: 1.15, ty: 0.25, tz: 0.12 }, highlightRegion: structuralIdx, action: 'zoom-micro',
    },
    {
      id: 'interference', title: '多层膜干涉 · 公式', durationMs: 11500,
      narration: `脊纹横截面是 N 层几丁质薄片与空气间隙。反射峰位满足 Bragg 公式：λ 等于两倍的光程和，正入射时 λ = 2(n_c·d_c + d)。层间距越大，峰值波长越长；我们的校验显示，峰位随间距的斜率严格等于 2，与传输矩阵精确解偏差不到 4 纳米。`,
      camera: { az: 0.25, el: 1.12, r: 0.32, tx: 1.15, ty: 0.25, tz: 0.12 }, highlightRegion: structuralIdx, action: 'zoom-micro',
    },
    {
      id: 'angle', title: '换个角度 · 蓝 → 紫 → 黑', durationMs: 11000,
      narration: `现在让视角缓缓扫过：入射角增大时，光程差减小，峰值波长向短波移动——蓝色先变成紫色，随后移出可见光进入紫外，眼睛看到的就只剩深色的色素底。照片永远拍不出这种流动，因为照片只记录一个角度。`,
      camera: { az: 0.15, el: 0.22, r: 5.6 }, highlightRegion: -1, action: 'angle-sweep',
    },
    {
      id: 'mix-export', title: '色素混合与档案导出', durationMs: 10000,
      narration: `结构色并非孤军奋战：黑色素、棕色素与金黄色素区域按比例与结构色混合，造就眼斑和翅缘的层次。导览结束后，你可以在标本档案页导出包含翅图、分区与全部参数的 JSON 档案，用于馆内研究与展陈复用。`,
      camera: { az: 0.55, el: 0.42, r: 6.2 }, highlightRegion: pigmentIdx, action: 'pullback',
    },
  ];
}

export const tourPage: PageModule = {
  mount({ root }) {
    let spec = store.current()!;
    let steps = buildSteps(spec);
    let stepIndex = 0;
    let playing = true;
    let voiceOn = false;
    let elapsed = 0;
    let lastTs = 0;
    let raf = 0;
    let scene: WingScene | null = null;
    let latestStats: SceneStats | null = null;

    /* 控件 */
    const fpsNum = h('span', { class: 'fps-num' }, '—');
    const fpsMeta = h('span', { class: 'fps-meta' }, '导览中');
    const fpsChip = h('div', { class: 'fps-chip' }, [h('span', { html: iconSvg('tour', 15) }), fpsNum, fpsMeta]);

    const stepTitle = h('h3', null, steps[0].title);
    const stepNarration = h('p', null, steps[0].narration);
    const stepIndexEl = h('span', { class: 'tour-step-index' }, `01 / ${String(steps.length).padStart(2, '0')}`);
    const progressBar = h('i');
    const progressTrack = h('div', { class: 'tour-progress' }, [progressBar]);

    const playIcon = h('span', { html: iconSvg('pause', 17) });
    const playBtn = h('button', { class: 'btn btn-primary', 'aria-label': '播放/暂停' }, [playIcon, h('span', { class: 'play-label' }, '暂停')]);
    const prevBtn = h('button', { class: 'icon-btn', title: '上一步', onclick: () => goTo(stepIndex - 1, true) }, h('span', { html: iconSvg('prev', 18) }));
    const nextBtn = h('button', { class: 'icon-btn', title: '下一步', onclick: () => goTo(stepIndex + 1, true) }, h('span', { html: iconSvg('next', 18) }));
    const voiceBtn = h('button', { class: 'btn btn-sm', title: '中文语音讲解' }, [h('span', { html: iconSvg('book', 15) }), '语音讲解：关']);
    voiceBtn.addEventListener('click', () => {
      voiceOn = !voiceOn;
      voiceBtn.textContent = '';
      voiceBtn.append(h('span', { html: iconSvg('book', 15) }), `语音讲解：${voiceOn ? '开' : '关'}`);
      voiceBtn.classList.toggle('btn-primary', voiceOn);
      if (voiceOn) speak(steps[stepIndex].narration);
      else window.speechSynthesis?.cancel();
      toast(voiceOn ? '语音讲解已开启（如无中文语音包则仅显示字幕）' : '语音讲解已关闭', 'info');
    });
    playBtn.addEventListener('click', () => {
      if (stepIndex === steps.length - 1 && elapsed >= steps[stepIndex].durationMs - 50) {
        goTo(0, true);
        playing = true;
      } else {
        playing = !playing;
        if (playing && voiceOn) speak(steps[stepIndex].narration);
      }
      syncPlayButton();
    });

    function syncPlayButton(): void {
      playIcon.innerHTML = iconSvg(playing ? 'pause' : 'play', 17);
      const label = playBtn.querySelector('.play-label');
      if (label) label.textContent = playing ? '暂停' : '播放';
    }

    const dots = h('div', { class: 'tour-dots' });
    const scriptList = h('div', { class: 'tour-script' });

    const specimenSelect = h('select', { class: 'text-input' }) as HTMLSelectElement;
    for (const s of store.specimens) specimenSelect.append(h('option', { value: s.id }, `${s.code} · ${s.nameCn}`));
    specimenSelect.value = spec.id;
    specimenSelect.addEventListener('change', () => {
      const next = store.getById(specimenSelect.value);
      if (!next) return;
      store.select(next.id);
      spec = next;
      steps = buildSteps(spec);
      renderScript();
      goTo(0, true);
    });

    const exportBtn = h('button', { class: 'btn btn-gold btn-block', onclick: () => { void exportSpecimenArchive(spec).then(() => toast('导览标本档案已导出', 'ok')); } }, [h('span', { html: iconSvg('download', 15) }), '导出本标本档案']);

    const scriptPanel = h('aside', { class: 'panel control-panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('tour', 17) }), '导览脚本'])]),
      h('div', { class: 'panel-body', style: { display: 'flex', flexDirection: 'column', gap: 12 } }, [
        h('div', { class: 'field', style: { marginBottom: 0 } }, [h('label', { class: 'field-label' }, '导览标本'), specimenSelect]),
        scriptList,
        h('div', { style: { display: 'grid', gap: 8 } }, [voiceBtn, exportBtn]),
        h('p', { class: 'hint' }, '导览共 7 个分镜，自动运镜与讲解；可随时点选脚本、上一步/下一步，或直接在画面中拖拽接管视角。'),
      ]),
    ]);

    const stage = h('div', { class: 'tour-stage' });
    stage.append(
      h('div', { class: 'hud hud-tl hud-card' }, [
        h('div', { class: 'hud-title', style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
          h('span', { class: 'status-dot busy', id: 'tour-live-dot' }),
          '自动导览中',
        ]),
        h('div', { class: 'hud-sub' }, `${spec.nameCn} · ${spec.nameLa}`),
      ]),
      h('div', { class: 'hud hud-tr' }, [fpsChip]),
    );

    const narration = h('div', { class: 'narration-bar' }, [
      stepIndexEl,
      h('div', { class: 'narration-text' }, [stepTitle, stepNarration]),
      h('div', { class: 'tour-controls' }, [prevBtn, playBtn, nextBtn]),
      progressTrack,
      dots,
    ]);

    const tourLayout = h('div', { class: 'tour-layout' }, [stage, narration]);
    const layout = h('div', { class: 'scene-layout', style: { gridTemplateColumns: '340px minmax(0,1fr)' } }, [scriptPanel, tourLayout]);
    root.append(h('div', { class: 'page' }, [layout]));

    function renderScript(): void {
      scriptList.replaceChildren(...steps.map((st, i) => {
        const item = h('div', { class: 'script-item', dataset: { idx: String(i) }, onclick: () => goTo(i, true) }, [
          h('span', { class: 'num' }, String(i + 1).padStart(2, '0')),
          h('div', null, [h('b', null, st.title), h('span', null, st.narration)]),
        ]);
        return item;
      }));
      dots.replaceChildren(...steps.map((_, i) => h('button', {
        class: 'tour-dot', 'aria-label': `第 ${i + 1} 步`, onclick: () => goTo(i, true),
      })));
    }

    function speak(text: string): void {
      if (!voiceOn || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.rate = 1.02;
        const voices = window.speechSynthesis.getVoices();
        const zh = voices.find((v) => /zh|Chinese|中文/i.test(v.lang + v.name));
        if (zh) u.voice = zh;
        window.speechSynthesis.speak(u);
      } catch { /* 语音不可用不影响字幕导览 */ }
    }

    function applyStepCamera(st: TourStep): void {
      if (!scene) return;
      scene.setControl({ highlight: st.highlightRegion ?? -1, highlightPulse: 1 });
      const c: CameraPreset = {
        az: st.camera.az, el: st.camera.el, r: st.camera.r,
        tx: st.camera.tx ?? 0, ty: st.camera.ty ?? 0.05, tz: st.camera.tz ?? 0.05,
      };
      if (st.action === 'rotate') {
        scene.setControl({ autoRotate: true, rotateSpeed: 0.1 });
        scene.flyTo(c, 1400);
      } else if (st.action === 'angle-sweep') {
        scene.setControl({ autoRotate: false });
        scene.snapCamera({ az: 0.15, el: 0.22, r: 5.6, tx: 0, ty: 0.05, tz: 0.05 });
      } else {
        scene.setControl({ autoRotate: false });
        scene.flyTo(c, 1300);
      }
    }

    function goTo(i: number, autoplay = false): void {
      stepIndex = Math.max(0, Math.min(steps.length - 1, i));
      elapsed = 0;
      const st = steps[stepIndex];
      stepTitle.textContent = st.title;
      stepNarration.textContent = st.narration;
      stepIndexEl.textContent = `${String(stepIndex + 1).padStart(2, '0')} / ${String(steps.length).padStart(2, '0')}`;
      progressBar.style.width = '0%';
      for (const el of scriptList.children) el.classList.toggle('active', Number((el as HTMLElement).dataset.idx) === stepIndex);
      Array.from(dots.children).forEach((d, di) => d.classList.toggle('active', di === stepIndex));
      applyStepCamera(st);
      if (autoplay) { playing = true; syncPlayButton(); }
      if (voiceOn) speak(st.narration);
    }

    renderScript();

    /* 创建场景 */
    try {
      scene = new WingScene(stage, spec, {
        density: 0.9, dprCap: 1.6,
        onStats: (st) => {
          latestStats = st;
          sceneRuntime.setProvider(() => latestStats);
          fpsNum.textContent = String(st.fps);
          fpsMeta.textContent = `${st.frameMs.toFixed(1)}ms`;
          fpsChip.className = `fps-chip ${st.fps >= 55 ? 'ok' : st.fps >= 45 ? 'warn' : 'bad'}`;
          const dot = document.getElementById('tour-live-dot');
          if (dot) dot.classList.toggle('busy', !playing);
        },
        onContextLost: () => toast('WebGL 上下文丢失，请刷新页面', 'error'),
      });
      sceneRuntime.setProvider(() => latestStats);
      goTo(0);
    } catch (err) {
      console.error(err);
      stage.append(h('div', { class: 'editor-empty' }, [h('div', { class: 'big', html: iconSvg('x', 48) }), h('p', null, 'WebGL2 不可用，导览场景无法启动。')]));
    }

    /* 导演时钟 */
    const director = (ts: number) => {
      raf = requestAnimationFrame(director);
      const dt = lastTs ? Math.min(80, ts - lastTs) : 16;
      lastTs = ts;
      const st = steps[stepIndex];
      if (playing) {
        elapsed += dt;
        const p = Math.min(1, elapsed / st.durationMs);
        progressBar.style.width = `${p * 100}%`;
        // 角度扫掠分镜：驱动相机方位角 0.15 → 1.55
        if (st.action === 'angle-sweep' && scene) {
          const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
          scene.cam.az = 0.15 + (1.55 - 0.15) * e;
          scene.cam.el = 0.22 + Math.sin(p * Math.PI) * 0.05;
        }
        if (elapsed >= st.durationMs) {
          if (stepIndex < steps.length - 1) goTo(stepIndex + 1);
          else { playing = false; syncPlayButton(); progressBar.style.width = '100%'; }
        }
      }
    };
    raf = requestAnimationFrame(director);

    // 预加载语音列表（部分浏览器异步）
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
    }

    return {
      destroy() {
        cancelAnimationFrame(raf);
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        sceneRuntime.setProvider(null);
        scene?.dispose();
        scene = null;
      },
    };
  },
};
