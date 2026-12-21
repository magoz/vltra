import { clockText } from '#domain/HostView'
import {
  busyHost,
  busyUsage,
  crowdedUsage,
  hostHistoryUntil,
  neighbourStallHost,
  quietHost,
  swappingHost
} from '#domain/testing/HostFixtures'
import type { HostRange, HostSummary, HostUsage } from '#domain/Vltra'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Predicate } from 'effect'
import { HtmlLocator, HtmlPlay, TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import type { TestNode } from 'effect/ui/testing/TestHost'
import { HostLoad, HostLoadEvents } from './HostLoad.ts'
import { HostUsageRead } from './HostPanel.ts'

// The desktop header's host load and its panel (the Next app's `host-load.test.tsx`); what the
// shell reads for it, and when, is the shell's Play.

/** 13:22:30 on the design's day. */
const clock = Date.UTC(2026, 11, 2, 13, 22, 30)

const shown = (usage: HostUsage, range: HostRange = '10m', count?: number) =>
  HostUsageRead.Shown({ usage: { ...usage, history: hostHistoryUntil(clock, count, range) } })

const props = (
  host: HostSummary,
  fields: {
    readonly read?: HostUsageRead
    readonly range?: HostRange
    readonly open?: boolean
  } = {}
) => ({
  host,
  read: fields.read ?? HostUsageRead.Reading(),
  now: clock,
  range: fields.range ?? '10m',
  open: fields.open ?? false
})

const line = HtmlLocator.label('Host load')

const trigger = Locator.inside(line, HtmlLocator.role('button'))

const panel = Locator.and(Locator.attr('data-slot', 'tooltip-content'), Locator.attr('data-open'))

const region = (name: string) => HtmlLocator.role('region', { name })

const within = (container: Locator.Locator, locator: Locator.Locator) =>
  Locator.inside(container, locator)

const isElement = (node: TestNode | undefined) =>
  node !== undefined && Predicate.isTagged(node, 'Element')

/** An element's children's text: a row's cells in the panel's columns. */
const cells = (node: TestNode | undefined): ReadonlyArray<string> =>
  node !== undefined && Predicate.isTagged(node, 'Element')
    ? node.children.filter(isElement).map(child => Locator.textOf(child))
    : []

const platform = Layer.mergeAll(TestGlobalEvents.layer, TestHtmlHost.layer()).pipe(
  Layer.provideMerge(TestHost.layer())
)

layer(platform, { buildPerTest: true })('HostLoad', it => {
  it.effect('reads CPU and RAM in ink on a quiet day', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HostLoad, props(quietHost))

      yield* play.expect(line).toHaveText('CPU 41% · RAM 39%')
      yield* play.expect(within(line, Locator.className('text-destructive'))).toBeAbsent()
    })
  )

  it.effect('names swap instead of RAM, in red, while OpenCode stalls on memory', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HostLoad, props(swappingHost))

      yield* play.expect(line).toHaveText('CPU 93% · swap 79%')
      yield* play.expect(within(line, Locator.className('text-destructive'))).toHaveText('swap 79%')
    })
  )

  it.effect('shows local CI occupancy and pressure apart from service rows', () =>
    Effect.gen(function* () {
      const usage: HostUsage = {
        ...busyUsage,
        ci: {
          slots: { occupied: 3, abandoned: 1, stopping: 1, paused: true },
          pressure: { io: 93.8, memory: 46, throttled: true }
        }
      }

      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(usage), open: true })
      )

      yield* play.expect(within(region('CI'), Locator.text('CI · 3 slots occupied'))).toExist()
      yield* play
        .expect(within(region('CI'), Locator.text('I/O wait 94% · memory wait 46%')))
        .toExist()
      yield* play
        .expect(within(region('CI'), Locator.className('text-destructive')))
        .toHaveText('1 abandoned · 1 stopping · memory throttled · starts paused')
    })
  )

  it.effect('turns CPU red once the 1-minute load reaches the cores', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props({ ...quietHost, load: { one: 33, five: 30, fifteen: 20 } })
      )

      yield* play.expect(within(line, Locator.className('text-destructive'))).toHaveText('CPU 103%')
    })
  )

  it.effect('keeps RAM in ink while another job stalls alone; the panel says nothing of it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(neighbourStallHost, { read: shown(busyUsage), open: true })
      )

      yield* play.expect(line).toHaveText('CPU 35% · RAM 39%')
      yield* play.expect(within(line, Locator.className('text-destructive'))).toBeAbsent()
      yield* play
        .expect(within(region('Resources'), Locator.className('text-destructive')))
        .toBeAbsent()
      yield* play.expect(within(region('Resources'), Locator.text('waits on memory'))).toBeAbsent()
    })
  )

  it.effect(
    'asks to open on a press and to close on the next; the panel is drawn only while open',
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(HostLoad, props(busyHost, { read: shown(busyUsage) }))

        yield* play.expect(region('Resources')).toBeAbsent()
        yield* play.click(trigger)
        assert.deepStrictEqual(play.root.emitted, [HostLoadEvents.RequestedOpen()])

        play.root.setProps(props(busyHost, { read: shown(busyUsage), open: true }))
        yield* play.expect(region('Resources')).toExist()

        yield* play.expect(HtmlLocator.role('dialog', { name: 'box' })).toExist()
        yield* play.click(trigger)
        assert.deepStrictEqual(play.root.emitted, [
          HostLoadEvents.RequestedOpen(),
          HostLoadEvents.RequestedClose()
        ])
      })
  )

  it.effect('opens panel B: bars by kind, who, services, leftovers, the last 10 minutes', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(busyUsage), open: true })
      )

      // The name, then uptime and the disk (its figures on hover); cores and RAM are the bars'.
      yield* play
        .expect(within(panel, Locator.text('up 32 days · disk 72%', { exact: true })))
        .toExist()
      yield* play
        .expect(within(panel, Locator.text('disk 72%', { exact: true })))
        .toHaveAttribute('title', '115 / 160 GB used')

      // Each block's title row: its label, then its one figure, the value in ink.
      const resources = region('Resources')

      yield* play
        .expect(within(resources, Locator.text('CPU29 of 32 cores · load 163%', { exact: true })))
        .toExist()
      yield* play
        .expect(within(resources, Locator.text('29', { exact: true })))
        .toHaveAttribute('class', 'text-foreground')
      yield* play
        .expect(within(resources, Locator.text('load 163%', { exact: true })))
        .toHaveAttribute('class', 'text-destructive')
      yield* play
        .expect(within(resources, Locator.text('Memory34 of 62 GB · 13 in swap', { exact: true })))
        .toExist()

      const tones = (name: string) =>
        play.root
          .all(within(resources, HtmlLocator.role('img', { name })))
          .flatMap(bar => (Predicate.isTagged(bar, 'Element') ? bar.children : []))
          .map(part => (Predicate.isTagged(part, 'Element') ? part.attrs['data-tone'] : undefined))

      assert.deepStrictEqual(tones('CPU by kind'), ['1', '2', '3', '4', '5', 'empty', 'over'])
      assert.deepStrictEqual(tones('Memory by kind'), ['1', '2', '3', '4', '5', 'empty'])

      // Each bar's legend on one line: three kinds, then how many more; every kind on hover.
      yield* play
        .expect(
          within(
            resources,
            Locator.attr(
              'title',
              'model checks 22 · tests 5.3 · services 1.0 · databases 0.3 · other 0.4'
            )
          )
        )
        .toHaveText('model checks 22tests 5.3services 1.0+2')
      yield* play
        .expect(within(resources, Locator.attr('title', /^model checks 6\.8 GB · /)))
        .toHaveText('model checks 6.8 GBdatabases 6.7 GBtests 5.6 GB+2')

      const who = HtmlLocator.role('list', { name: 'Who' })

      const effect = within(
        who,
        HtmlLocator.role('listitem', { name: 'EFFECT UI: feat/effect-ui-port' })
      )

      const link = within(
        effect,
        HtmlLocator.role('link', { name: 'EFFECT UI: feat/effect-ui-port' })
      )

      yield* play.expect(link).toHaveAttribute('href', '/?session=ses_effect')
      // Never underlined; the keyboard's focus shows a ring.
      yield* play.expect(link).toHaveAttribute('class', /\bno-underline\b/)
      yield* play.expect(link).toHaveAttribute('class', /focus-visible:ring-\[3px\]/)

      // Totals in the columns, no units: the header row names them once.
      const effectNode = play.root.get(effect)
      const [effectHead] = Predicate.isTagged(effectNode, 'Element') ? effectNode.children : []

      assert.deepStrictEqual(cells(effectHead), ['EFFECT UI: feat/effect-ui-port', '26', '12', ''])
      yield* play
        .expect(
          within(effect, Locator.text('o-o · 3 sessions working · 2 commands', { exact: true }))
        )
        .toExist()
      // Command rows: tag, command, subagent and branch in the name cell; cores, GB, age.
      assert.deepStrictEqual(
        play.root.all(within(effect, HtmlLocator.role('listitem'))).map(cells),
        [
          [
            'model checkpnpm models:check · String-width agenttooling/string-width-final',
            '21',
            '6.1',
            '12m'
          ],
          [
            'e2epnpm test:e2e + 4 Chromes · Test-speed agentfeat/native-session-runtime-effect-ui',
            '5.3',
            '5.6',
            '3m'
          ]
        ]
      )
      // The exact figure on hover.
      yield* play
        .expect(within(effect, Locator.text('6.1', { exact: true })))
        .toHaveAttribute('title', '6.1 GB')

      // One header row over the columns, sticky at the top of the scrolling middle.
      const heads = Locator.attr('data-scrolled')

      yield* play.expect(heads).toHaveAttribute('class', /\bsticky\b/)
      yield* play.expect(heads).toHaveText('CoresRAMAge')

      const lost = within(who, HtmlLocator.role('listitem', { name: 'Lost send ack (agent)' }))
      const lostNode = play.root.get(lost)
      const lostRows = Predicate.isTagged(lostNode, 'Element') ? lostNode.children : []

      assert.deepStrictEqual(lostRows.map(cells), [
        ['Lost send ack (agent)', '1.0', '0.7', ''],
        ['o-o · fix/lost-send-ack · pnpm models:chart', '', '', '1m']
      ])

      // Services, muted: their totals, then a row per service in the shared columns.
      yield* play.expect(region('Services')).toHaveAttribute('class', /text-muted-foreground/)
      assert.deepStrictEqual(
        play.root.all(within(region('Services'), HtmlLocator.role('listitem'))).map(cells),
        [
          ['OpenCode', '0.8', '1.9', ''],
          ['Vltra', '0.2', '1.1', ''],
          ['Test databases ×7 · idle, kept warm', '0.3', '6.7', ''],
          ['System services ×30 · Caddy, Tailscale, Docker…', '0.1', '0.4', '']
        ]
      )

      // Leftovers: one narrow line after the graph, a rough figure, a cell per GB, the list on hover.
      const cleanup = HtmlLocator.label('Cleanup')

      yield* play.expect(cleanup).toHaveText('<1 GB to clean up1 leftover')
      yield* play
        .expect(cleanup)
        .toHaveAttribute(
          'title',
          'next dev in legendary-10x · feat/downstream-todos-decisions, 6h, 0.5 GB'
        )

      // 10 minutes: 60 bars, 13 overloaded, a spike named above them, one stalled memory bar.
      const range = region('Last 10 min')
      const bars = within(range, HtmlLocator.role('img', { name: 'CPU by 10 s' }))

      yield* play.expect(within(bars, Locator.tag('i'))).toHaveCount(60)
      yield* play
        .expect(within(bars, Locator.and(Locator.tag('i'), Locator.attr('data-over', 'true'))))
        .toHaveCount(13)
      yield* play
        .expect(
          within(
            range,
            Locator.text(`${clockText(clock - 100_000)}:50 models:check, 21 cores`, {
              exact: true
            })
          )
        )
        .toExist()
      yield* play
        .expect(within(bars, Locator.text(`${clockText(clock - 100_000)}:50 models:check`)))
        .toBeAbsent()
      yield* play.expect(within(bars, Locator.attr('data-spike-line'))).toHaveCount(1)
      yield* play
        .expect(
          within(
            within(range, HtmlLocator.role('img', { name: 'Memory by 10 s' })),
            Locator.attr('data-stalled', 'true')
          )
        )
        .toHaveCount(1)
      yield* play.expect(within(range, Locator.text('since'))).toBeAbsent()
      yield* play.expect(within(range, Locator.text(clockText(clock), { exact: true }))).toExist()
    })
  )

  it.effect('shows five groups on hover, then how many more', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(crowdedUsage(5)), open: true })
      )

      yield* play
        .expect(
          within(
            HtmlLocator.role('list', { name: 'Who' }),
            HtmlLocator.role('listitem', { name: /./ })
          )
        )
        .toHaveCount(5)
      yield* play.expect(Locator.text('2 more', { exact: true })).toExist()
    })
  )

  it.effect('only the middle scrolls; a hairline under its heads once scrolled', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(crowdedUsage(5)), open: true })
      )

      yield* play
        .expect(panel)
        .toHaveAttribute('class', /max-h-\[min\(70vh,var\(--available-height\)\)\]/)

      const heads = Locator.attr('data-scrolled')

      yield* play.expect(heads).toHaveAttribute('class', /border-transparent/)
      // Only the middle scrolls.
      const middle = Locator.className('overscroll-contain')

      yield* play.expect(within(middle, region('Services'))).toExist()
      yield* play.expect(within(middle, region('Resources'))).toBeAbsent()
      yield* play.expect(within(middle, region('Last 10 min'))).toBeAbsent()
      yield* play.fire(middle, 'scroll', { top: 40, left: 0 })
      yield* play.expect(heads).toHaveAttribute('class', /border-hairline/)
      yield* play.fire(middle, 'scroll', { top: 0, left: 0 })
      yield* play.expect(heads).toHaveAttribute('class', /border-transparent/)
    })
  )

  it.effect('folds idle groups into one muted line after the busy ones, linked', () =>
    Effect.gen(function* () {
      const [leftover] = busyUsage.leftovers

      if (leftover === undefined) throw new Error('no leftover')

      const usage: HostUsage = {
        ...busyUsage,
        groups: [
          ...busyUsage.groups,
          {
            session: { id: 'ses_invest', title: 'Investor portal for invest.duck.tech' },
            repo: 'invest',
            working: 1,
            cores: 0,
            memory: 2 * 2 ** 30,
            commands: [{ ...leftover, command: 'pnpm dev', memory: 2 * 2 ** 30 }]
          },
          {
            repo: 'o-o',
            branch: 'feat/x',
            directory: '/home/me/dev/repos/o-o-feat-x',
            working: 0,
            cores: 0.01,
            memory: 0.1 * 2 ** 30,
            commands: [{ ...leftover, kind: 'browser', command: 'chrome', memory: 0.1 * 2 ** 30 }]
          }
        ],
        leftovers: [1, 2, 3, 4].map(index => ({ ...leftover, directory: `/tmp/left-${index}` }))
      }

      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(usage), open: true })
      )

      const idle = region('Idle')

      yield* play
        .expect(
          within(
            HtmlLocator.role('list', { name: 'Who' }),
            HtmlLocator.role('listitem', { name: /./ })
          )
        )
        .toHaveCount(2)
      yield* play.expect(idle).toHaveAttribute('class', /text-muted-foreground/)
      assert.deepStrictEqual(play.root.all(within(idle, HtmlLocator.role('listitem'))).map(cells), [
        ['invest pnpm dev', '', '2.0', ''],
        ['o-o chrome', '', '0.1', '']
      ])
      yield* play
        .expect(within(idle, HtmlLocator.role('link', { name: 'invest pnpm dev' })))
        .toHaveAttribute('href', '/?session=ses_invest')

      // Leftovers add up: a cell per GB.
      yield* play.expect(HtmlLocator.label('Cleanup')).toHaveText('~2 GB to clean up4 leftovers')
      yield* play.expect(within(HtmlLocator.label('Cleanup'), Locator.tag('i'))).toHaveCount(2)
    })
  )

  it.effect('says while who is read or unavailable, with no graph', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HostLoad, props(busyHost, { open: true }))

      yield* play.expect(Locator.text('Reading…', { exact: true })).toExist()
      yield* play.expect(HtmlLocator.role('group', { name: 'Range' })).toBeAbsent()

      play.root.setProps(props(busyHost, { read: HostUsageRead.Unavailable(), open: true }))
      yield* play.expect(Locator.text('Unavailable', { exact: true })).toExist()
      yield* play.expect(HtmlLocator.role('group', { name: 'Range' })).toBeAbsent()
    })
  )

  it.effect('the picker on its label row, the chosen one in ink; a pick is the shell’s', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(busyUsage), open: true })
      )

      const picker = within(region('Last 10 min'), HtmlLocator.role('group', { name: 'Range' }))
      const choice = (name: string) => within(picker, HtmlLocator.role('button', { name }))

      yield* play.expect(picker).toHaveText('10m·30m·1h·24h')
      yield* play.expect(picker).toHaveAttribute('class', /\buppercase\b/)
      yield* play.expect(choice('10m')).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(choice('10m')).toHaveAttribute('class', /(^| )text-foreground( |$)/)
      yield* play.expect(choice('1h')).toHaveAttribute('aria-pressed', 'false')
      yield* play.expect(choice('1h')).toHaveAttribute('class', /hover:text-foreground/)

      yield* play.click(choice('24h'))
      assert.deepStrictEqual(play.root.emitted, [HostLoadEvents.PickedRange({ range: '24h' })])
    })
  )

  it.effect('24 hours: 48 half-hours, spikes to the minute, start, middle and now', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(busyUsage, '24h'), range: '24h', open: true })
      )

      const range = region('Last 24 hours')
      const bars = within(range, HtmlLocator.role('img', { name: 'CPU by 30 min' }))
      const halfHour = 30 * 60_000
      // 13:22:30: the current half-hour is 13:00's, the axis starts 47 before it.
      const last = Date.UTC(2026, 11, 2, 13)

      yield* play.expect(within(bars, Locator.tag('i'))).toHaveCount(48)
      yield* play
        .expect(within(bars, Locator.and(Locator.tag('i'), Locator.attr('data-over', 'true'))))
        .toHaveCount(13)
      yield* play
        .expect(within(range, HtmlLocator.role('img', { name: 'Memory by 30 min' })))
        .toExist()
      yield* play
        .expect(
          within(
            range,
            Locator.text(`${clockText(last - 10 * halfHour)} models:check, 21 cores`, {
              exact: true
            })
          )
        )
        .toExist()

      const axis = play.root.get(within(range, Locator.text(clockText(clock), { exact: true })))

      assert.deepStrictEqual(cells(axis.parent), [
        clockText(last - 47 * halfHour),
        clockText(last - 23 * halfHour),
        clockText(clock)
      ])
      yield* play.expect(within(range, Locator.text('since'))).toBeAbsent()
      yield* play
        .expect(within(range, HtmlLocator.role('button', { name: '24h' })))
        .toHaveAttribute('aria-pressed', 'true')
    })
  )

  it.effect('draws a short hour right-aligned, since when, by the label', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(busyUsage, '1h', 20), range: '1h', open: true })
      )

      const hour = region('Last hour')
      const bars = play.root.get(within(hour, HtmlLocator.role('img', { name: 'CPU by minute' })))

      const heights = (Predicate.isTagged(bars, 'Element') ? bars.children : []).flatMap(bar =>
        Predicate.isTagged(bar, 'Element') && bar.tag === 'i' ? [bar.attrs.style ?? ''] : []
      )

      assert.strictEqual(heights.length, 60)
      assert.isTrue(heights.slice(0, 40).every(style => /height:\s*0(px)?;?$/.test(style)))
      assert.notMatch(heights[59] ?? '', /height:\s*0(px)?;?$/)
      yield* play
        .expect(
          within(
            hour,
            Locator.text(`since ${clockText(hostHistoryUntil(clock, 20).since)}`, { exact: true })
          )
        )
        .toExist()
    })
  )

  it.effect('a session link asks the shell to open it, and closes the panel', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        HostLoad,
        props(busyHost, { read: shown(busyUsage), open: true })
      )

      yield* play.click(HtmlLocator.role('link', { name: 'EFFECT UI: feat/effect-ui-port' }))
      assert.deepStrictEqual(play.root.emitted, [
        HostLoadEvents.RequestedSession({ sessionID: 'ses_effect' }),
        HostLoadEvents.RequestedClose()
      ])
    })
  )
})
