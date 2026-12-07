import { defaultHostRange, hostRangeParam } from '#domain/HostHistory'
import type { HostRange } from '#domain/Vltra'

// Where this browser keeps the host graph's range (`use-host-range.ts`'s key): the root reads it
// before the shell loads, the shell saves it and hears other tabs change it.

export const hostRangeKey = 'vltra.host.range'

/** A stored choice; anything else (none, an old value) the default, 10 minutes. */
export const storedHostRange = (value: string | null | undefined): HostRange =>
  hostRangeParam(value ?? null) ?? defaultHostRange
