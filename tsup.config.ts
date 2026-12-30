import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server/index.ts'],
  outDir: 'dist/server',
  clean: true,
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  splitting: false,
  dts: false,
});
