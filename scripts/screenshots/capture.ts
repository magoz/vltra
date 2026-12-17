import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import type { Browser, BrowserContext } from 'playwright-core'
import { build } from 'vite'
import { changeOf, now } from '../../src/app/testing/Fixtures.ts'
import { defaultSettings } from '#domain/Vltra'
import type { HostSummary, UsageSummary, SessionSummary } from '#domain/Vltra'
import type { MergesStatus } from '#domain/Merges'
import { answer, chat } from './chat.ts'
import { stats } from './stats.ts'
import { day, launcher, maps, snapshot, tasks } from './workspace.ts'

const origin = 'https://vltra.invalid'

const output = 'docs/screenshots'

const host: HostSummary = {
  hostname: 'demo',
  cores: 16,
  uptime: 86000,
  load: { one: 5.3, five: 4.7, fifteen: 4.2 },
  memory: { used: 13e9, total: 32e9 }
}

const usage: UsageSummary = {
  pools: ['Claude', 'Codex'].map((name, i) => ({
    name,
    provider: name.toLowerCase(),
    reading: { left: i === 0 ? 72 : 54, capacity: 100 },
    resetAt: now + (2 + i * 2) * day,
    stale: false,
    windows: [],
    activeAccounts: [],
    loggedOutAccounts: []
  }))
}

const merges: MergesStatus = {
  at: now,
  items: [
    { key: 'atlas#184', kind: 'merge', state: 'checking', repo: 'demo/atlas', pr: 184, since: now }
  ]
}

const fixtures = new Map<string, unknown>(
  Object.entries({
    ...chat,
    ...stats,
    '/api/vltra': snapshot,
    '/api/vltra/launcher': launcher,
    '/api/vltra/settings': defaultSettings,
    '/api/vltra/usage': usage,
    '/api/vltra/host': host,
    '/api/vltra/merges': merges
  })
)

const summaries = new Map([
  [maps.id, answer],
  [
    'ses_webhookretries',
    'Failed webhooks now retry up to five times. Each delivery keeps the same idempotency key.'
  ]
])

for (const { session } of tasks) {
  if (session.idle === undefined) continue
  fixtures.set(`/api/vltra/sessions/${session.id}/summary`, {
    sessionID: session.id,
    idle: session.idle,
    answer: summaries.get(session.id)
  } satisfies SessionSummary)
}

// No network listener, proxy, discovery or fallback. Only the temporary client build and
// these in-memory responses are available, even when run inside a live Vltra checkout.
const isolate = async (context: BrowserContext, dir: string, failures: string[]) => {
  await context.routeWebSocket('**/*', socket => {
    failures.push('Unexpected WebSocket')

    return socket.close()
  })
  await context.route('**/*', async route => {
    const request = route.request()
    const { origin: target, pathname: path } = new URL(request.url())

    if (target === origin) {
      if (path === '/api/vltra/chat/pair' && request.method() === 'GET')
        return route.fulfill({ status: 204 })

      if (fixtures.has(path)) return route.fulfill({ json: fixtures.get(path) })

      if (path === '/' || path.startsWith('/_app/') || path.startsWith('/rune/')) {
        const file = join(dir, path === '/' ? 'index.html' : path)

        if (existsSync(file)) return route.fulfill({ path: file })
      }
    }

    failures.push(`Unexpected ${request.method()} ${path}`)

    return route.abort()
  })

  // Playwright's clock replaces timers Rune needs. Fix only wall time, then give each
  // client its initial event and keep the stream open until the page closes.
  await context.addInitScript(
    ({ data, time }) => {
      window.Date = new Proxy(Date, {
        construct(target, args) {
          return Reflect.construct(target, args.length ? args : [time])
        }
      })
      Date.now = () => time

      if (window !== window.top) {
        const original = window.fetch
        window.fetch = (input, init) => {
          if (!(input instanceof Request) || new URL(input.url).pathname !== '/api/event')
            return original(input, init)

          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"id":"evt_demo","type":"server.connected","data":{}}\n\n'
                )
              )
            }
          })

          return Promise.resolve(
            new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
          )
        }

        return
      }

      localStorage.setItem('vltra.agents.section', 'working')
      window.EventSource = new Proxy(EventSource, {
        construct() {
          const source = Object.assign(new EventTarget(), { close() {} })
          queueMicrotask(() => source.dispatchEvent(new MessageEvent('vltra.changed', { data })))

          return source
        }
      })
    },
    { data: JSON.stringify(changeOf({ initial: true })), time: now }
  )
}

const images = new Map<string, Buffer>()

const capture = async (
  browser: Browser,
  dir: string,
  colorScheme: 'light' | 'dark',
  phone: boolean
) => {
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    timezoneId: 'UTC',
    locale: 'en-US',
    colorScheme,
    viewport: phone ? { width: 390, height: 858 } : { width: 1480, height: 848 },
    deviceScaleFactor: 2,
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: 'reduce'
  })

  const failures: string[] = []
  await isolate(context, dir, failures)
  const page = await context.newPage()
  page.on('console', msg => {
    if (msg.type() === 'error') failures.push(msg.text())
  })
  page.on('pageerror', error => failures.push(error.message))

  const shot = async (name: string) => {
    await page.waitForLoadState('networkidle')
    const image = await page.screenshot({ animations: 'disabled' })
    images.set(`${name}-${colorScheme}.png`, image)
  }

  if (phone) {
    await page.goto(origin)
    await page.getByText(answer).waitFor()
    await shot('mobile')
  } else {
    await page.goto(`${origin}/?view=projects&project=prj_atlas`)
    await page.getByRole('button', { name: 'Retire 3…' }).waitFor()
    await shot('projects')
    await page.setViewportSize({ width: 1480, height: 750 })
    await page.goto(`${origin}/?view=stats&range=30d`)
    await page.locator('section[aria-label="By hour of day"] svg rect').first().waitFor()
    await shot('stats')
    await page.setViewportSize({ width: 1480, height: 900 })
  }

  await page.goto(`${origin}/?session=${maps.id}`)
  await page
    .frameLocator('iframe')
    .locator(`html[data-session="${maps.id}"]`)
    .waitFor({ state: 'attached', timeout: 15000 })
  await shot(phone ? 'chat' : 'agents')
  await context.close()

  if (failures.length) throw new Error(failures.join('\n'))
}

const temp = await mkdtemp(join(tmpdir(), 'vltra-screenshots-'))

try {
  const dir = join(temp, 'client')
  await build({ build: { outDir: dir }, logLevel: 'error', envFile: false })
  fixtures.set('/api/vltra/version', {
    build: (await readFile(join(temp, 'BUILD_ID'), 'utf8')).trim()
  })

  const browser = await chromium.launch({
    env: { HOME: temp, PATH: process.env.PATH ?? '/usr/bin' },
    executablePath: existsSync('/usr/bin/chromium')
      ? '/usr/bin/chromium'
      : chromium.executablePath()
  })

  try {
    for (const scheme of ['light', 'dark'] as const) {
      await capture(browser, dir, scheme, false)
      await capture(browser, dir, scheme, true)
    }
  } finally {
    await browser.close()
  }

  await mkdir(output, { recursive: true })

  for (const [name, image] of images) await writeFile(join(output, name), image)
} finally {
  await rm(temp, { recursive: true, force: true })
}
