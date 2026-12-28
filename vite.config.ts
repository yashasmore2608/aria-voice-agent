import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8787', '/call': { target: 'ws://localhost:8787', ws: true } } },
  test: {
    root: '.',
    include: ['test/**/*.test.ts'],
    // Each test file gets its own throwaway in-memory database.
    env: { TURSO_DATABASE_URL: ':memory:' },
  },
});
