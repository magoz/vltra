// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { defaultSettings } from '@/lib/data/vltra/types'
import { makeSettings } from '@/lib/services/settings/live-layer'

// Real files under a private temp directory.
const root = mkdtempSync(path.join(tmpdir(), 'vltra-settings-'))

afterAll(() => rmSync(root, { recursive: true, force: true }))

let files = 0

const freshFile = () => path.join(root, `state-${(files += 1)}`, 'settings.json')

describe('settings (file-backed)', () => {
  it.effect('starts on the defaults without writing anything', () =>
    Effect.gen(function* () {
      const file = freshFile()
      const settings = yield* makeSettings(file)

      expect(yield* settings.current).toEqual(defaultSettings)
      expect(existsSync(file)).toBe(false)
    })
  )

  it.effect('saves whole, readable by its owner only, and reads them back after a restart', () =>
    Effect.gen(function* () {
      const file = freshFile()
      const saved = { keymap: { down: 'n', launcher: 'KeyO' }, wakeTime: '07:30' }
      const settings = yield* makeSettings(file)

      expect(yield* settings.save(saved)).toEqual(saved)
      expect(yield* settings.current).toEqual(saved)
      expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(saved)

      const restarted = yield* makeSettings(file)

      expect(yield* restarted.current).toEqual(saved)
    })
  )

  it.effect('keeps an unreadable file aside and starts over on the defaults', () =>
    Effect.gen(function* () {
      const file = freshFile()

      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, '{"keymap": "not a map"}')

      const settings = yield* makeSettings(file)

      expect(yield* settings.current).toEqual(defaultSettings)
      expect(existsSync(`${file}.broken`)).toBe(true)
    })
  )
})
