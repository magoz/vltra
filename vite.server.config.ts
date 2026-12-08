import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// The Node server's production build (`pnpm server:build`, plans/effect-ui-port.md): one ESM bundle
// of `src/server/main.ts` for Node 24 in `dist/server/main.js`, beside the client's `dist/client`.
// Vltra's own code (`@/` through tsconfig's paths, `#domain/*` through package imports) is
// bundled; every package stays in `node_modules`, which Node resolves at run time.

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // The client's public files are not the server's.
  publicDir: false,
  build: {
    ssr: resolve(root, 'src/server/main.ts'),
    outDir: resolve(root, 'dist/server'),
    emptyOutDir: true,
    target: 'node24',
    minify: false,
    sourcemap: true,
    rolldownOptions: { output: { format: 'esm', entryFileNames: 'main.js' } }
  }
})
