/** WebGL2 通用工具：上下文、着色器、VAO、纹理、FBO。 */

export class GlError extends Error {}

export function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    premultipliedAlpha: false,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new GlError('当前浏览器不支持 WebGL2，请使用最新版 Chrome/Edge/Firefox。');
  return gl;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new GlError(`着色器编译失败: ${log}\n${src}`);
  }
  return sh;
}

export interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
  attribs: Record<string, number>;
}

export function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string, uniformNames: string[], attribNames: string[]): Program {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const p = gl.createProgram()!;
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new GlError(`程序链接失败: ${gl.getProgramInfoLog(p)}`);
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const n of uniformNames) uniforms[n] = gl.getUniformLocation(p, n);
  const attribs: Record<string, number> = {};
  for (const n of attribNames) attribs[n] = gl.getAttribLocation(p, n);
  return { program: p, uniforms, attribs };
}

export interface VaoSpec {
  name: string;
  size: number;
  type?: number;
  normalized?: boolean;
  stride?: number;
  offset?: number;
  divisor?: number;
}

export function createVao(gl: WebGL2RenderingContext, attribs: Record<string, number>, buffers: { vbo: WebGLBuffer; spec: VaoSpec }[], indexBuffer?: WebGLBuffer): WebGLVertexArrayObject {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  for (const { vbo, spec } of buffers) {
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const loc = attribs[spec.name];
    if (loc < 0) continue;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(
      loc,
      spec.size,
      spec.type ?? gl.FLOAT,
      spec.normalized ?? false,
      spec.stride ?? 0,
      spec.offset ?? 0,
    );
    if (spec.divisor !== undefined) gl.vertexAttribDivisor(loc, spec.divisor);
  }
  if (indexBuffer) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bindVertexArray(null);
  return vao;
}

/** 上传或刷新一个 VBO。 */
export function uploadBuffer(gl: WebGL2RenderingContext, target: number, data: ArrayBufferView, usage: number = gl.STATIC_DRAW): WebGLBuffer {
  const buf = gl.createBuffer()!;
  gl.bindBuffer(target, buf);
  gl.bufferData(target, data, usage);
  return buf;
}

/** 线性 sRGB 字节（0–1 线性值 → RGBA8）。 */
export function linearToByte(v: number): number {
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, s)) * 255);
}

export function checkGlError(gl: WebGL2RenderingContext, label: string): void {
  const e = gl.getError();
  if (e !== gl.NO_ERROR) throw new GlError(`GL 错误 0x${e.toString(16)} @ ${label}`);
}
