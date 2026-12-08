import { readFile } from 'node:fs/promises'
import path from 'node:path'
import * as NodeRuntime from '@effect/platform-node/NodeRuntime'
import { Config, Effect, Layer, Runtime } from 'effect'
import { exitOnSignals, signalExitCodes } from '@/lib/runtime/shutdown'
import type { ShutdownSignal } from '@/lib/runtime/shutdown'
import { VltraServer } from '@/server/server'

// `node dist/server/main.js` (or `pnpm server:dev`): Vltra's Node server, replacing `next start`
// (plans/effect-ui-port.md). Loopback only; Caddy publishes it.

const ServerConfig = Config.all({
  host: Config.String('VLTRA_HOST').pipe(Config.withDefault('127.0.0.1')),
  port: Config.Port('VLTRA_PORT').pipe(Config.withDefault(3940)),
  // The systemd-owned OpenCode service's fixed loopback bind (DESIGN.md "Shape").
  openCode: Config.URL('OPENCODE_URL').pipe(Config.withDefault(new URL('http://127.0.0.1:49374')))
})

// The client build's id (written by its build, with `index.html`'s); `development` without one:
// never a mismatch.
const readBuild = Effect.promise(() =>
  readFile(path.join(process.cwd(), 'dist', 'BUILD_ID'), 'utf8').then(
    text => text.trim(),
    () => 'development'
  )
)

const main = Effect.gen(function* () {
  const config = yield* ServerConfig
  const build = yield* readBuild

  yield* Effect.logInfo(`Vltra on http://${config.host}:${config.port} (build ${build})`)

  return yield* Layer.launch(
    VltraServer({ ...config, build: readBuild, client: path.join(process.cwd(), 'dist', 'client') })
  )
})

let received: ShutdownSignal | undefined

// The runtime's own shutdown stops the server and the layer; this only bounds a stuck one, as
// under Next (`src/lib/runtime/shutdown.ts`): exit 3 s after the signal whatever is still open.
exitOnSignals({
  on: (signal, listener) =>
    process.once(signal, () => {
      received = signal
      listener()
    }),
  flush: () => undefined,
  stop: () => Promise.resolve(),
  after: (ms, exit) => setTimeout(exit, ms).unref(),
  exit: code => process.exit(code)
})

// A signal's stop exits with its code (143 for SIGTERM), as Next did: the unit counts 143 a success.
NodeRuntime.runMain(main, {
  teardown: (exit, onExit) =>
    received === undefined
      ? Runtime.defaultTeardown(exit, onExit)
      : onExit(signalExitCodes[received])
})
