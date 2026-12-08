import type { Plugin } from 'vite'

type ManifestIcon = {
  readonly src: string
  readonly sizes: string
  readonly type: string
  readonly purpose: 'any' | 'maskable'
}

type WebManifest = {
  readonly name: string
  readonly short_name: string
  readonly description: string
  readonly start_url: string
  readonly scope: string
  readonly display: 'standalone'
  readonly background_color: string
  readonly theme_color: string
  readonly icons: ReadonlyArray<ManifestIcon>
}

/**
 * Installable to the phone home screen (no offline support: Vltra is live data only); iPhone
 * notifications need it (`public/sw.js`). One source for both apps: Next serves it from
 * `app/manifest.ts`, the Vite build writes it as a static file (`webManifestFile`).
 */
export const webManifest: WebManifest = {
  name: 'Vltra',
  short_name: 'Vltra',
  description: 'Every OpenCode session in one view',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  // The launch splash (Android) shows the icon on this: the icon's own dark.
  background_color: '#131313',
  // Dark: the installed app is used dark, and newer Chrome paints Android's navigation bar with
  // it (the page's own `theme-color` meta, per scheme, still colours the status bar).
  theme_color: '#131313',
  // The wordmark's pixel `v`, light on dark at 29% (as vltra-old's): rendered from
  // app/home-screen-icon.svg with `rsvg-convert -w <size> -h <size>`, like app/apple-icon.png
  // (180 px). The favicon, app/icon.svg, is the same `v` at 42% on transparent.
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    // The mark sits well inside the maskable safe zone, so the same artwork serves both.
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
}

/** Where the manifest lives, as Next serves `app/manifest.ts`. */
export const webManifestFile = 'manifest.webmanifest'

const manifestJson = () => JSON.stringify(webManifest)

/** The manifest at `/manifest.webmanifest`: served by the dev server, written by the build. */
export const webManifestPlugin = (): Plugin => ({
  name: 'vltra:web-manifest',
  configureServer: server => {
    server.middlewares.use(`/${webManifestFile}`, (_request, response) => {
      response.setHeader('content-type', 'application/manifest+json')
      response.end(manifestJson())
    })
  },
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: webManifestFile, source: manifestJson() })
  }
})
