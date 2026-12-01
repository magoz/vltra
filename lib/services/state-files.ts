import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { Config, Option } from 'effect'

// Vltra's own files (never session state): the Web Push keys and devices, the user's settings.
// They live in `$XDG_STATE_HOME/vltra/`, with a `.dev` twin under `next dev`, whose throwaway
// sessions must not touch the real ones.

/**
 * A state file's path: `variable` when set, else `$XDG_STATE_HOME/vltra/<name>.json`
 * (`<name>.dev.json` under `next dev`).
 */
export const stateFilePath = (variable: string, name: string) =>
  Config.all({
    file: Config.option(Config.string(variable)),
    stateHome: Config.option(Config.string('XDG_STATE_HOME')),
    home: Config.string('HOME').pipe(Config.withDefault(homedir())),
    mode: Config.string('NODE_ENV').pipe(Config.withDefault('production'))
  }).pipe(
    Config.map(({ file, stateHome, home, mode }) =>
      Option.getOrElse(file, () =>
        path.join(
          Option.getOrElse(stateHome, () => path.join(home, '.local', 'state')),
          'vltra',
          mode === 'development' ? `${name}.dev.json` : `${name}.json`
        )
      )
    )
  )

/** Writes `contents` as JSON, whole (a temp file, then rename), readable by Vltra's user only. */
export const writeStateFile = async <Contents>(file: string, contents: Contents): Promise<void> => {
  const temporary = `${file}.${process.pid}.tmp`

  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await writeFile(temporary, `${JSON.stringify(contents, null, 2)}\n`, { mode: 0o600 })
  await rename(temporary, file)
}
