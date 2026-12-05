# 鳞光 · ScaleChromia — 昆虫馆鳞片结构色展示系统

> 大闪蝶标本「换个角度从蓝变紫变黑、照片拍不出那个感觉」的数字化展项。
> 纯 **TypeScript + WebGL2（GLSL ES 3.00）** 自研：多层膜干涉（传输矩阵法 + Bragg 解析公式）、
> 鳞片排布（确定性错列覆瓦生成 + InstancedMesh）、CIE 光谱配色；标本档案与翅图存 **IndexedDB**。
> 无任何运行时第三方依赖（仅构建期使用 Vite + TypeScript）。

## 运行

```bash
npm install        # 已提供 package-lock.json
npm run dev        # 开发服务器 http://127.0.0.1:5180
npm run build      # tsc --noEmit 类型检查 + vite build → dist/
npm run preview    # 预览生产构建 http://127.0.0.1:4180
npm run verify     # Node 下运行干涉公式数值校验（无需浏览器，退出码 0/1，可接 CI）
npm run smoke      # 可选：CDP 无头浏览器全页面冒烟（需本机 Chrome/Edge，见 scripts/smoke-cdp.mjs）
```

推荐用 Chrome / Edge 最新版打开，需支持 WebGL2 与硬件加速。首次启动会在浏览器 IndexedDB 中
生成并写入 **12 件测试标本**（每件含程序绘制、与分区严格对齐的 1000×1000 翅面图 Blob）。

## 六个页面（对应需求）

| 路由 | 页面 | 能力 |
|---|---|---|
| `#/specimens` | **标本档案** | 12 件测试标本卡片（含正入射峰位色标）、搜索；**录入物种/采集地/翅展/科属/年份**；详情档案；**导出 JSON 档案**（翅图内嵌 dataURL）、导出全集、导入档案、一键重置演示数据、删除 |
| `#/wing` | **翅面分区** | **导入照片**（自动 cover 到 1000×1000 工作画布并存 Blob）或生成程序示意翅图；**多边形分区绘制**（点击采点、首尾闭合、双击/回车完成、Esc 取消）、顶点拖拽编辑、分区选中；每区可设类型（结构色/色素色/混合/眼斑）、色素色、**色素混合度**、**区域级层数/间距覆盖**；自动保存 IndexedDB |
| `#/structure` | **鳞片结构** | 按**脊纹层数 N（2–20）、层间距 d（50–250 nm）、几丁质厚度 d_c、折射率 n_c、观测角 θ** 建模；Canvas2D 多层膜剖面示意图（入射/反射光线、θ/θc、d/d_c 标注）；**特征矩阵法实时反射光谱图**（含间距游走曲线与 Bragg 峰线）；TMM 光谱积分色板；**公式符合性自检报告**（13 个间距点逐点比对 + 线性拟合 + 角度蓝移，可复制/下载报告） |
| `#/preview` | **显色预览** | WebGL2 实时 3D 蝴蝶：拖拽旋转、滚轮缩放、双击复位；视角预设（正面/侧转 30°/60°/掠射，演示蓝→紫→黑）；自动往复扫掠；光源方位/高度/曝光；层数/间距滑块实时驱动；分区聚焦+脉冲高亮；HUD 实时显示视角 θ 与 Bragg 峰位；**FPS/帧时/实例数/画质等级仪表**，低于 46 FPS 自动降渲染分辨率 |
| `#/micro` | **显微视图** | 整体翅面 → 鳞片排列 ×40 → 单枚鳞片 ×200 → 脊纹多层膜 ×800 四级运镜；对数缩放滑块；物镜圆环/十字/倍率徽章；**按当前视距标定的比例尺**；锚定投影的标注卡；×800 时显示脊纹剖面小窗；最密排布（约 5500 枚/侧） |
| `#/tour` | **导览模式** | 7 个分镜自动运镜与计时讲解（开场→档案→翅面分区→鳞片排列→多层膜公式→**角度扫掠蓝紫黑**→色素混合与导出）；字幕、进度条、上一步/下一步/播放暂停、脚本点选；可选中文语音合成（`speechSynthesis`，无中文语音包时仅字幕）；可随时拖拽接管；一键导出当前标本档案 |

## 物理模型（本项目最核心部分）

代码：`src/core/optics.ts`（纯函数，浏览器与 Node 校验脚本共用）。

- **精确解**：把脊纹横截面建模为 `N` 层几丁质（n≈1.56，厚 d_c≈90 nm）与 `N-1` 个空气间隙
  （厚 d = 层间距，可调）交替的一维多层膜，外侧空气、内侧脊核几丁质；用**特征矩阵（传输矩阵）法**
  逐波长（360–820 nm，1 nm 步长）、分 s/p 偏振求解反射率，峰值用抛物线亚步长插值。
- **解析公式（GLSL 与 TS 严格同一实现）**：一阶 Bragg 条件
  ```
  λ_peak(θ) = 2/m · ( n_c·d_c·cosθ_c + n_a·d·cosθ_a )
  θ_c = asin( sinθ / n_c )        // 入射介质为空气 n0=1
  ```
  正入射、n_a=1 时 `λ = 2·(n_c·d_c + d)`，故 **dλ/dd = 2（nm/nm）**；角度增大峰位蓝移，
  移出可见光（<380 nm）后结构色消失，只剩色素底 → 视觉上「蓝→紫→黑」。
- **实时着色**：片元按当前视角/光源半角计算 Bragg 峰位 → 从 CPU 端用 CIE 1931 色匹配函数
  （Wyman 等 2013 解析近似）预积分生成的 `256×19`（峰位 360–800 nm × 层数 N=2..20）
  RGBA32F 结构色 LUT 中 `texelFetch` 取色；反射带宽度/幅度随层数变化（层越多峰越窄越强）。
  每片元仅 3 次纹理读取；区域参数打包在 `24×3` RGBA32F 纹理中。
- **与色素混合**：`color = mix(structural, pigmentDiffuse, pigmentMix)`，色素区（黑色素/棕素/
  金素）在任意角度稳定，结构色随视角流动。

### 公式符合性实测（`npm run verify`，2026-12 运行）

```
模型 N=8, d_c=90nm, n_c=1.56；d 扫 60→180nm 共 13 点
TMM 峰位 vs Bragg 公式：最大绝对偏差 3.64 nm（容差 14 nm）
线性拟合 λ_TMM = 1.9759·d + 284.68   R² = 0.999919
理论斜率 dλ/dd = 2.0000（斜率偏差 0.024 < 0.08）
40° 斜入射蓝移 80.91 nm（公式预测 81.1 nm），角度校验通过
层数不变性：N=4 峰 521.2nm / N=16 峰 521.0nm（峰位差 0.19nm），N 越大峰越窄越强
✅ 校验通过
```

结构页内置自检在浏览器中对当前标本参数复跑同一检验（截图报告最大偏差约 3.4 nm、
斜率 1.9772、R²=0.999928，PASS 横幅 + 13 行数据表 + 可复制/下载报告）。
自动化可在控制台调用 `window.__SCALE_CHROMIA__.optics.check()`，或
`.bragg(spacing, layers, thetaDeg)` / `.tmmPeak(spacing, layers)`。

## 性能（转动 ≥45 FPS 的保证与实测）

- 鳞片为**单次 instanced draw**：右侧一批实例（约 2.1k–2.7k 枚），左侧以镜像 uniform 再画一次；
  共享一份带 9 条纵向脊纹起伏法线的鳞片网格（约 369 顶点 / 640 三角）。
- 整场景每帧仅约 6–9 个 draw call（背景、鳞片×2、翅膜×2、虫体、触角线）。
- 结构色 LUT 预积分，片元开销极低；DPR 上限 1.5–1.75，FPS 不足时自适应降低渲染分辨率
  （最低 0.6），FPS 恢复后回升。
- 无头 Chrome（NVIDIA RTX 3060 / ANGLE D3D11）CDP 实测：预览/显微×200/导览/拖拽后
  **均为 60 FPS（16.7 ms）**，实例数 4262–5480（含镜像），`quality: high`。
  断言脚本 `scripts/smoke-cdp.mjs` 会逐页读取 `window.__SCALE_CHROMIA__.getSceneStats()`
  并校验 `fps >= 45`、零控制台错误/异常、12 标本、公式 PASS，截图输出到 `shots/`。

## 数据与目录

```
src/
  core/optics.ts        # TMM 多层膜、Bragg、CIE 配色、结构色 LUT、公式校验
  core/types.ts         # Specimen / WingRegion / TourStep / DebugApi
  data/db.ts            # IndexedDB 封装（specimens / meta 两个 store）
  data/seed.ts          # 12 个测试标本定义 + 首次播种（生成程序翅图 Blob）
  data/archive.ts       # 档案 JSON 导出/导入（翅图 dataURL 内嵌）
  wing/domain.ts        # 1000×1000 翅面坐标域、轮廓/六分区模板、坐标映射、鳞片排布
  wing/paint.ts         # Canvas2D 程序翅图绘制 + 导入照片 cover 处理
  gl/shaders.ts         # GLSL ES 3.00（鳞片结构色/光照/背景/虫体/线）
  gl/glutils.ts         # mat4、程序/Uniform、FpsMeter
  gl/geometry.ts        # 鳞片/翅膜/虫体/触角程序化网格
  gl/WingScene.ts       # WebGL2 场景、轨道相机、补间、自适应画质、统计
  ui/                   # dom 辅助、图标、光谱图、剖面示意图
  pages/                # specimens / wing / structure / preview / micro / tour
  state/store.ts        # 发布订阅全局状态
  main.ts               # 外壳 + 哈希路由 + 启动播种 + window.__SCALE_CHROMIA__
scripts/verify-interference.ts   # Node 公式校验（npm run verify）
scripts/smoke-cdp.mjs             # 可选 CDP 全页面冒烟（npm run smoke）
```

IndexedDB 库名 `scale-chromia-db`（v1）：`specimens`（keyPath `id`，记录含翅图 Blob、
分区多边形与参数）、`meta`（种子版本）。重置可使用标本页「重置测试数据」或清空站点数据。

## 12 件测试标本

大蓝闪蝶 *Morpho menelaus*（d=92nm, λ≈465nm 钴蓝）、塞浦路斯闪蝶 *M. cypris*（紫）、
光明女神闪蝶 *M. helena*（蔚蓝）、尖翅蓝闪蝶 *M. rhetenor*（12 层窄峰金属蓝）、
梦幻闪蝶 *M. deidamia*（蓝紫）、晶闪蝶 *M. godarti*（蓝绿）、黎明闪蝶 *M. aurora*（淡蓝宽峰）、
猫头鹰环蝶 *Caligo eurilochus*（棕素主导 + 巨型眼斑）、绿鸟翼凤蝶 *Ornithoptera priamus*（金属绿+黄绿素）、
天堂凤蝶 *Papilio ulysses*（电光蓝）、紫斑环蝶 *Thaumantis diores*（暗底紫蓝斑）、
金斑喙凤蝶 *Teinopalpus aureus*（金绿长波 + 金黄素）。参数覆盖峰位约 415–561 nm 与多种
色素混合比例，便于演示公式区间与混合显示。

## 说明

- 程序翅图与 12 件标本的产地/参数为教学演示编录（形态参考真实物种）；用户可随时导入
  真实标本照片与录入真实档案替换。
- 实时着色采用「Bragg 峰位 + 高斯反射带 + CIE 积分 LUT」的实时近似（峰位公式与精确 TMM
  一致、颜色与 CPU 积分同源）；结构页图表与自检使用完整传输矩阵精确解。
- `shots/` 为本地验证产物（截图、CDP 报告、临时测试脚本与浏览器配置），已在 `.gitignore` 忽略。
