import type { HttpRouter } from 'effect/http'

/**
 * OpenCode's root paths (its built `index.html`, chunks and `public/`, v2.5.1), proxied to the
 * service so the chat iframe is same-origin (DESIGN.md "Session panel"). The same list as
 * `proxy.ts`'s matcher (Next reads that one statically) until the Next app goes; `/api/vltra/*`
 * is Vltra's. Its own module, so the Vite dev server's proxy (`vite.config.ts`) reads it without
 * loading the server.
 */
export const openCodePaths: ReadonlyArray<HttpRouter.PathInput> = [
  '/api/*',
  '/auth',
  '/auth/*',
  '/server/*',
  '/session/*',
  '/new-session',
  '/settings',
  '/settings/*',
  '/btw/*',
  '/_server/*',
  '/_assets/*',
  '/assets/*',
  '/icons/*',
  '/site.webmanifest',
  '/oc-theme-preload.js',
  '/ghostty-vt.wasm'
]
