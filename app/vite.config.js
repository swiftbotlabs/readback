import { defineConfig } from 'vite';
export default defineConfig({ build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0 }, server: { port: 28794, proxy: { '/api': 'http://127.0.0.1:28795' } } });
