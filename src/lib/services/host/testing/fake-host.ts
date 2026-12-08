import { Effect, Layer, Option, Ref } from 'effect'
import { Host } from '@/lib/services/host/service'
import type { HostReading, ScopeReading, ScopesReading } from '@/lib/services/host/service'

export type FakeHost = {
  readonly layer: Layer.Layer<Host>
  /** What `reading` answers from now on (none: not Linux). */
  readonly setReading: (reading: Option.Option<HostReading>) => Effect.Effect<void>
  /** What `scopes` answers from now on (none: no cgroup v2). */
  readonly setScopes: (scopes: Option.Option<ScopesReading>) => Effect.Effect<void>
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
  cpuPressure: { some: { avg10: 0, avg60: 0, avg300: 0 }, full: { avg10: 0, avg60: 0, avg300: 0 } },
  memoryPressure: {
    some: { avg10: 0, avg60: 0, avg300: 0 },
    full: { avg10: 0, avg60: 0, avg300: 0 }
  },
  cgroups: undefined,
  disk: { total: 1000 * 2 ** 30, used: 400 * 2 ** 30, available: 600 * 2 ** 30 }
}

/** A leaf cgroup with nothing in it but `path`, for tests to fill in. */
export const scopeReading = (path: string, fields: Partial<ScopeReading> = {}): ScopeReading => ({
  path,
  role: undefined,
  within: undefined,
  usage: 0,
  memory: 0,
  swap: 0,
  pressure: undefined,
  pids: 1,
  argv: [],
  names: [],
  browsers: 0,
  cwd: undefined,
  started: undefined,
  session: undefined,
  ...fields
})

/** An in-memory host answering what it is told. */
export const makeFakeHost = (
  reading: Option.Option<HostReading> = Option.some(quietHost),
  scopes: Option.Option<ScopesReading> = Option.none()
) =>
  Effect.gen(function* () {
    const current = yield* Ref.make(reading)
    const listed = yield* Ref.make(scopes)

    const fake: FakeHost = {
      layer: Layer.succeed(Host, { reading: Ref.get(current), scopes: Ref.get(listed) }),
      setReading: next => Ref.set(current, next),
      setScopes: next => Ref.set(listed, next)
    }

    return fake
  })
