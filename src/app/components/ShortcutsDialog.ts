import { keyHints } from '#domain/KeyHints'
import type { KeyHint } from '#domain/KeyHints'
import { KeymapSchema, leaderLabel } from '#domain/Keymap'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Dialog } from 'effect/ui/kit'

const ScreenSchema = Schema.Literals(['agents', 'projects', 'stats', 'settings'])

export const ShortcutsDialogEvents = UiSchema.TaggedEnum({ RequestedClose: {} })

const ShortcutsDialogMessage = UiSchema.TaggedEnum({ RequestedCloseDialog: {} })

// The Next app's dialog (`components/ui/dialog.tsx`) as `shortcuts-dialog.tsx` places it.
const popupClass = [
  'bg-popover text-popover-foreground fixed z-50 flex flex-col border font-mono text-sm',
  'duration-100 outline-none top-[12vh] left-1/2 w-[22rem] -translate-x-1/2 gap-3 p-4',
  'transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0'
].join(' ')

const backdropClass = [
  'fixed inset-0 isolate z-50 bg-black/40 duration-100 transition-opacity',
  'data-starting-style:opacity-0 data-ending-style:opacity-0'
].join(' ')

const tabNames = {
  agents: 'Agents',
  projects: 'Projects',
  stats: 'Stats',
  settings: 'Settings'
} as const

const hintList = <M>(h: Html.H<M>, label: string, hints: ReadonlyArray<KeyHint>) =>
  h.dl
    .attr('aria-label', label)
    .class('grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-xs')
    .children(
      hints.map(hint =>
        h.div
          .key(`${hint.keys} ${hint.label}`)
          .class('contents')
          .children(
            h.dt.children(h.kbd.class('font-mono').children(hint.keys)),
            h.dd.class('text-muted-foreground').children(hint.label)
          )
      )
    )

/**
 * The tab's keys (desktop), opened with `?` or `⌘/` (the Next app's `ShortcutsDialog`): the keys
 * on their own, or after the leader while typing (and, in the installed app, with `⌘` / `⌃`),
 * then the others. Each the user's (`keymap`).
 */
export const ShortcutsDialog = Html.component({
  name: 'ShortcutsDialog',
  props: Schema.Struct({
    screen: ScreenSchema,
    keymap: KeymapSchema,
    /** The installed app's window: its chords are listed too. */
    installed: Schema.Boolean,
    mac: Schema.Boolean
  }),
  model: Schema.Null,
  message: ShortcutsDialogMessage,
  events: ShortcutsDialogEvents,
  restore: false
}).make({
  init: () => null,
  update: {
    RequestedCloseDialog: $ => $.emit(ShortcutsDialogEvents.RequestedClose())
  },
  view: h => {
    const { screen, keymap, installed, mac } = h.props
    const hints = keyHints(screen, keymap)

    return Dialog(h, {
      props: { open: true },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => ShortcutsDialogMessage.RequestedCloseDialog(),
        Settled: () => undefined
      },
      view: dialog =>
        h.div.class('contents').children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div)?.class(backdropClass),
            dialog
              .popup(h.div)
              .class(popupClass)
              .children(
                dialog
                  .title(h.h2)
                  .class('text-sm font-semibold')
                  .children(`Keys · ${tabNames[screen]}`),
                h.p
                  .class('text-muted-foreground text-xs')
                  .children(
                    'While typing, ',
                    h.kbd.class('text-foreground font-mono').children(leaderLabel(keymap)),
                    ' first',
                    installed && [
                      ', or hold ',
                      h.kbd.class('text-foreground font-mono').children(mac ? '⌘ or ⌃' : 'Ctrl'),
                      ' with the key (the app)'
                    ]
                  ),
                hintList(h, 'Keys', hints.keys),
                h.h3.class('text-muted-foreground border-t pt-3 text-xs').children('Also'),
                hintList(h, 'Also', hints.also)
              )
          )
        )
    })
  }
})
