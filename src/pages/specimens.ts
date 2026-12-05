/** pages/specimens.ts — 标本档案页：列表 / 检索 / 录入 / 详情 / 导出 / 导入 / 重置 */
import { h, toast, modal, confirmDialog } from '../ui/dom';
import { iconSvg } from '../ui/icons';
import { store } from '../state/store';
import { resetSeedData, createBlankSpecimen } from '../data/seed';
import { exportSpecimenArchive, exportAllArchives, parseArchiveFile } from '../data/archive';
import { attachImageUrl } from '../data/db';
import { structuralColorHex, braggPeakNm } from '../core/optics';
import type { Specimen } from '../core/types';
import type { PageModule } from './types';

function nextCode(): string {
  let max = 12;
  for (const s of store.specimens) {
    const m = /SCM-(\d+)/.exec(s.code);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `SCM-${String(max + 1).padStart(3, '0')}`;
}

function specCard(s: Specimen, onOpen: () => void): HTMLElement {
  const peakHex = structuralColorHex(s.scale, 0);
  const peakNm = Math.round(braggPeakNm(s.scale, 0));
  const img = s.wingImage?.url
    ? h('img', { src: s.wingImage.url, alt: `${s.nameCn} 翅面图`, loading: 'lazy' })
    : h('div', { style: { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fg-faint)' }, html: iconSvg('wing', 44) });

  const card = h('article', { class: 'spec-card', tabindex: '0', role: 'button', 'aria-label': `查看 ${s.nameCn} 档案` }, [
    h('div', { class: 'spec-thumb' }, [
      img,
      h('span', { class: 'spec-code' }, s.code),
      h('span', { class: 'spec-peak', style: { color: peakHex } }, [
        h('i', { style: { background: peakHex, color: peakHex } }),
        `λ≈${peakNm}nm`,
      ]),
    ]),
    h('div', { class: 'spec-body' }, [
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' } }, [
        h('span', { class: 'spec-name' }, s.nameCn),
        h('span', { class: 'spec-latin' }, s.nameLa),
      ]),
      h('div', { class: 'spec-meta' }, [
        h('span', null, [h('span', { class: 'mk', html: iconSvg('mapPin', 13) }), s.locality]),
        h('span', null, [h('span', { class: 'mk', html: iconSvg('ruler', 13) }), `翅展 ${s.wingspanMm} mm · ${s.family}`]),
      ]),
      h('div', { class: 'tag-row' }, s.tags.slice(0, 3).map((t, i) => h('span', { class: `tag${i === 0 && s.seed ? ' gold' : ''}` }, t))),
      h('div', { class: 'card-actions' }, [
        h('button', { class: 'btn btn-primary btn-sm', onclick: (e: Event) => { e.stopPropagation(); store.select(s.id); location.hash = `#/preview?id=${s.id}`; } }, [h('span', { html: iconSvg('eye', 14) }), '显色预览']),
        h('button', { class: 'btn btn-sm', onclick: (e: Event) => { e.stopPropagation(); store.select(s.id); location.hash = `#/wing?id=${s.id}`; } }, [h('span', { html: iconSvg('wing', 14) }), '翅面分区']),
        h('button', { class: 'btn btn-ghost btn-sm icon-btn', title: '导出档案', onclick: (e: Event) => { e.stopPropagation(); void exportSpecimenArchive(s).then(() => toast('档案 JSON 已导出', 'ok')); } }, h('span', { html: iconSvg('download', 15) })),
      ]),
    ]),
  ]);
  card.addEventListener('click', onOpen);
  card.addEventListener('keydown', (e) => { if (e.key === 'Enter') onOpen(); });
  return card;
}

function openDetail(s: Specimen): void {
  const peakHex = structuralColorHex(s.scale, 0);
  const body = h('div', null, [
    h('div', { class: 'detail-grid' }, [
      h('div', { class: 'detail-hero' }, s.wingImage?.url
        ? h('img', { src: s.wingImage.url, alt: s.nameCn })
        : h('div', { style: { aspectRatio: '1', display: 'grid', placeItems: 'center', color: 'var(--fg-faint)', html: iconSvg('wing', 80) } })),
      h('div', null, [
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 } }, [
          h('h2', { style: { margin: 0, fontSize: 22 } }, s.nameCn),
          h('span', { class: 'tag gold' }, s.code),
          s.seed ? h('span', { class: 'tag' }, '内置测试标本') : h('span', { class: 'tag' }, '用户录入'),
        ]),
        h('div', { class: 'spec-latin', style: { fontSize: 15, marginBottom: 14 } }, s.nameLa),
        h('div', { class: 'kv-list' }, [
          h('div', { class: 'k' }, '科属'), h('div', { class: 'v' }, s.family),
          h('div', { class: 'k' }, '采集地'), h('div', { class: 'v' }, s.locality),
          h('div', { class: 'k' }, '翅展'), h('div', { class: 'v' }, `${s.wingspanMm} mm`),
          h('div', { class: 'k' }, '采集年份'), h('div', { class: 'v' }, String(s.collectedYear)),
          h('div', { class: 'k' }, '采集/录入'), h('div', { class: 'v' }, s.collector),
          h('div', { class: 'k' }, '鳞片模型'), h('div', { class: 'v' }, `N=${s.scale.layers} · d=${s.scale.spacing}nm · d_c=${s.scale.chitinNm}nm · n=${s.scale.nChitin}`),
          h('div', { class: 'k' }, '正入射峰'), h('div', { class: 'v', style: { color: peakHex } }, `≈ ${Math.round(braggPeakNm(s.scale, 0))} nm（${peakHex}）`),
          h('div', { class: 'k' }, '分区数'), h('div', { class: 'v' }, `${s.regions.length} 个`),
        ]),
        h('p', { style: { color: 'var(--fg-dim)', fontSize: 13.5, marginTop: 14 } }, s.description),
        h('div', { class: 'tag-row', style: { marginTop: 10 } }, s.tags.map((t) => h('span', { class: 'tag' }, t))),
      ]),
    ]),
  ]);

  const exportBtn = h('button', { class: 'btn btn-gold', onclick: () => { void exportSpecimenArchive(s).then(() => toast('档案 JSON（含翅图）已导出', 'ok')); } }, [h('span', { html: iconSvg('download', 16) }), '导出标本档案']);
  const wingBtn = h('button', { class: 'btn btn-primary', onclick: () => { close(); store.select(s.id); location.hash = `#/wing?id=${s.id}`; } }, [h('span', { html: iconSvg('wing', 16) }), '翅面分区']);
  const previewBtn = h('button', { class: 'btn', onclick: () => { close(); store.select(s.id); location.hash = `#/preview?id=${s.id}`; } }, [h('span', { html: iconSvg('eye', 16) }), '显色预览']);
  const delBtn = h('button', { class: 'btn btn-danger', style: { marginRight: 'auto' }, onclick: async () => {
    const ok = await confirmDialog(`确定删除标本「${s.nameCn}（${s.code}）」及其翅图与分区数据吗？此操作不可撤销。`, '删除标本');
    if (!ok) return;
    await store.remove(s.id);
    close();
    toast('标本已删除', 'ok');
  } }, [h('span', { html: iconSvg('trash', 15) }), '删除']);
  const footer = h('div', { class: 'modal-actions', style: { width: '100%', justifyContent: 'flex-start', flexWrap: 'wrap' } }, [delBtn, previewBtn, wingBtn, exportBtn]);
  const close = modal({ title: '标本档案', body, footer, width: 860 });
}

function openNewSpecimen(): void {
  const code = nextCode();
  const nameCn = h('input', { class: 'text-input', placeholder: '例如：蓝闪蝶（中文正式名）', required: true });
  const nameLa = h('input', { class: 'text-input', placeholder: '例如：Morpho menelaus' });
  const locality = h('input', { class: 'text-input', placeholder: '例如：巴西 · 亚马孙州' });
  const wingspan = h('input', { class: 'text-input', type: 'number', min: '1', max: '300', placeholder: '单位 mm，如 150' });
  const family = h('input', { class: 'text-input', placeholder: '例如：蛱蝶科 闪蝶亚科' });
  const year = h('input', { class: 'text-input', type: 'number', value: String(new Date().getFullYear()) });
  const collector = h('input', { class: 'text-input', placeholder: '采集人 / 录入人' });
  const desc = h('textarea', { class: 'text-input', placeholder: '形态、生态、结构色观察记录…' });
  const codeBox = h('input', { class: 'text-input', value: code });

  const body = h('div', null, [
    h('div', { class: 'form-grid' }, [
      h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '物种中文名 *'), nameCn]),
      h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '拉丁学名 *'), nameLa]),
      h('div', { class: 'field full' }, [h('label', { class: 'field-label' }, '采集地 *'), locality]),
      h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '翅展 (mm) *'), wingspan]),
      h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '馆藏编号'), codeBox]),
      h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '科属'), family]),
      h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '采集年份'), year]),
      h('div', { class: 'field full' }, [h('label', { class: 'field-label' }, '采集人 / 录入人'), collector]),
      h('div', { class: 'field full' }, [h('label', { class: 'field-label' }, '描述'), desc]),
    ]),
    h('p', { class: 'hint' }, '创建后将自动生成 6 个标准翅面分区与默认鳞片参数（N=8、d=104nm），可在「翅面分区」页导入照片并调整。'),
  ]);

  const submit = h('button', { class: 'btn btn-primary' }, [h('span', { html: iconSvg('check', 16) }), '建立档案并去分区']);
  const cancel = h('button', { class: 'btn btn-ghost' }, '取消');
  const footer = h('div', { class: 'modal-actions' }, [cancel, submit]);
  const close = modal({ title: '录入新标本', body, footer, width: 720 });
  cancel.onclick = () => close();
  submit.onclick = async () => {
    if (!nameCn.value.trim() || !nameLa.value.trim() || !locality.value.trim() || !wingspan.value) {
      toast('请填写中文名、拉丁名、采集地和翅展', 'error');
      return;
    }
    const spec = createBlankSpecimen({
      nameCn: nameCn.value, nameLa: nameLa.value, locality: locality.value,
      wingspanMm: Number(wingspan.value), family: family.value,
      collectedYear: Number(year.value) || new Date().getFullYear(),
      collector: collector.value, description: desc.value, code: codeBox.value.trim() || code,
    });
    await store.save(spec);
    close();
    toast(`已建立档案 ${spec.code}「${spec.nameCn}」`, 'ok');
    store.select(spec.id);
    location.hash = `#/wing?id=${spec.id}`;
  };
  setTimeout(() => nameCn.focus(), 60);
}

export const specimensPage: PageModule = {
  mount({ root }) {
    let keyword = '';
    const grid = h('div', { class: 'spec-grid' });
    const countLine = h('div', { class: 'hint', style: { margin: '0 2px 12px' } });

    const search = h('input', {
      class: 'text-input', style: { maxWidth: 340 },
      placeholder: '搜索中文名 / 拉丁名 / 采集地 / 编号 / 标签…',
      'aria-label': '搜索标本',
    }) as HTMLInputElement;
    search.addEventListener('input', () => { keyword = search.value.trim().toLowerCase(); renderGrid(); });

    const fileInput = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } }) as HTMLInputElement;
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      try {
        const list = await parseArchiveFile(f);
        for (const s of list) { attachImageUrl(s); await store.save(s); }
        toast(`已导入 ${list.length} 件档案`, 'ok');
      } catch (err) {
        console.error(err);
        toast('档案文件解析失败', 'error');
      }
    });

    const newBtn = h('button', { class: 'btn btn-primary', onclick: openNewSpecimen }, [h('span', { html: iconSvg('plus', 16) }), '录入新标本']);
    const exportAllBtn = h('button', { class: 'btn', onclick: () => { void exportAllArchives(store.specimens).then(() => toast('全集档案已导出（含翅图）', 'ok')); } }, [h('span', { html: iconSvg('download', 16) }), '导出全部']);
    const importBtn = h('button', { class: 'btn', onclick: () => fileInput.click() }, [h('span', { html: iconSvg('upload', 16) }), '导入档案']);
    const resetBtn = h('button', { class: 'btn btn-ghost', title: '清空并重建 12 件内置测试标本', onclick: async () => {
      const ok = await confirmDialog('将清空当前 IndexedDB 中的全部标本（包括你录入的数据与导入的档案），并重新生成 12 件内置测试标本。确定继续？', '重置演示数据');
      if (!ok) return;
      toast('正在重新生成 12 件测试标本…', 'info');
      const list = await resetSeedData();
      store.specimens = list;
      store.currentId = list[0]?.id ?? null;
      store.loaded = true;
      store.emit();
      toast('演示数据已重置', 'ok');
    } }, [h('span', { html: iconSvg('refresh', 15) }), '重置测试数据']);

    const page = h('div', { class: 'page' }, [
      h('div', { class: 'page-scroll' }, [
        h('div', { class: 'page-head' }, [
          h('div', null, [
            h('h2', { class: 'page-title' }, [h('span', { class: 'title-ico', html: iconSvg('specimens', 24) }), '标本档案']),
            h('p', { class: 'page-desc' }, '馆藏物种编录：物种、采集地、翅展与鳞片结构参数。12 件测试标本覆盖蓝 / 紫 / 青 / 绿 / 金结构色，全部数据存于浏览器 IndexedDB，可导出为含翅图的 JSON 档案。'),
          ]),
          h('div', { class: 'head-actions' }, [resetBtn, importBtn, exportAllBtn, newBtn]),
        ]),
        h('div', { class: 'toolbar' }, [
          h('span', { style: { color: 'var(--fg-faint)', html: iconSvg('search', 16) } }),
          search,
          countLine,
          fileInput,
        ]),
        grid,
      ]),
    ]);
    root.append(page);

    function renderGrid(): void {
      const list = store.specimens.filter((s) => {
        if (!keyword) return true;
        const hay = [s.nameCn, s.nameLa, s.locality, s.code, s.family, s.tags.join(' ')].join(' ').toLowerCase();
        return hay.includes(keyword);
      });
      countLine.textContent = `共 ${store.specimens.length} 件档案${keyword ? `，筛选出 ${list.length} 件` : ''}`;
      grid.replaceChildren(...list.map((s) => specCard(s, () => openDetail(s))));
      if (!list.length) {
        grid.replaceChildren(h('div', { class: 'empty-state', style: { gridColumn: '1 / -1' } }, [
          h('div', { class: 'big', html: iconSvg('search', 48) }),
          h('p', null, keyword ? '没有匹配的标本，换个关键词试试。' : '标本库为空，点击右上角「录入新标本」或「重置测试数据」。'),
        ]));
      }
    }

    const unsub = store.subscribe(renderGrid);
    renderGrid();

    return { destroy() { unsub(); } };
  },
};
