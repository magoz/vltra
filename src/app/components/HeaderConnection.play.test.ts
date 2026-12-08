import { linkStatus } from '#domain/LinkStatus'
import { layer } from '@effect/vitest'
import { Effect } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { connected } from '../testing/Fixtures.ts'
import { HeaderConnection } from './HeaderConnection.ts'

const status = HtmlLocator.role('status')

const reconnecting = linkStatus('reconnecting', connected)

const unreachable = linkStatus('live', {
  status: 'disconnected',
  since: 0,
  failures: 3,
  error: 'ECONNREFUSED'
})

layer(TestHost.layer(), { buildPerTest: true })('HeaderConnection', it => {
  it.effect('says nothing while live', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HeaderConnection, { link: linkStatus('live', connected) })

      yield* TestClock.adjust('10 seconds')
      yield* play.expect(status).toHaveText('')
    })
  )

  it.effect('says reconnecting… once an outage has lasted 3 s', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HeaderConnection, { link: reconnecting })

      yield* TestClock.adjust('2999 millis')
      yield* play.expect(status).toHaveText('')
      yield* TestClock.adjust('1 millis')
      yield* play
        .expect(Locator.text('reconnecting…'))
        .toHaveAttribute('class', 'text-muted-foreground')
      yield* play.expect(status).toHaveAttribute('title', 'Reconnecting to Vltra')
    })
  )

  it.effect('says OpenCode unreachable in red', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HeaderConnection, { link: unreachable })

      yield* TestClock.adjust('3 seconds')
      yield* play
        .expect(Locator.text('OpenCode unreachable'))
        .toHaveAttribute('class', 'text-destructive')
      yield* play
        .expect(status)
        .toHaveAttribute('title', 'Vltra cannot reach OpenCode (ECONNREFUSED); rows may be stale')
    })
  )

  it.effect(
    'on the phone, a slim line on top: muted while reconnecting, red when unreachable',
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(HeaderConnection, { link: reconnecting, line: true })

        yield* TestClock.adjust('2999 millis')
        yield* play.expect(status).toHaveText('')
        yield* TestClock.adjust('1 millis')
        yield* play
          .expect(Locator.inside(status, Locator.tag('p')))
          .toHaveAttribute('class', /text-muted-foreground/)
        yield* play.expect(status).toHaveText(/^reconnecting…/)

        const down = yield* HtmlPlay.make(HeaderConnection, { link: unreachable, line: true })

        yield* TestClock.adjust('3 seconds')
        yield* down
          .expect(Locator.inside(status, Locator.tag('p')))
          .toHaveAttribute('class', /text-destructive/)
      })
  )

  it.effect('starts the wait over when the page shows again', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HeaderConnection, { link: reconnecting })

      yield* TestClock.adjust('2 seconds')
      yield* TestHost.setVisible(false)
      yield* TestHost.setVisible(true)
      yield* play.expect(status).toHaveText('')
      yield* TestClock.adjust('2 seconds')
      yield* play.expect(status).toHaveText('')
      yield* TestClock.adjust('1 second')
      yield* play.expect(Locator.text('reconnecting…')).toExist()
    })
  )
})
