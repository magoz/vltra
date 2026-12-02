// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import type { HistoryPoint, HistorySeries, MinutePoint } from '@/lib/data/vltra/host-history'
import { makeHostHistoryFile } from '@/lib/services/host-history/live-layer'

// Real files under a private temp directory.
const root = mkdtempSync(path.join(tmpdir(), 'vltra-host-history-'))

afterAll(() => rmSync(root, { recursive: true, force: true }))

let files = 0

const freshFile = () => path.join(root, `state-${(files += 1)}`, 'host-history.json')

const point: HistoryPoint = {
  at: 1_764_680_000_000,
  cores: 21.5,
  load: 24,
  memory: 40 * 2 ** 30,
  memoryTotal: 124 * 2 ** 30,
  stall: 3,
  top: [{ command: 'models:check', cores: 19 }]
}

const minutes: ReadonlyArray<MinutePoint> = [
  {
    at: 1_764_679_920_000,
    cores: 20.5,
    memory: 41 * 2 ** 30,
    stall: 6.2,
    overloaded: true,
    top: { command: 'models:check', cores: 18.25 }
  },
  { at: 1_764_679_980_000, cores: 0.4, memory: 40 * 2 ** 30, stall: 0, overloaded: false }
]

const series: HistorySeries = { points: [point], minutes }

const writeRaw = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

describe('host history (file-backed)', () => {
  it.effect('loads an empty history when the file is missing', () =>
    Effect.gen(function* () {
      expect(yield* makeHostHistoryFile(freshFile()).load).toEqual({ points: [], minutes: [] })
    })
  )

  it.effect(
    'saves both series whole, compact (a minute a row), readable by its owner only, and loads them back',
    () =>
      Effect.gen(function* () {
        const file = freshFile()

        yield* makeHostHistoryFile(file).save(series)

        const text = readFileSync(file, 'utf8')

        expect(statSync(file).mode & 0o777).toBe(0o600)
        expect(text.split('\n')).toEqual([expect.any(String), ''])
        expect(JSON.parse(text)).toEqual({
          points: [point],
          minutes: [
            [1_764_679_920_000, 20.5, 41 * 2 ** 30, 6.2, 1, 'models:check', 18.25],
            [1_764_679_980_000, 0.4, 40 * 2 ** 30, 0, 0]
          ]
        })
        expect(yield* makeHostHistoryFile(file).load).toEqual(series)
      })
  )

  it.effect('loads a file from before the minutes (points only) with no minutes', () =>
    Effect.gen(function* () {
      const file = freshFile()

      writeRaw(file, JSON.stringify({ points: [point] }, null, 2))

      expect(yield* makeHostHistoryFile(file).load).toEqual({ points: [point], minutes: [] })
    })
  )

  it.effect(
    'loads an empty history from a corrupt file or one with bad points or minutes, which the next save replaces',
    () =>
      Effect.gen(function* () {
        const corrupt = freshFile()
        const wrongCores = freshFile()
        const wrongMinute = freshFile()

        writeRaw(corrupt, '{"points": [')
        writeRaw(wrongCores, JSON.stringify({ points: [{ ...point, cores: 'many' }] }))
        writeRaw(wrongMinute, JSON.stringify({ points: [point], minutes: [[1, 2, 3, 4, 2]] }))

        const empty = { points: [], minutes: [] }

        expect(yield* makeHostHistoryFile(corrupt).load).toEqual(empty)
        expect(yield* makeHostHistoryFile(wrongCores).load).toEqual(empty)
        expect(yield* makeHostHistoryFile(wrongMinute).load).toEqual(empty)

        yield* makeHostHistoryFile(corrupt).save(series)

        expect(yield* makeHostHistoryFile(corrupt).load).toEqual(series)
      })
  )
})
