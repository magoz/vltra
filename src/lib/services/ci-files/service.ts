import { Context } from 'effect'
import type { Effect, Option } from 'effect'

/**
 * The minter's state (`ci-runner-mint`, magoz's own service: box repo `ci-runner/`), as files:
 * its config and, from its runtime directory, the admission's state and its log of GitHub calls.
 */
export type MinterState = {
  /** `config.env`'s text (`CI_REPOS`, `CI_SLOTS`, the caps and labels). */
  readonly config: string
  /** `admitted.json`: the runs admitted, `[{ repo, id }]`. */
  readonly admitted: string
  /** `skipped.json`: the runs skipped until they complete, the same shape. */
  readonly skipped: string
  /** `full-runs`: the full runs it admits now (the memory guard holds it at one); absent at first. */
  readonly fullRuns: string | undefined
  /** When it last looked at GitHub, epoch ms (`api.log`'s last `poll`); absent when unknown. */
  readonly polledAt: number | undefined
  /**
   * Until when it holds off GitHub after a rate limit, epoch ms (`backoff`: `<until s> <delay>`);
   * absent when it does not. Vltra asks GitHub nothing meanwhile: the quota is shared.
   */
  readonly backoffUntil: number | undefined
}

/** The minter's last answer to an API path and the ETag GitHub sent with it (absent: none). */
export type KeptAnswer = { readonly body: string; readonly etag: string | undefined }

export type CiFilesOperations = {
  /** The minter's state; none where it does not run (no config or runtime directory). */
  readonly minter: Effect.Effect<Option.Option<MinterState>>
  /**
   * The minter's last GitHub answer to an API path (its ETag cache, `etag/<key>.body`), as it
   * asked it; none when it never asked that path. Never a credential: lists and jobs only.
   */
  readonly answer: (path: string) => Effect.Effect<Option.Option<KeptAnswer>>
  /**
   * The merge gate's status files' texts (`tm.sh`, `pr-<N>.json`); none without its directory.
   */
  readonly gateStatuses: Effect.Effect<Option.Option<ReadonlyArray<string>>>
  /** A process's command line (`/proc/<pid>/cmdline`, arguments space-joined); none when gone. */
  readonly command: (pid: number) => Effect.Effect<Option.Option<string>>
}

/**
 * The box's CI as files on this machine: the minter's state and kept GitHub answers, the merge
 * gate's status files, and whether a process still runs. Read-only; nothing here asks GitHub.
 */
export class CiFiles extends Context.Service<CiFiles, CiFilesOperations>()('@vltra/CiFiles') {}
