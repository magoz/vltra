import { assert, describe, it } from '@effect/vitest'
import { Effect, Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { BrowserHost, Html } from 'effect/ui/html'
import { Tooltip } from 'effect/ui/kit'
import { container, popovers, until } from '../testing/TestDocument.ts'

// The header's tooltips (usage pools, host load) over the chat's OpenCode iframe: a pointer that
// moves from the tooltip into the iframe sends no more moves to Vltra's document, so the kit must
// take that `pointerout` (its `relatedTarget` the iframe) as leaving (patches/README.md).

const TipMessage = UiSchema.TaggedEnum({ RequestedOpenTip: {}, RequestedCloseTip: {} })

const Tip = Html.component({
  name: 'Tip',
  model: Schema.Struct({ open: Schema.Boolean }),
  message: TipMessage
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenTip: $ => $.evolve({ open: true }),
    RequestedCloseTip: $ => $.evolve({ open: false })
  },
  view: (h, model) =>
    Tooltip(h, {
      props: { open: model.open, delay: 0 },
      onEmit: {
        RequestedOpen: () => TipMessage.RequestedOpenTip(),
        RequestedClose: () => TipMessage.RequestedCloseTip()
      },
      view: tooltip =>
        h.div.children(
          tooltip.trigger(h.button.attr('type', 'button')).children('CPU 41%'),
          tooltip.positioner(h.div).children(tooltip.popup(h.div).children('Who uses the host'))
        )
    })
})

const positioner = (root: Element) => root.querySelector('[role="presentation"]')

describe('a hoverable tooltip over an iframe', () => {
  it.live('closes when the pointer moves into the iframe', () =>
    Effect.gen(function* () {
      yield* popovers

      const root = yield* container
      const chat = document.body.appendChild(document.createElement('iframe'))

      yield* Effect.addFinalizer(() => Effect.sync(() => chat.remove()))
      yield* BrowserHost.mountEffect(Tip, {}, root)
      yield* until('mounted', () => root.querySelector('button') !== null)

      const trigger = root.querySelector('button')

      assert.isNotNull(trigger)
      trigger.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
      yield* until('open', () => positioner(root)?.hasAttribute('data-open') === true)

      // Off the trigger (towards the popup: the hover area keeps it open), then into the iframe.
      trigger.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
      trigger.dispatchEvent(
        new PointerEvent('pointerout', { pointerType: 'mouse', bubbles: true, relatedTarget: chat })
      )
      yield* until('closed', () => positioner(root)?.hasAttribute('data-closed') === true)
    }).pipe(Effect.scoped)
  )
})
