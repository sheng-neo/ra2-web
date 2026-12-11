import { defineConfig } from 'vite';

/**
 * The test bench (scripts/bench): one Node file, dist-bench/bench.mjs, for testers. It runs the
 * agent's own code with the Claude command-line tool as the model. Not part of the product.
 */
export default defineConfig({
  build: {
    ssr: 'scripts/bench/cli.ts',
    outDir: 'dist-bench',
    emptyOutDir: true,
    target: 'node22',
    sourcemap: false,
    rollupOptions: { output: { entryFileNames: 'bench.mjs' } },
  },
});
