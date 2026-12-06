/** 标本页：列表 + 档案录入/编辑 + 导入。 */
import type { Specimen } from '../../types.ts';
import { confirmDialog, el, fieldInput, numberField, textField, toast } from '../dom.ts';
import { emptySpecimen } from '../../core/seeds.ts';
import { formatDate, parseNumber } from '../../core/util.ts';
import { readArchiveFile } from '../../core/export.ts';
import { store } from '../store.ts';
import { navigate } from '../router.ts';
import { emptyState } from '../shared.ts';

export function specimensPage(container: HTMLElement): () => void {
  const render = (): void => {
    container.replaceChildren(buildList());
  };

  function buildList(): HTMLElement {
    const wrap = el('div', { class: 'page specimens-page' });
    const head = el('div', { class: 'page-head' },
      el('div', null,
        el('h2', { text: '标本档案' }),
        el('p', { class: 'muted', text: `共 ${store.specimens.length} 件馆藏，数据存于本机 IndexedDB` }),
      ),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn', text: '＋ 录入新标本' }),
        el('button', { class: 'btn btn-ghost', text: '导入档案' }),
      ),
    );
    const [newBtn, importBtn] = head.querySelectorAll('button');
    newBtn.addEventListener('click', () => openEditor(emptySpecimen()));
    importBtn.addEventListener('click', () => fileInput.click());

    const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true }) as HTMLInputElement;
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        const sp = await readArchiveFile(f);
        await store.addSpecimen(sp);
        toast(`已导入：${sp.nameCn || sp.nameLatin}`, 'ok');
      } catch (e) {
        toast(`导入失败：${(e as Error).message}`, 'error');
      }
      fileInput.value = '';
    });

    const grid = el('div', { class: 'card-grid' });
    if (!store.specimens.length) {
      grid.append(emptyState('暂无标本，点击「录入新标本」或等待演示数据播种'));
    }
    for (const sp of store.specimens) {
      grid.append(specimenCard(sp, () => render()));
    }
    wrap.append(head, grid, fileInput);
    return wrap;
  }

  function specimenCard(sp: Specimen, changed: () => void): HTMLElement {
    const selected = sp.id === store.selectedId;
    const card = el('article', { class: `card spec-card ${selected ? 'selected' : ''}` });
    const thumb = sp.photo
      ? el('img', { class: 'spec-thumb', src: sp.photo.thumbDataUrl, alt: sp.nameCn })
      : el('div', { class: 'spec-thumb spec-thumb-ph', text: sp.nameCn.slice(0, 1) || '？' });
    const body = el('div', { class: 'spec-body' },
      el('h3', { text: sp.nameCn || '未命名标本' }),
      el('p', { class: 'latin', text: sp.nameLatin || '—' }),
      el('dl', { class: 'spec-meta' },
        el('dt', { text: '科' }), el('dd', { text: sp.family || '—' }),
        el('dt', { text: '采集地' }), el('dd', { text: sp.locality || '—' }),
        el('dt', { text: '翅展' }), el('dd', { text: sp.wingspanMm ? `${sp.wingspanMm} mm` : '—' }),
        el('dt', { text: '采集' }), el('dd', { text: formatDate(sp.collectedAt) }),
      ),
      el('p', { class: 'muted small', text: `${sp.regions.length} 个翅面分区` }),
    );
    const actions = el('div', { class: 'card-actions' },
      el('button', { class: 'btn btn-sm', text: '编辑' }),
      el('button', { class: 'btn btn-sm btn-ghost', text: '去翅面' }),
      el('button', { class: 'btn btn-sm btn-danger', text: '删除' }),
    );
    const [editBtn, wingBtn, delBtn] = actions.querySelectorAll('button');
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      store.select(sp.id);
      changed();
    });
    editBtn.addEventListener('click', () => openEditor(sp));
    wingBtn.addEventListener('click', () => {
      store.select(sp.id);
      navigate('wing');
    });
    delBtn.addEventListener('click', async () => {
      if (!confirmDialog(`确认删除标本「${sp.nameCn || sp.nameLatin}」？此操作不可撤销。`)) return;
      await store.deleteSpecimen(sp.id);
      changed();
      toast('标本已删除', 'info');
    });
    card.append(thumb, body, actions);
    return card;
  }

  function openEditor(original: Specimen): void {
    const sp = structuredClone(original);
    const overlay = el('div', { class: 'modal-overlay' });
    const nameCn = textField('中文名', sp.nameCn);
    const nameLatin = textField('拉丁学名', sp.nameLatin);
    const family = textField('科', sp.family);
    const locality = textField('采集地', sp.locality);
    const wingspan = numberField('翅展', sp.wingspanMm, { min: 0, step: 0.1, suffix: 'mm' });
    const collected = el('label', { class: 'field' },
      el('span', { text: '采集日期' }),
      el('input', { type: 'date', value: sp.collectedAt.slice(0, 10) || new Date().toISOString().slice(0, 10) }),
    );
    const recorder = textField('记录者', sp.recorder);
    const notes = el('label', { class: 'field field-col' },
      el('span', { text: '备注' }),
      el('textarea', { rows: 3, text: sp.notes }),
    );
    const dialog = el('div', { class: 'modal' },
      el('h3', { text: original.id === sp.id && store.specimens.some((x) => x.id === sp.id) ? '编辑标本' : '录入新标本' }),
      el('div', { class: 'form-grid' }, nameCn, nameLatin, family, locality, wingspan, collected, recorder),
      notes,
      el('div', { class: 'btn-row modal-actions' },
        el('button', { class: 'btn btn-ghost', text: '取消' }),
        el('button', { class: 'btn btn-primary', text: '保存' }),
      ),
    );
    const [cancelBtn, saveBtn] = dialog.querySelectorAll('button');
    overlay.append(dialog);
    document.body.append(overlay);

    cancelBtn.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
    saveBtn.addEventListener('click', async () => {
      sp.nameCn = fieldInput(nameCn).value.trim();
      sp.nameLatin = fieldInput(nameLatin).value.trim();
      sp.family = fieldInput(family).value.trim();
      sp.locality = fieldInput(locality).value.trim();
      sp.wingspanMm = parseNumber(fieldInput(wingspan).value, 0);
      sp.collectedAt = (collected.querySelector('input') as HTMLInputElement).value;
      sp.recorder = fieldInput(recorder).value.trim();
      sp.notes = (notes.querySelector('textarea') as HTMLTextAreaElement).value;
      if (!sp.nameCn && !sp.nameLatin) {
        toast('中文名和拉丁学名至少填写一项', 'error');
        return;
      }
      await store.saveSpecimen(sp);
      overlay.remove();
      render();
      toast('标本已保存', 'ok');
    });
  }

  render();
  const unsub = store.subscribe(render);
  return () => {
    unsub();
    container.replaceChildren();
  };
}
