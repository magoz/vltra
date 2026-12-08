// @vitest-environment node
import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { build } from 'vite'
import type { Plugin } from 'vite'
import { clientBoundary } from './client-boundary'

const root = process.cwd()

// In-memory app files under the real root, so the boundary sees app paths and nothing touches disk.
const memoryFiles = (files: Record<string, string>): Plugin => ({
  name: 'memory-files',
  resolveId: (source, importer) => {
    const base = importer === undefined ? root : importer.slice(0, importer.lastIndexOf('/'))
    const id = source.startsWith('/') ? source : new URL(source, `file://${base}/`).pathname

    return id.slice(root.length + 1) in files ? id : null
  },
  load: id => files[id.slice(root.length + 1)] ?? null
})

// `built`, or the build's error message.
const buildClient = (files: Record<string, string>) =>
  Effect.tryPromise({
    try: () =>
      build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [clientBoundary(root), memoryFiles(files)],
        build: { write: false, rolldownOptions: { input: `${root}/src/app/main.ts` } }
      }),
    catch: String
  }).pipe(Effect.match({ onSuccess: () => 'built', onFailure: message => message }))

describe('the client boundary', () => {
  it.effect('builds a client that imports only client code and the domain', () =>
    Effect.gen(function* () {
      const result = yield* buildClient({
        'src/app/main.ts': "import { name } from '../domain/probe.ts'\nconsole.log(name)",
        'src/domain/probe.ts': "export const name = 'probe'"
      })

      expect(result).toBe('built')
    })
  )

  it.effect.each<readonly [string, string, string]>([
    ['src/server/**', '../server/secret.ts', 'src/server/secret.ts'],
    ['src/lib/**', '../lib/data/vltra/store.ts', 'src/lib/data/vltra/store.ts'],
    ['*.server.*', './handlers.server.ts', 'src/app/handlers.server.ts'],
    ['the Next app', '../../app/vltra-shell.tsx', 'app/vltra-shell.tsx']
  ])('fails when the app imports %s', ([_rule, source, path]) =>
    Effect.gen(function* () {
      const result = yield* buildClient({
        'src/app/main.ts': `import '${source}'`,
        [path]: 'export {}'
      })

      expect(result).toContain(`src/app/main.ts imports '${source}' (${path})`)
    })
  )

  it.effect('fails through a domain file that re-exports server code', () =>
    Effect.gen(function* () {
      const result = yield* buildClient({
        'src/app/main.ts': "import '../domain/leak.ts'",
        'src/domain/leak.ts': "export * from '../server/secret.ts'",
        'src/server/secret.ts': 'export {}'
      })

      expect(result).toContain("src/domain/leak.ts imports '../server/secret.ts'")
    })
  )

  it.effect.each<string>(['@effect/platform-node', '@opencode/client', 'web-push'])(
    'fails when the app imports the package %s',
    source =>
      Effect.gen(function* () {
        const result = yield* buildClient({ 'src/app/main.ts': `import '${source}'` })

        expect(result).toContain(`src/app/main.ts imports '${source}'`)
      })
  )
})
