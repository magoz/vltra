import { reconnectGrace } from '#domain/LinkStatus'
import { Duration, Effect, Schema, Stream } from 'effect'
import { Subscription, UiSchema } from 'effect/ui'
import { Html, HtmlSubscription } from 'effect/ui/html'

/** `LinkStatus` (`#domain/LinkStatus`) as props. */
export const LinkStatusSchema = Schema.Struct({
  label: Schema.String,
  detail: Schema.String,
  healthy: Schema.Boolean,
  failed: Schema.Boolean
})

export const HeaderConnectionMessage = UiSchema.TaggedEnum({
  ElapsedGrace: {},
  ChangedVisibility: { visible: Schema.Boolean }
})

/**
 * The desktop header's connection status: nothing while live (the normal case needs no word);
 * once the link has been down for `reconnectGrace` (3 s), `reconnecting…` muted, or `OpenCode
 * unreachable` in red. The wait starts over when the page shows again, so a woken machine gets the
 * same grace to reconnect as a fresh load. The parent keys it by `healthy`, so each outage starts
 * from nothing shown.
 */
export const HeaderConnection = Html.component({
  name: 'HeaderConnection',
  props: Schema.Struct({ link: LinkStatusSchema }),
  model: Schema.Struct({
    /** The outage has lasted the grace. */
    shown: Schema.Boolean,
    /** Bumped each time the wait starts over; keys the timer. */
    wait: Schema.Number
  }),
  message: HeaderConnectionMessage,
  restore: false
}).make({
  init: () => ({ shown: false, wait: 0 }),
  update: {
    ElapsedGrace: $ => $.evolve({ shown: true }),
    ChangedVisibility: ($, { visible }) =>
      visible ? $.evolve({ shown: false, wait: wait => wait + 1 }) : $.model
  },
  subscriptions: ({ model, props }) =>
    props.link.healthy
      ? []
      : [
          HtmlSubscription.onVisibility(visible =>
            HeaderConnectionMessage.ChangedVisibility({ visible })
          ),
          Subscription.make('grace', model.wait, () =>
            Stream.fromEffect(
              Effect.as(
                Effect.sleep(Duration.millis(reconnectGrace)),
                HeaderConnectionMessage.ElapsedGrace()
              )
            )
          )
        ],
  view: (h, model) => {
    const { link } = h.props
    const shown = model.shown && !link.healthy

    return h.p
      .attr('role', 'status')
      .attr('title', shown ? link.detail : undefined)
      .class('shrink-0 text-xs empty:hidden')
      .children(
        shown && [
          h.span
            .class(link.failed ? 'text-destructive' : 'text-muted-foreground')
            .children(link.label),
          h.span.class('sr-only').children(link.detail)
        ]
      )
  }
})
