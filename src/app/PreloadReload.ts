import { Clock, Effect, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'

/**
 * A page chunk the browser could not load (a deploy replaced it) fails every later load of it, and
 * a reload loads the new build. A reload loads the same build when the failure is not a deploy
 * (offline, an installed app's cached page, a chunk that keeps failing): reloading again would
 * never end. So a tab reloads at most once per build in `preloadReloadWindowMillis`; else the page
 * shows its load failure. The marker lives in `sessionStorage` (per tab, kept across reloads).
 * Offline (or while the server doesn't answer) a reload would replace the whole app, pages that
 * loaded included, with the browser's error page: it reloads only once the page's URL answers.
 */
export const PreloadReloadMarker = Schema.Struct({ build: Schema.String, at: Schema.Number })

export type PreloadReloadMarker = typeof PreloadReloadMarker.Type

const markerJson = Schema.fromJsonString(PreloadReloadMarker)

const decodeMarker = Schema.decodeUnknownOption(markerJson)

const encodeMarker = Schema.encodeEffect(markerJson)

export const preloadReloadKey = 'vltra:preload-reload'

/** How long a reload for a build stands in for the next failure of that build. */
export const preloadReloadWindowMillis = 5 * 60_000

/**
 * Whether a failed chunk load reloads the page: the marker to store first, or null (this build
 * reloaded for a failure moments ago, so the page shows the failure). An unreadable marker counts
 * as none.
 */
export const preloadReload = (input: {
  /** The running build (the entry chunk's URL, which changes with every build). */
  readonly build: string
  readonly stored: string | undefined
  readonly now: number
}): PreloadReloadMarker | null => {
  const last = input.stored === undefined ? Option.none() : decodeMarker(input.stored)

  const reloadedMoments = Option.exists(
    last,
    marker =>
      marker.build === input.build &&
      input.now >= marker.at &&
      input.now - marker.at < preloadReloadWindowMillis
  )

  return reloadedMoments ? null : { build: input.build, at: input.now }
}

/**
 * Reloads after a failed chunk load when `preloadReload` says so and the server answers
 * (`answers`, the page's URL fetched: false offline), the marker stored first. A marker that can't
 * be read or stored means no reload: without it nothing bounds the reloads.
 */
export const reloadAfterPreloadError = (input: {
  readonly build: string
  readonly answers: Effect.Effect<boolean>
  readonly reload: Effect.Effect<void>
}) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore
    const now = yield* Clock.currentTimeMillis

    const marker = preloadReload({
      build: input.build,
      stored: yield* store.get(preloadReloadKey),
      now
    })

    if (marker === null) return false

    // Offline the chunk failed for the network, not a deploy: the page shows its load failure and
    // every page that loaded keeps working.
    if (!(yield* input.answers)) return false

    yield* store.set(preloadReloadKey, yield* encodeMarker(marker))
    yield* input.reload

    return true
  }).pipe(Effect.orElseSucceed(() => false))
