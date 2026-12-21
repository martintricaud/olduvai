import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index' },
    sourcemap: true,
    // A rebuild in watch mode must keep the declarations that tsc wrote; `pnpm build` empties dist itself.
    emptyOutDir: false,
  },
});
