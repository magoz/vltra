import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DevToolsVite } from '@effect/ui-devtools/node'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import type { Plugin, ProxyOptions } from 'vite'
import { clientBoundary } from './platform/vite/client-boundary.ts'
import { webManifestPlugin } from './platform/vite/web-manifest.ts'
import { clientAssetsPath } from './src/server/client-files.ts'
import { openCodePaths } from './src/server/opencode-paths.ts'

// The Effect UI client (`index.html` → `src/app/main.ts`, plans/effect-ui-port.md), beside the
// Next app until the cutover. `pnpm client:dev` serves it on 3952 and proxies the API, OpenCode's
// paths and their WebSockets to `pnpm server:dev` (3950); `pnpm client:build` writes
// `dist/client`, which the Node server serves (`src/server/client-files.ts`).

const root = fileURLToPath(new URL('.', import.meta.url))

const outDir = resolve(root, 'dist/client')

const runeFiles = ['pane.html', 'app.js', 'app_bg.wasm', 'chunk-loader.js', 'split-manifest.json']

/** `VLTRA_SERVER_URL`, else `pnpm server:dev`'s. */
const serverUrl = process.env.VLTRA_SERVER_URL ?? 'http://127.0.0.1:3950'

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/**
 * A Vite proxy key for one of the router's paths: a key starting with `^` is a regular expression
 * (a plain key would match every path it starts: `/auth` would take `/authors`).
 */
export const proxyKey = (path: string) =>
  path.endsWith('/*') ? `^${escape(path.slice(0, -1))}` : `^${escape(path)}(?:[?#].*)?$`

const toServer: ProxyOptions = {
  target: serverUrl,
  changeOrigin: false,
  ws: true,
  // A response the server cut (its shutdown, a crash) ends the browser's too: the proxy alone
  // keeps it open, so the page's event stream would never notice the server going.
  configure: proxy => {
    proxy.on('proxyRes', (upstream, _request, response) => {
      upstream.on('close', () => {
        if (!upstream.complete) response.destroy()
      })
    })
  }
}

/** `/api/*` (Vltra's API and OpenCode's) and OpenCode's other paths, WebSockets included. */
const serverProxy = Object.fromEntries(openCodePaths.map(path => [proxyKey(path), toServer]))

/**
 * `dist/BUILD_ID`, which the server reads at boot and again for each request to
 * `/api/vltra/version`, and the same id in `index.html`'s `vltra-build`, which the page compares
 * to notice a deploy: a hash of the build's file names, which carry their content's hashes, so the
 * same code keeps its id.
 */
const buildId = (): Plugin => ({
  name: 'vltra:build-id',
  apply: 'build',
  buildStart() {
    for (const file of runeFiles) {
      if (!existsSync(resolve(root, 'public/rune', file))) {
        throw new Error(`Missing public/rune/${file}. Run pnpm rune:build before building Vltra.`)
      }
    }
  },
  writeBundle(options, bundle) {
    // Shipping builds to a sibling release, never into the directory currently served.
    const output = options.dir

    if (!output) throw new Error('Vltra needs a client output directory')

    const hash = createHash('sha256').update(Object.keys(bundle).sort().join('\n'))

    // Vite skips public files. The split manifest includes the main and deferred modules' hashes.
    for (const file of runeFiles) {
      if (file !== 'app_bg.wasm') hash.update(readFileSync(resolve(output, 'rune', file)))
    }

    const id = hash.digest('hex').slice(0, 20)

    const file = resolve(output, '..', 'BUILD_ID')

    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${id}\n`)

    const page = resolve(output, 'index.html')
    const html = readFileSync(page, 'utf8')

    let marked = html.replace(
      '<meta name="vltra-build" content="development" />',
      `<meta name="vltra-build" content="${id}" />`
    )

    if (marked === html) throw new Error('index.html has no vltra-build meta to mark')

    // Both documents need the same immutable URL, independent of dashboard-only deploys.
    const source = '/rune/app_bg.wasm'
    const wasm = resolve(output, source.slice(1))
    const digest = createHash('sha256').update(readFileSync(wasm)).digest('hex').slice(0, 20)
    const url = `${clientAssetsPath}/rune-${digest}.wasm`
    const pane = resolve(output, 'rune/pane.html')

    linkSync(wasm, resolve(output, url.slice(1)))
    marked = marked.replace(source, url)
    writeFileSync(pane, readFileSync(pane, 'utf8').replace(source, url))
    writeFileSync(page, marked)
  }
})

/**
 * Effect UI's DevTools (overlay, hot state, the agents' MCP server) under `vite dev`, unless
 * `VLTRA_DEVTOOLS=off` (parity screenshots: no overlay). Port `VLTRA_DEVTOOLS_PORT`, else 3953.
 */
const devTools = (): ReadonlyArray<Plugin> => {
  if (process.env.VLTRA_DEVTOOLS === 'off') return []

  const plugin = DevToolsVite.plugin({
    port: Number(process.env.VLTRA_DEVTOOLS_PORT ?? 3953),
    dispatch: true,
    overlay: { webMcp: false }
  })

  // Its own `Plugin` type (written without importing Vite) is readonly and returns
  // `{ base?: string | undefined }` from `config`, which Vite's types refuse under
  // `exactOptionalPropertyTypes`: the two hooks are adapted, the rest passed as they are.
  return [
    {
      ...plugin,
      config: config => {
        const accept = plugin.config(config)?.experimental?.hmrPartialAccept

        return accept === undefined ? null : { experimental: { hmrPartialAccept: accept } }
      },
      transformIndexHtml: async () =>
        (await plugin.transformIndexHtml()).map(tag => ({ ...tag, attrs: { ...tag.attrs } }))
    }
  ]
}

export default defineConfig({
  plugins: [clientBoundary(root), tailwindcss(), webManifestPlugin(), buildId(), ...devTools()],
  // The Next app's PostCSS config is not the client's: Tailwind runs as a Vite plugin.
  css: { postcss: {} },
  server: { port: 3952, strictPort: true, host: '127.0.0.1', proxy: serverProxy },
  // Hashed files under `/_app/`, never `/assets/`: OpenCode owns that (its web UI, proxied).
  build: { outDir, assetsDir: clientAssetsPath.slice(1), emptyOutDir: true },
  // Only the client's page: the Next app's files are not the dev server's to scan.
  optimizeDeps: { entries: ['index.html'] }
})
