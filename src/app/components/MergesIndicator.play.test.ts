import {
  busyMerges,
  failingMerges,
  failingNow,
  idleMerges,
  mergesNow
} from '#domain/testing/MergesFixtures'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Predicate } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import type { TestNode } from 'effect/ui/testing/TestHost'
import type { MergesItem } from '#domain/Merges'
import { MergesIndicator, MergesRead } from './MergesIndicator.ts'

// The box's merges and test runs in the desktop header: the reading (`Merges 3·2`), and the popover a
// press or the mouse opens, a sibling of the host panel's.

const reading = HtmlLocator.role('button', { name: /^Merges:/ })

const popup = HtmlLocator.role('dialog', { name: 'Merges' })

const region = (name: string | RegExp) => HtmlLocator.role('region', { name })

const within = (container: Locator.Locator, locator: Locator.Locator) =>
  Locator.inside(container, locator)

/** No boxes, pills or underlines: what the host panel never draws. */
const foreign = [
  Locator.className('rounded-md'),
  Locator.className('underline'),
  Locator.className('hover:underline')
]

/** None of the old words: the reading and the popover say merges. */
const noOldWords = /^(?![\s\S]*\b(?:CI|Tests|Runs)\b)/

const noneOf = (
  play: {
    readonly expect: (locator: Locator.Locator) => {
      toBeAbsent: () => Effect.Effect<void, unknown>
    }
  },
  container: Locator.Locator
) => Effect.forEach(foreign, locator => play.expect(within(container, locator)).toBeAbsent())

const platform = Layer.mergeAll(TestGlobalEvents.layer, TestHtmlHost.layer()).pipe(
  Layer.provideMerge(TestHost.layer())
)

layer(platform, { buildPerTest: true })('MergesIndicator', it => {
  it.effect('reads Merges 3·2: the word muted, running in ink, waiting muted', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: busyMerges }),
        now: mergesNow
      })

      yield* play.expect(reading).toHaveAttribute('aria-label', 'Merges: 3 running, 2 waiting')
      yield* play.expect(reading).toHaveText('Merges 3·2')
      yield* play
        .expect(within(reading, Locator.text('3', { exact: true })))
        .toHaveAttribute('class', 'text-foreground')
      yield* play.expect(within(reading, Locator.className('text-destructive'))).toBeAbsent()
      // The muted line the button sits in, as the host load's.
      yield* play
        .expect(Locator.and(Locator.tag('p'), Locator.className('text-xs')))
        .toHaveAttribute('class', 'text-muted-foreground shrink-0 text-xs')
      yield* noneOf(play, reading)
      yield* play.expect(reading).toHaveText(noOldWords)
    })
  )

  it.effect('a failure turns the figures red; idle is the word alone; stale dims them', () =>
    Effect.gen(function* () {
      const failing = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: failingMerges }),
        now: failingNow
      })

      yield* failing
        .expect(reading)
        .toHaveAttribute('aria-label', 'Merges: 2 running, 0 waiting, 3 failed')
      yield* failing.expect(reading).toHaveText('Merges 2·0')
      yield* failing
        .expect(within(reading, Locator.className('text-destructive')))
        .toHaveText('2·0')
      yield* failing.expect(within(reading, Locator.className('text-foreground'))).toBeAbsent()

      const idle = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: idleMerges }),
        now: mergesNow
      })

      yield* idle.expect(reading).toHaveAttribute('aria-label', 'Merges: idle')
      yield* idle.expect(reading).toHaveText('Merges')

      const stale = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: busyMerges }),
        now: mergesNow + 2 * 60_000
      })

      yield* stale
        .expect(reading)
        .toHaveAttribute(
          'aria-label',
          'Merges: 3 running, 2 waiting, no fresh read for over a minute'
        )
      yield* stale.expect(within(reading, Locator.className('text-foreground'))).toBeAbsent()
    })
  )

  it.effect('a press opens it as a dialog, a second closes it; the mouse resting opens it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: busyMerges }),
        now: mergesNow
      })

      yield* play.expect(reading).toHaveAttribute('aria-haspopup', 'dialog')
      yield* play.click(reading)
      yield* play.expect(popup).toExist()
      yield* play.expect(reading).toHaveAttribute('aria-expanded', 'true')
      // Its links are reachable: the first group's pull request.
      yield* play.expect(Locator.attr('href', 'https://github.com/magoz/o-o/pull/850')).toExist()

      yield* play.click(reading)
      yield* play.expect(popup).toBeAbsent()

      yield* play.fire(reading, 'pointerenter', { pointerType: 'mouse' })
      yield* TestClock.adjust('100 millis')
      yield* play.expect(popup).toExist()
    })
  )

  it.effect('busy: the bar blocks, the groups, WAITING and MERGED · LAST HOUR', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: busyMerges }),
        now: mergesNow
      })

      yield* play.click(reading)

      // The host panel's header: the name, then its facts.
      yield* play.expect(popup).toHaveText(/^Mergeso-o · prata · 5 merged this hour/)
      yield* noneOf(play, popup)
      yield* play.expect(popup).toHaveText(noOldWords)
      yield* play
        .expect(region('Box'))
        .toHaveText(
          'Slots8 of 16 · a job eacho-o #850 5prata #50 2o-o main 1Runners3 of 3 · 1 waiting for a slotfull 2/2light 1/1'
        )
      yield* play.expect(within(popup, HtmlLocator.role('img', { name: 'Slots by run' }))).toExist()
      // One list: each item once, its figures under SLOTS · DONE · AGE.
      yield* play.expect(popup).toHaveText(/SlotsDoneAge/)
      yield* play
        .expect(HtmlLocator.role('list', { name: 'Running' }))
        .toHaveText(
          "#850 kit lows from #808: digest over the imported kit module51/64mo-o · merge · testing · then checks › land › deploy › smokequarantine-plan: donestatic: runningunit: runningdb: runninge2e ×2: running+3 skipped#50 Reminders PR 1: Web Push core and keys24/73mprata · pr · testingstatic: donerpc: donedb: doneunit: doneextension-e2e: runningplaywright: runningtest: not startedmain · no zone's wall date goes back across an offset change10/13mo-o · main · smoke-testing · dev-smoke · after #848 mergede2e-dev-smoke: running"
        )
      yield* play
        .expect(within(HtmlLocator.role('list', { name: 'Running' }), Locator.text('e2e ×2')))
        .toHaveAttribute('data-stage', 'running')
      yield* play
        .expect(region('Waiting'))
        .toHaveText(
          "Waiting2#813 pin on first use: any npm spec in package.json · next to merge, after #85013mquarantine-plan: not startedstatic: not startedunit: not startede2e: not startedtest: not started#852 a page load retry the app's late reload replaced is cut too · waiting for a slot4mfast-static: not startedfast-unit: not startedfast-db: not started"
        )
      yield* play
        .expect(region('Merged · last hour'))
        .toHaveText(
          /^Merged · last hour5#848 no zone's wall date goes back across an offset change · deployed1m#847 .* · deployed8m#849 .* · deployed18m2 more$/
        )
      // Links ink on hover, never underlined.
      const link = Locator.attr('href', 'https://github.com/magoz/o-o/pull/850')

      yield* play.expect(link).toHaveAttribute('class', /\bno-underline\b/)
      yield* play.expect(link).toHaveAttribute('class', /\bhover:text-foreground\b/)
    })
  )

  it.effect(
    'failing: what merges on top, a stuck gate run waiting, what failed with its cause',
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(MergesIndicator, {
          read: MergesRead.Shown({ merges: failingMerges }),
          now: failingNow
        })

        yield* play.click(reading)

        yield* play
          .expect(region('Box'))
          .toHaveText(/Slots0 of 16.*Runners1 of 3 · none waitingfull 1\/2light 0\/1/)
        yield* play
          .expect(HtmlLocator.role('list', { name: 'Running' }))
          .toHaveText(
            /^#849 .*07\/97mo-o · merge · deploying · 2 jobs still queued.*#847 .*6so-o · merge · starting its tests/
          )
        // Ended: the failures, newest first, each its state in red and a line of cause.
        yield* play
          .expect(region('Failed'))
          .toHaveText(
            /^Failed2#848 no zone.* · failed at gate: GitHub 4048sa flake: queue it again#850 kit lows.* · failed at prepare: merge conflict18sthe merge conflicts in docs\/review-findings\.md › merge the base.*$/
          )
        yield* play
          .expect(within(region('Failed'), Locator.text('failed at prepare: merge conflict')))
          .toHaveAttribute('class', 'text-destructive')
        // A gate run the box never picked up waits in WAITING, stuck in red, with what to do.
        yield* play
          .expect(region('Waiting'))
          .toHaveText(
            /^Waiting1#855 the composer keeps its draft across a reload · stuck12mnot picked up by box: cancel and queue again/
          )
        yield* play
          .expect(within(region('Waiting'), Locator.text('stuck', { exact: true })))
          .toHaveAttribute('class', 'text-destructive')
        // Its hint titled; read once: merge-queue's note in its history line says it already.
        const hint = Locator.text('not picked up by box: cancel and queue again', { exact: true })

        yield* play
          .expect(hint)
          .toHaveAttribute('title', 'not picked up by box: cancel and queue again')
        yield* play.expect(hint).toHaveAttribute('aria-hidden', 'true')
        // The popover reads top to bottom: merging, waiting, failed, merged.
        yield* play.expect(popup).toHaveText(/#849 .*#847 .*Waiting1.*Failed2.*Merged · last hour2/)
      })
  )

  it.effect("waiting stages show faint before any job; a requeue's history on hover", () =>
    Effect.gen(function* () {
      const busy = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: busyMerges }),
        now: mergesNow
      })

      yield* busy.click(reading)

      // A run waiting for a slot (#852: its file's 3 stages) and a merge with no run yet (#813: its
      // gate workflow's 5, merge-queue#21): faint, not started.
      const waitingStages = within(region('Waiting'), HtmlLocator.label('Stages'))

      yield* busy.expect(waitingStages).toHaveCount(2)
      yield* busy.expect(within(region('Waiting'), Locator.className('opacity-75'))).toHaveCount(2)
      yield* busy
        .expect(within(waitingStages, Locator.attr('data-stage', 'waiting')))
        .toHaveCount(8)

      const failing = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: failingMerges }),
        now: failingNow
      })

      yield* failing.click(reading)

      // Read by a screen reader all along; shown on the row's hover or focus.
      const note = Locator.text('queued (normal) again after failed at gate: GitHub 404 · 7m ago')

      yield* failing
        .expect(note)
        .toHaveAttribute('class', 'sr-only group-focus-within:not-sr-only group-hover:not-sr-only')
    })
  )

  it.effect('the box listener stopped: a red line in the header, wrapped; the figures red', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({
          merges: {
            ...busyMerges,
            listener: {
              state: 'stopped',
              at: mergesNow - 3 * 60_000,
              // Its last list, from before it stopped: no longer said.
              skipped: [{ repo: 'magoz/eat', why: 'scale set eat-gate: not found (404 Not Found)' }]
            }
          }
        }),
        now: mergesNow
      })

      yield* play
        .expect(reading)
        .toHaveAttribute('aria-label', 'Merges: 3 running, 2 waiting, box listener stopped')
      yield* play.expect(within(reading, Locator.className('text-destructive'))).toHaveText('3·2')

      yield* play.click(reading)

      const stopped = 'box listener stopped 3m ago: merges wait'

      yield* play
        .expect(Locator.text(stopped, { exact: true }))
        .toHaveAttribute('class', /\btext-destructive\b/)
      // Wrapped, never cut: its whole text read with no hover or focus.
      yield* play
        .expect(Locator.text(stopped, { exact: true }))
        .toHaveAttribute('class', /^(?!.*\btruncate\b).*\bwhitespace-normal\b/)
      // In the header: the title, its facts, the warning; the bars after.
      yield* play
        .expect(popup)
        .toHaveText(new RegExp(`^Mergeso-o · prata · 5 merged this hour${stopped}Slots`))
    })
  )

  it.effect(
    'a repository the running listener left out: a red line, wrapped; not the reading',
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(MergesIndicator, {
          read: MergesRead.Shown({
            merges: {
              ...busyMerges,
              listener: {
                state: 'running',
                at: mergesNow,
                skipped: [
                  { repo: 'magoz/eat', why: 'scale set eat-gate: not found (404 Not Found)' }
                ]
              }
            }
          }),
          now: mergesNow
        })

        yield* play.expect(reading).toHaveAttribute('aria-label', 'Merges: 3 running, 2 waiting')

        yield* play.click(reading)

        const skipped = 'box left eat out: scale set eat-gate: not found (404 Not Found)'

        yield* play
          .expect(Locator.text(skipped, { exact: true }))
          .toHaveAttribute(
            'class',
            /^(?!.*\btruncate\b).*\btext-destructive\b.*\bwhitespace-normal\b/
          )
        yield* play
          .expect(popup)
          .toHaveText(/^Mergeso-o · prata · 5 merged this hourbox left eat out: .*\)Slots/)
      })
  )

  it.effect(
    "RUNNERS: the listener's budgets, heavy's reserve said, tail in its tone; no minter note",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(MergesIndicator, {
          read: MergesRead.Shown({
            merges: {
              ...busyMerges,
              // Every slot the listener's (merge-queue#36): the minter's caps say nothing.
              minter: 'no-slots',
              history: { jobs: 32, meanWaitSeconds: 14, hostedMinutes: 81, apiCachePercent: 72 },
              polledAt: mergesNow - 5 * 60_000,
              full: { used: 0, cap: 1 },
              light: { used: 0, cap: 1 },
              budgets: {
                heavy: { used: 5, cap: 11 },
                reserve: 6,
                light: { used: 2, cap: 3 },
                tail: { used: 1, cap: 2 }
              }
            }
          }),
          now: mergesNow
        })

        yield* play.click(reading)

        yield* play
          .expect(region('Box'))
          .toHaveText(
            /Runners8 of 16 · 1 waiting for a slotheavy 5\/11 \(reserve 6\)light 2\/3tail 1\/2$/
          )

        yield* play
          .expect(region('Box'))
          .toHaveText(/Last 32 jobs · 14s avg wait · ~81 hosted min saved · 72% API cache hits/)

        // Each class in its own ink step on the bar, the tail's (tone 3) as the legend's swatch.
        const parts = play.root
          .all(within(region('Box'), HtmlLocator.role('img', { name: 'Runners by queue' })))
          .flatMap(bar => (Predicate.isTagged(bar, 'Element') ? bar.children : []))
          .flatMap(part =>
            Predicate.isTagged(part, 'Element')
              ? [[part.attrs['data-tone'], part.attrs.style ?? ''] as const]
              : []
          )

        assert.deepStrictEqual(
          parts.map(([tone]) => tone),
          ['1', '2', '3', 'empty']
        )
        assert.match(parts[2]?.[1] ?? '', /background:\s*var\(--chart-3\)/)

        // The legend's swatches, in its order: heavy, light, tail.
        const swatches = (node: TestNode): ReadonlyArray<string> =>
          Predicate.isTagged(node, 'Element')
            ? node.tag === 'i'
              ? [node.attrs.style ?? '']
              : node.children.flatMap(swatches)
            : []

        const legend = play.root.get(
          within(
            region('Box'),
            Locator.attr('title', 'heavy 5/11 (reserve 6) · light 2/3 · tail 1/2')
          )
        )

        assert.match(swatches(legend)[2] ?? '', /background:\s*var\(--chart-3\)/)
        yield* play.expect(popup).toHaveText(/^(?!.*box last polled).*$/)
      })
  )

  it.effect("a merge waiting for the base's other required checks: each check, wrapped", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({
          merges: {
            ...busyMerges,
            items: busyMerges.items.map((item): MergesItem =>
              item.key === 'magoz/o-o#850'
                ? {
                    ...item,
                    state: 'waiting-required',
                    requiredChecks: [{ name: 'districts-release', state: 'pending' }]
                  }
                : item
            )
          }
        }),
        now: mergesNow
      })

      yield* play.click(reading)

      const meta = Locator.text(
        'o-o · merge · waiting for districts-release (pending) · then land › deploy › smoke',
        { exact: true }
      )

      yield* play.expect(within(HtmlLocator.role('list', { name: 'Running' }), meta)).toExist()
      // Never cut: the checks' states read whole.
      yield* play
        .expect(meta)
        .toHaveAttribute('class', /^(?!.*\btruncate\b).*\bwhitespace-normal\b/)
    })
  )

  it.effect('opens on the keyboard focus, as on a press or the mouse resting', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: busyMerges }),
        now: mergesNow
      })

      // The focus moving in and coming back on Escape: `MergesIndicator.dom.test.ts`.
      yield* play.focus(reading)
      yield* play.expect(popup).toExist()
    })
  )

  it.effect('says when the box stopped polling', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({
          merges: {
            ...busyMerges,
            minter: 'stopped',
            polledAt: mergesNow - 3 * 60_000,
            unreadable: 1
          }
        }),
        now: mergesNow
      })

      yield* play.click(reading)
      yield* play.expect(Locator.text('box last polled 3m ago')).toExist()
      yield* play.expect(Locator.text('1 item unreadable, left out')).toExist()
    })
  )

  it.effect('while merge-queue does not answer: the word alone, muted, named so', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Unreachable(),
        now: mergesNow
      })

      yield* play.expect(reading).toHaveAttribute('aria-label', 'Merges: merge-queue unreachable')
      yield* play.expect(reading).toHaveText('Merges')
      yield* play.expect(within(reading, Locator.className('text-foreground'))).toBeAbsent()

      yield* play.click(reading)
      yield* play.expect(popup).toHaveText('Mergesmerge-queue unreachable')
    })
  )

  it.effect('says when nothing runs, waits or merged', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MergesIndicator, {
        read: MergesRead.Shown({ merges: idleMerges }),
        now: mergesNow
      })

      yield* play.click(reading)

      yield* play.expect(popup).toHaveText(/^Mergesidle/)
      yield* play
        .expect(Locator.text('Nothing running, waiting, failed or merged this hour'))
        .toExist()
      yield* play.expect(region('Waiting')).toBeAbsent()
    })
  )
})
