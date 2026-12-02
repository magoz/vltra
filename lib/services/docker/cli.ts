import { Option, Schema } from 'effect'
import type { LabelledContainer } from '@/lib/services/docker/service'

// Pure argv and readers for the `docker` CLI. Everything shaped by it stops here.

/** A label key Vltra asks for: it goes into a Go template, so nothing that could end the string. */
const labelKey = /^[a-z0-9][a-z0-9._-]{0,127}$/

export const isLabelKey = (label: string) => labelKey.test(label)

const ContainerId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{12,64}$/))

/**
 * One `docker ps` line in `labelledArgs`' format. Not `--format json`: its `Labels` is every
 * label joined with commas, which a value (a path) may contain.
 */
const Line = Schema.fromJsonString(
  Schema.Struct({ id: ContainerId, name: Schema.String, value: Schema.String })
)

const decodeLine = Schema.decodeUnknownOption(Line)

const isContainerId = Schema.is(ContainerId)

/** `docker ps` for every container carrying `label`, one JSON object a line. */
export const labelledArgs = (label: string): ReadonlyArray<string> => [
  'ps',
  '--all',
  '--no-trunc',
  '--filter',
  `label=${label}`,
  '--format',
  `{"id":{{json .ID}},"name":{{json .Names}},"value":{{json (.Label "${label}")}}}`
]

/** Every line read, or none at all when any line is not one (nothing half-read is acted on). */
export const parseLabelled = (stdout: string): Option.Option<ReadonlyArray<LabelledContainer>> => {
  const lines = stdout.split('\n').filter(line => line.trim() !== '')
  const read = lines.flatMap(line => Option.toArray(decodeLine(line)))

  return read.length === lines.length ? Option.some(read) : Option.none()
}

/** `docker rm` for the containers, or none when an id is not one. */
export const removeArgs = (ids: ReadonlyArray<string>): Option.Option<ReadonlyArray<string>> =>
  ids.every(isContainerId) ? Option.some(['rm', '--force', '--volumes', ...ids]) : Option.none()
