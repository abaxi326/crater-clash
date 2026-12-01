import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Two pages: the game at / (index.html) and the engineering learning portal at /docs/.
const page = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  server: { host: '127.0.0.1', port: 5180, strictPort: true },
  preview: { host: '127.0.0.1', port: 4180, strictPort: true },
  build: {
    target: 'es2022',
    // The docs page bundles Mermaid (several MB of lazily split chunks); the game stays small.
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: {
        main: page('./index.html'),
        docs: page('./docs/index.html'),
      },
    },
  },
});
