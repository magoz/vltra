import { Effect, Layer } from 'effect'
import { HttpRouter, HttpServerRespondable, HttpStaticServer } from 'effect/http'

/**
 * Where the client build puts its hashed chunks and assets (`vite.config.ts`'s `assetsDir`): never
 * `/assets/`, which is OpenCode's (its web UI, proxied for the chat).
 */
export const clientAssetsPath = '/_app'

/** A year: a hashed file never changes under its name. */
const immutable = 'public, max-age=31536000, immutable'

/**
 * The Effect UI client from its build (`pnpm client:build`, `dist/client`): its hashed files under
 * `/_app/` cached for good (a missing one is a 404, never the page); every other file of the build
 * (`index.html`, `public/`'s `sw.js` and icons, the web manifest) revalidated on each use; and
 * `index.html` for any other page path the browser asks for as a page (no extension, `Accept:
 * text/html`), so a reload or a deep link opens the app, which routes it. The router's more specific
 * routes win: Vltra's API and its 404s, and OpenCode's paths, never reach these.
 */
export const clientFilesRoutes = (root: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter

      const assets = yield* HttpStaticServer.make({
        root,
        index: undefined,
        cacheControl: immutable
      })

      const pages = yield* HttpStaticServer.make({ root, spa: true, cacheControl: 'no-cache' })

      yield* router.add(
        'GET',
        `${clientAssetsPath}/*`,
        Effect.catch(assets, HttpServerRespondable.toResponse)
      )
      yield* router.add('GET', '/*', Effect.catch(pages, HttpServerRespondable.toResponse))
    })
  )
