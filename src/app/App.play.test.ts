import { layer } from '@effect/vitest'
import { Effect, Layer, Queue } from 'effect'
import { Component, Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { AppNoDeps } from './App.ts'
import { FollowVltra } from './queries/FollowVltra.ts'
import { AppRoute } from './routes.ts'
import { changeOf, row, snapshotOf } from './testing/Fixtures.ts'
import { makeMemoryVltra } from './vltra/testing/MemoryVltra.ts'

const counts = Locator.attr('aria-label', 'Session counts')

const tab = (name: string) => HtmlLocator.role('link', { name })

// What the entry module provides (`main.ts`): the Router, at a URL, and the host.
const platform = Router.memory({ routes: AppRoute, url: '/?session=ses_a' }).pipe(
  Layer.provideMerge(TestHost.layer())
)

layer(platform, { buildPerTest: true })('App', it => {
  it.effect('follows the live vltra and moves between tabs in place', () =>
    Effect.gen(function* () {
      const memory = yield* makeMemoryVltra(
        snapshotOf([row('ses_a'), row('ses_b', { state: 'blocked', ownState: 'blocked' })])
      )

      const App = AppNoDeps.pipe(
        Component.provide(FollowVltra.layer.pipe(Layer.provide(memory.layer)))
      )

      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      const connection = yield* Queue.take(memory.connections)

      yield* Queue.offer(connection, changeOf({ initial: true }))
      yield* play.expect(counts).toHaveText('2 need you')

      yield* Queue.offer(connection, changeOf({ removed: ['ses_b'] }))
      yield* play.expect(counts).toHaveText('1 needs you')

      // A plain click on a tab is the browser Router's: it navigates to the link's URL in place.
      const router = yield* Router.Router

      yield* play.expect(tab('Stats')).toHaveAttribute('href', '/?view=stats&session=ses_a')
      yield* router.navigate('/?view=stats&session=ses_a')
      yield* play.expect(tab('Stats')).toHaveAttribute('aria-current', 'page')
      yield* play.expect(Locator.attr('data-placeholder', 'stats')).toExist()
      yield* play.expect(tab('Agents')).toHaveAttribute('href', '/?session=ses_a')
      // The page kept its one event stream.
      yield* play.expect(counts).toHaveText('1 needs you')

      // Back returns to Agents.
      yield* router.back
      yield* play.expect(tab('Agents')).toHaveAttribute('aria-current', 'page')
      yield* play.expect(Locator.attr('data-placeholder', 'agents')).toExist()
    })
  )
})
