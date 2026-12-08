import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { Drawer } from 'effect/ui/kit'
import { cn } from './ClassNames.ts'

// Vltra's bottom sheet (the Next app's `components/ui/sheet.tsx`) over ui-kit's `Drawer`: pinned
// to the foot of the screen in the paper-and-ink look, popover ground, a hairline on top, no
// shadow, no rounded corners, at most 85% of the screen tall. A tap on the scrim, Escape, a swipe
// down or Android's back (the kit's `CloseWatcher`) asks to close.

const backdropClass = [
  'fixed inset-0 isolate z-50 bg-black/30 transition-opacity duration-150 dark:bg-black/60',
  'data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none'
].join(' ')

const viewportClass = 'fixed inset-0 z-50 flex items-end'

const popupClass = [
  'bg-popover text-popover-foreground flex max-h-[85dvh] w-full flex-col overflow-y-auto',
  'overscroll-contain border-t pb-[env(safe-area-inset-bottom)] font-mono text-sm outline-none',
  'translate-y-(--drawer-swipe-movement-y,0px) transition-transform duration-150',
  'data-starting-style:translate-y-full data-ending-style:translate-y-full',
  'data-swiping:select-none motion-reduce:transition-none'
].join(' ')

/** The sheet's first row: its title, and anything beside it. */
export const sheetHeaderClass =
  'border-hairline flex min-h-12 shrink-0 items-center justify-between gap-4 border-b px-4 py-3'

export const sheetTitleClass = 'shrink-0 text-[15px] font-semibold'

export const sheetDescriptionClass = 'text-muted-foreground min-w-0 truncate text-xs'

/** A tappable row of a sheet (a choice, a menu item): 52px, the label left, anything else right. */
export const sheetRow =
  'border-hairline focus-visible:ring-ring/50 active:bg-accent/60 flex h-13 w-full shrink-0 items-center justify-between gap-4 border-b px-4 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-inset'

/**
 * A bottom sheet: its header (`title`, then `description` beside it, or `headerClassName` over
 * the row's classes), `children`, then, with `cancel`, a muted Cancel row that closes it. `open`
 * is the caller's; every way of closing sends `onRequestedClose`. `label` names the dialog when
 * the title alone would not (`Usage left`).
 */
export const Sheet = <M, C extends View.Children<M, never>>(
  h: Html.H<M>,
  options: {
    readonly key?: string
    readonly open: boolean
    readonly title: string
    readonly description?: View.Children<M, never> | string
    readonly label?: string
    readonly headerClassName?: string
    readonly cancel?: boolean
    readonly onRequestedClose: M
    readonly children: C
  }
) =>
  Drawer(h, {
    key: options.key,
    props: { open: options.open, swipeDirection: 'down' },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => options.onRequestedClose,
      Settled: () => undefined,
      Snapped: () => undefined
    },
    view: drawer =>
      h.span.class('contents').children(
        drawer.portal(h.div)?.children(
          drawer.backdrop(h.div)?.class(backdropClass),
          drawer
            .viewport(h.div)
            .class(viewportClass)
            .children(
              drawer
                .popup(h.div)
                .attrs({ 'data-slot': 'sheet-content', 'aria-label': options.label })
                .class(popupClass)
                .children(
                  h.div
                    .class(cn(sheetHeaderClass, options.headerClassName))
                    .children(
                      drawer.title(h.h2).class(sheetTitleClass).children(options.title),
                      options.description !== undefined &&
                        drawer
                          .description(h.p)
                          .class(sheetDescriptionClass)
                          .children(options.description)
                    ),
                  drawer.content(h.div).class('contents').children(options.children),
                  options.cancel === true &&
                    drawer
                      .close(h.button)
                      .class(cn(sheetRow, 'text-muted-foreground justify-center border-b-0'))
                      .children('Cancel')
                )
            )
        )
      )
  })
