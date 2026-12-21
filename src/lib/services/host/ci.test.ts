import { expect, it } from 'vitest'
import { ciReading } from '@/lib/services/host/ci'

it('drops stale CI counts and reports only new throttle events', () => {
  const read = ciReading()
  const local = { occupied: 4, abandoned: 1, stopping: 1, paused: true }

  const queue = (high: number) =>
    JSON.stringify({
      at: 100,
      version: 2,
      local,
      pressure: { high, sliceIO: 85, sliceMemory: 39 },
      history: ['private']
    })

  expect(read(queue(40), 100_000)).toEqual({
    slots: local,
    pressure: { io: 85, memory: 39, throttled: false }
  })
  expect(read(queue(45), 110_000)?.pressure?.throttled).toBe(true)
  expect(read(queue(45), 120_000)?.pressure?.throttled).toBe(false)
  expect(read(queue(1), 130_000)?.pressure?.throttled).toBe(false)
  expect(read(queue(90), 161_000)).toBeUndefined()
  expect(read('broken', 100_000)).toBeUndefined()
  expect(read(queue(100), 100_000)?.pressure?.throttled).toBe(false)
})
