/**
 * shaders.ts — WebGL2 / GLSL ES 3.00 着色器源码
 *
 * 结构色片元：
 *  1. 用与 src/core/optics.ts 完全相同的 Bragg 角公式求当前视角峰位 λ_p；
 *  2. 从 CPU 端用 CIE 积分预生成的「峰位×层数 → 线性 sRGB」LUT 取结构色；
 *  3. 与分区色素色按 pigmentMix 混合，加脊纹明暗、细碎高光、边缘压暗；
 *  4. Reinhard + gamma 输出。
 * 每片元只有 2 次 region texelFetch + 1 次 LUT texelFetch，保证高帧率。
 */

export const BG_VERT = `#version 300 es
out vec2 vUv;
void main() {
  // 全屏三角形：gl_VertexID 0/1/2 → (0,0)/(2,0)/(0,2)
  vec2 p = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0;
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
out vec4 fragColor;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 top = vec3(0.052, 0.062, 0.088);
  vec3 bot = vec3(0.010, 0.012, 0.018);
  vec3 c = mix(bot, top, pow(clamp(uv.y,0.0,1.0), 0.85));
  float aspect = uRes.x / max(uRes.y, 1.0);
  float d = length((uv - vec2(0.5, 0.50)) * vec2(aspect, 1.0));
  c += vec3(0.045, 0.085, 0.135) * exp(-d * d * 3.1);
  // 底部展台微光
  c += vec3(0.05, 0.04, 0.03) * exp(-pow((uv.y - 0.08) * 9.0, 2.0)) * 0.5;
  float n = hash(gl_FragCoord.xy + vec2(floor(uTime * 2.0)));
  c += (n - 0.5) * 0.010;
  fragColor = vec4(c, 1.0);
}`;

export const SCALE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aModel0;
layout(location = 4) in vec4 aModel1;
layout(location = 5) in vec4 aModel2;
layout(location = 6) in vec4 aModel3;
layout(location = 7) in float aRegion;
layout(location = 8) in float aSeed;

uniform mat4 uViewProj;
uniform mat4 uWing;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out float vRegion;
out float vSeed;

void main() {
  mat4 aModel = mat4(aModel0, aModel1, aModel2, aModel3);
  mat4 m = uWing * aModel;
  vec4 wp = m * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(transpose(inverse(mat3(m)))) * aNormal);
  vUv = aUv;
  vRegion = aRegion;
  vSeed = aSeed;
  gl_Position = uViewProj * wp;
}`;

export const SCALE_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in float vRegion;
in float vSeed;

uniform sampler2D uRegionTex; // 24 x 3 RGBA32F
uniform sampler2D uStructLut; // 256 x 19 RGBA32F
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform float uTime;
uniform float uExposure;
uniform float uStructGain;
uniform float uHighlight;      // -1 或分区索引
uniform float uHighlightPulse; // 0/1

out vec4 fragColor;

const float PI = 3.14159265358979;
const float LUT_PEAK_MIN = 360.0;
const float LUT_PEAK_MAX = 800.0;

// 与 src/core/optics.ts braggPeakNm 严格一致（入射介质空气 n0=1）
float braggPeak(float nc, float tc, float gap, float thetaInc) {
  float thetaC = asin(clamp(sin(thetaInc) / nc, -1.0, 1.0));
  float thetaA = thetaInc; // Snell 链：nc·sinθc = 1·sinθa = sinθInc
  return 2.0 * (nc * tc * cos(thetaC) + gap * cos(thetaA));
}
float bandSigma(float N) {
  float t = clamp((N - 2.0) / 14.0, 0.0, 1.0);
  return 72.0 - 58.0 * t;
}
float bandAmp(float N) {
  return clamp(0.34 + 0.055 * N, 0.5, 0.97);
}
vec3 tonemapGamma(vec3 c) {
  c *= uExposure;
  c = c / (1.0 + c);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}

void main() {
  int ri = int(clamp(vRegion + 0.5, 0.0, 23.0));
  vec4 p0 = texelFetch(uRegionTex, ivec2(ri, 0), 0);
  vec4 p1 = texelFetch(uRegionTex, ivec2(ri, 1), 0);
  vec4 p2 = texelFetch(uRegionTex, ivec2(ri, 2), 0);

  float N = p0.r;
  float gap = p0.g;
  float tc = p0.b;
  float pigmentMix = p0.a;
  vec3 pigmentLin = p1.rgb;
  float nChitin = p1.a;
  float structStrength = p2.r * uStructGain;

  // 法线由顶点着色器的 inverse-transpose 法线矩阵变换得到，已正确处理
  // 非均匀缩放与左翅镜像（负行列式），此处不再按 gl_FrontFacing 翻转，
  // 否则镜像绘制的左翅会被错误翻转法线，造成左右翅颜色不对称。
  vec3 nrm = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uLightDir);

  float ndl = max(dot(nrm, L), 0.0);
  vec3 H = normalize(L + V);

  // 干涉膜法线：以翅面宏观法线（世界 +Z）为锚，混合脊纹微观法线——
  // 保留脊纹级角度变化与闪光，同时避免远景高频法线导致的颜色噪点；
  // 宏观视角与页面 HUD 的 Bragg 峰位读数一致。
  vec3 filmN = normalize(mix(nrm, vec3(0.0, 0.0, 1.0), 0.55));
  float thetaView = acos(clamp(dot(filmN, V), 0.0, 1.0));
  float thetaHalf = acos(clamp(dot(filmN, H), 0.0, 1.0));
  float theta = mix(thetaView, thetaHalf, 0.12);

  float lambdaPeak = braggPeak(nChitin, tc, gap, theta);
  lambdaPeak += (vSeed - 0.5) * 5.0; // 单枚鳞片间的微小自然差异

  int lutCol = int(clamp(floor((lambdaPeak - LUT_PEAK_MIN) / (LUT_PEAK_MAX - LUT_PEAK_MIN) * 256.0), 0.0, 255.0));
  int lutRow = int(clamp(N - 2.0, 0.0, 18.0));
  vec3 structCol = texelFetch(uStructLut, ivec2(lutCol, lutRow), 0).rgb;
  structCol *= bandAmp(N) * structStrength * (0.92 + 0.16 * vSeed);

  // 色素色：漫反射为主（黑色素/棕素在任何角度都稳定）
  vec3 pigmentCol = pigmentLin * (0.28 + 0.72 * ndl);
  // 结构色：白光照明下随受光变化，带少量环境底
  vec3 structural = structCol * (0.55 + 0.50 * ndl) + structCol * 0.06;

  vec3 color = mix(structural, pigmentCol, clamp(pigmentMix, 0.0, 1.0));

  // 脊纹高频明暗（与几何中 9 条脊对应）
  float ridge = 0.5 + 0.5 * cos(vUv.x * 6.2831853 * 9.0 + vSeed * 6.2831853);
  color *= 0.93 + 0.12 * ridge;

  // 鳞片两侧边缘压暗（覆瓦缝隙感）
  float rim = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.90, vUv.x);
  color *= mix(0.85, 1.0, rim);

  // 细碎高光：脊顶的镜面闪光，避免“塑料平涂”
  float spec = pow(max(dot(nrm, H), 0.0), 46.0);
  color += vec3(0.85, 0.93, 1.0) * spec * 0.20 * (1.0 - pigmentMix * 0.65);

  // 导览高亮
  if (uHighlight >= 0.0 && abs(float(ri) - uHighlight) < 0.5) {
    float pulse = 0.55 + 0.45 * sin(uTime * 4.0);
    color += vec3(0.20, 0.70, 1.0) * uHighlightPulse * pulse * 0.40;
  }

  fragColor = vec4(tonemapGamma(color), 1.0);
}`;

export const LIT_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vColor;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(transpose(inverse(mat3(uModel)))) * aNormal);
  vColor = aColor;
  gl_Position = uViewProj * wp;
}`;

export const LIT_FRAG = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorld;
in vec3 vColor;
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform float uExposure;
out vec4 fragColor;
void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uLightDir);
  float ndl = max(dot(n, L), 0.0);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(n, H), 0.0), 30.0) * 0.22;
  // 顶点色按 sRGB  authored：先转线性再光照，最后色调映射 + gamma
  vec3 base = pow(clamp(vColor, 0.0, 1.0), vec3(2.2));
  vec3 col = base * (0.30 + 0.82 * ndl) + vec3(0.8, 0.85, 0.95) * spec;
  col *= uExposure;
  col = col / (1.0 + col * 0.7);
  fragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

export const LINE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat4 uModel;
void main() { gl_Position = uViewProj * uModel * vec4(aPos, 1.0); }`;

export const LINE_FRAG = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 fragColor;
void main() { fragColor = uColor; }`;
