import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    include: ['tests/**/*.test.ts', 'tools/visual-oracle/oracle/__tests__/**/*.test.ts', 'tools/visual-oracle/qemu/__tests__/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@': '/src',
    },
  },
});
