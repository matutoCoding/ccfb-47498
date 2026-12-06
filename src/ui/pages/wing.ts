/** 翅面页：照片导入 + 归一化 UV 多边形分区 + 导出档案。 */
import type { Specimen, WingRegion } from '../../types.ts';
import { confirmDialog, el, toast } from '../dom.ts';
import { makeThumb, uid } from '../../core/util.ts';
import { defaultPigment, defaultStructure } from '../../core/seeds.ts';
import { exportArchive } from '../../core/export.ts';
import { store } from '../store.ts';
import { emptyState } from '../shared.ts';

const W = 640;
const H = 480;

export function wingPage(container: HTMLElement): () => void {
  let editing: Specimen | null = null;
  let activeRegionId: string | null = null;
  let drawing = false;

  const canvas = el('canvas', { class: 'wing-canvas', width: W, height: H }) as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const fileInput = el('input', { type: 'file', accept: 'image/*', hidden: true }) as HTMLInputElement;
  const regionListEl = el('div', { class: 'region-list' });
  const hintEl = el('p', { class: 'muted small', text: '在翅面图上单击添加顶点，双击闭合多边形。' });

  const wrap = el('div', { class: 'page wing-page' });

  function current(): Specimen | undefined {
    return store.selected;
  }

  function activeRegion(): WingRegion | undefined {
    return editing?.regions.find((r) => r.id === activeRegionId);
  }

  function redraw(): void {
    const sp = current();
    ctx.clearRect(0, 0, W, H);
    // 翅面底
    ctx.fillStyle = '#11151d';
    ctx.fillRect(0, 0, W, H);
    if (sp?.photo) {
      // 照片由 <img> 异步绘制
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, W, H);
        drawPolygons();
      };
      img.src = URL.createObjectURL(sp.photo!.blob);
    } else {
      drawWingHint();
      drawPolygons();
    }
  }

  function drawWingHint(): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(127,212,255,0.5)';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(W / 2, H / 2 + 10, W * 0.4, H * 0.42, -0.12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.font = '14px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('未导入照片 —— 可直接在此轮廓内分区', W / 2, H / 2);
    ctx.restore();
  }

  function drawPolygons(): void {
    const sp = current();
    if (!sp) return;
    sp.regions.forEach((r, idx) => {
      const color = PALETTE[idx % PALETTE.length];
      const isActive = r.id === activeRegionId;
      ctx.beginPath();
      r.polygon.forEach((p, i) => {
        const x = p.x * W;
        const y = (1 - p.y) * H;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = color.fill;
      ctx.fill();
      ctx.strokeStyle = color.line;
      ctx.lineWidth = isActive ? 3 : 1.5;
      ctx.stroke();
      // 顶点
      if (isActive) {
        ctx.fillStyle = '#fff';
        for (const p of r.polygon) {
          ctx.beginPath();
          ctx.arc(p.x * W, (1 - p.y) * H, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // 名称
      const cx = r.polygon.reduce((s, p) => s + p.x, 0) / r.polygon.length;
      const cy = r.polygon.reduce((s, p) => s + p.y, 0) / r.polygon.length;
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 13px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(r.name, cx * W, (1 - cy) * H);
    });
  }

  function toUv(e: MouseEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = 1 - (e.clientY - rect.top) / rect.height;
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  }

  canvas.addEventListener('click', (e) => {
    const sp = current();
    if (!sp || !drawing) return;
    let r = activeRegion();
    if (!r) {
      r = {
        id: uid('rg'),
        name: `分区 ${sp.regions.length + 1}`,
        polygon: [],
        structural: true,
        structure: defaultStructure(),
        pigment: defaultPigment(),
        mix: 0.9,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      sp.regions.push(r);
      activeRegionId = r.id;
    }
    r.polygon.push(toUv(e));
    r.updatedAt = Date.now();
    redraw();
    renderList();
  });

  canvas.addEventListener('dblclick', async () => {
    const r = activeRegion();
    const sp = current();
    if (!r || !sp || r.polygon.length < 3) {
      toast('至少需要 3 个顶点才能闭合分区', 'error');
      return;
    }
    drawing = false;
    await store.saveSpecimen(sp);
    toast(`分区「${r.name}」已保存`, 'ok');
  });

  fileInput.addEventListener('change', async () => {
    const sp = current();
    const f = fileInput.files?.[0];
    if (!sp || !f) return;
    try {
      const thumb = await makeThumb(f);
      sp.photo = { blob: f, mime: f.type, thumbDataUrl: thumb.dataUrl, width: thumb.width, height: thumb.height };
      await store.saveSpecimen(sp);
      redraw();
      toast('照片已导入并保存', 'ok');
    } catch (e) {
      toast(`照片导入失败：${(e as Error).message}`, 'error');
    }
    fileInput.value = '';
  });

  function renderList(): void {
    const sp = current();
    regionListEl.replaceChildren();
    if (!sp) {
      regionListEl.append(emptyState('请先在标本页选择一件标本'));
      return;
    }
    sp.regions.forEach((r, idx) => {
      const color = PALETTE[idx % PALETTE.length];
      const row = el('div', { class: `region-row ${r.id === activeRegionId ? 'active' : ''}` },
        el('span', { class: 'region-dot', style: `background:${color.line}` }),
        el('div', { class: 'region-info' },
          el('strong', { text: r.name }),
          el('span', { class: 'muted small', text: `${r.polygon.length} 顶点 · ${r.structural ? '结构色' : '纯色素'} · 混合${Math.round(r.mix * 100)}%` }),
        ),
        el('button', { class: 'btn btn-sm btn-danger', text: '删' }),
      );
      row.addEventListener('click', () => {
        activeRegionId = r.id;
        drawing = false;
        redraw();
        renderList();
      });
      row.querySelector('button')!.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirmDialog(`删除分区「${r.name}」？`)) return;
        sp.regions = sp.regions.filter((x) => x.id !== r.id);
        if (activeRegionId === r.id) activeRegionId = null;
        await store.saveSpecimen(sp);
        redraw();
        renderList();
      });
      regionListEl.append(row);
    });
  }

  const side = el('aside', { class: 'side-panel' },
    el('section', { class: 'panel' },
      el('h3', { text: '翅面照片' }),
      el('button', { class: 'btn btn-block', text: '导入照片' }),
      el('p', { class: 'muted small', text: '支持 JPG/PNG，原图存 IndexedDB，导出档案时内嵌。' }),
    ),
    el('section', { class: 'panel' },
      el('h3', { text: '分区' }),
      el('button', { class: 'btn btn-block btn-primary', text: '新建分区（单击描点）' }),
      hintEl,
      regionListEl,
    ),
    el('section', { class: 'panel' },
      el('h3', { text: '档案' }),
      el('button', { class: 'btn btn-block', text: '导出标本档案 (.json)' }),
    ),
  );
  const [importBtn, drawBtn, exportBtn] = side.querySelectorAll('button');
  importBtn.addEventListener('click', () => fileInput.click());
  drawBtn.addEventListener('click', () => {
    activeRegionId = null;
    drawing = true;
    toast('单击添加顶点，双击闭合', 'info');
  });
  exportBtn.addEventListener('click', async () => {
    const sp = current();
    if (!sp) return;
    await exportArchive(sp);
    toast('档案已导出', 'ok');
  });

  function mount(): () => void {
    editing = current() ?? null;
    activeRegionId = editing?.regions[0]?.id ?? null;
    wrap.append(el('div', { class: 'canvas-shell' }, canvas), side, fileInput);
    container.append(wrap);
    redraw();
    renderList();
    const unsub = store.subscribe(() => {
      redraw();
      renderList();
    });
    return () => {
      unsub();
      container.replaceChildren();
    };
  }

  return mount();
}

const PALETTE = [
  { fill: 'rgba(127,212,255,0.22)', line: '#7fd4ff' },
  { fill: 'rgba(255,209,102,0.22)', line: '#ffd166' },
  { fill: 'rgba(255,123,156,0.22)', line: '#ff7b9c' },
  { fill: 'rgba(126,231,135,0.22)', line: '#7ee787' },
  { fill: 'rgba(196,159,255,0.22)', line: '#c49fff' },
  { fill: 'rgba(255,159,102,0.22)', line: '#ff9f66' },
];
