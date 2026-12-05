/** pages/wing.ts — 翅面分区页：导入照片 → 多边形分区 → 区域属性（色素混合/参数覆盖） */
import { h, toast, confirmDialog, sliderField } from '../ui/dom';
import { iconSvg } from '../ui/icons';
import { store } from '../state/store';
import { buildDefaultRegions, pointInPolygon, regionDisplayHex, CANVAS_SIZE, type Pt } from '../wing/domain';
import { renderWingCanvas, canvasToJpegBlob, processImportedImage } from '../wing/paint';
import type { Specimen, WingRegion, RegionKind } from '../core/types';
import type { PageModule } from './types';

const KIND_LABEL: Record<RegionKind, string> = { structural: '结构色区', pigment: '色素色区', mixed: '混合区', eyespot: '眼斑' };
const KINDS: RegionKind[] = ['structural', 'mixed', 'pigment', 'eyespot'];

export const wingPage: PageModule = {
  mount({ root }) {
    let spec: Specimen = store.current()!;
    let mode: 'select' | 'draw' = 'select';
    let selectedIndex = spec.regions.length ? 0 : -1;
    let draft: Pt[] | null = null;
    let hover: Pt | null = null;
    let drag: { type: 'vertex'; index: number; vertex: number } | null = null;
    let saveTimer = 0;
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    /* ---------------- 舞台与画布 ---------------- */
    const baseImg = h('img', { class: 'base-img', draggable: false, alt: '翅面照片' }) as HTMLImageElement;
    const canvas = h('canvas', { class: 'editor-canvas', width: CANVAS_SIZE, height: CANVAS_SIZE, 'aria-label': '翅面分区绘制画布' }) as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;

    const emptyState = h('div', { class: 'editor-empty' }, [
      h('div', { class: 'big', html: iconSvg('camera', 52) }),
      h('strong', { style: { fontSize: 16 } }, '该标本还没有翅面照片'),
      h('p', { class: 'hint', style: { maxWidth: 320 } }, '可导入馆内实拍照片（自动居中裁剪为 1000×1000 工作画布），或生成与分区严格对齐的程序示意翅图。'),
    ]);

    const stack = h('div', { class: 'editor-stack' }, [baseImg, canvas]);
    const stage = h('section', { class: 'editor-stage' }, [stack, emptyState]);

    const fitSquare = () => {
      const s = Math.max(200, Math.min(stage.clientWidth - 24, stage.clientHeight - 24));
      stack.style.width = `${s}px`;
      stack.style.height = `${s}px`;
    };
    const ro = new ResizeObserver(fitSquare);
    ro.observe(stage);
    requestAnimationFrame(fitSquare);

    /* ---------------- 右侧面板 ---------------- */
    const specimenSelect = h('select', { class: 'text-input' }) as HTMLSelectElement;
    const fillSpecimenSelect = () => {
      specimenSelect.replaceChildren(...store.specimens.map((s) => h('option', { value: s.id }, `${s.code} · ${s.nameCn}`)));
      specimenSelect.value = spec.id;
    };
    fillSpecimenSelect();

    const fileInput = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } }) as HTMLInputElement;

    const drawStatus = h('div', { class: 'draw-status' }, '');
    const finishBtn = h('button', { class: 'btn btn-primary btn-sm', style: { display: 'none' } }, [h('span', { html: iconSvg('check', 14) }), '完成分区']);
    const cancelDrawBtn = h('button', { class: 'btn btn-ghost btn-sm', style: { display: 'none' } }, '取消绘制');
    const addRegionBtn = h('button', { class: 'btn btn-primary btn-block', onclick: () => startDraw() }, [h('span', { html: iconSvg('plus', 15) }), '新增分区（多边形）']);

    const toolSelect = h('button', { class: 'btn btn-sm active', onclick: () => setMode('select') }, [h('span', { html: iconSvg('search', 14) }), '选择 / 编辑']);
    const toolDraw = h('button', { class: 'btn btn-sm', onclick: () => startDraw() }, [h('span', { html: iconSvg('wing', 14) }), '绘制分区']);
    const toolSeg = h('div', { class: 'seg', style: { width: '100%', display: 'flex' } }, [toolSelect, toolDraw]);

    const regionList = h('div', { class: 'region-list' });
    const editorBox = h('div');

    const importBtn = h('button', { class: 'btn', style: { flex: 1 }, onclick: () => fileInput.click() }, [h('span', { html: iconSvg('upload', 15) }), '导入照片']);
    const genBtn = h('button', { class: 'btn', style: { flex: 1 }, onclick: () => void generateArt() }, [h('span', { html: iconSvg('spark', 15) }), '生成示意翅图']);
    const autoBtn = h('button', { class: 'btn btn-ghost btn-block btn-sm', onclick: async () => {
      const ok = await confirmDialog('将用标准六分区模板替换当前全部分区（自定义分区与顶点调整会丢失），确定？', '重建默认分区');
      if (!ok) return;
      spec.regions = buildDefaultRegions(spec);
      selectedIndex = spec.regions.length ? 0 : -1;
      persist(); renderList(); renderEditor(); drawOverlay();
      toast('已重建标准六分区', 'ok');
    } }, [h('span', { html: iconSvg('grid', 14) }), '恢复标准六分区']);

    const panel = h('aside', { class: 'panel control-panel' }, [
      h('header', { class: 'panel-head' }, [h('h3', { class: 'panel-title' }, [h('span', { class: 'ico', html: iconSvg('wing', 17) }), '翅面分区工作台'])]),
      h('div', { class: 'panel-body' }, [
        h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '标本'), specimenSelect]),
        h('div', { style: { display: 'flex', gap: 8 } }, [importBtn, genBtn]),
        fileInput,
        h('div', { style: { height: 10 } }),
        autoBtn,
        h('div', { style: { height: 14 } }),
        h('h4', { style: { fontSize: 12.5, color: 'var(--fg-faint)', letterSpacing: '0.14em', margin: '0 0 8px' } }, '工具'),
        toolSeg,
        h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } }, [finishBtn, cancelDrawBtn]),
        drawStatus,
        h('div', { style: { height: 14 } }),
        addRegionBtn,
        h('div', { style: { height: 16 } }),
        h('h4', { style: { fontSize: 12.5, color: 'var(--fg-faint)', letterSpacing: '0.14em', margin: '0 0 8px' } }, `分区列表（${spec.regions.length}）`),
        regionList,
        h('div', { style: { height: 16 } }),
        h('h4', { style: { fontSize: 12.5, color: 'var(--fg-faint)', letterSpacing: '0.14em', margin: '0 0 8px' } }, '区域属性'),
        editorBox,
      ]),
    ]);

    const layout = h('div', { class: 'wing-layout' }, [stage, panel]);
    root.append(h('div', { class: 'page' }, [layout]));

    /* ---------------- 数据/图片 ---------------- */
    function loadImage(): void {
      const url = spec.wingImage?.url;
      if (url) { baseImg.src = url; baseImg.style.display = 'block'; emptyState.style.display = 'none'; }
      else { baseImg.removeAttribute('src'); baseImg.style.display = 'none'; emptyState.style.display = 'flex'; }
    }

    function persist(): void {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => { void store.save(spec); }, 400);
    }

    async function generateArt(): Promise<void> {
      try {
        const c = renderWingCanvas(spec, 1000);
        const blob = await canvasToJpegBlob(c, 0.92);
        const url = URL.createObjectURL(blob);
        spec.wingImage = { blob, mime: 'image/jpeg', width: 1000, height: 1000, url };
        await store.save(spec);
        loadImage();
        drawOverlay();
        toast('已生成与分区对齐的程序翅图', 'ok');
      } catch (err) {
        console.error(err);
        toast('翅图生成失败', 'error');
      }
    }

    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      try {
        const asset = await processImportedImage(f);
        const url = URL.createObjectURL(asset.blob);
        spec.wingImage = { ...asset, url };
        await store.save(spec);
        loadImage();
        drawOverlay();
        toast('照片已导入并裁剪到工作画布', 'ok');
      } catch (err) {
        console.error(err);
        toast('图片导入失败', 'error');
      }
    });

    specimenSelect.addEventListener('change', () => {
      const next = store.getById(specimenSelect.value);
      if (!next) return;
      store.select(next.id);
      spec = next;
      selectedIndex = spec.regions.length ? 0 : -1;
      draft = null; mode = 'select';
      setMode('select');
      loadImage(); renderList(); renderEditor(); drawOverlay();
    });

    /* ---------------- 模式与绘制 ---------------- */
    function setMode(m: 'select' | 'draw'): void {
      mode = m;
      toolSelect.classList.toggle('active', m === 'select');
      toolDraw.classList.toggle('active', m === 'draw');
      canvas.style.cursor = m === 'draw' ? 'crosshair' : 'default';
      finishBtn.style.display = m === 'draw' && draft && draft.length >= 3 ? 'inline-flex' : 'none';
      cancelDrawBtn.style.display = m === 'draw' ? 'inline-flex' : 'none';
      drawStatus.textContent = m === 'draw'
        ? (draft ? `已采 ${draft.length} 个顶点：点击继续，双击/回车完成，Esc 取消` : '在图上依次点击多边形顶点，围绕一个翅面分区')
        : '选择模式：点击分区选中，拖动白色顶点可调整边界';
      if (m === 'select') draft = null;
      drawOverlay();
    }

    function startDraw(): void {
      draft = [];
      setMode('draw');
    }

    function finishDraft(): void {
      if (!draft || draft.length < 3) { toast('至少需要 3 个顶点', 'error'); return; }
      const region: WingRegion = {
        id: `r-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`,
        name: `自定义分区 ${spec.regions.length + 1}`,
        kind: 'structural',
        points: draft.map((p) => [...p] as Pt),
        pigment: '#0c0a12',
        pigmentMix: 0.2,
        priority: 1,
      };
      spec.regions.push(region);
      selectedIndex = spec.regions.length - 1;
      draft = null;
      mode = 'select';
      setMode('select');
      persist(); renderList(); renderEditor(); drawOverlay();
      toast('分区已创建，可在右侧调整属性', 'ok');
    }

    finishBtn.addEventListener('click', finishDraft);
    cancelDrawBtn.addEventListener('click', () => { draft = null; setMode('select'); });

    const eventPos = (e: PointerEvent | MouseEvent): Pt => {
      const rect = canvas.getBoundingClientRect();
      return [
        ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE,
        ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE,
      ];
    };

    function hitVertex(p: Pt): { index: number; vertex: number } | null {
      if (selectedIndex < 0) return null;
      const r = spec.regions[selectedIndex];
      if (!r) return null;
      for (let i = 0; i < r.points.length; i++) {
        if (Math.hypot(r.points[i][0] - p[0], r.points[i][1] - p[1]) < 16) return { index: selectedIndex, vertex: i };
      }
      return null;
    }

    function hitRegion(p: Pt): number {
      let best = -1, bestPri = -Infinity;
      spec.regions.forEach((r, i) => {
        if (pointInPolygon(p[0], p[1], r.points)) {
          const pri = r.priority ?? 0;
          if (pri >= bestPri) { bestPri = pri; best = i; }
        }
      });
      return best;
    }

    canvas.addEventListener('pointerdown', (e) => {
      const p = eventPos(e);
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件/无活动指针时忽略 */ }
      if (mode === 'draw') {
        if (!draft) draft = [];
        const d = draft;
        if (d.length >= 3 && Math.hypot(d[0][0] - p[0], d[0][1] - p[1]) < 18) { finishDraft(); return; }
        if (d.length === 0 || Math.hypot(d[d.length - 1][0] - p[0], d[d.length - 1][1] - p[1]) > 7) {
          d.push(p);
          setMode('draw');
        }
        drawOverlay();
        return;
      }
      // select 模式：先抓顶点
      const hv = hitVertex(p);
      if (hv) { drag = { type: 'vertex', index: hv.index, vertex: hv.vertex }; return; }
      const idx = hitRegion(p);
      if (idx >= 0) { selectedIndex = idx; renderList(); renderEditor(); drawOverlay(); }
    });

    canvas.addEventListener('pointermove', (e) => {
      const p = eventPos(e);
      hover = p;
      if (drag?.type === 'vertex') {
        const r = spec.regions[drag.index];
        if (r) { r.points[drag.vertex] = [Math.round(p[0]), Math.round(p[1])]; drawOverlay(); }
        return;
      }
      if (mode === 'draw') drawOverlay();
    });

    const endDrag = () => {
      if (drag?.type === 'vertex') { persist(); renderList(); }
      drag = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('dblclick', () => { if (mode === 'draw') finishDraft(); });

    const onKey = (e: KeyboardEvent) => {
      if (mode !== 'draw') return;
      if (e.key === 'Enter') { e.preventDefault(); finishDraft(); }
      if (e.key === 'Escape') { draft = null; setMode('select'); }
    };
    window.addEventListener('keydown', onKey);

    /* ---------------- 覆盖层绘制 ---------------- */
    function drawOverlay(): void {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== CANVAS_SIZE * dpr) { canvas.width = CANVAS_SIZE * dpr; canvas.height = CANVAS_SIZE * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

      // 分区填充与边界（按优先级排序绘制）
      const order = spec.regions.map((r, i) => ({ r, i })).sort((a, b) => (a.r.priority ?? 0) - (b.r.priority ?? 0));
      for (const { r, i } of order) {
        if (r.points.length < 3) continue;
        const isSel = i === selectedIndex;
        const fill = regionDisplayHex(spec, r, 0);
        ctx.beginPath();
        ctx.moveTo(r.points[0][0], r.points[0][1]);
        for (let k = 1; k < r.points.length; k++) ctx.lineTo(r.points[k][0], r.points[k][1]);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.globalAlpha = isSel ? 0.26 : 0.16;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = isSel ? '#58c7ff' : 'rgba(226,232,240,0.5)';
        ctx.lineWidth = isSel ? 4 : 2.4;
        ctx.setLineDash(isSel ? [] : [10, 7]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 选中分区顶点手柄
      if (selectedIndex >= 0) {
        const r = spec.regions[selectedIndex];
        if (r) {
          for (const pt of r.points) {
            ctx.beginPath(); ctx.arc(pt[0], pt[1], 7, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff'; ctx.fill();
            ctx.strokeStyle = '#2b9fd8'; ctx.lineWidth = 2.5; ctx.stroke();
          }
        }
      }

      // 绘制中的草稿
      if (draft && draft.length) {
        ctx.beginPath();
        ctx.moveTo(draft[0][0], draft[0][1]);
        for (let k = 1; k < draft.length; k++) ctx.lineTo(draft[k][0], draft[k][1]);
        if (hover) ctx.lineTo(hover[0], hover[1]);
        ctx.strokeStyle = '#58c7ff'; ctx.lineWidth = 3; ctx.setLineDash([8, 6]); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(88,199,255,0.12)';
        if (draft.length >= 3) { ctx.closePath(); ctx.fill(); }
        for (const pt of draft) {
          ctx.beginPath(); ctx.arc(pt[0], pt[1], 6, 0, Math.PI * 2);
          ctx.fillStyle = '#58c7ff'; ctx.fill();
        }
        // 闭合提示点
        if (draft.length >= 3) {
          ctx.beginPath(); ctx.arc(draft[0][0], draft[0][1], 12, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(88,199,255,0.7)'; ctx.lineWidth = 2; ctx.stroke();
        }
      }
    }

    /* ---------------- 分区列表与属性编辑 ---------------- */
    function renderList(): void {
      regionList.replaceChildren(...spec.regions.map((r, i) => {
        const swatch = h('span', { class: 'region-swatch', style: { background: regionDisplayHex(spec, r, 0) } });
        const item = h('div', {
          class: `region-item${i === selectedIndex ? ' active' : ''}`,
          role: 'button', tabindex: '0',
          onclick: () => { selectedIndex = i; setMode('select'); renderList(); renderEditor(); drawOverlay(); },
          onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') { selectedIndex = i; renderList(); renderEditor(); drawOverlay(); } },
        }, [
          swatch,
          h('div', null, [h('div', { class: 'r-name' }, r.name), h('div', { class: 'r-kind' }, `${KIND_LABEL[r.kind]} · 混合 ${Math.round(r.pigmentMix * 100)}%`)]),
          h('div', { class: 'r-actions' }, [
            h('button', { class: 'icon-btn', title: '删除分区', onclick: async (e: Event) => {
              e.stopPropagation();
              const ok = await confirmDialog(`删除分区「${r.name}」？`, '删除分区');
              if (!ok) return;
              spec.regions.splice(i, 1);
              if (selectedIndex >= spec.regions.length) selectedIndex = spec.regions.length - 1;
              persist(); renderList(); renderEditor(); drawOverlay();
              toast('分区已删除', 'ok');
            } }, h('span', { html: iconSvg('trash', 14) })),
          ]),
        ]);
        return item;
      }));
    }

    function renderEditor(): void {
      editorBox.replaceChildren();
      const r = selectedIndex >= 0 ? spec.regions[selectedIndex] : undefined;
      if (!r) {
        editorBox.append(h('p', { class: 'hint' }, '在左侧画布点击或绘制一个分区后，可在此命名、选择类型、设置色素色与混合比例，并为该区域单独指定鳞片层数/间距。'));
        return;
      }

      const nameInput = h('input', { class: 'text-input', value: r.name }) as HTMLInputElement;
      nameInput.addEventListener('input', () => { r.name = nameInput.value; renderList(); persist(); });

      const kindSelect = h('select', { class: 'text-input' }) as HTMLSelectElement;
      for (const k of KINDS) kindSelect.append(h('option', { value: k, selected: r.kind === k }, KIND_LABEL[k]));
      kindSelect.addEventListener('change', () => { r.kind = kindSelect.value as RegionKind; renderList(); persist(); drawOverlay(); });

      const colorInput = h('input', { type: 'color', value: r.pigment }) as HTMLInputElement;
      const hexInput = h('input', { class: 'text-input', value: r.pigment, style: { fontFamily: 'var(--mono)', width: 104 } }) as HTMLInputElement;
      const syncColor = (v: string) => { r.pigment = v; colorInput.value = /^#[0-9a-fA-F]{6}$/.test(v) ? v : r.pigment; hexInput.value = r.pigment; renderList(); drawOverlay(); persist(); };
      colorInput.addEventListener('input', () => syncColor(colorInput.value));
      hexInput.addEventListener('change', () => syncColor(hexInput.value.trim()));

      const mixField = makeMixSlider(r.pigmentMix, (v) => { r.pigmentMix = v; mixValue.textContent = `${Math.round(v * 100)}%`; renderList(); drawOverlay(); persist(); });
      const mixValue = mixField.valueEl;

      const overrideOn = h('input', { type: 'checkbox', checked: !!r.scaleOverride }) as HTMLInputElement;
      const ovLayers = sliderField({ label: '区域层数 N 覆盖', min: 2, max: 20, value: r.scaleOverride?.layers ?? spec.scale.layers, onInput: (v) => { r.scaleOverride = { ...r.scaleOverride, layers: v }; overrideOn.checked = true; persist(); } });
      const ovSpacing = sliderField({ label: '区域层间距 d 覆盖', min: 50, max: 250, value: r.scaleOverride?.spacing ?? spec.scale.spacing, unit: ' nm', onInput: (v) => { r.scaleOverride = { ...r.scaleOverride, spacing: v }; overrideOn.checked = true; persist(); } });
      overrideOn.addEventListener('change', () => {
        if (overrideOn.checked) r.scaleOverride = { layers: ovLayers.input.valueAsNumber, spacing: ovSpacing.input.valueAsNumber };
        else delete r.scaleOverride;
        persist();
      });

      const noteInput = h('textarea', { class: 'text-input', placeholder: '分区备注（可选）' }, r.note ?? '') as HTMLTextAreaElement;
      noteInput.addEventListener('input', () => { r.note = noteInput.value; persist(); });

      editorBox.append(
        h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '分区名称'), nameInput]),
        h('div', { class: 'form-grid' }, [
          h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '类型'), kindSelect]),
          h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '色素色'), h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } }, [colorInput, hexInput])]),
        ]),
        mixField.row,
        h('div', { class: 'field', style: { flexDirection: 'row', alignItems: 'center', gap: 8 } }, [overrideOn, h('label', { style: { fontSize: 12.5, color: 'var(--fg-dim)', cursor: 'pointer' } }, '为该分区单独覆盖鳞片结构参数')]),
        ovLayers.row, ovSpacing.row,
        h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '备注'), noteInput]),
      );
    }

    function makeMixSlider(value: number, onInput: (v: number) => void) {
      return sliderField({ label: '色素混合度（0=纯结构色，1=纯色素色）', min: 0, max: 1, step: 0.01, value, format: (v) => `${Math.round(v * 100)}%`, onInput });
    }

    /* ---------------- 启动 ---------------- */
    loadImage();
    renderList();
    renderEditor();
    setMode('select');
    drawOverlay();

    return {
      destroy() {
        ro.disconnect();
        window.removeEventListener('keydown', onKey);
        window.clearTimeout(saveTimer);
      },
    };
  },
};
