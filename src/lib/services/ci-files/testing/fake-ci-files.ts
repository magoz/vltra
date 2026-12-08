import { Effect, Layer, Option, Ref } from 'effect'
import { CiFiles } from '@/lib/services/ci-files/service'
import type { KeptAnswer, MinterState } from '@/lib/services/ci-files/service'

export type FakeCiFiles = {
  readonly layer: Layer.Layer<CiFiles>
  /** The minter's state (none: no minter here). */
  readonly setMinter: (state: MinterState | undefined) => Effect.Effect<void>
  /** The minter's kept answer to an API path (none: it never asked it), with its ETag. */
  readonly setAnswer: (path: string, body: string | undefined, etag?: string) => Effect.Effect<void>
  /** The merge gate's status files (none: no status directory). */
  readonly setGateStatuses: (texts: ReadonlyArray<string> | undefined) => Effect.Effect<void>
  /** A running process's command line (none: gone). */
  readonly setCommand: (pid: number, command: string | undefined) => Effect.Effect<void>
}

const withEntry = <K, V>(map: ReadonlyMap<K, V>, key: K, value: V | undefined) => {
  const next = new Map(map)

  if (value === undefined) next.delete(key)
  else next.set(key, value)

  return next
}

/** The box's CI files in memory: no minter, no answers, no status directory until set. */
export const makeFakeCiFiles = Effect.gen(function* () {
  const minter = yield* Ref.make<MinterState | undefined>(undefined)
  const answers = yield* Ref.make<ReadonlyMap<string, KeptAnswer>>(new Map())
  const statuses = yield* Ref.make<ReadonlyArray<string> | undefined>(undefined)
  const commands = yield* Ref.make<ReadonlyMap<number, string>>(new Map())

  const layer = Layer.succeed(
    CiFiles,
    CiFiles.of({
      minter: Effect.map(Ref.get(minter), Option.fromUndefinedOr),
      answer: path => Effect.map(Ref.get(answers), map => Option.fromUndefinedOr(map.get(path))),
      gateStatuses: Effect.map(Ref.get(statuses), Option.fromUndefinedOr),
      command: pid => Effect.map(Ref.get(commands), map => Option.fromUndefinedOr(map.get(pid)))
    })
  )

  const fake: FakeCiFiles = {
    layer,
    setMinter: state => Ref.set(minter, state),
    setAnswer: (path, body, etag) =>
      Ref.update(answers, map =>
        withEntry(map, path, body === undefined ? undefined : { body, etag })
      ),
    setGateStatuses: texts => Ref.set(statuses, texts),
    setCommand: (pid, command) => Ref.update(commands, map => withEntry(map, pid, command))
  }

  return fake
})
