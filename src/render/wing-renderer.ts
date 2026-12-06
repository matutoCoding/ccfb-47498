/**
 * 翅面渲染器（WebGL2）。
 *
 * 纹理：
 *  - u_regionMask  R8        每像素区域索引（CPU 多边形栅格化）
 *  - u_colorLut    RGBA8 数组纹理，每层一个区域，90 个入射角 → 线性 sRGB
 *  - u_photo       sRGB8_ALPHA8 可选翅面照片，作为色素反照率
 *
 * 物理：入射角按半向量 h=normalize(V+L) 与表面法线的夹角取值（薄膜标准做法），
 * 结构色来自 TMM 预计算 LUT，色素色为朗伯漫反射，二者在线性空间按权重混合。
 */
import type { AppSettings, Specimen, WingRegion } from '../types.ts';
import { ANGLE_COUNT } from '../core/film.ts';
import { createProgram, createVao, uploadBuffer, type Program } from './gl-util.ts';
import { createWingMesh, rasterizeRegions, type WingMesh } from './geometry.ts';
import { vec3Normalize, type Mat4 } from './math.ts';
import { RegionColorCache } from './region-color.ts';
import type { OrbitCamera } from './camera.ts';

const MAX_REGIONS = 12;

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vUv = aUv;
  gl_Position = uProj * uView * world;
}`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 frag;

uniform sampler2D u_regionMask;
uniform sampler2DArray u_colorLut;
uniform sampler2D u_photo;
uniform int u_hasPhoto;
uniform vec3 u_camPos;
uniform vec3 u_lightDir;
uniform int u_displayMode;   // 0 结构 1 色素 2 混合
uniform int u_regionCount;
uniform vec3 u_pigment[${MAX_REGIONS}];
uniform float u_mix[${MAX_REGIONS}];
uniform int u_structural[${MAX_REGIONS}];
uniform float u_intensity;

vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  // 翅面外形裁剪
  vec2 local = vec2((vUv.x - 0.5) * 2.0, (vUv.y - 0.5) * 2.0);
  if (${wingSdfGlsl('local.x', 'local.y')} > 0.0) discard;

  float idx = texture(u_regionMask, uv).r;
  int ri = int(round(idx * 255.0)) - 1;
  bool inRegion = ri >= 0 && ri < u_regionCount;

  vec3 N = normalize(vNormal);
  vec3 L = normalize(u_lightDir);
  vec3 V = normalize(u_camPos - vWorld);
  vec3 H = normalize(V + L);
  float cosT = clamp(dot(N, H), 0.0, 1.0);
  float thetaDeg = acos(cosT) * 57.2957795;
  float lutV = clamp(thetaDeg / 89.0, 0.0, 1.0);

  // 结构色（TMM LUT 已含光源光谱与强度的积分结果）
  vec3 structural = vec3(0.0);
  if (inRegion && u_structural[ri] == 1) {
    structural = texture(u_colorLut, vec3(0.5, lutV, float(ri))).rgb;
  }

  // 色素反照率：照片优先，否则用档案色素值
  vec3 pigment;
  if (u_hasPhoto == 1) {
    pigment = toLinear(texture(u_photo, uv).rgb);
  } else if (inRegion) {
    pigment = u_pigment[ri];
  } else {
    pigment = vec3(0.05);
  }
  float ndl = max(dot(N, L), 0.0);
  float ambient = 0.32;
  vec3 pigmentShaded = pigment * (ambient + ndl) * u_intensity;

  vec3 color;
  if (u_displayMode == 0) {
    color = structural + pigmentShaded * 0.15;
  } else if (u_displayMode == 1) {
    color = pigmentShaded;
  } else {
    float w = inRegion ? clamp(u_mix[ri], 0.0, 1.0) : 0.0;
    if (!(inRegion && u_structural[ri] == 1)) w = 0.0;
    color = mix(pigmentShaded, structural, w);
  }
  // 线性 → sRGB 输出
  color = clamp(color, 0.0, 1.0);
  vec3 srgb = pow(color, vec3(1.0 / 2.2));
  frag = vec4(srgb, 1.0);
}`;

/** 与 geometry.ts 的 wingSdf 保持一致的 GLSL 版本。 */
function wingSdfGlsl(x: string, y: string): string {
  return `min(length(vec2(${x} / 0.92, (${y} + 0.08) / 0.95)) - 1.0,
            length(vec2((${x} - 0.35) / 0.55, (${y} - 0.45) / 0.42)) - 1.0)`;
}

export class WingRenderer {
  private gl: WebGL2RenderingContext;
  private program: Program;
  private vao: WebGLVertexArrayObject;
  private mesh: WingMesh;
  private maskTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private photoTex: WebGLTexture | null = null;
  private hasPhoto = 0;
  private cache = new RegionColorCache();
  private currentRegions: WingRegion[] = [];
  private model: Mat4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  renderScale = 1;

  constructor(private canvas: HTMLCanvasElement, settings: AppSettings) {
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 不可用');
    this.gl = gl;
    this.program = createProgram(gl, VERT, FRAG, [
      'uProj', 'uView', 'uModel', 'u_regionMask', 'u_colorLut', 'u_photo', 'u_hasPhoto',
      'u_camPos', 'u_lightDir', 'u_displayMode', 'u_regionCount', 'u_pigment', 'u_mix',
      'u_structural', 'u_intensity',
    ], ['aPos', 'aNormal', 'aUv']);

    this.mesh = createWingMesh();
    const posVbo = uploadBuffer(gl, gl.ARRAY_BUFFER, this.mesh.positions);
    const nrmVbo = uploadBuffer(gl, gl.ARRAY_BUFFER, this.mesh.normals);
    const uvVbo = uploadBuffer(gl, gl.ARRAY_BUFFER, this.mesh.uvs);
    const ibo = uploadBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, this.mesh.indices);
    this.vao = createVao(gl, this.program.attribs, [
      { vbo: posVbo, spec: { name: 'aPos', size: 3 } },
      { vbo: nrmVbo, spec: { name: 'aNormal', size: 3 } },
      { vbo: uvVbo, spec: { name: 'aUv', size: 2 } },
    ], ibo);

    this.maskTex = this.createR8Texture();
    this.lutTex = this.createLutTexture();
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.045, 0.05, 0.062, 1);
    void settings;
  }

  private createR8Texture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private createLutTexture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // 先占位分配（1×90×MAX_REGIONS），后续 texSubImage3D 更新
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, ANGLE_COUNT, MAX_REGIONS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }

  /** 翅面分区或结构参数变化时重建掩码与 LUT。 */
  updateSpecimen(specimen: Specimen, settings: AppSettings): void {
    this.currentRegions = specimen.regions.slice(0, MAX_REGIONS);
    const gl = this.gl;

    const mask = rasterizeRegions(this.currentRegions.map((r) => r.polygon));
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, mask.width, mask.height, 0, gl.RED, gl.UNSIGNED_BYTE, mask.pixels);

    this.rebuildLut(settings);
    this.updatePhoto(specimen);
  }

  /** 光源/显示模式变化：只重建颜色 LUT，不重算 TMM。 */
  updateLight(settings: AppSettings): void {
    this.rebuildLut(settings);
  }

  private rebuildLut(settings: AppSettings): void {
    const gl = this.gl;
    const entries = this.cache.sync(this.currentRegions, settings);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.lutTex);
    entries.forEach((e, layer) => {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, 1, ANGLE_COUNT, 1, gl.RGBA, gl.UNSIGNED_BYTE, e.colorBytes);
    });
  }

  private updatePhoto(specimen: Specimen): void {
    const gl = this.gl;
    if (this.photoTex) {
      gl.deleteTexture(this.photoTex);
      this.photoTex = null;
      this.hasPhoto = 0;
    }
    if (!specimen.photo) return;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const url = URL.createObjectURL(specimen.photo.blob);
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.SRGB8_ALPHA8, gl.UNSIGNED_BYTE, img);
      this.hasPhoto = 1;
      URL.revokeObjectURL(url);
    };
    img.src = url;
    this.photoTex = t;
  }

  resize(): void {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1) * this.renderScale;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  render(camera: OrbitCamera, settings: AppSettings): void {
    const gl = this.gl;
    this.resize();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program.program);
    gl.bindVertexArray(this.vao);

    const aspect = this.canvas.width / this.canvas.height;
    const proj = camera.proj(aspect);
    const view = camera.view();
    const u = this.program.uniforms;
    gl.uniformMatrix4fv(u.uProj, false, proj);
    gl.uniformMatrix4fv(u.uView, false, view);
    gl.uniformMatrix4fv(u.uModel, false, this.model);

    const eye = camera.eye();
    gl.uniform3f(u.u_camPos, eye[0], eye[1], eye[2]);
    const L = vec3Normalize(settings.light.direction);
    gl.uniform3f(u.u_lightDir, L[0], L[1], L[2]);
    gl.uniform1i(u.u_displayMode, settings.displayMode === 'structural' ? 0 : settings.displayMode === 'pigment' ? 1 : 2);
    gl.uniform1f(u.u_intensity, settings.light.intensity);

    // 区域数组 uniform
    const n = this.currentRegions.length;
    gl.uniform1i(u.u_regionCount, n);
    const pig = new Float32Array(MAX_REGIONS * 3);
    const mix = new Float32Array(MAX_REGIONS);
    const structural = new Int32Array(MAX_REGIONS);
    this.currentRegions.forEach((r, i) => {
      pig[i * 3] = r.pigment.albedo[0];
      pig[i * 3 + 1] = r.pigment.albedo[1];
      pig[i * 3 + 2] = r.pigment.albedo[2];
      mix[i] = r.mix;
      structural[i] = r.structural ? 1 : 0;
    });
    gl.uniform3fv(u.u_pigment, pig);
    gl.uniform1fv(u.u_mix, mix);
    gl.uniform1iv(u.u_structural, structural);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.uniform1i(u.u_regionMask, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.lutTex);
    gl.uniform1i(u.u_colorLut, 1);
    gl.activeTexture(gl.TEXTURE2);
    if (this.photoTex) gl.bindTexture(gl.TEXTURE_2D, this.photoTex);
    gl.uniform1i(u.u_photo, 2);
    gl.uniform1i(u.u_hasPhoto, this.hasPhoto);

    gl.drawElements(gl.TRIANGLES, this.mesh.indexCount, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.maskTex);
    gl.deleteTexture(this.lutTex);
    if (this.photoTex) gl.deleteTexture(this.photoTex);
    gl.deleteProgram(this.program.program);
    const ext = gl.getExtension('WEBGL_lose_context');
    ext?.loseContext();
  }
}
