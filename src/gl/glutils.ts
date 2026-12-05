/** glutils.ts — WebGL2 程序/缓冲/矩阵/帧率工具 */

export type Mat4 = Float32Array; // 列主序 16

export function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** 返回 a * b（列主序，先应用 b） */
export function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function mat4Perspective(fovyRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovyRad / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function mat4LookAt(eye: [number, number, number], center: [number, number, number], up: [number, number, number] = [0, 1, 0]): Mat4 {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[3] = 0;
  m[4] = xy; m[5] = yy; m[6] = zy; m[7] = 0;
  m[8] = xz; m[9] = yz; m[10] = zz; m[11] = 0;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

/** 平移 + 绕 Z 旋转 + 绕 X 旋转 + 缩放（T·Rz·Rx·S），用于鳞片实例矩阵 */
export function mat4ScaleInstance(
  tx: number, ty: number, tz: number,
  rotZ: number, rotX: number,
  sx: number, sy: number, sz: number,
): Mat4 {
  const cz = Math.cos(rotZ), sz_ = Math.sin(rotZ);
  const cx = Math.cos(rotX), sx_ = Math.sin(rotX);
  // Rz
  const rz = new Float32Array([
    cz, sz_, 0, 0,
    -sz_, cz, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
  // Rx
  const rx = new Float32Array([
    1, 0, 0, 0,
    0, cx, sx_, 0,
    0, -sx_, cx, 0,
    0, 0, 0, 1,
  ]);
  const s = mat4Identity();
  s[0] = sx; s[5] = sy; s[10] = sz;
  const t = mat4Identity();
  t[12] = tx; t[13] = ty; t[14] = tz;
  // T * Rz * Rx * S
  return mat4Mul(t, mat4Mul(rz, mat4Mul(rx, s)));
}

export function mat4MirrorX(): Mat4 {
  const m = mat4Identity();
  m[0] = -1;
  return m;
}

export function mat4MultiplyVec4(m: Mat4, v: [number, number, number, number]): [number, number, number, number] {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12] * v[3],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13] * v[3],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14] * v[3],
    m[3] * v[0] + m[7] * v[1] + m[11] * v[2] + m[15] * v[3],
  ];
}

export function createProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
  const compile = (type: number, src: string): WebGLShader => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      console.error('[gl] 着色器编译失败:', log, '\n', src);
      throw new Error(`Shader compile error: ${log}`);
    }
    return sh;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vertSrc));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fragSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p);
    console.error('[gl] 程序链接失败:', log);
    throw new Error(`Program link error: ${log}`);
  }
  return p;
}

export class Uniforms {
  private locs = new Map<string, WebGLUniformLocation | null>();
  constructor(private gl: WebGL2RenderingContext, private prog: WebGLProgram) {}
  get(name: string): WebGLUniformLocation | null {
    if (!this.locs.has(name)) this.locs.set(name, this.gl.getUniformLocation(this.prog, name));
    return this.locs.get(name) ?? null;
  }
  mat4(name: string, m: Mat4): void { this.gl.uniformMatrix4fv(this.get(name), false, m); }
  f(name: string, v: number): void { this.gl.uniform1f(this.get(name), v); }
  i(name: string, v: number): void { this.gl.uniform1i(this.get(name), v); }
  v3(name: string, x: number, y: number, z: number): void { this.gl.uniform3f(this.get(name), x, y, z); }
  v4(name: string, x: number, y: number, z: number, w: number): void { this.gl.uniform4f(this.get(name), x, y, z, w); }
  v2(name: string, x: number, y: number): void { this.gl.uniform2f(this.get(name), x, y); }
  tex(name: string, unit: number, tex: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.get(name), unit);
  }
}

/** 滚动 FPS / 帧时统计 */
export class FpsMeter {
  private frames = 0;
  private accMs = 0;
  fps = 60;
  frameMs = 16.7;
  private lastReport = 0;
  /** 每帧调用，dtMs 为距上一帧毫秒；返回是否到了上报间隔 */
  tick(dtMs: number, nowMs: number): boolean {
    this.frames++;
    this.accMs += dtMs;
    if (nowMs - this.lastReport >= 500) {
      this.fps = (this.frames * 1000) / Math.max(1, this.accMs);
      this.frameMs = this.accMs / Math.max(1, this.frames);
      this.frames = 0; this.accMs = 0;
      this.lastReport = nowMs;
      return true;
    }
    return false;
  }
}
