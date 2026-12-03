import { Context, Schema } from 'effect'
import type { Effect } from 'effect'

/** A container (any state) carrying a label, with that label's value. */
export type LabelledContainer = {
  /** Full container id (hex). */
  readonly id: string
  readonly name: string
  readonly value: string
}

/** A named volume carrying a label, with that label's value. */
export type LabelledVolume = {
  readonly name: string
  readonly value: string
}

/**
 * Docker could not be asked. `missing`: no `docker` on this host (so no containers either);
 * `unreachable`: the CLI runs but the daemon does not answer it (not running, no access to its
 * socket, too slow); `unreadable`: it answered something Vltra cannot read. `message` is Vltra's
 * own, never Docker's output.
 */
export class DockerUnavailableError extends Schema.TaggedError<DockerUnavailableError>()(
  'DockerUnavailableError',
  { reason: Schema.Literals(['missing', 'unreachable', 'unreadable']), message: Schema.String }
) {}

/** `docker rm` failed for at least one container or volume (the others are gone). */
export class DockerRemoveError extends Schema.TaggedError<DockerRemoveError>()(
  'DockerRemoveError',
  { message: Schema.String }
) {}

export type DockerOperations = {
  /**
   * Every container, running or not, carrying `label` (a plain key: lowercase letters, digits,
   * `.`, `-`, `_`), with its value.
   */
  readonly labelled: (
    label: string
  ) => Effect.Effect<ReadonlyArray<LabelledContainer>, DockerUnavailableError>
  /**
   * Force-removes the containers and their anonymous volumes (`docker rm --force --volumes`, as
   * o-o's `test:pg down`: killed first if running; named volumes stay).
   */
  readonly remove: (
    ids: ReadonlyArray<string>
  ) => Effect.Effect<void, DockerRemoveError | DockerUnavailableError>
  /** Every named volume carrying `label` (a plain key, as `labelled`'s), with its value. */
  readonly labelledVolumes: (
    label: string
  ) => Effect.Effect<ReadonlyArray<LabelledVolume>, DockerUnavailableError>
  /** Removes the named volumes (`docker volume rm`; one a container still uses stays). */
  readonly removeVolumes: (
    names: ReadonlyArray<string>
  ) => Effect.Effect<void, DockerRemoveError | DockerUnavailableError>
}

/** The host's Docker, through the `docker` CLI (argv only, bounded). */
export class Docker extends Context.Service<Docker, DockerOperations>()('@vltra/Docker') {}
