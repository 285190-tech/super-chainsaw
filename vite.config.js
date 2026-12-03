import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  // Relative URLs make the static build work on project subpaths as well as domain roots.
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: resolve(projectRoot, 'index.html'),
        discord: resolve(projectRoot, 'discord/index.html'),
      },
    },
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
