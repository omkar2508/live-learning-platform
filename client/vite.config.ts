/// <reference types="vitest/config" />
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const envDir = path.resolve(import.meta.dirname, '..');

export default defineConfig(({ mode }) => {
  // Shared repository-root .env; only VITE_* values reach browser code.
  const env = loadEnv(mode, envDir, 'VITE_');
  return {
    envDir,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
    server: {
      port: 5173,
      // Same-origin /api in development so the SameSite=Strict refresh cookie works.
      proxy: { '/api': { target: env.VITE_API_PROXY_TARGET || 'http://localhost:4000', changeOrigin: false } },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
