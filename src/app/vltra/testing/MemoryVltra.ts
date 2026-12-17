import { MergeQueueUnreachable } from '#domain/Merges'
import type { MergesStatus } from '#domain/Merges'
import { defaultSettings } from '#domain/Vltra'
import type {
  HostSummary,
  HostUsage,
  LauncherList,
  PushSettings,
  UsageSummary,
  VltraChange,
  VltraSettings,
  VltraSnapshot
} from '#domain/Vltra'
import { Cause, Effect, Layer, Queue, Ref, Stream } from 'effect'
import { Vltra, VltraDisconnected } from '../services/Vltra.ts'

/** One open connection to the fake event stream: what the test sends down it. */
export type MemoryConnection = Queue.Queue<VltraChange, VltraDisconnected | Cause.Done>

/**
 * A `Vltra` in memory for tests: the test answers each snapshot read with `snapshot` (or fails it
 * while `down`), and takes each connection the page opens from `connections` to send it changes or
 * drop it (`drop`).
 */
export type MemoryVltra = {
  readonly layer: Layer.Layer<Vltra>
  readonly connections: Queue.Queue<MemoryConnection>
  readonly snapshot: Ref.Ref<VltraSnapshot>
  /** While true, snapshot reads and new connections fail, as with the server stopped. */
  readonly down: Ref.Ref<boolean>
  /** How many snapshots were read. */
  readonly reads: Ref.Ref<number>
  readonly settings: Ref.Ref<VltraSettings>
  readonly launcherList: Ref.Ref<LauncherList>
  /** The build the server says it serves. */
  readonly version: Ref.Ref<string>
  readonly notifications: Ref.Ref<PushSettings>
  /**
   * The quotas; no pools answers as the server does with `usage` unreachable, `undefined` fails
   * the read.
   */
  readonly usage: Ref.Ref<UsageSummary | undefined>
  /** The host's load; `undefined` answers as off Linux (`503`). */
  readonly host: Ref.Ref<HostSummary | undefined>
  readonly hostUsage: Ref.Ref<HostUsage | undefined>
  /** The box's merges; `undefined` answers as `merge-queue` down (`503`, `MergeQueueUnreachable`). */
  readonly merges: Ref.Ref<MergesStatus | undefined>
  /** How many times the merges were read. */
  readonly mergesReads: Ref.Ref<number>
  /** Each range the host's usage was read for, in order. */
  readonly hostUsageReads: Ref.Ref<ReadonlyArray<string>>
  /** The latest answers by session (none: the summary fails). */
  readonly answers: Ref.Ref<ReadonlyMap<string, string>>
  /** Each run summary read, as `<session>@<idle>`, in order. */
  readonly summaryReads: Ref.Ref<ReadonlyArray<string>>
}

const disconnected = new VltraDisconnected({ reason: 'down' })

export const makeMemoryVltra = (initial: VltraSnapshot) =>
  Effect.gen(function* () {
    const connections = yield* Queue.unbounded<MemoryConnection>()
    const snapshot = yield* Ref.make(initial)
    const down = yield* Ref.make(false)
    const reads = yield* Ref.make(0)
    const settings = yield* Ref.make(defaultSettings)
    const launcherList = yield* Ref.make<LauncherList>({ generatedAt: 0, entries: [] })
    const version = yield* Ref.make('build-1')
    const notifications = yield* Ref.make<PushSettings>({ publicKey: 'BKey', devices: [] })
    const usage = yield* Ref.make<UsageSummary | undefined>({ pools: [] })
    const host = yield* Ref.make<HostSummary | undefined>(undefined)
    const hostUsage = yield* Ref.make<HostUsage | undefined>(undefined)
    const merges = yield* Ref.make<MergesStatus | undefined>(undefined)
    const mergesReads = yield* Ref.make(0)
    const hostUsageReads = yield* Ref.make<ReadonlyArray<string>>([])
    const answers = yield* Ref.make<ReadonlyMap<string, string>>(new Map())
    const summaryReads = yield* Ref.make<ReadonlyArray<string>>([])

    const present = <A>(value: A | undefined) =>
      value === undefined
        ? Effect.fail(new VltraDisconnected({ reason: '503' }))
        : Effect.succeed(value)

    const service = Vltra.of({
      snapshot: Effect.gen(function* () {
        if (yield* Ref.get(down)) return yield* disconnected

        yield* Ref.update(reads, n => n + 1)

        return yield* Ref.get(snapshot)
      }),
      settings: Ref.get(settings),
      launcherList: Ref.get(launcherList),
      version: Ref.get(version),
      chatStatus: Effect.succeed('paired'),
      pairChat: Effect.succeed(false),
      notifications: Ref.get(notifications),
      usage: Effect.flatMap(Ref.get(usage), present),
      host: Effect.flatMap(Ref.get(host), present),
      merges: Ref.update(mergesReads, n => n + 1).pipe(
        Effect.andThen(Ref.get(merges)),
        Effect.flatMap(value =>
          value === undefined
            ? Effect.fail(new MergeQueueUnreachable({ reason: 'merge-queue unreachable' }))
            : Effect.succeed(value)
        )
      ),
      hostUsage: range =>
        Ref.update(hostUsageReads, reads => [...reads, range]).pipe(
          Effect.andThen(Ref.get(hostUsage)),
          Effect.flatMap(present)
        ),
      runSummary: (sessionID, idle) =>
        Ref.update(summaryReads, reads => [...reads, `${sessionID}@${idle}`]).pipe(
          Effect.andThen(Ref.get(answers)),
          Effect.flatMap(known => {
            const answer = known.get(sessionID)

            return answer === undefined
              ? Effect.fail(new VltraDisconnected({ reason: '404' }))
              : Effect.succeed({ sessionID, idle, answer })
          })
        ),
      changes: Stream.unwrap(
        Effect.gen(function* () {
          if (yield* Ref.get(down)) return Stream.fail(disconnected)

          const connection: MemoryConnection = yield* Queue.unbounded<
            VltraChange,
            VltraDisconnected | Cause.Done
          >()

          yield* Queue.offer(connections, connection)

          return Stream.fromQueue(connection)
        })
      )
    })

    const memory: MemoryVltra = {
      layer: Layer.succeed(Vltra, service),
      connections,
      snapshot,
      down,
      reads,
      settings,
      launcherList,
      version,
      notifications,
      usage,
      host,
      hostUsage,
      merges,
      mergesReads,
      hostUsageReads,
      answers,
      summaryReads
    }

    return memory
  })

/** Drops a connection, as a stopped server or a lost network does. */
export const drop = (connection: MemoryConnection) =>
  Queue.failCause(connection, Cause.fail(disconnected))
