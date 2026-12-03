import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

// Three.js 패키지의 MIT 저작권·허가 고지 전문을 프로덕션 번들(three 청크) 상단에 보존한다.
const threeLicensePath = path.resolve(__dirname, 'node_modules/three/LICENSE');
const threeLicenseText = fs.readFileSync(threeLicensePath, 'utf8').trim();
const threeBanner = `/*!\n * three.js (0.187.0)\n *\n${threeLicenseText
  .split('\n')
  .map((line) => (line ? ` * ${line}` : ' *'))
  .join('\n')}\n */`;

// GitHub Pages(https://sunghyunc.github.io/one-minute-weight/)에서 하위 경로로 서비스되므로
// 모든 에셋을 상대 경로로 참조한다. 진입점은 index.html 하나뿐이다(한 장 규칙).
export default defineConfig({
  base: './',
  esbuild: {
    legalComments: 'inline',
  },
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
        banner: (chunk) => (chunk.name === 'three' ? threeBanner : ''),
      },
    },
  },
  server: {
    host: '127.0.0.1',
  },
});
