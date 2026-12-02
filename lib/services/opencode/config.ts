import { homedir } from 'node:os'
import path from 'node:path'
import type { Endpoint } from '@opencode/client/effect/service'
import { Config, Option, Redacted } from 'effect'

/**
 * Explicit endpoint override (tests, local development against a throwaway `opencode serve`).
 * When `OPENCODE_URL` is unset, Vltra discovers the systemd-owned service instead.
 */
export const endpointOverride = Config.all({
  url: Config.option(Config.string('OPENCODE_URL')),
  password: Config.option(Config.redacted('OPENCODE_PASSWORD'))
}).pipe(
  Config.map(({ url, password }) =>
    Option.map(url, (value): Endpoint => {
      if (Option.isNone(password)) return { url: value }

      return {
        url: value,
        auth: { type: 'basic', username: 'opencode', password: Redacted.value(password.value) }
      }
    })
  )
)

/** Registration file for discovery; defaults to `$XDG_STATE_HOME/opencode/service.json`. */
export const serviceFile = Config.option(Config.string('OPENCODE_SERVICE_FILE'))

/** `serviceFile` with its default resolved, as OpenCode's client resolves it. */
export const serviceFilePath = Config.all({
  file: serviceFile,
  stateHome: Config.option(Config.string('XDG_STATE_HOME')),
  home: Config.string('HOME').pipe(Config.withDefault(homedir()))
}).pipe(
  Config.map(({ file, stateHome, home }) =>
    Option.getOrElse(file, () =>
      path.join(
        Option.getOrElse(stateHome, () => path.join(home, '.local', 'state')),
        'opencode',
        'service.json'
      )
    )
  )
)

/**
 * Optional cap on the most recently updated sessions loaded per snapshot (older ones load on
 * demand). Unset: every session.
 */
export const sessionLimit = Config.option(Config.int('VLTRA_SESSION_LIMIT'))

/**
 * Model for launcher branch suggestions (`generate.text`), as `provider/model[#variant]`. Default:
 * a fast model whose provider OpenCode can reach directly (`generate.text` does not pass through
 * request-shaping provider plugins, so the session default may refuse it), without reasoning: it
 * must answer within `suggestionTimeout`. Reasoning models took 6–13 s and always fell back.
 */
export const branchModel = Config.string('VLTRA_BRANCH_MODEL').pipe(
  Config.withDefault('opencode-go/qwen3.8-flash#none')
)
