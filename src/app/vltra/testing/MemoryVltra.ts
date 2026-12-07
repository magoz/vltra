import { defaultSettings } from '#domain/Vltra'
import type {
  LauncherList,
  PushSettings,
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

    const service = Vltra.of({
      snapshot: Effect.gen(function* () {
        if (yield* Ref.get(down)) return yield* disconnected

        yield* Ref.update(reads, n => n + 1)

        return yield* Ref.get(snapshot)
      }),
      settings: Ref.get(settings),
      launcherList: Ref.get(launcherList),
      version: Ref.get(version),
      notifications: Ref.get(notifications),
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
      notifications
    }

    return memory
  })

/** Drops a connection, as a stopped server or a lost network does. */
export const drop = (connection: MemoryConnection) =>
  Queue.failCause(connection, Cause.fail(disconnected))
