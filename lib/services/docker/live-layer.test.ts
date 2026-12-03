import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import * as NodePath from '@effect/platform-node/NodePath'
import { afterAll, describe, expect, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'
import {
  labelledArgs,
  parseLabelled,
  parseLabelledVolumes,
  removeArgs,
  removeVolumesArgs
} from '@/lib/services/docker/cli'
import { makeDocker } from '@/lib/services/docker/live-layer'
import type { DockerOptions } from '@/lib/services/docker/live-layer'
import { Docker } from '@/lib/services/docker/service'

const base = mkdtempSync(path.join(tmpdir(), 'vltra-docker-'))

const bin = path.join(base, 'bin')

const empty = path.join(base, 'empty')

const log = path.join(base, 'docker.log')

const a = 'a'.repeat(64)

const b = 'b'.repeat(64)

// The fake `docker` logs its argv and answers as `DOCKER_FAKE` says: two containers (one path with
// a comma) by default; the real CLI exits 1 when it cannot reach the daemon.
mkdirSync(bin)

mkdirSync(empty)

writeFileSync(
  path.join(bin, 'docker'),
  `#!/bin/sh
echo "$*" >> ${JSON.stringify(log)}
case "$1:$DOCKER_FAKE" in
  *:down) echo 'permission denied while trying to connect to the docker API' >&2; exit 1 ;;
  volume:*)
    case "$2:$DOCKER_FAKE" in
      ls:garbage) echo 'DRIVER    VOLUME NAME' ;;
      ls:*)
        echo '{"name":"neo-dev-pg-1","value":"/repos/neo-x"}'
        echo '{"name":"neo_dev.2","value":"/repos/n,y"}' ;;
      rm:fails) echo 'Error response from daemon: volume is in use - [/secret]' >&2; exit 1 ;;
      rm:*) shift 2; for name in "$@"; do echo "$name"; done ;;
      *) exit 2 ;;
    esac ;;
  ps:garbage) echo 'CONTAINER ID   IMAGE' ;;
  ps:slow) sleep 5 ;;
  ps:*)
    echo '{"id":"${a}","name":"o-o-test-pg-1","value":"/repos/o-o-x"}'
    echo '{"id":"${b}","name":"o-o-test-pg-2","value":"/repos/o,y"}' ;;
  rm:fails) echo 'Error response from daemon: secret /path' >&2; exit 1 ;;
  rm:*) for id in "$@"; do echo "$id"; done ;;
  *) exit 2 ;;
esac
`
)

chmodSync(path.join(bin, 'docker'), 0o755)

afterAll(() => rmSync(base, { recursive: true, force: true }))

const dockerLayer = (
  fake: string,
  options: DockerOptions = {},
  searchPath = `${bin}:/usr/bin:/bin`
) =>
  Layer.effect(
    Docker,
    makeDocker({
      env: { PATH: searchPath, DOCKER_FAKE: fake },
      ...options
    })
  ).pipe(
    Layer.provide(NodeChildProcessSpawner.layer),
    Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))
  )

const calls = () =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .filter(line => line !== '')

const labelled = (fake: string, options?: DockerOptions, searchPath?: string) =>
  Effect.flatMap(Docker, docker => docker.labelled('o-o.test-pg')).pipe(
    Effect.provide(dockerLayer(fake, options, searchPath))
  )

const remove = (fake: string, ids: ReadonlyArray<string>) =>
  Effect.flatMap(Docker, docker => docker.remove(ids)).pipe(Effect.provide(dockerLayer(fake)))

const labelledVolumes = (fake: string) =>
  Effect.flatMap(Docker, docker => docker.labelledVolumes('dev.checkout')).pipe(
    Effect.provide(dockerLayer(fake))
  )

const removeVolumes = (fake: string, names: ReadonlyArray<string>) =>
  Effect.flatMap(Docker, docker => docker.removeVolumes(names)).pipe(
    Effect.provide(dockerLayer(fake))
  )

describe('DockerLive', () => {
  it.live('lists every container carrying the label, with its value, by argv', () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      expect(yield* labelled('ok')).toEqual([
        { id: a, name: 'o-o-test-pg-1', value: '/repos/o-o-x' },
        { id: b, name: 'o-o-test-pg-2', value: '/repos/o,y' }
      ])
      expect(calls()).toEqual([
        'ps --all --no-trunc --filter label=o-o.test-pg --format {"id":{{json .ID}},"name":{{json .Names}},"value":{{json (.Label "o-o.test-pg")}}}'
      ])
    })
  )

  it.live('a daemon that does not answer, or no docker at all, says which', () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(labelled('down'))).toMatchObject({ reason: 'unreachable' })
      expect(yield* Effect.flip(labelled('ok', {}, empty))).toMatchObject({ reason: 'missing' })
      expect(yield* Effect.flip(labelled('garbage'))).toMatchObject({ reason: 'unreadable' })
      expect(yield* Effect.flip(labelled('slow', { listTimeout: '300 millis' }))).toMatchObject({
        reason: 'unreachable',
        message: 'docker did not answer'
      })
    })
  )

  it.live('removes by id, with anonymous volumes; a failure never repeats its output', () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      yield* remove('ok', [a, b])
      yield* remove('ok', [])

      const failed = yield* Effect.flip(remove('fails', [a]))

      expect(failed._tag).toBe('DockerRemoveError')
      expect(failed.message).toBe('Docker could not remove it')
      expect(calls()).toEqual([`rm --force --volumes ${a} ${b}`, `rm --force --volumes ${a}`])
    })
  )

  it.live('lists every named volume carrying the label, with its value, by argv', () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      expect(yield* labelledVolumes('ok')).toEqual([
        { name: 'neo-dev-pg-1', value: '/repos/neo-x' },
        { name: 'neo_dev.2', value: '/repos/n,y' }
      ])
      expect(calls()).toEqual([
        'volume ls --filter label=dev.checkout --format {"name":{{json .Name}},"value":{{json (.Label "dev.checkout")}}}'
      ])
      expect(yield* Effect.flip(labelledVolumes('down'))).toMatchObject({ reason: 'unreachable' })
      expect(yield* Effect.flip(labelledVolumes('garbage'))).toMatchObject({
        reason: 'unreadable'
      })
    })
  )

  it.live('removes named volumes by name; a failure never repeats its output', () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      yield* removeVolumes('ok', ['neo-dev-pg-1', 'neo_dev.2'])
      yield* removeVolumes('ok', [])

      const failed = yield* Effect.flip(removeVolumes('fails', ['neo-dev-pg-1']))

      expect(failed._tag).toBe('DockerRemoveError')
      expect(failed.message).toBe('Docker could not remove it')
      expect(calls()).toEqual(['volume rm neo-dev-pg-1 neo_dev.2', 'volume rm neo-dev-pg-1'])
    })
  )
})

describe('the docker CLI readers', () => {
  it('reads nothing from a list with any line it cannot read', () => {
    expect(parseLabelled('')).toEqual(Option.some([]))
    expect(
      parseLabelled(`{"id":"${a}","name":"n","value":"/x"}\n{"id":"nope","name":"n","value":"/x"}`)
    ).toEqual(Option.none())
  })

  it('never builds an rm for something that is not an id', () => {
    expect(removeArgs([a, '--all'])).toEqual(Option.none())
    expect(labelledArgs('yolk.test-pg')).toContain('label=yolk.test-pg')
  })

  it('reads volumes all or nothing, and never removes something that is not a volume name', () => {
    expect(parseLabelledVolumes('{"name":"v1","value":"/x"}\n')).toEqual(
      Option.some([{ name: 'v1', value: '/x' }])
    )
    expect(parseLabelledVolumes('{"name":"v1","value":"/x"}\n{"name":"-f","value":"/x"}')).toEqual(
      Option.none()
    )
    expect(removeVolumesArgs(['v1', '--force'])).toEqual(Option.none())
    expect(removeVolumesArgs(['v1', 'a/b'])).toEqual(Option.none())
    expect(removeVolumesArgs(['v1'])).toEqual(Option.some(['volume', 'rm', 'v1']))
  })
})
