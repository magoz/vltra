import { skeletonCards } from '#domain/StatsCards'
import { bucketTitle } from '#domain/StatsFormat'
import { HoursTooLong } from '#domain/Vltra'
import type { StatsReport } from '#domain/Vltra'
import { assert, layer } from '@effect/vitest'
import { Deferred, Effect, Layer, Option, Queue, Ref, Result } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { makeMemoryLaunches } from '../launches/testing/MemoryLaunches.ts'
import { makeMemoryPage } from '../page/testing/MemoryPage.ts'
import { SnoozeDialogLazy, StatsPageLazy } from '../Pages.ts'
import { makeMemoryProjects } from '../projects/testing/MemoryProjects.ts'
import { makeMemoryPush } from '../push/testing/MemoryPush.ts'
import { AppRoute } from '../routes.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import { makeMemoryUserSettings } from '../settings/testing/MemoryUserSettings.ts'
import { currentUrl, harnessOf, shellPlatform } from '../shell/testing/ShellHarness.ts'
import { changeOf, now } from '../testing/Fixtures.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { ChartPointer, ChartPointerEvent, NearViewport } from './StatsMounts.ts'
import { makeMemoryStatsReads } from './testing/MemoryStatsReads.ts'
import type { StatsAnswer } from './testing/MemoryStatsReads.ts'
import { doneRow, hours, merged, projects, report, statsSnapshot } from './testing/StatsFixtures.ts'

// The Stats tab (the Next app's `stats-page.test.tsx`): the headline numbers, the range and its
// keys, the filter, failures, the time of day, prompts and PRs by project, the year calendar and
// its merges, hover tips, the lazy drawing of the cards past the first row, the skeleton, the
// sample of the live vltra, and the open session beside it.

const mountStats = (
  answers: Partial<Parameters<typeof makeMemoryStatsReads>[0]> = {},
  options: { readonly hold?: boolean; readonly loaded?: boolean } = {}
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now)
    yield* Effect.promise(() => Promise.all([StatsPageLazy.preload(), SnoozeDialogLazy.preload()]))

    const vltraMemory = yield* makeMemoryVltra(statsSnapshot())

    const stats = yield* makeMemoryStatsReads({
      report: Result.succeed(report),
      hours: Result.succeed(hours),
      projects: Result.succeed(projects),
      github: Result.succeed(merged),
      ...answers
    })

    const gate = yield* Deferred.make<void>()

    if (options.hold === true) yield* Ref.set(stats.held, gate)

    const sessions = yield* makeMemorySessions
    const route = Option.getOrThrow(AppRoute.parse(yield* currentUrl))

    const play = yield* HtmlPlay.make(
      harnessOf(
        Layer.mergeAll(
          vltraMemory.layer,
          sessions.layer,
          (yield* makeMemoryLaunches).layer,
          (yield* makeMemoryPush).layer,
          (yield* makeMemoryPage).layer,
          (yield* makeMemoryUserSettings(vltraMemory)).layer,
          (yield* makeMemoryProjects).layer
        ),
        stats.layer
      ),
      { route, hostRange: '10m', phone: false }
    )

    const connection = yield* Queue.take(vltraMemory.connections)

    yield* Queue.offer(connection, changeOf({ initial: true }))

    if (options.hold !== true && options.loaded !== false)
      yield* play.expect(tile('Steps')).toExist()

    return { play, stats, sessions, connection, gate }
  })

type Mounted = Effect.Success<ReturnType<typeof mountStats>>

const tile = (label: string) => Locator.attr('data-tile', label)

const inTile = (label: string, locator: Locator.Locator) => Locator.inside(tile(label), locator)

const region = (name: string) => HtmlLocator.role('region', { name })

const inRegion = (name: string, locator: Locator.Locator) => Locator.inside(region(name), locator)

const text = (value: string) => Locator.text(value, { exact: true })

const button = (name: string) => HtmlLocator.role('button', { name })

/** A tile's value and what it counts. */
const tileText = (play: Mounted['play'], label: string) =>
  Locator.textOf(play.root.get(tile(label)))

/** The reads asked of `route`, in order. */
const readsOf = (stats: Mounted['stats'], route: string) =>
  Effect.map(Ref.get(stats.reads), reads =>
    reads.filter(read => read.startsWith(`${route}?`)).map(read => read.slice(route.length + 1))
  )

/** The legend's entries in a card. */
const legendOf = (play: Mounted['play'], card: string) =>
  play.root
    .all(
      inRegion(
        card,
        Locator.inside(HtmlLocator.role('list', { name: 'Legend' }), Locator.tag('li'))
      )
    )
    .map(node => Locator.textOf(node))

/** Every card's title as the page lists them. */
const cardTitles = (play: Mounted['play']) =>
  play.root.all(Locator.and(Locator.tag('section'), Locator.attr('aria-label'))).flatMap(node => {
    const label = node.attrs?.['aria-label']

    return label === undefined || label === 'Session' ? [] : [label]
  })

/** Draws every card past the first row, as if each neared the screen. */
const drawAll = (play: Mounted['play']) =>
  Effect.forEach(
    skeletonCards.filter(card => !['Done', 'PRs merged', 'Prompts'].includes(card.title)),
    card => play.mounted(Locator.attr('data-draw-later', card.title), NearViewport, true),
    { discard: true }
  )

const answer = <A>(value: A): StatsAnswer<A> => Result.succeed(value)

layer(shellPlatform('/?view=stats'), { buildPerTest: true })('Stats', it => {
  it.effect("loads the last 7 days in the browser's zone and shows the headline numbers", () =>
    Effect.gen(function* () {
      const { play, stats } = yield* mountStats()

      assert.deepStrictEqual(yield* readsOf(stats, 'stats'), ['tz=UTC'])
      assert.strictEqual(tileText(play, 'Steps'), 'Steps15.7K19.4 per prompt')
      assert.strictEqual(tileText(play, 'Prompts'), 'Prompts8064 sessions started')
      assert.strictEqual(tileText(play, 'Tool calls'), 'Tool calls20010% failed')
      // Done: three sessions marked done in the range; four started in it.
      assert.strictEqual(tileText(play, 'Done'), 'Done34 started')
      assert.strictEqual(tileText(play, 'Active days'), 'Active days22d streak')
      yield* play
        .expect(HtmlLocator.role('status', { name: 'Range shown' }))
        .toHaveText('Dec 5 – Dec 7 · by day')
      yield* drawAll(play)
      yield* play
        .expect(
          Locator.inside(
            HtmlLocator.role('table', { name: 'Model' }),
            text('anthropic/claude#high')
          )
        )
        .toExist()

      const tools = play.root
        .all(
          Locator.inside(
            HtmlLocator.role('table', { name: 'Tool' }),
            HtmlLocator.role('columnheader')
          )
        )
        .map(node => Locator.textOf(node))

      assert.deepStrictEqual(tools, ['Tool', 'calls', 'failed'])
    })
  )

  it.effect('counts active weeks for ranges by the week', () =>
    Effect.gen(function* () {
      const weekly: StatsReport = {
        ...report,
        unit: 'week',
        totals: { ...report.totals, activity: { unit: 'week', active: 3, streak: 2 } }
      }

      const { play } = yield* mountStats({ report: answer(weekly) })

      assert.strictEqual(tileText(play, 'Active weeks'), 'Active weeks32w streak')
      yield* play.expect(tile('Active days')).toBeAbsent()
    })
  )

  it.effect('keeps the charts as they are on live events, until the next data refresh', () =>
    Effect.gen(function* () {
      const { play, connection } = yield* mountStats()

      const calendar = inRegion(
        'Last year',
        HtmlLocator.role('table', { name: 'done per day, last year' })
      )

      yield* play.mounted(Locator.attr('data-draw-later', 'Last year'), NearViewport, true)

      const counted = () =>
        play.root
          .all(Locator.inside(calendar, Locator.attr('aria-label', /: [1-9]\d*$/)))
          .map(node => node.attrs?.['aria-label'])

      const before = counted()

      assert.strictEqual(tileText(play, 'Done'), 'Done34 started')

      // A session marked done an hour ago arrives with a live event.
      yield* Queue.offer(connection, changeOf({ rows: [doneRow('ses_done_now', 2 * 60 * 60_000)] }))
      yield* play.expect(tile('Done')).toHaveText('Done34 started')
      assert.deepStrictEqual(counted(), before)

      // The reads refresh (every five minutes): the charts take the live vltra.
      yield* TestClock.adjust('5 minutes')
      yield* play.expect(tile('Done')).toHaveText('Done45 started')
      assert.isFalse(JSON.stringify(counted()) === JSON.stringify(before))
    })
  )

  it.effect('draws the cards past the first row once they near the screen', () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats()

      // The first row at once, the rest as the skeleton draws it.
      assert.deepStrictEqual(legendOf(play, 'Prompts'), ['vltra', 'box', 'rest'])
      yield* play
        .expect(inRegion('Tools', HtmlLocator.role('table', { name: 'Tool' })))
        .toBeAbsent()
      yield* play.mounted(Locator.attr('data-draw-later', 'Tools'), NearViewport, true)
      yield* play.expect(inRegion('Tools', HtmlLocator.role('table', { name: 'Tool' }))).toExist()
    })
  )

  it.effect('switches the range in place: a preset, the [ ] keys, then custom days', () =>
    Effect.gen(function* () {
      const { play, stats } = yield* mountStats()

      yield* play.click(button('30d'))
      assert.strictEqual(yield* currentUrl, '/?view=stats&range=30d')
      assert.strictEqual((yield* readsOf(stats, 'stats')).at(-1), 'range=30d&tz=UTC')
      yield* play.expect(button('30d')).toHaveAttribute('aria-pressed', 'true')

      yield* play.press(']')
      assert.strictEqual(yield* currentUrl, '/?view=stats&range=90d')
      yield* play.press('[')
      yield* play.press('[')
      assert.strictEqual(yield* currentUrl, '/?view=stats')

      yield* play.click(button('Custom'))
      // The last 7 days apply at once; a day typed replaces them.
      assert.strictEqual(yield* currentUrl, '/?view=stats&from=2026-12-01&to=2026-12-07')
      yield* play.fire(HtmlLocator.label('From'), 'input', { value: '2026-09-01' })
      assert.strictEqual(yield* currentUrl, '/?view=stats&from=2026-09-01&to=2026-12-07')
      assert.strictEqual(
        (yield* readsOf(stats, 'stats')).at(-1),
        'from=2026-09-01&to=2026-12-07&tz=UTC'
      )

      // Days out of order wait.
      yield* play.fire(HtmlLocator.label('To'), 'input', { value: '2026-08-01' })
      assert.strictEqual(yield* currentUrl, '/?view=stats&from=2026-09-01&to=2026-12-07')

      // Another tab drops the range.
      yield* play.press('a')
      assert.strictEqual(yield* currentUrl, '/')
    })
  )

  it.effect("asks OpenCode for the filter's project; GitHub is every project's", () =>
    Effect.gen(function* () {
      const { play, stats } = yield* mountStats()

      yield* play.click(HtmlLocator.role('combobox', { name: 'Project' }))
      yield* play.click(HtmlLocator.role('option', { name: 'vltra' }))

      assert.strictEqual(yield* currentUrl, '/?view=stats&project=prj_vltra')
      assert.strictEqual((yield* readsOf(stats, 'stats')).at(-1), 'tz=UTC&project=prj_vltra')
      assert.deepStrictEqual(yield* readsOf(stats, 'stats/github'), ['tz=UTC'])
      // Filtered, the prompts are the report's: no split read again.
      assert.deepStrictEqual(yield* readsOf(stats, 'stats/projects'), ['tz=UTC'])

      // The chip clears it.
      yield* play.click(button('Clear the vltra filter'))
      assert.strictEqual(yield* currentUrl, '/?view=stats')
    })
  )

  it.effect('opens the filter with /', () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats()

      yield* play.press('/')
      yield* play.expect(HtmlLocator.role('option', { name: 'box' })).toExist()
    })
  )

  it.effect("says why it has nothing to show when OpenCode's stats fail", () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats(
        { report: Result.fail('OpenCode is not reachable') },
        { loaded: false }
      )

      yield* play
        .expect(HtmlLocator.role('status', { name: 'Range shown' }))
        .toHaveText('OpenCode is not reachable')
      yield* play.expect(HtmlLocator.role('status', { name: 'Loading stats' })).toBeAbsent()
    })
  )

  it.effect('shows prompts by weekday and hour, else sessions started past 31 days', () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats()

      yield* play.mounted(Locator.attr('data-draw-later', 'Time of day'), NearViewport, true)

      const grid = HtmlLocator.role('table', { name: 'prompts by weekday and hour' })

      yield* play.expect(Locator.inside(grid, HtmlLocator.label('Tue 14:00: 7'))).toExist()
      yield* play.expect(Locator.inside(grid, HtmlLocator.label('Mon 14:00: 0'))).toExist()

      // A hover names the square's count; leaving the heatmap hides it.
      yield* play.fire(Locator.inside(grid, HtmlLocator.label('Tue 14:00: 7')), 'pointerenter', {
        pointerType: 'mouse'
      })
      yield* play
        .expect(inRegion('Time of day', HtmlLocator.role('tooltip')))
        .toHaveText('Tue 14:00–15:00 · 7 prompts')
      yield* play.fire(
        Locator.inside(region('Time of day'), Locator.attr('data-heatmap', 'hours')),
        'pointerleave',
        { pointerType: 'mouse' }
      )
      yield* play.expect(inRegion('Time of day', HtmlLocator.role('tooltip'))).toBeAbsent()
    })
  )

  it.effect('counts sessions started by the hour past 31 days', () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats({ hours: answer(HoursTooLong.make({})) })

      yield* play.mounted(Locator.attr('data-draw-later', 'Time of day'), NearViewport, true)
      yield* play
        .expect(HtmlLocator.role('table', { name: 'sessions started by weekday and hour' }))
        .toExist()
    })
  )

  it.effect('shows your merged PRs: the tile, by repo, time to merge, every project', () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats()

      assert.strictEqual(tileText(play, 'PRs merged'), 'PRs merged3+50%2 repos')
      assert.deepStrictEqual(legendOf(play, 'PRs merged'), ['vltra', '10x'])
      yield* play
        .expect(inRegion('Time to merge', text('your PRs, opened → merged · median 10m')))
        .toExist()
    })
  )

  it.effect('says, muted, why GitHub has nothing; the rest shows', () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats({
        github: Result.fail('gh is not signed in')
      })

      yield* play.expect(inTile('PRs merged', text('gh is not signed in'))).toExist()
      yield* play
        .expect(inRegion('PRs merged', text('gh is not signed in')))
        .toHaveAttribute('class', /text-muted-foreground/)
      assert.strictEqual(tileText(play, 'Prompts'), 'Prompts8064 sessions started')
    })
  )

  it.effect('switches the year calendar to merges, read for its own days', () =>
    Effect.gen(function* () {
      const { play, stats } = yield* mountStats()

      yield* play.mounted(Locator.attr('data-draw-later', 'Last year'), NearViewport, true)
      yield* play
        .expect(
          inRegion('Last year', HtmlLocator.role('table', { name: 'done per day, last year' }))
        )
        .toExist()
      yield* play.click(Locator.inside(region('Last year'), button('merges')))

      const merges = inRegion(
        'Last year',
        HtmlLocator.role('table', { name: 'merged per day, last year' })
      )

      yield* play.expect(merges).toExist()
      yield* play.expect(Locator.inside(merges, Locator.attr('aria-label', /: 2$/))).toHaveCount(1)
      yield* play
        .expect(inRegion('Last year', text('your PRs merged per day, whatever the range')))
        .toExist()
      assert.deepStrictEqual(yield* readsOf(stats, 'stats/github'), [
        'tz=UTC',
        'from=2025-12-08&to=2026-12-07&tz=UTC'
      ])

      // A day's count on hover.
      yield* play.fire(Locator.inside(merges, Locator.attr('aria-label', /: 2$/)), 'pointerenter', {
        pointerType: 'mouse'
      })
      yield* play
        .expect(inRegion('Last year', HtmlLocator.role('tooltip')))
        .toHaveText('Sat, Dec 5, 2026 · 2 merged')
    })
  )

  it.effect("names a tile's bar and value on hover", () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats()
      yield* play.fire(
        Locator.inside(tile('Steps'), Locator.attr('data-bar', '0')),
        'pointerenter',
        {
          pointerType: 'mouse'
        }
      )
      yield* play
        .expect(inTile('Steps', HtmlLocator.role('tooltip')))
        .toHaveText(`${bucketTitle(report.buckets[0]?.start ?? 0, 'day', 'UTC')} · 7.8K`)
      yield* play.fire(
        Locator.inside(tile('Steps'), Locator.className('relative')),
        'pointerleave',
        { pointerType: 'mouse' }
      )
      yield* play.expect(inTile('Steps', HtmlLocator.role('tooltip'))).toBeAbsent()
    })
  )

  it.effect("names a bar's series and total on hover", () =>
    Effect.gen(function* () {
      const { play } = yield* mountStats()
      const chart = Locator.inside(region('Prompts'), Locator.attr('data-slot', 'chart'))

      yield* play.mounted(chart, ChartPointer, ChartPointerEvent.Resized({ width: 600 }))
      // The second bar (of two): its band is the plot's right half.
      yield* play.mounted(chart, ChartPointer, ChartPointerEvent.Moved({ x: 500, y: 80 }))

      const tip = inRegion('Prompts', HtmlLocator.role('tooltip'))

      yield* play
        .expect(tip)
        .toHaveText(
          `${bucketTitle(report.buckets[1]?.start ?? 0, 'day', 'UTC')}rest200box3vltra200total403`
        )
      yield* play.mounted(chart, ChartPointer, ChartPointerEvent.Left())
      yield* play.expect(tip).toBeAbsent()
    })
  )

  it.effect('shows the same cards, in order, while loading as once loaded', () =>
    Effect.gen(function* () {
      const { play, gate } = yield* mountStats({}, { hold: true })

      yield* play.expect(HtmlLocator.role('status', { name: 'Loading stats' })).toExist()
      assert.deepStrictEqual(
        cardTitles(play),
        skeletonCards.map(card => card.title)
      )

      yield* Deferred.succeed(gate, undefined)
      yield* play.expect(tile('Steps')).toExist()
      yield* play.expect(HtmlLocator.role('status', { name: 'Loading stats' })).toBeAbsent()
      assert.deepStrictEqual(
        cardTitles(play),
        skeletonCards.map(card => card.title)
      )
    })
  )
})

layer(shellPlatform('/?view=stats&session=ses_a'), { buildPerTest: true })(
  'Stats beside a session',
  it => {
    it.effect('docks the open session beside it; e marks it done', () =>
      Effect.gen(function* () {
        const { play, sessions } = yield* mountStats()

        yield* play.expect(region('Session')).toExist()
        yield* play.press('e')

        const writes = (yield* Ref.get(sessions.writes)).filter(write => write.op !== 'markViewed')

        assert.deepStrictEqual(writes, [{ op: 'markHandled', sessionID: 'ses_a' }])
        // Still open beside Stats.
        assert.strictEqual(yield* currentUrl, '/?view=stats&session=ses_a')
      })
    )
  }
)
