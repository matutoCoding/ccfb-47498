/**
 * smoke-cdp.mjs — 无头 Chrome/Edge + CDP 冒烟验证（零依赖，Node 22 内置 WebSocket/fetch）
 *
 * 用法：node scripts/smoke-cdp.mjs [baseUrl]
 * 做的事：
 *  1. 启动无头浏览器，打开应用，等待 IndexedDB 播种 12 件标本；
 *  2. 依次切换 6 个路由，收集控制台错误/异常；
 *  3. 读取 window.__SCALE_CHROMIA__ 调试 API、各 3D 页实时 FPS；
 *  4. 校验结构页公式报告与 optics.check()；
 *  5. 每个页面截图到 shots/。
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dir, '..');
const baseUrl = process.argv[2] || 'http://127.0.0.1:4180/';
const shotsDir = resolve(root, 'shots');
mkdirSync(shotsDir, { recursive: true });

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const chromePath = CHROME_CANDIDATES.find((p) => {
  try { return true; } catch { return false; }
});
if (!chromePath) { console.error('未找到 Chrome/Edge，请设置 CHROME_PATH'); process.exit(2); }

const PORT = 9333;
const userData = resolve(root, 'shots', 'chrome-profile');
const args = [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${userData}`,
  '--no-first-run', '--no-default-browser-check',
  '--disable-popup-blocking',
  '--enable-unsafe-swiftshader',
  '--window-size=1600,1000',
  'about:blank',
];
console.log('[smoke] 启动浏览器:', chromePath);
const browser = spawn(chromePath, args, { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(path) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`);
  return res.json();
}

async function waitForDevTools(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { await getJson('/json/version'); return; } catch { await sleep(300); }
  }
  throw new Error('DevTools 未就绪');
}

await waitForDevTools();
// 新建一个目标页并导航到应用
const target = await getJson(`/json/new?${encodeURIComponent(baseUrl)}`).catch(async () => {
  const list = await getJson('/json/list');
  return list.find((t) => t.type === 'page');
});
const wsUrl = target.webSocketDebuggerUrl;
if (!wsUrl) throw new Error('找不到页面调试目标');

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let msgId = 0;
const pending = new Map();
const consoleErrors = [];
const exceptions = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    if (msg.params.type === 'error') {
      const text = msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ');
      consoleErrors.push(text);
    }
  } else if (msg.method === 'Runtime.exceptionThrown') {
    exceptions.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  }
};
function cdp(method, params = {}) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
await cdp('Runtime.enable');
await cdp('Page.enable');
await cdp('Page.navigate', { url: baseUrl });

async function evalJs(expression, awaitPromise = true) {
  const r = await cdp('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise, timeout: 30000,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function shot(name) {
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(resolve(shotsDir, `${name}.png`), Buffer.from(r.data, 'base64'));
  console.log(`[smoke] 截图 shots/${name}.png`);
}
async function goRoute(hash, waitMs = 3500) {
  await evalJs(`location.hash = ${JSON.stringify(hash)}`);
  await sleep(waitMs);
}

const report = { routes: {}, consoleErrors, exceptions };

try {
  // 等待播种完成
  console.log('[smoke] 等待 IndexedDB 播种…');
  let seeded = false;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const n = await evalJs(`window.__SCALE_CHROMIA__ ? window.__SCALE_CHROMIA__.getSpecimens().then(a=>a.length) : 0`);
    const bootHidden = await evalJs(`document.getElementById('boot-overlay')?.classList.contains('hidden') ?? true`);
    if (n >= 12 && bootHidden) { seeded = true; break; }
  }
  console.log('[smoke] 播种完成:', seeded);
  const webgl2 = await evalJs(`!!document.createElement('canvas').getContext('webgl2')`);
  const renderer = await evalJs(`(()=>{const c=document.createElement('canvas');const g=c.getContext('webgl2');if(!g)return 'none';const d=g.getExtension('WEBGL_debug_renderer_info');return d?g.getParameter(d.UNMASKED_RENDERER_WEBGL):'unknown';})()`);
  const check = await evalJs(`window.__SCALE_CHROMIA__.optics.check()`);
  console.log('[smoke] WebGL2:', webgl2, '| renderer:', renderer);
  console.log(`[smoke] 公式校验 pass=${check.pass} slope=${check.slope.toFixed(4)} maxErr=${check.maxAbsErrorNm.toFixed(2)} R2=${check.r2.toFixed(6)}`);
  report.webgl2 = webgl2; report.renderer = renderer; report.formulaPass = check.pass;

  // 1 标本页
  await goRoute('#/specimens', 2500);
  const cardCount = await evalJs(`document.querySelectorAll('.spec-card').length`);
  await shot('01-specimens');
  report.routes.specimens = { cards: cardCount };
  console.log('[smoke] specimens cards =', cardCount);

  // 2 翅面页
  await goRoute('#/wing', 2500);
  const regionItems = await evalJs(`document.querySelectorAll('.region-item').length`);
  const editorCanvas = await evalJs(`!!document.querySelector('.editor-canvas')`);
  await shot('02-wing');
  report.routes.wing = { regionItems, editorCanvas };
  console.log('[smoke] wing region items =', regionItems, 'canvas =', editorCanvas);

  // 3 结构页
  await goRoute('#/structure', 4000);
  const passText = await evalJs(`document.querySelector('.pass-banner')?.textContent?.slice(0,120) ?? ''`);
  const tableRows = await evalJs(`document.querySelectorAll('.check-table tbody tr').length`);
  await shot('03-structure');
  report.routes.structure = { tableRows, passText };
  console.log('[smoke] structure table rows =', tableRows);
  console.log('[smoke] banner:', passText);

  // 4 预览页：先切正面+停转，截首屏蓝色；再开自动扫掠采 FPS
  await goRoute('#/preview', 2500);
  await evalJs(`[...document.querySelectorAll('.scene-layout .btn')].find(b=>b.textContent.trim()==='正面')?.click()`);
  await evalJs(`[...document.querySelectorAll('.seg button')].find(b=>b.textContent.trim()==='关')?.click()`);
  await sleep(1800);
  const frontStats = await evalJs(`window.__SCALE_CHROMIA__.getSceneStats()`);
  await shot('04a-preview-front');
  await evalJs(`[...document.querySelectorAll('.seg button')].find(b=>b.textContent.includes('开'))?.click()`);
  const stats1 = await evalJs(`window.__SCALE_CHROMIA__.getSceneStats()`);
  await sleep(2500);
  const stats2 = await evalJs(`window.__SCALE_CHROMIA__.getSceneStats()`);
  await shot('04-preview');
  report.routes.preview = { frontStats, stats1, stats2 };
  console.log('[smoke] preview front:', JSON.stringify(frontStats));
  console.log('[smoke] preview sweep FPS:', JSON.stringify(stats2));

  // 5 显微页
  await goRoute('#/micro', 4500);
  // 点击 ×200 层级按钮
  await evalJs(`[...document.querySelectorAll('.scene-layout .btn')].find(b=>b.textContent.includes('×200'))?.click()`);
  await sleep(2500);
  const microStats = await evalJs(`window.__SCALE_CHROMIA__.getSceneStats()`);
  const mag = await evalJs(`document.querySelector('.mag-badge')?.textContent`);
  await shot('05-micro');
  report.routes.micro = { stats: microStats, mag };
  console.log('[smoke] micro:', mag, JSON.stringify(microStats));

  // 6 导览页
  await goRoute('#/tour', 5000);
  const tourStats1 = await evalJs(`window.__SCALE_CHROMIA__.getSceneStats()`);
  await sleep(3000);
  const tourStats2 = await evalJs(`window.__SCALE_CHROMIA__.getSceneStats()`);
  const tourTitle = await evalJs(`document.querySelector('.narration-text h3')?.textContent`);
  const scriptItems = await evalJs(`document.querySelectorAll('.script-item').length`);
  await shot('06-tour');
  report.routes.tour = { scriptItems, tourTitle, stats1: tourStats1, stats2: tourStats2 };
  console.log('[smoke] tour steps =', scriptItems, 'title =', tourTitle);
  console.log('[smoke] tour FPS:', JSON.stringify(tourStats2));

  // 交互：预览页拖拽模拟 + 测量转动 FPS（派发指针事件）
  await goRoute('#/preview', 3000);
  await evalJs(`(() => {
    const c = document.querySelector('.gl-canvas');
    const r = c.getBoundingClientRect();
    const opts = { bubbles: true, pointerId: 1, clientX: r.left + r.width/2, clientY: r.top + r.height/2, pointerType: 'mouse' };
    c.dispatchEvent(new PointerEvent('pointerdown', opts));
    for (let i=1;i<=12;i++) c.dispatchEvent(new PointerEvent('pointermove', { ...opts, clientX: opts.clientX + i*18, clientY: opts.clientY - i*4 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    return true;
  })()`);
  await sleep(3000);
  const dragStats = await evalJs(`window.__SCALE_CHROMIA__.getSceneStats()`);
  await shot('07-preview-drag');
  report.routes.previewDrag = { stats: dragStats };
  console.log('[smoke] after drag FPS:', JSON.stringify(dragStats));

  report.consoleErrors = consoleErrors;
  report.exceptions = exceptions;
  const fpsOk = [report.routes.preview?.stats2, report.routes.micro?.stats, report.routes.tour?.stats2]
    .every((s) => !s || s.fps >= 45);
  report.assertions = {
    formulaPass: check.pass,
    twelveSpecimens: report.routes.specimens?.cards === 12,
    noExceptions: exceptions.length === 0,
    noConsoleErrors: consoleErrors.length === 0,
    fpsAtLeast45: fpsOk,
  };
  writeFileSync(resolve(shotsDir, 'smoke-report.json'), JSON.stringify(report, null, 2));
  console.log('\n[smoke] 报告已写入 shots/smoke-report.json');
  console.log('[smoke] 断言:', JSON.stringify(report.assertions, null, 2));
  console.log('[smoke] 控制台错误:', consoleErrors.length, '异常:', exceptions.length);
  if (consoleErrors.length) console.log('  errors:', consoleErrors.slice(0, 10));
  if (exceptions.length) console.log('  exceptions:', exceptions.slice(0, 10));
  if (!Object.values(report.assertions).every(Boolean)) process.exitCode = 1;
} catch (err) {
  console.error('[smoke] 致命错误:', err);
  report.fatal = String(err && err.stack || err);
  writeFileSync(resolve(shotsDir, 'smoke-report.json'), JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  ws.close();
  browser.kill();
  setTimeout(() => process.exit(process.exitCode || 0), 500);
}
