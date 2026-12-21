import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { Schema } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import { fromSnapshot } from '../src/domain/VltraModel.ts'
import { buildSnapshot } from '../src/lib/data/vltra/snapshot.ts'
import { baseTime, sessionRecord, webUrl } from '../src/lib/data/vltra/testing/fixtures.ts'
import { emptySnapshot } from '../src/lib/services/opencode/testing/fake-opencode.ts'

const directory = '/repos/demo'

const repo = {
  kind: 'repo',
  name: 'demo',
  directory,
  worktrees: [],
  sessions: { blocked: 0, working: 0, finished: 0, handled: 0 }
}

const snapshot = buildSnapshot(
  fromSnapshot(
    {
      ...emptySnapshot,
      sessions: [
        sessionRecord('ses_blocked'),
        sessionRecord('ses_child', { parentID: 'ses_blocked' }),
        sessionRecord('ses_working'),
        sessionRecord('ses_finished', { idle: baseTime }),
        sessionRecord('ses_snoozed', {
          idle: baseTime,
          snoozed: { idle: baseTime, until: baseTime + 500 }
        })
      ],
      running: ['ses_working'],
      forms: [{ id: 'form', sessionID: 'ses_child', title: 'Which branch?', fields: [] }]
    },
    baseTime
  ),
  {
    webUrl,
    now: baseTime,
    connection: { status: 'connected', since: baseTime, failures: 0 },
    launches: [
      {
        id: 'launch1',
        repo: directory,
        repoName: 'demo',
        task: 'private task',
        branch: 'fix/one',
        status: 'ready',
        sessionID: 'ses_working',
        startedAt: baseTime,
        updatedAt: baseTime
      }
    ]
  }
)

type Reply = { readonly body: unknown; readonly status?: number } | 'disconnect'

const calls: Array<{ path: string; origin: string | undefined; body: string }> = []

const replies = new Map<string, Reply>()

const server = createServer(async (req, res) => {
  const path = `${req.method} ${req.url}`
  calls.push({ path, origin: req.headers.origin, body: await text(req) })
  const reply = replies.get(path)

  if (reply === 'disconnect') {
    res.destroy()

    return
  }

  res.writeHead(reply?.status ?? (reply ? 200 : 404), { 'content-type': 'application/json' })
  res.end(JSON.stringify(reply?.body ?? { error: 'Unexpected request' }))
})

afterEach(async () => {
  if (server.listening) {
    server.close()
    await once(server, 'close')
  }

  calls.length = 0
  replies.clear()
})

// Invoke the shipped entry point from outside the checkout. No credentials or live endpoints.
const cli = async (...args: Array<string>) => {
  if (!server.listening) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }

  const address = server.address()

  if (!Schema.is(Schema.Struct({ port: Schema.Int }))(address))
    throw new Error('Missing fixture port')
  const script = fileURLToPath(new URL('./vltra.ts', import.meta.url))

  const child = spawn(process.execPath, [script, ...args], {
    cwd: '/',
    env: { NODE_ENV: 'test', VLTRA_PORT: String(address.port) }
  })

  const [out, err, [code]] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, 'close')
  ])

  expect(code === 0 ? err : out).toBe('')
  expect(Buffer.byteLength(out || err)).toBeLessThanOrEqual(16384)
  const body: unknown = JSON.parse(out || err)

  return { code, body, origin: `http://127.0.0.1:${address.port}` }
}

describe('vltra CLI', () => {
  it('uses dashboard priority, rolls up child questions and omits snoozed sessions', async () => {
    replies.set('GET /api/vltra', { body: snapshot })
    expect(await cli('status')).toMatchObject({
      code: 0,
      body: { needsMe: 2, counts: { working: 1, snoozed: 1 } }
    })
    expect((await cli('list', '--needs-me')).body).toMatchObject({
      items: [
        { id: 'ses_blocked', state: 'blocked' },
        { id: 'ses_finished', state: 'finished' }
      ]
    })
    expect((await cli('list', '--working')).body).toMatchObject({ items: [{ id: 'ses_working' }] })
    expect((await cli('show', 'ses_blocked')).body).toMatchObject({
      questions: [{ title: 'Which branch?' }]
    })
    expect(calls.every(call => call.path === 'GET /api/vltra')).toBe(true)
  })

  it('pins the answer to the finished run and sends one same-origin POST per change', async () => {
    replies.set('GET /api/vltra', { body: snapshot })
    const sessionID = 'ses_finished'
    const path = `/api/vltra/sessions/${sessionID}`
    replies.set(`GET ${path}/summary?idle=${baseTime}`, {
      body: { sessionID, idle: baseTime, answer: 'Fixed' }
    })
    replies.set(`POST ${path}/handled`, { body: { sessionID, outcome: 'handled' } })
    replies.set(`POST ${path}/reopen`, { body: { sessionID, outcome: 'reopened' } })
    expect((await cli('show', sessionID)).body).toMatchObject({ answer: 'Fixed' })
    const { origin, body } = await cli('done', sessionID)
    expect(body).toEqual({ sessionID, outcome: 'handled' })
    expect((await cli('reopen', sessionID)).body).toEqual({ sessionID, outcome: 'reopened' })
    expect(calls.slice(2)).toEqual([
      { path: `POST ${path}/handled`, origin, body: '{}' },
      { path: `POST ${path}/reopen`, origin, body: '{}' }
    ])
  })

  it('resolves an exact repo, suggests a branch and tracks the asynchronous launch', async () => {
    replies.set('GET /api/vltra/launcher', { body: { generatedAt: baseTime, entries: [repo] } })
    replies.set('POST /api/vltra/launcher/branch', { body: { branch: 'fix/one', source: 'model' } })
    replies.set('POST /api/vltra/launches', { body: { launchID: 'launch1' } })
    replies.set('GET /api/vltra', { body: snapshot })
    const task = "Fix 'one' & check $input"
    const { origin, body } = await cli('launch', 'demo', task)
    expect(body).toEqual({ launchID: 'launch1', repo: 'demo', branch: 'fix/one' })
    expect(calls.slice(1)).toEqual([
      { path: 'POST /api/vltra/launcher/branch', origin, body: JSON.stringify({ task }) },
      {
        path: 'POST /api/vltra/launches',
        origin,
        body: JSON.stringify({ repoDir: directory, branch: 'fix/one', task })
      }
    ])
    const result = await cli('launches', 'launch1')
    expect(result.body).toMatchObject({ status: 'ready', sessionID: 'ses_working' })
    expect(result.body).not.toHaveProperty('task')
  })

  it('rejects ambiguous targets, malformed IDs and extra arguments before writing', async () => {
    replies.set('GET /api/vltra/launcher', {
      body: { generatedAt: baseTime, entries: [repo, { ...repo, directory: '/other/demo' }] }
    })
    expect((await cli('launch', 'demo', 'Fix')).code).toBe(2)
    expect((await cli('done', '../foo')).code).toBe(2)
    expect((await cli('launch', 'demo', 'Fix', 'this')).code).toBe(2)
    expect((await cli('launch', 'demo', 'Fix', '--branch', 'main')).code).toBe(2)
    expect((await cli('list', '--working', '--needs-me')).code).toBe(2)
    expect((await cli('list', '--offset', '-1')).code).toBe(2)
    expect(calls.map(call => call.path)).toEqual(['GET /api/vltra/launcher'])
  })

  it('lists only repos and skips branch suggestion for an explicit branch', async () => {
    replies.set('GET /api/vltra/launcher', {
      body: { generatedAt: baseTime, entries: [repo, { ...repo, kind: 'folder', name: 'scratch' }] }
    })
    replies.set('POST /api/vltra/launches', { body: { launchID: 'launch2' } })
    expect((await cli('repos')).body).toEqual({ total: 1, items: [{ name: 'demo', directory }] })
    expect((await cli('launch', directory, 'Fix', '--branch', 'fix/two')).body).toEqual({
      launchID: 'launch2',
      repo: 'demo',
      branch: 'fix/two'
    })
    expect(calls.map(call => call.path)).toEqual([
      'GET /api/vltra/launcher',
      'GET /api/vltra/launcher',
      'POST /api/vltra/launches'
    ])
  })

  it('distinguishes refusals from lost replies and never replays a write', async () => {
    const path = 'POST /api/vltra/sessions/ses_working/handled'
    replies.set(path, { status: 409, body: { error: 'Still working' } })
    expect(await cli('done', 'ses_working')).toMatchObject({
      code: 1,
      body: { error: '409: Still working' }
    })
    replies.set(path, 'disconnect')
    expect((await cli('done', 'ses_working')).code).toBe(3)
    expect(calls).toHaveLength(2)
  })

  it('paginates by encoded bytes without splitting JSON', async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({
      key: `pr${i}`,
      repo: 'demo',
      kind: 'pr',
      state: 'testing',
      since: baseTime,
      title: '界'.repeat(180)
    }))

    replies.set('GET /api/vltra/merges', { body: { at: baseTime, items } })
    const { body } = await cli('merges')

    if (!Schema.is(Schema.Struct({ nextOffset: Schema.Int }))(body)) throw new Error('Missing page')
    const { nextOffset } = body
    expect(nextOffset).toBeGreaterThan(0)
    expect((await cli('merges', '--offset', String(nextOffset))).body).toMatchObject({
      total: 30,
      items: expect.arrayContaining([expect.objectContaining({ key: `pr${nextOffset}` })])
    })
  })

  it('shows host load and pooled quota without account identifiers', async () => {
    const host = { hostname: 'demo', cores: 4, uptime: 60, load: { one: 3, five: 2, fifteen: 1 } }
    replies.set('GET /api/vltra/host', { body: host })
    expect((await cli('host')).body).toEqual(host)
    replies.set('GET /api/vltra/usage', {
      body: {
        pools: [
          {
            name: 'Demo',
            provider: 'p',
            stale: false,
            windows: [],
            activeAccounts: ['private'],
            loggedOutAccounts: ['private'],
            reading: { left: 102, capacity: 200 }
          }
        ]
      }
    })
    expect((await cli('usage')).body).toEqual({
      pools: [{ name: 'Demo', stale: false, loggedOut: 1, reading: { left: 102, capacity: 200 } }]
    })
  })
})
