import { describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { AppNoDeps } from './App.ts'
import { AppRoute } from './routes.ts'

const routeAt = (url: string) => Option.getOrThrow(AppRoute.parse(url))

describe('App', () => {
  it.effect('says when a page does not exist', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, {
        route: routeAt('/nope'),
        openSection: null,
        build: null,
        mac: false,
        hostRange: '10m',
        timeZone: 'UTC',
        phone: false
      })

      s.expect(HtmlLocator.role('heading', { name: 'This page could not be found.' }))
        .toExist()
        .expect(HtmlLocator.role('link', { name: 'Back to Vltra' }))
        .toHaveAttribute('href', '/')
    })
  )
})
