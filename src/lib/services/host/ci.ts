import { Option, Schema } from 'effect'
import { CiSlots } from '@/domain/Vltra'
import type { CiStatus } from '@/domain/Vltra'

// Select only aggregate counters. No job names or runner credentials enter the sample.
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Literal(2),
      at: Schema.Int,
      local: CiSlots,
      pressure: Schema.Struct({
        missing: Schema.optional(Schema.Boolean),
        sliceIO: Schema.Number,
        sliceMemory: Schema.Number,
        high: Schema.Int
      })
    })
  )
)

/** memory.events high is cumulative. Show throttling only when it rose since the last sample. */
export const ciReading = () => {
  let previous: number | undefined

  return (text: string | undefined, now: number): CiStatus | undefined => {
    const queue = text === undefined ? undefined : Option.getOrUndefined(decode(text))

    if (queue === undefined || Math.abs(now - queue.at * 1000) > 60_000) {
      previous = undefined

      return undefined
    }

    const { local: slots, pressure } = queue
    const throttled = previous !== undefined && pressure.high > previous
    previous = pressure.missing ? undefined : pressure.high

    return {
      slots,
      pressure: pressure.missing
        ? undefined
        : { io: pressure.sliceIO, memory: pressure.sliceMemory, throttled }
    }
  }
}
