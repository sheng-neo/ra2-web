import { defineConfig } from 'vite';

/**
 * The agent test page: built from src/agent into dist-agent. scripts/inline-agent.mjs then
 * folds the script and the style into the one HTML file. The tests use vite.config.ts.
 */
export default defineConfig({
  root: 'src/agent',
  base: './',
  build: {
    outDir: '../../dist-agent',
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    // The preload helper is the only bundled code that would call the network. One file has nothing to preload.
    modulePreload: { polyfill: false },
  },
});
