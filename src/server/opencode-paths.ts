import type { HttpRouter } from 'effect/http'

/** Shared with Vite. Vltra serves its own Rune assets and owns `/api/vltra/*` and `/api/rpc`. */
export const openCodePaths: ReadonlyArray<HttpRouter.PathInput> = ['/api/*', '/auth/*']
