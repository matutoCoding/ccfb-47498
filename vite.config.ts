import { defineConfig } from 'vite';

// 纯前端静态站点；构建产物可直接托管，IndexedDB 数据完全保存在浏览器本地。
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
  server: {
    port: 5173,
    open: false,
  },
});
