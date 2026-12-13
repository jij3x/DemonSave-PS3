import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { outDir: 'dist/web' },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  worker: { format: 'es' },
  plugins: [
    {
      name: 'browser-entry',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => html.replace('/src/desktop/main.tsx', '/src/web/main.tsx'),
      },
    },
  ],
});
