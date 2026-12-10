import { defineConfig } from 'vitest/config';

/**
 * Not part of the test run. `pnpm prompt:sample` runs the one script that prints what the model
 * is given for a sample person, so a reviewer can read the whole prompt.
 */
export default defineConfig({
  test: {
    root: '.',
    include: ['scripts/print-agent-prompt.ts'],
  },
});
