import { defineConfig } from 'vite';

// 纯前端、无运行时依赖；base 相对路径，便于任意静态目录/子路径托管。
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5180,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4180,
    strictPort: false,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
