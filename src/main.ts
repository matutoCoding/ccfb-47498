/**
 * main.ts — 应用入口：外壳、哈希路由、IndexedDB 播种、全局调试 API
 */
import './styles.css';
import { h } from './ui/dom';
import { iconSvg, brandMarkSvg } from './ui/icons';
import { store } from './state/store';
import { sceneRuntime } from './state/runtime';
import {
  braggPeakNm, findPeakWavelength, reflectanceSpectrum, runFormulaCheck,
  DEFAULT_SCALE_PARAMS,
} from './core/optics';
import type { PageHandle, PageModule } from './pages/types';
import { specimensPage } from './pages/specimens';
import { wingPage } from './pages/wing';
import { structurePage } from './pages/structure';
import { previewPage } from './pages/preview';
import { microPage } from './pages/micro';
import { tourPage } from './pages/tour';

interface RouteDef {
  path: string;
  label: string;
  sub: string;
  icon: string;
  mod: PageModule;
}

const ROUTES: RouteDef[] = [
  { path: 'specimens', label: '标本档案', sub: '物种 · 采集地 · 翅展', icon: 'specimens', mod: specimensPage },
  { path: 'wing', label: '翅面分区', sub: '照片导入 · 区域划分', icon: 'wing', mod: wingPage },
  { path: 'structure', label: '鳞片结构', sub: '脊纹层数 · 层间距', icon: 'layers', mod: structurePage },
  { path: 'preview', label: '显色预览', sub: '视角光源实时变化', icon: 'eye', mod: previewPage },
  { path: 'micro', label: '显微视图', sub: '鳞片排列层级', icon: 'micro', mod: microPage },
  { path: 'tour', label: '导览模式', sub: '自动转动 · 讲解', icon: 'tour', mod: tourPage },
];

const app = document.getElementById('app')!;

/* ---------------- 外壳 ---------------- */

const navTabs: HTMLAnchorElement[] = [];
const nav = h('nav', { class: 'app-nav', 'aria-label': '主导航' });
for (const r of ROUTES) {
  const tab = h('a', { class: 'nav-tab', href: `#/${r.path}`, dataset: { route: r.path } }, [
    h('span', { html: iconSvg(r.icon, 19) }),
    h('span', null, [h('span', null, r.label), h('span', { class: 'nav-sub' }, r.sub)]),
  ]) as HTMLAnchorElement;
  nav.append(tab);
  navTabs.push(tab);
}

const dbDot = h('span', { class: 'status-dot busy' });
const dbText = h('span', null, '标本库初始化中…');
const header = h('header', { class: 'app-header' }, [
  h('div', { class: 'brand' }, [
    h('span', { html: brandMarkSvg(42) }),
    h('div', { class: 'brand-text' }, [
      h('h1', null, '鳞光 · 鳞片结构色展示系统'),
      h('p', null, 'SCALE CHROMIA · 昆虫馆结构色数字展项'),
    ]),
  ]),
  h('div', { class: 'header-right' }, [
    h('span', { class: 'status-chip', title: '标本档案存储于浏览器 IndexedDB' }, [dbDot, dbText]),
    h('span', { class: 'status-chip' }, [h('span', { html: iconSvg('spark', 14) }), 'WebGL2 · 自研干涉']),
  ]),
]);

const pageRoot = h('main', { id: 'page-root' });
app.append(header, nav, pageRoot);

/* ---------------- 启动遮罩 ---------------- */

const bootBar = h('div', { class: 'boot-progress-bar' });
const bootName = h('p', null, '正在初始化…');
const bootOverlay = h('div', { class: 'boot-overlay', id: 'boot-overlay' }, [
  h('div', { class: 'boot-card' }, [
    h('div', { html: brandMarkSvg(74) }),
    h('h2', null, '鳞 光'),
    bootName,
    h('div', { class: 'boot-progress-track' }, [bootBar]),
    h('div', { class: 'boot-note' }, '首次启动将生成 12 件测试标本的翅面图像并写入 IndexedDB'),
  ]),
]);
document.body.append(bootOverlay);

/* ---------------- 路由 ---------------- */

let currentHandle: PageHandle | null = null;

function parseHash(): { path: string; query: URLSearchParams } {
  const raw = location.hash.replace(/^#/, '');
  const [p = 'specimens', q = ''] = raw.split('?');
  return { path: p.replace(/^\//, '') || 'specimens', query: new URLSearchParams(q) };
}

function renderRoute(): void {
  const { path, query } = parseHash();
  const route = ROUTES.find((r) => r.path === path) ?? ROUTES[0];

  const id = query.get('id');
  if (id && store.specimens.some((s) => s.id === id)) store.select(id);

  for (const tab of navTabs) {
    tab.classList.toggle('active', tab.dataset.route === route.path);
    if (tab.dataset.route === route.path) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }

  currentHandle?.destroy?.();
  currentHandle = null;
  sceneRuntime.setProvider(null);
  pageRoot.replaceChildren();

  const ret = route.mod.mount({
    root: pageRoot,
    query,
    navigate: (hash: string) => {
      location.hash = hash;
    },
  });
  currentHandle = ret ?? null;
}

window.addEventListener('hashchange', renderRoute);

/* ---------------- 调试/自动化 API ---------------- */

window.__SCALE_CHROMIA__ = {
  version: '1.0.0',
  getSpecimens: async () => store.specimens,
  getSceneStats: () => sceneRuntime.getStats(),
  optics: {
    bragg: (spacing: number, layers = DEFAULT_SCALE_PARAMS.layers, thetaDeg = 0) =>
      braggPeakNm({ ...DEFAULT_SCALE_PARAMS, layers, spacing }, (thetaDeg * Math.PI) / 180),
    tmmPeak: (spacing: number, layers = DEFAULT_SCALE_PARAMS.layers) => {
      const p = { ...DEFAULT_SCALE_PARAMS, layers, spacing };
      const spec = reflectanceSpectrum(p, 0, { lMin: 360, lMax: 820, step: 1 });
      return findPeakWavelength(spec.lambda, spec.r).peak;
    },
    check: () => runFormulaCheck(),
  },
};

/* ---------------- 启动 ---------------- */

async function boot(): Promise<void> {
  try {
    await store.init();
    dbDot.classList.remove('busy');
    dbText.textContent = `IndexedDB 已就绪 · ${store.specimens.length} 件标本`;
  } catch (err) {
    console.error(err);
    dbDot.classList.remove('busy');
    dbDot.style.background = 'var(--bad)';
    dbDot.style.boxShadow = '0 0 8px var(--bad)';
    dbText.textContent = '本地数据库初始化失败';
  }

  if (!location.hash) location.hash = '#/specimens';
  renderRoute();

  bootBar.style.width = '100%';
  setTimeout(() => bootOverlay.classList.add('hidden'), 350);
  setTimeout(() => bootOverlay.remove(), 900);

  console.log(
    '%c[鳞光 ScaleChromia] 系统就绪',
    'color:#58c7ff;font-weight:bold',
    '\n自动化校验 API：window.__SCALE_CHROMIA__.optics.check()\n实时场景 FPS：window.__SCALE_CHROMIA__.getSceneStats()',
  );
}

// 播种进度挂到 store 事件上
store.subscribe(() => {
  if (store.seeding) {
    const { done, total, name } = store.seedProgress;
    bootBar.style.width = `${Math.round((done / total) * 100)}%`;
    bootName.textContent = `正在生成翅图 ${done}/${total} · ${name}`;
  }
});

void boot();
