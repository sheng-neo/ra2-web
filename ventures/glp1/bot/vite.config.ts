import { defineConfig } from 'vitest/config';

/**
 * One config for the tests and for the simulator page.
 * The simulator is built from src/sim into dist-sim; scripts/inline-sim.mjs then folds the
 * script and the style into the one HTML file.
 */
export default defineConfig({
  root: 'src/sim',
  base: './',
  build: {
    outDir: '../../dist-sim',
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    // The preload helper is the only bundled code that would call fetch(). One file has nothing to preload.
    modulePreload: { polyfill: false },
  },
  test: {
    root: '.',
    include: ['src/**/*.test.ts'],
  },
});
