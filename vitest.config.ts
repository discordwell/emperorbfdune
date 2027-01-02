import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The engine in Rust as esbuild gives it to the game: its bytes
  plugins: [{
    name: 'wasm', enforce: 'pre',
    load: id => id.endsWith('.wasm') ? `export default Uint8Array.from(atob('${readFileSync(id, 'base64')}'), c => c.charCodeAt(0))` : null,
  }],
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
