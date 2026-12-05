/**
 * WingScene.ts — 翅面 3D 场景（预览 / 显微 / 导览三页共用）
 *
 * 性能设计：
 *  - 鳞片为单次 instanced draw（右侧一批实例，左侧用镜像 uniform 再画一次）；
 *  - 几何网格共享，实例矩阵/分区/种子走实例属性；
 *  - 结构色 LUT 预积分，片元仅 3 次 texelFetch；
 *  - DPR 上限 + 基于实测 FPS 的自适应渲染分辨率，目标转动 ≥45 FPS。
 */
import type { Specimen } from '../core/types';
import { buildStructLut, srgbHexToLinear, type StructLut } from '../core/optics';
import {
  generateScaleInstances, polygonCentroid,
  FOREWING_OUTLINE, HINDWING_OUTLINE,
  type ScaleInstance,
} from '../wing/domain';
import {
  createProgram, Uniforms, FpsMeter, mat4Identity, mat4Mul, mat4Perspective,
  mat4LookAt, mat4ScaleInstance, mat4MirrorX, mat4MultiplyVec4, type Mat4,
} from './glutils';
import { SCALE_VERT, SCALE_FRAG, LIT_VERT, LIT_FRAG, LINE_VERT, LINE_FRAG, BG_VERT, BG_FRAG } from './shaders';
import { buildScaleMesh, buildMembraneMesh, buildBodyMesh, buildAntennaLines, canvasRootToWorld, type MeshData } from './geometry';

export interface CamState {
  az: number; el: number; r: number;
  tx: number; ty: number; tz: number;
}

export interface CameraPreset extends CamState {}

export interface SceneStats {
  fps: number;
  frameMs: number;
  instances: number;
  drawCalls: number;
  quality: 'high' | 'balanced' | 'low';
  thetaDeg: number;
  resolutionScale: number;
}

export interface WingSceneOptions {
  density?: number;
  dprCap?: number;
  onStats?: (s: SceneStats) => void;
  onContextLost?: () => void;
}

const REGION_TEX_W = 24;
const REGION_TEX_H = 3;
const FOV = (42 * Math.PI) / 180;
/** 默认机位：正面略俯视，保证首屏就是饱和结构色 */
const DEFAULT_CAM: CamState = { az: 0.06, el: 0.34, r: 6.4, tx: 0, ty: 0.05, tz: 0.05 };
/** 自动扫掠的方位角范围（始终在翅面背侧可见的前半球内，端点对应掠射→紫/黑） */
const AZ_SWEEP_MIN = -1.15;
const AZ_SWEEP_MAX = 1.25;
const AZ_DRAG_LIMIT = 1.75;

function mergeMeshes(a: MeshData, b: MeshData): MeshData {
  const positions = new Float32Array(a.positions.length + b.positions.length);
  positions.set(a.positions, 0); positions.set(b.positions, a.positions.length);
  const normals = new Float32Array(a.normals.length + b.normals.length);
  normals.set(a.normals, 0); normals.set(b.normals, a.normals.length);
  const colors = new Float32Array((a.colors?.length ?? 0) + (b.colors?.length ?? 0));
  if (a.colors) colors.set(a.colors, 0);
  if (b.colors) colors.set(b.colors, a.colors!.length);
  const ia = a.indices instanceof Uint32Array ? a.indices : new Uint32Array(a.indices);
  const ib = b.indices instanceof Uint32Array ? b.indices : new Uint32Array(b.indices);
  const off = a.positions.length / 3;
  const indices = new Uint32Array(ia.length + ib.length);
  indices.set(ia, 0);
  for (let i = 0; i < ib.length; i++) indices[ia.length + i] = ib[i] + off;
  return { positions, normals, colors, indices };
}

export class WingScene {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private specimen: Specimen;
  private opts: WingSceneOptions;

  private scaleProg: WebGLProgram;
  private litProg: WebGLProgram;
  private lineProg: WebGLProgram;
  private bgProg: WebGLProgram;
  private scaleU: Uniforms;
  private litU: Uniforms;
  private lineU: Uniforms;
  private bgU: Uniforms;

  private scaleVao: WebGLVertexArrayObject;
  private membraneVao: WebGLVertexArrayObject;
  private bodyVao: WebGLVertexArrayObject;
  private lineVao: WebGLVertexArrayObject;
  private bgVao: WebGLVertexArrayObject;

  private regionTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private lut: StructLut;

  private instanceCount = 0;
  private lineVertexCount = 0;
  private membraneIndexCount = 0;
  private bodyIndexCount = 0;
  private scaleIndexCount = 0;

  cam: CamState = { ...DEFAULT_CAM };
  autoRotate = true;
  rotateSpeed = 0.32;
  /** 自动扫掠方向（+1 方位角增大 / -1 减小），到达边界反弹 */
  private azDir = 1;
  lightAz = -0.6;
  lightEl = 0.9;
  exposure = 1.05;
  structGain = 1.0;
  highlight = -1;
  highlightPulse = 1;

  private tween: { from: CamState; to: CamState; start: number; dur: number } | null = null;
  private raf = 0;
  private lastNow = 0;
  private disposed = false;
  private meter = new FpsMeter();
  private ro: ResizeObserver;
  private dprCap: number;
  private resScale = 1;
  private lowFpsStreak = 0;
  private highFpsStreak = 0;
  private drawCalls = 0;
  private dragging = false;
  private lastPointer = { x: 0, y: 0 };
  private statsAccum = 0;

  constructor(container: HTMLElement, specimen: Specimen, opts: WingSceneOptions = {}) {
    this.specimen = specimen;
    this.opts = opts;
    this.dprCap = opts.dprCap ?? 1.75;
    this.lut = buildStructLut();

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'gl-canvas';
    this.canvas.setAttribute('aria-label', '鳞片结构色三维场景');
    container.append(this.canvas);

    const gl = this.canvas.getContext('webgl2', {
      antialias: true, alpha: false, depth: true,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;

    this.canvas.addEventListener('webglcontextlost', this.onContextLost);

    this.scaleProg = createProgram(gl, SCALE_VERT, SCALE_FRAG);
    this.litProg = createProgram(gl, LIT_VERT, LIT_FRAG);
    this.lineProg = createProgram(gl, LINE_VERT, LINE_FRAG);
    this.bgProg = createProgram(gl, BG_VERT, BG_FRAG);
    this.scaleU = new Uniforms(gl, this.scaleProg);
    this.litU = new Uniforms(gl, this.litProg);
    this.lineU = new Uniforms(gl, this.lineProg);
    this.bgU = new Uniforms(gl, this.bgProg);

    // 结构色 LUT（256×19 RGBA32F，NEAREST + texelFetch）
    this.lutTex = this.makeFloatTexture(this.lut.width, this.lut.height, this.lut.data);
    this.regionTex = this.makeRegionTexture(specimen);

    // 几何
    const scaleMesh = buildScaleMesh();
    this.scaleIndexCount = scaleMesh.indices.length;
    this.scaleVao = this.buildScaleVao(scaleMesh);

    const membrane = mergeMeshes(buildMembraneMesh(FOREWING_OUTLINE), buildMembraneMesh(HINDWING_OUTLINE));
    this.membraneIndexCount = membrane.indices.length;
    this.membraneVao = this.buildLitVao(membrane);

    const body = buildBodyMesh();
    this.bodyIndexCount = body.indices.length;
    this.bodyVao = this.buildLitVao(body);

    const lines = buildAntennaLines();
    this.lineVertexCount = lines.length / 3;
    this.lineVao = this.buildLineVao(lines);

    this.bgVao = gl.createVertexArray()!;

    this.rebuildInstances(specimen, opts.density ?? 0.85);

    // 交互
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('dblclick', this.onDblClick);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas);
    this.resize();

    this.lastNow = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* --------------------------- 资源构建 --------------------------- */

  private makeFloatTexture(w: number, h: number, data: Float32Array): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    return tex;
  }

  /** 分区参数纹理：行0=(N,spacing,chitinNm,pigmentMix) 行1=(pigR,pigG,pigB,nChitin) 行2=(structGain,0,0,0) */
  private makeRegionTexture(spec: Specimen): WebGLTexture {
    const data = new Float32Array(REGION_TEX_W * REGION_TEX_H * 4);
    for (let i = 0; i < REGION_TEX_W; i++) {
      const region = spec.regions[i];
      const sp = { ...spec.scale, ...(region?.scaleOverride ?? {}) };
      const o0 = (0 * REGION_TEX_W + i) * 4;
      data[o0] = sp.layers;
      data[o0 + 1] = sp.spacing;
      data[o0 + 2] = sp.chitinNm;
      data[o0 + 3] = region?.pigmentMix ?? 0.2;
      const o1 = (1 * REGION_TEX_W + i) * 4;
      if (region) {
        const [r, g, b] = srgbHexToLinear(region.pigment);
        data[o1] = r; data[o1 + 1] = g; data[o1 + 2] = b;
      } else {
        data[o1] = 0.05; data[o1 + 1] = 0.04; data[o1 + 2] = 0.03;
      }
      data[o1 + 3] = sp.nChitin;
      const o2 = (2 * REGION_TEX_W + i) * 4;
      data[o2] = region?.kind === 'pigment' ? 0.85 : 1.0;
      data[o2 + 1] = 0; data[o2 + 2] = 0; data[o2 + 3] = 1;
    }
    const tex = this.makeFloatTexture(REGION_TEX_W, REGION_TEX_H, data);
    return tex;
  }

  private makeBuffer(data: Float32Array | Uint16Array | Uint32Array, target: number = this.gl.ARRAY_BUFFER): WebGLBuffer {
    const gl = this.gl;
    const buf = gl.createBuffer()!;
    gl.bindBuffer(target, buf);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return buf;
  }

  private buildScaleVao(mesh: MeshData): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    this.makeBuffer(mesh.positions);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.makeBuffer(mesh.normals);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    this.makeBuffer(mesh.uvs!);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return vao;
  }

  private buildLitVao(mesh: MeshData): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    this.makeBuffer(mesh.positions);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.makeBuffer(mesh.normals);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    this.makeBuffer(mesh.colors!);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return vao;
  }

  private buildLineVao(positions: Float32Array): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    this.makeBuffer(positions);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return vao;
  }

  /** 生成实例矩阵+属性并上传到 scale VAO 的实例缓冲 */
  private rebuildInstances(spec: Specimen, density: number): void {
    const gl = this.gl;
    const instances: ScaleInstance[] = generateScaleInstances(spec, { density, maxInstances: 5200 });
    const data = new Float32Array(instances.length * 18);
    instances.forEach((inst, i) => {
      const [wx, wy, wz] = canvasRootToWorld(inst.x, inst.y);
      // 画布角 → 世界角：φw = -angleCanvas；网格长轴 +Y 对齐 φw ⇒ Rz 角 = φw - π/2
      const rotZ = -inst.angleCanvas - Math.PI / 2;
      const m = mat4ScaleInstance(
        wx, wy, wz + 0.018,
        rotZ, inst.tilt,
        inst.widthPx / 280, inst.lengthPx / 280, inst.lengthPx / 280,
      );
      data.set(m, i * 18);
      data[i * 18 + 16] = inst.regionIndex;
      data[i * 18 + 17] = inst.seed;
    });
    this.instanceCount = instances.length;

    // 在 scale VAO 上追加实例缓冲
    gl.bindVertexArray(this.scaleVao);
    const instBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const stride = 18 * 4;
    for (let k = 0; k < 4; k++) {
      const loc = 3 + k;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, stride, k * 16);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 1, gl.FLOAT, false, stride, 64);
    gl.vertexAttribDivisor(7, 1);
    gl.enableVertexAttribArray(8);
    gl.vertexAttribPointer(8, 1, gl.FLOAT, false, stride, 68);
    gl.vertexAttribDivisor(8, 1);
    gl.bindVertexArray(null);
  }

  /* --------------------------- 公共 API --------------------------- */

  setSpecimen(spec: Specimen): void {
    this.specimen = spec;
    const gl = this.gl;
    gl.deleteTexture(this.regionTex);
    this.regionTex = this.makeRegionTexture(spec);
    this.rebuildInstances(spec, this.opts.density ?? 0.85);
  }

  /** 仅刷新分区参数纹理（结构滑块高频拖动时使用，不重建实例） */
  updateRegions(spec: Specimen): void {
    this.specimen = spec;
    this.gl.deleteTexture(this.regionTex);
    this.regionTex = this.makeRegionTexture(spec);
  }

  setControl(patch: Partial<Pick<WingScene, 'autoRotate' | 'rotateSpeed' | 'lightAz' | 'lightEl' | 'exposure' | 'structGain' | 'highlight' | 'highlightPulse'>>): void {
    Object.assign(this, patch);
  }

  flyTo(preset: CameraPreset, durationMs = 900): void {
    this.tween = { from: { ...this.cam }, to: { ...preset }, start: performance.now(), dur: durationMs };
  }

  snapCamera(preset: CameraPreset): void {
    this.cam = { ...preset };
    this.tween = null;
  }

  resetView(): void {
    this.flyTo({ ...DEFAULT_CAM });
  }

  /** 显微缩放滑块直接设定半径（取消补间） */
  setZoomRadius(r: number): void {
    this.tween = null;
    this.cam.r = Math.min(9.5, Math.max(0.07, r));
  }

  /** 聚焦某分区中心（显微/导览用），返回所用预设 */
  focusRegion(index: number, radius: number, el?: number): CameraPreset | null {
    const region = this.specimen.regions[index];
    if (!region) return null;
    const c = polygonCentroid(region.points);
    const [wx, wy, wz] = canvasRootToWorld(c[0], c[1]);
    const preset: CameraPreset = {
      az: this.cam.az,
      el: el ?? (radius < 0.6 ? 1.02 : 0.55),
      r: radius,
      tx: wx, ty: wy, tz: wz + 0.02,
    };
    this.flyTo(preset, 1100);
    return preset;
  }

  /** 当前相机-目标方向与翅面法线(+Z)的夹角（度），供 HUD 峰位读数 */
  thetaDegAtTarget(): number {
    const eye = this.eyePosition();
    const dx = eye[0] - this.cam.tx, dy = eye[1] - this.cam.ty, dz = eye[2] - this.cam.tz;
    const l = Math.hypot(dx, dy, dz) || 1;
    const cosT = Math.min(1, Math.max(0, dz / l));
    return (Math.acos(cosT) * 180) / Math.PI;
  }

  projectWorld(p: [number, number, number]): { x: number; y: number; visible: boolean } {
    const vp = this.viewProj();
    const clip = mat4MultiplyVec4(vp, [p[0], p[1], p[2], 1]);
    if (clip[3] <= 0) return { x: 0, y: 0, visible: false };
    const nx = clip[0] / clip[3], ny = clip[1] / clip[3];
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return { x: (nx * 0.5 + 0.5) * w, y: (1 - (ny * 0.5 + 0.5)) * h, visible: true };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('dblclick', this.onDblClick);
    const gl = this.gl;
    gl.deleteProgram(this.scaleProg); gl.deleteProgram(this.litProg);
    gl.deleteProgram(this.lineProg); gl.deleteProgram(this.bgProg);
    gl.deleteTexture(this.regionTex); gl.deleteTexture(this.lutTex);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.canvas.remove();
  }

  /* --------------------------- 相机/交互 --------------------------- */

  private eyePosition(): [number, number, number] {
    const { az, el, r, tx, ty, tz } = this.cam;
    const ce = Math.cos(el);
    return [tx + r * ce * Math.sin(az), ty + r * Math.sin(el), tz + r * ce * Math.cos(az)];
  }

  private viewProj(): Mat4 {
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const proj = mat4Perspective(FOV, aspect, 0.01, 60);
    const view = mat4LookAt(this.eyePosition(), [this.cam.tx, this.cam.ty, this.cam.tz]);
    return mat4Mul(proj, view);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.opts.onContextLost?.();
  };

  private onPointerDown = (e: PointerEvent) => {
    this.dragging = true;
    this.tween = null;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.cam.az -= dx * 0.0052;
    this.cam.az = Math.min(AZ_DRAG_LIMIT, Math.max(-AZ_DRAG_LIMIT, this.cam.az));
    this.cam.el = Math.min(1.46, Math.max(0.05, this.cam.el - dy * 0.0052));
  };

  private onPointerUp = () => { this.dragging = false; };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.tween = null;
    this.cam.r = Math.min(9.5, Math.max(0.08, this.cam.r * Math.exp(e.deltaY * 0.0012)));
  };

  private onDblClick = () => this.resetView();

  private resize(): void {
    const gl = this.gl;
    const cw = this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || 800;
    const ch = this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || 600;
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap) * this.resScale;
    const w = Math.max(2, Math.round(cw * dpr));
    const h = Math.max(2, Math.round(ch * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  }

  /* --------------------------- 主循环 --------------------------- */

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(60, now - this.lastNow);
    this.lastNow = now;

    // 相机补间
    if (this.tween) {
      const t = Math.min(1, (now - this.tween.start) / this.tween.dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const { from, to } = this.tween;
      this.cam.az = from.az + (to.az - from.az) * e;
      this.cam.el = from.el + (to.el - from.el) * e;
      this.cam.r = from.r + (to.r - from.r) * e;
      this.cam.tx = from.tx + (to.tx - from.tx) * e;
      this.cam.ty = from.ty + (to.ty - from.ty) * e;
      this.cam.tz = from.tz + (to.tz - from.tz) * e;
      if (t >= 1) this.tween = null;
    } else if (this.autoRotate && !this.dragging) {
      // 前半球内往复扫掠：角度增大→峰位蓝移→紫/紫外，到边界平滑折返
      if (this.cam.az >= AZ_SWEEP_MAX) this.azDir = -1;
      else if (this.cam.az <= AZ_SWEEP_MIN) this.azDir = 1;
      this.cam.az += this.rotateSpeed * (dt / 1000) * this.azDir;
    }

    this.resize();
    this.render(now / 1000);

    const report = this.meter.tick(dt, now);
    if (report) {
      const fps = this.meter.fps;
      // 自适应画质：优先保证 ≥45 FPS
      if (fps < 46) {
        this.lowFpsStreak++;
        this.highFpsStreak = 0;
        if (this.lowFpsStreak >= 2 && this.resScale > 0.6) {
          this.resScale = Math.max(0.6, this.resScale - 0.15);
          this.lowFpsStreak = 0;
          this.resize();
        }
      } else if (fps > 57) {
        this.highFpsStreak++;
        this.lowFpsStreak = 0;
        if (this.highFpsStreak >= 8 && this.resScale < 1) {
          this.resScale = Math.min(1, this.resScale + 0.1);
          this.highFpsStreak = 0;
          this.resize();
        }
      }
      this.opts.onStats?.({
        fps: Math.round(fps),
        frameMs: Math.round(this.meter.frameMs * 10) / 10,
        instances: this.instanceCount * 2,
        drawCalls: this.drawCalls,
        quality: this.resScale >= 0.95 ? 'high' : this.resScale >= 0.75 ? 'balanced' : 'low',
        thetaDeg: Math.round(this.thetaDegAtTarget() * 10) / 10,
        resolutionScale: Math.round(this.resScale * 100) / 100,
      });
    }
  };

  private render(time: number): void {
    const gl = this.gl;
    const vp = this.viewProj();
    const eye = this.eyePosition();
    const la = this.lightAz, le = this.lightEl;
    const lightDir: [number, number, number] = [
      Math.cos(le) * Math.sin(la), Math.sin(le), Math.cos(le) * Math.cos(la),
    ];
    const mirror = mat4MirrorX();
    const identity = mat4Identity();

    gl.clearColor(0.02, 0.025, 0.04, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 背景
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(this.bgProg);
    gl.bindVertexArray(this.bgVao);
    this.bgU.v2('uRes', this.canvas.width, this.canvas.height);
    this.bgU.f('uTime', time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    this.drawCalls = 0;

    // 鳞片（右 + 镜像左）
    gl.useProgram(this.scaleProg);
    gl.bindVertexArray(this.scaleVao);
    this.scaleU.mat4('uViewProj', vp);
    this.scaleU.v3('uCamPos', eye[0], eye[1], eye[2]);
    this.scaleU.v3('uLightDir', lightDir[0], lightDir[1], lightDir[2]);
    this.scaleU.f('uTime', time);
    this.scaleU.f('uExposure', this.exposure);
    this.scaleU.f('uStructGain', this.structGain);
    this.scaleU.f('uHighlight', this.highlight);
    this.scaleU.f('uHighlightPulse', this.highlightPulse);
    this.scaleU.tex('uRegionTex', 0, this.regionTex);
    this.scaleU.tex('uStructLut', 1, this.lutTex);
    this.scaleU.mat4('uWing', identity);
    gl.drawElementsInstanced(gl.TRIANGLES, this.scaleIndexCount, gl.UNSIGNED_SHORT, 0, this.instanceCount);
    this.drawCalls++;
    this.scaleU.mat4('uWing', mirror);
    gl.drawElementsInstanced(gl.TRIANGLES, this.scaleIndexCount, gl.UNSIGNED_SHORT, 0, this.instanceCount);
    this.drawCalls++;

    // 翅膜（前后翅合并网格；右 + 镜像左）
    gl.useProgram(this.litProg);
    this.litU.mat4('uViewProj', vp);
    this.litU.v3('uCamPos', eye[0], eye[1], eye[2]);
    this.litU.v3('uLightDir', lightDir[0], lightDir[1], lightDir[2]);
    this.litU.f('uExposure', this.exposure);
    gl.bindVertexArray(this.membraneVao);
    this.litU.mat4('uModel', identity);
    gl.drawElements(gl.TRIANGLES, this.membraneIndexCount, gl.UNSIGNED_INT, 0);
    this.drawCalls++;
    this.litU.mat4('uModel', mirror);
    gl.drawElements(gl.TRIANGLES, this.membraneIndexCount, gl.UNSIGNED_INT, 0);
    this.drawCalls++;

    // 虫体（居中）
    gl.bindVertexArray(this.bodyVao);
    this.litU.mat4('uModel', identity);
    gl.drawElements(gl.TRIANGLES, this.bodyIndexCount, gl.UNSIGNED_INT, 0);
    this.drawCalls++;

    // 触角
    gl.useProgram(this.lineProg);
    gl.bindVertexArray(this.lineVao);
    this.lineU.mat4('uViewProj', vp);
    this.lineU.mat4('uModel', identity);
    this.lineU.v4('uColor', 0.075, 0.05, 0.028, 1);
    gl.drawArrays(gl.LINES, 0, this.lineVertexCount);
    this.drawCalls++;

    gl.bindVertexArray(null);
  }
}
