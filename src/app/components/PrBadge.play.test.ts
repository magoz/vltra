import { PullRequest } from '#domain/Vltra'
import { layer } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { PrBadge } from './PrBadge.ts'

// A pull request's badge on a session: its links are never underlined, a hover inks muted text.

const Badge = Html.component({
  name: 'Badge',
  props: Schema.Struct({ pr: PullRequest }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({})
}).make({
  init: () => ({}),
  update: {},
  view: h => h.div.children(PrBadge(h, { pr: h.props.pr, link: true }))
})

const platform = Layer.mergeAll(TestGlobalEvents.layer, TestHtmlHost.layer()).pipe(
  Layer.provideMerge(TestHost.layer())
)

layer(platform, { buildPerTest: true })('PrBadge', it => {
  it.effect('links the PR and its issues without an underline; a hover inks them', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Badge, {
        pr: {
          state: 'open',
          number: 7,
          url: 'https://github.com/magoz/o-o/pull/7',
          issues: [{ number: 98, url: 'https://github.com/magoz/o-o/issues/98' }]
        }
      })

      const pr = HtmlLocator.role('link', { name: '#7 open' })
      const issue = HtmlLocator.role('link', { name: '#98' })

      for (const link of [pr, issue]) {
        yield* play.expect(link).toHaveAttribute('class', /\bno-underline\b/)
        yield* play.expect(link).toHaveAttribute('class', /\bhover:text-foreground\b/)
        yield* play.expect(link).toHaveAttribute('class', /^(?!.*\bhover:underline\b)/)
      }

      yield* play.expect(Locator.className('hover:underline')).toBeAbsent()
    })
  )
})
