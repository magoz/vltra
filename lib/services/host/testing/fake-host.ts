import { Effect, Layer, Option, Ref } from 'effect'
import { Host } from '@/lib/services/host/service'
import type { HostReading, ProcessUsage } from '@/lib/services/host/service'

export type FakeHost = {
  readonly layer: Layer.Layer<Host>
  /** What `reading` answers from now on (none: not Linux). */
  readonly setReading: (reading: Option.Option<HostReading>) => Effect.Effect<void>
  /** What `processes` answers from now on (none: `/proc` unreadable); `processesOf` picks from it. */
  readonly setProcesses: (
    processes: Option.Option<ReadonlyArray<ProcessUsage>>
  ) => Effect.Effect<void>
}

/** A quiet 32-core machine: load 4, 16 of 64 GiB used, no swap in use, no stall. */
export const quietHost: HostReading = {
  hostname: 'box',
  cores: 32,
  uptime: 3 * 86_400,
  load: { one: 4, five: 3.5, fifteen: 3 },
  memory: {
    total: 64 * 2 ** 30,
    available: 48 * 2 ** 30,
    swapTotal: 8 * 2 ** 30,
    swapFree: 8 * 2 ** 30
  },
  cpuPressure: { some: { avg10: 0, avg60: 0 }, full: { avg10: 0, avg60: 0 } },
  memoryPressure: { some: { avg10: 0, avg60: 0 }, full: { avg10: 0, avg60: 0 } },
  cgroups: undefined,
  disk: { total: 1000 * 2 ** 30, used: 400 * 2 ** 30, available: 600 * 2 ** 30 }
}

/** An in-memory host answering what it is told. */
export const makeFakeHost = (
  reading: Option.Option<HostReading> = Option.some(quietHost),
  processes: Option.Option<ReadonlyArray<ProcessUsage>> = Option.some([])
) =>
  Effect.gen(function* () {
    const current = yield* Ref.make(reading)
    const listed = yield* Ref.make(processes)

    const fake: FakeHost = {
      layer: Layer.succeed(Host, {
        reading: Ref.get(current),
        processes: Ref.get(listed),
        processesOf: pids =>
          Effect.map(Ref.get(listed), found =>
            Option.getOrElse(found, () => []).filter(item => pids.includes(item.pid))
          )
      }),
      setReading: next => Ref.set(current, next),
      setProcesses: next => Ref.set(listed, next)
    }

    return fake
  })
