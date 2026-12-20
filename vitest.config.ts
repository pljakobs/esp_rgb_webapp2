import { defineConfig } from 'vitest/config';
import path from 'path';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  define: {
    __VUE_OPTIONS_API__: false,
  },
  resolve: {
    alias: {
      src: path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.js'],
    // Nested git worktrees contain stale copies of the source tree; their
    // tests must not run as part of the main tree's suite.
    exclude: ['**/node_modules/**', '**/dist/**', '.worktrees/**'],
  },
});
