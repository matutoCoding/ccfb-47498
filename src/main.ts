import './styles.css';
import { ROUTES, currentRoute, navigate, onRouteChange, type RouteId } from './ui/router.ts';
import { el } from './ui/dom.ts';
import { store } from './ui/store.ts';
import { renderLoop } from './ui/render-loop.ts';
import { specimensPage } from './ui/pages/specimens.ts';
import { wingPage } from './ui/pages/wing.ts';
import { scalePage } from './ui/pages/scale.ts';
import { previewPage } from './ui/pages/preview.ts';
import { microPage } from './ui/pages/micro.ts';
import { guidePage } from './ui/pages/guide.ts';

const view = document.querySelector<HTMLElement>('#view')!;
const nav = document.querySelector<HTMLElement>('#nav')!;
const fpsBadge = document.querySelector<HTMLElement>('#fps-badge')!;
renderLoop.attachBadge(fpsBadge);

let disposePage: (() => void) | null = null;

function mountRoute(id: RouteId): void {
  disposePage?.();
  disposePage = null;
  nav.querySelectorAll<HTMLElement>('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.route === id));
  view.replaceChildren(el('div', { class: 'loading', text: '加载中…' }));
  // 给上一帧时间释放 GL 上下文
  requestAnimationFrame(() => {
    view.replaceChildren();
    switch (id) {
      case 'specimens':
        disposePage = specimensPage(view);
        break;
      case 'wing':
        disposePage = wingPage(view);
        break;
      case 'scale':
        disposePage = scalePage(view);
        break;
      case 'preview':
        disposePage = previewPage(view);
        break;
      case 'micro':
        disposePage = microPage(view);
        break;
      case 'guide':
        disposePage = guidePage(view);
        break;
    }
  });
}

function buildNav(): void {
  for (const r of ROUTES) {
    const item = el('button', { class: `nav-item ${r.id === currentRoute() ? 'active' : ''}`, 'data-route': r.id },
      el('span', { class: 'nav-icon', text: r.icon }),
      el('span', { text: r.label }),
    );
    item.addEventListener('click', () => navigate(r.id));
    nav.append(item);
  }
}

async function bootstrap(): Promise<void> {
  buildNav();
  try {
    await store.load();
  } catch (e) {
    view.replaceChildren(el('div', { class: 'panel error-panel', text: `IndexedDB 初始化失败：${(e as Error).message}` }));
    return;
  }
  if (!location.hash) location.hash = '#/specimens';
  onRouteChange((id) => mountRoute(id));
  mountRoute(currentRoute());
}

void bootstrap();
