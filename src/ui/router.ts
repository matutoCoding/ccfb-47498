/** hash 路由：#/specimens、#/wing、#/scale、#/preview、#/micro、#/guide。 */

export type RouteId = 'specimens' | 'wing' | 'scale' | 'preview' | 'micro' | 'guide';

export interface RouteDef {
  id: RouteId;
  label: string;
  icon: string;
}

export const ROUTES: RouteDef[] = [
  { id: 'specimens', label: '标本', icon: '❈' },
  { id: 'wing', label: '翅面', icon: '▱' },
  { id: 'scale', label: '鳞片结构', icon: '≋' },
  { id: 'preview', label: '显色预览', icon: '◐' },
  { id: 'micro', label: '显微视图', icon: '⊕' },
  { id: 'guide', label: '导览', icon: '▶' },
];

export function currentRoute(): RouteId {
  const h = location.hash.replace(/^#\/?/, '') as RouteId;
  return ROUTES.some((r) => r.id === h) ? h : 'specimens';
}

export function navigate(id: RouteId): void {
  if (currentRoute() === id) return;
  location.hash = `#/${id}`;
}

export function onRouteChange(fn: (id: RouteId) => void): () => void {
  const handler = () => fn(currentRoute());
  addEventListener('hashchange', handler);
  return () => removeEventListener('hashchange', handler);
}
