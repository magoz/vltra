import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { Config, Option } from 'effect'

// Vltra's own files (never session state): the Web Push keys and devices, the user's settings,
// the host panel's last hour.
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

const temporaryOf = (file: string) => `${file}.${process.pid}.tmp`

/** `pretty` (indented, for files a person may read) or `compact` (one line, for large ones). */
export type StateFileFormat = 'pretty' | 'compact'

const textOf = <Contents>(contents: Contents, format: StateFileFormat = 'pretty') =>
  `${format === 'pretty' ? JSON.stringify(contents, null, 2) : JSON.stringify(contents)}\n`

/** Writes `contents` as JSON, whole (a temp file, then rename), readable by Vltra's user only. */
export const writeStateFile = async <Contents>(file: string, contents: Contents): Promise<void> => {
  const temporary = temporaryOf(file)

  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await writeFile(temporary, textOf(contents), { mode: 0o600 })
  await rename(temporary, file)
}

/**
 * `writeStateFile`, blocking: for a file written from a signal handler, which must be done before
 * Next's own handler can exit the process.
 */
export const writeStateFileSync = <Contents>(
  file: string,
  contents: Contents,
  format: StateFileFormat = 'pretty'
): void => {
  const temporary = temporaryOf(file)

  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(temporary, textOf(contents, format), { mode: 0o600 })
  renameSync(temporary, file)
}
