import { defineConfig } from 'vite';

// GitHub Pages(https://sunghyunc.github.io/one-minute-weight/)에서 하위 경로로 서비스되므로
// 모든 에셋을 상대 경로로 참조한다. 진입점은 index.html 하나뿐이다(한 장 규칙).
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 700,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: 'index.html',
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
  },
});
