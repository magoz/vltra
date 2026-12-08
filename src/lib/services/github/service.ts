import { Context, Schema } from 'effect'
import type { Effect } from 'effect'

/** One of the signed-in user's pull requests that was merged. */
export type MergedPull = {
  /** `owner/name`. */
  readonly repo: string
  readonly number: number
  /** Epoch milliseconds. */
  readonly createdAt: number
  readonly mergedAt: number
}

/** `[from, to)` in epoch ms. */
export type MergeWindow = { readonly from: number; readonly to: number }

/** `gh` is missing, signed out, or GitHub answered something Vltra cannot read. */
export class GitHubUnavailableError extends Schema.TaggedError<GitHubUnavailableError>()(
  'GitHubUnavailableError',
  { message: Schema.String }
) {}

/**
 * GitHub's rate limit refused a call (403 / 429), or one did before and its backoff runs: no call
 * is made until `until` (epoch ms).
 */
export class GitHubRateLimitedError extends Schema.TaggedError<GitHubRateLimitedError>()(
  'GitHubRateLimitedError',
  { message: Schema.String, until: Schema.Number }
) {}

/** An answer kept elsewhere for a path (the CI minter's), to ask GitHub with first. */
export type RestSeed = { readonly etag: string; readonly body: string }

export type GitHubOperations = {
  /** The user's pull requests merged in the window, whoever merged them, in any repository. */
  readonly merged: (
    window: MergeWindow
  ) => Effect.Effect<ReadonlyArray<MergedPull>, GitHubUnavailableError>
  /** How many of them, without reading them (one call). */
  readonly mergedCount: (window: MergeWindow) => Effect.Effect<number, GitHubUnavailableError>
  /**
   * A REST answer's body (`gh api <path>`, a `repos/<owner>/<name>/…` path), asked with the ETag
   * of the last answer to the same path (or `seed`'s, before Vltra has one of its own): an
   * unchanged one (304, the kept body) costs no rate limit. Fails on any other status, and for a
   * path outside `repos/`. A rate limit's refusal starts a backoff (until GitHub's reset, its
   * `retry-after`, else 1 minute doubling to 15) during which every call fails at once.
   */
  readonly rest: (
    path: string,
    seed?: RestSeed
  ) => Effect.Effect<string, GitHubUnavailableError | GitHubRateLimitedError>
}

/**
 * GitHub, through the host's `gh` and its signed-in user (`gh api graphql`, conditional REST
 * reads). Read-only.
 */
export class GitHub extends Context.Service<GitHub, GitHubOperations>()('@vltra/GitHub') {}
