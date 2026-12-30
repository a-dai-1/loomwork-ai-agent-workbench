import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    main: 'src/electron/main.ts',
    preload: 'src/electron/preload.ts',
  },
  outDir: 'dist/electron',
  clean: true,
  format: ['cjs'],
  platform: 'node',
  target: 'node22',
  outExtension: () => ({ js: '.cjs' }),
  external: ['electron'],
  sourcemap: true,
  splitting: false,
  dts: false,
});
