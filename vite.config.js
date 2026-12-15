import { defineConfig } from 'vite';

// Relative base so the built page works from any folder, a Capacitor shell or a file host.
export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 1200 },
});
