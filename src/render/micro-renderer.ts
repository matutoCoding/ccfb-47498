/**
 * 显微视图渲染器，两级：
 *  carpet  —— 鳞片排布（实例化四边形，带脊纹条纹与随机倾伏角）
 *  section —— 脊纹多层膜截面（正交相机，层厚按 nm 等比）
 */
import type { ScaleStructure, AppSettings } from '../types.ts';
import { ANGLE_COUNT, reflectanceLUT, stackFromStructure, braggPeakNm, tmmPeakNm } from '../core/film.ts';
import { buildColorLUT } from '../core/color.ts';
import { createProgram, createVao, linearToByte, uploadBuffer, type Program } from './gl-util.ts';
import { crossSectionLayers } from './geometry.ts';
import { ortho, vec3Normalize, type Mat4 } from './math.ts';
import type { OrbitCamera } from './camera.ts';

const CARPET_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec2 iOffset;
layout(location=2) in float iAngle;
layout(location=3) in vec2 iTilt;
layout(location=4) in vec2 iSize;
uniform mat4 uProj;
uniform mat4 uView;
out vec3 vNormal;
out vec2 vLocal;
out vec3 vWorld;
void main() {
  float c = cos(iAngle), s = sin(iAngle);
  mat2 rotMat = mat2(c, -s, s, c);
  vec2 p = rotMat * (aCorner * iSize) + iOffset;
  // 倾伏：绕局部 x/y 轴轻微起伏
  float z = dot(aCorner, iTilt);
  vec4 world = vec4(p.x, p.y, z, 1.0);
  vWorld = world.xyz;
  vLocal = aCorner + 0.5;
  vNormal = normalize(vec3(-iTilt.x, -iTilt.y, 1.0));
  gl_Position = uProj * uView * world;
}`;

const CARPET_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec3 vNormal;
in vec2 vLocal;
in vec3 vWorld;
out vec4 frag;
uniform sampler2D u_colorLut;
uniform vec3 u_camPos;
uniform vec3 u_lightDir;
uniform float u_ridges;   // 每条鳞片宽度内的脊纹条数
uniform float u_intensity;
void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(u_lightDir);
  vec3 V = normalize(u_camPos - vWorld);
  vec3 H = normalize(V + L);
  float thetaDeg = acos(clamp(dot(N, H), 0.0, 1.0)) * 57.2957795;
  vec3 structural = texture(u_colorLut, vec2(0.5, clamp(thetaDeg / 89.0, 0.0, 1.0))).rgb;
  // 脊纹：沿鳞片短轴的明暗条纹
  float stripe = 0.82 + 0.18 * cos(6.2831853 * u_ridges * vLocal.x);
  float edge = smoothstep(0.0, 0.08, vLocal.x) * smoothstep(1.0, 0.92, vLocal.x)
             * smoothstep(0.0, 0.1, vLocal.y) * smoothstep(1.0, 0.9, vLocal.y);
  float ndl = max(dot(N, L), 0.0);
  vec3 color = structural * stripe * (0.35 + ndl) * u_intensity * (0.55 + 0.45 * edge);
  frag = vec4(pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

const SECTION_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
layout(location=1) in vec3 aColor;
uniform mat4 uProj;
out vec3 vColor;
void main() {
  vColor = aColor;
  gl_Position = uProj * vec4(aPos, 0.0, 1.0);
}`;

const SECTION_FS = `#version 300 es
precision highp float;
in vec3 vColor;
out vec4 frag;
void main() {
  frag = vec4(pow(clamp(vColor, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

export type MicroMode = 'carpet' | 'section';

/** 确定性伪随机（显微排布可复现）。 */
function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export class MicroRenderer {
  private gl: WebGL2RenderingContext;
  private carpetProg: Program;
  private sectionProg: Program;
  private carpetVao: WebGLVertexArrayObject;
  private sectionVao: WebGLVertexArrayObject | null = null;
  private instanceCount = 0;
  private sectionIndexCount = 0;
  private lutTex: WebGLTexture;
  private ridges = 20;
  mode: MicroMode = 'carpet';
  sectionZoom = 1;
  renderScale = 1;
  /** 截面物理信息（DOM 标注用） */
  peakInfo = { bragg: 0, tmm: 0, reflectance: 0 };

  constructor(private canvas: HTMLCanvasElement, structure: ScaleStructure, private settings: AppSettings) {
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 不可用');
    this.gl = gl;
    this.carpetProg = createProgram(gl, CARPET_VS, CARPET_FS, [
      'uProj', 'uView', 'u_colorLut', 'u_camPos', 'u_lightDir', 'u_ridges', 'u_intensity',
    ], ['aCorner', 'iOffset', 'iAngle', 'iTilt', 'iSize']);
    this.sectionProg = createProgram(gl, SECTION_VS, SECTION_FS, ['uProj'], ['aPos', 'aColor']);

    // 基础四边形
    const corner = new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]);
    const cornerVbo = uploadBuffer(gl, gl.ARRAY_BUFFER, corner);
    const inst = this.buildInstances();
    const instVbo = uploadBuffer(gl, gl.ARRAY_BUFFER, inst.data, gl.DYNAMIC_DRAW);
    this.instanceCount = inst.count;
    this.carpetVao = createVao(gl, this.carpetProg.attribs, [
      { vbo: cornerVbo, spec: { name: 'aCorner', size: 2 } },
      { vbo: instVbo, spec: { name: 'iOffset', size: 2, stride: 7 * 4, offset: 0, divisor: 1 } },
      { vbo: instVbo, spec: { name: 'iAngle', size: 1, stride: 7 * 4, offset: 2 * 4, divisor: 1 } },
      { vbo: instVbo, spec: { name: 'iTilt', size: 2, stride: 7 * 4, offset: 3 * 4, divisor: 1 } },
      { vbo: instVbo, spec: { name: 'iSize', size: 2, stride: 7 * 4, offset: 5 * 4, divisor: 1 } },
    ]);

    this.lutTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.06, 0.065, 0.08, 1);
    this.updateStructure(structure);
  }

  private buildInstances(): { data: Float32Array; count: number } {
    // 紧密屋瓦状排布：密网格、小随机角、行间错位搭接，映射到 3.2×2.4 世界单位
    const cols = 34;
    const rows = 26;
    const data = new Float32Array(cols * rows * 7);
    const spacingX = 3.2 / cols;
    const spacingY = 2.4 / rows;
    let k = 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const seed = j * cols + i;
        // 奇数行错位半格，模拟屋瓦
        const rowShift = (j % 2) * spacingX * 0.5;
        const jitterX = (hash(seed) - 0.5) * spacingX * 0.18;
        const jitterY = (hash(seed + 999) - 0.5) * spacingY * 0.18;
        const angle = (hash(seed + 7) - 0.5) * 0.12;
        const tiltX = (hash(seed + 13) - 0.5) * 0.1;
        const tiltY = (hash(seed + 29) - 0.5) * 0.1;
        // 鳞片略大于网格间距，互相搭接
        const sx = spacingX * 1.35;
        const sy = spacingY * 1.5;
        data.set(
          [-1.6 + (i + 0.5) * spacingX + rowShift + jitterX, -1.2 + (j + 0.5) * spacingY + jitterY, angle, tiltX, tiltY, sx, sy],
          k,
        );
        k += 7;
      }
    }
    return { data, count: cols * rows };
  }

  /** 结构参数变化：重建 LUT、脊纹数与截面几何。 */
  updateStructure(structure: ScaleStructure): void {
    const gl = this.gl;
    const refl = reflectanceLUT(stackFromStructure(structure));
    const color = buildColorLUT(refl, ANGLE_COUNT, this.settings.light.colorTempK, this.settings.light.intensity);
    const bytes = new Uint8Array(ANGLE_COUNT * 4);
    for (let a = 0; a < ANGLE_COUNT; a++) {
      bytes[a * 4] = linearToByte(color[a * 3]);
      bytes[a * 4 + 1] = linearToByte(color[a * 3 + 1]);
      bytes[a * 4 + 2] = linearToByte(color[a * 3 + 2]);
      bytes[a * 4 + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, ANGLE_COUNT, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);

    const ridgeSpacingUm = 1000 / structure.ridgeCountPerMm;
    this.ridges = structure.scaleWidthUm / ridgeSpacingUm;

    const peak = tmmPeakNm(structure, 0);
    this.peakInfo = {
      bragg: braggPeakNm(structure, 0),
      tmm: peak.wavelengthNm,
      reflectance: peak.reflectance,
    };
    this.buildSection(structure);
  }

  updateLight(settings: AppSettings): void {
    this.settings = settings;
  }

  private buildSection(structure: ScaleStructure): void {
    const gl = this.gl;
    const layers = crossSectionLayers(structure);
    const totalNm = layers.reduce((m, l) => Math.max(m, l.y1), 1);
    const verts: number[] = [];
    const idx: number[] = [];
    const width = 2.6;
    const scale = 2.6 / totalNm;
    layers.forEach((layer, li) => {
      const x0 = -width / 2;
      const x1 = width / 2;
      const y0 = layer.y0 * scale - 1.3;
      const y1 = layer.y1 * scale - 1.3;
      const base = verts.length / 5;
      // 越往顶层越窄，模拟“圣诞树”收分
      const inset = li * 0.012;
      verts.push(
        x0 + inset, y0, layer.color[0], layer.color[1], layer.color[2],
        x1 - inset, y0, layer.color[0], layer.color[1], layer.color[2],
        x0 + inset, y1, layer.color[0], layer.color[1], layer.color[2],
        x1 - inset, y1, layer.color[0], layer.color[1], layer.color[2],
      );
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    });
    if (this.sectionVao) gl.deleteVertexArray(this.sectionVao);
    const vbo = uploadBuffer(gl, gl.ARRAY_BUFFER, new Float32Array(verts));
    const ibo = uploadBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx));
    this.sectionVao = createVao(gl, this.sectionProg.attribs, [
      { vbo, spec: { name: 'aPos', size: 2, stride: 5 * 4, offset: 0 } },
      { vbo, spec: { name: 'aColor', size: 3, stride: 5 * 4, offset: 2 * 4 } },
    ], ibo);
    this.sectionIndexCount = idx.length;
  }

  private resize(): void {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1) * this.renderScale;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  render(camera: OrbitCamera): void {
    const gl = this.gl;
    this.resize();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (this.mode === 'carpet') this.renderCarpet(camera);
    else this.renderSection();
  }

  private renderCarpet(camera: OrbitCamera): void {
    const gl = this.gl;
    gl.useProgram(this.carpetProg.program);
    gl.bindVertexArray(this.carpetVao);
    const proj = camera.proj(this.canvas.width / this.canvas.height);
    const view = camera.view();
    const u = this.carpetProg.uniforms;
    gl.uniformMatrix4fv(u.uProj, false, proj);
    gl.uniformMatrix4fv(u.uView, false, view);
    const eye = camera.eye();
    gl.uniform3f(u.u_camPos, eye[0], eye[1], eye[2]);
    const L = vec3Normalize(this.settings.light.direction);
    gl.uniform3f(u.u_lightDir, L[0], L[1], L[2]);
    gl.uniform1f(u.u_ridges, this.ridges);
    gl.uniform1f(u.u_intensity, this.settings.light.intensity);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.uniform1i(u.u_colorLut, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.instanceCount);
    gl.bindVertexArray(null);
  }

  private renderSection(): void {
    if (!this.sectionVao) return;
    const gl = this.gl;
    gl.useProgram(this.sectionProg.program);
    gl.bindVertexArray(this.sectionVao);
    const z = this.sectionZoom;
    const proj: Mat4 = ortho(-2 / z, 2 / z, -1.5 / z, 1.5 / z, -1, 1);
    gl.uniformMatrix4fv(this.sectionProg.uniforms.uProj, false, proj);
    gl.drawElements(gl.TRIANGLES, this.sectionIndexCount, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.lutTex);
    gl.deleteProgram(this.carpetProg.program);
    gl.deleteProgram(this.sectionProg.program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
