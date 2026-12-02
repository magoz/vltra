// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import type { HistoryPoint } from '@/lib/data/vltra/host-history'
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

const writeRaw = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

describe('host history (file-backed)', () => {
  it.effect('loads an empty hour when the file is missing', () =>
    Effect.gen(function* () {
      expect(yield* makeHostHistoryFile(freshFile()).load).toEqual([])
    })
  )

  it.effect('saves whole, readable by its owner only, and loads it back after a restart', () =>
    Effect.gen(function* () {
      const file = freshFile()

      yield* makeHostHistoryFile(file).save([point])

      expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ points: [point] })
      expect(yield* makeHostHistoryFile(file).load).toEqual([point])
    })
  )

  it.effect(
    'loads an empty hour from a corrupt file or one with bad points, which the next save replaces',
    () =>
      Effect.gen(function* () {
        const corrupt = freshFile()
        const wrongCores = freshFile()

        writeRaw(corrupt, '{"points": [')
        writeRaw(wrongCores, JSON.stringify({ points: [{ ...point, cores: 'many' }] }))

        expect(yield* makeHostHistoryFile(corrupt).load).toEqual([])
        expect(yield* makeHostHistoryFile(wrongCores).load).toEqual([])

        yield* makeHostHistoryFile(corrupt).save([point])

        expect(yield* makeHostHistoryFile(corrupt).load).toEqual([point])
      })
  )
})
