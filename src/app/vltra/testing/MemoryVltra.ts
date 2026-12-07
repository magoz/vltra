import type { VltraChange, VltraSnapshot } from '#domain/Vltra'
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
}

const disconnected = new VltraDisconnected({ reason: 'down' })

export const makeMemoryVltra = (initial: VltraSnapshot) =>
  Effect.gen(function* () {
    const connections = yield* Queue.unbounded<MemoryConnection>()
    const snapshot = yield* Ref.make(initial)
    const down = yield* Ref.make(false)
    const reads = yield* Ref.make(0)

    const service = Vltra.of({
      snapshot: Effect.gen(function* () {
        if (yield* Ref.get(down)) return yield* disconnected

        yield* Ref.update(reads, n => n + 1)

        return yield* Ref.get(snapshot)
      }),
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
      reads
    }

    return memory
  })

/** Drops a connection, as a stopped server or a lost network does. */
export const drop = (connection: MemoryConnection) =>
  Queue.failCause(connection, Cause.fail(disconnected))
