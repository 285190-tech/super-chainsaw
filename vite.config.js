import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs make the static build work on project subpaths as well as domain roots.
  base: './',
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
