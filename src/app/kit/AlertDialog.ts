import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { AlertDialog as AlertDialogBase } from 'effect/ui/kit'
import { cn } from './ClassNames.ts'

// Vltra's confirmation (the Next app's `components/ui/alert-dialog.tsx`) over ui-kit's
// `AlertDialog`: centred, popover ground, a faint ring, 4px corners, 24px padding and gaps, over a
// dark blurred scrim; mono type. A press outside asks nothing; Escape, Cancel and Android's back
// ask to close.

const backdropClass = [
  'fixed inset-0 isolate z-50 bg-black/80 duration-100 supports-backdrop-filter:backdrop-blur-xs',
  'transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0'
].join(' ')

const popupClass = [
  'bg-popover text-popover-foreground ring-foreground/5 fixed top-1/2 left-1/2 z-50 grid',
  'max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xs -translate-x-1/2 -translate-y-1/2 gap-6',
  'overflow-y-auto overscroll-contain rounded-lg p-6 font-mono ring-1 outline-none sm:max-w-md',
  'transition-[opacity,scale] duration-100 data-starting-style:scale-95',
  'data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0'
].join(' ')

/** The header around a title and description (`AlertDialogHeader`): left-aligned from `sm`. */
export const alertHeaderClass =
  'grid grid-rows-[auto_1fr] place-items-center gap-1.5 text-center sm:place-items-start sm:text-left'

export const alertTitleClass = 'text-lg font-medium'

export const alertDescriptionClass = 'text-muted-foreground text-sm text-balance md:text-pretty'

/** The answers' row (`AlertDialogFooter`): stacked on phones, right-aligned from `sm`. */
export const alertFooterClass = 'flex flex-col-reverse gap-2 sm:flex-row sm:justify-end'

type Parts = Parameters<Parameters<typeof AlertDialogBase>[1]['view']>[0]

/**
 * An open confirmation: `view` draws the popup's content from ui-kit's parts (its `title`,
 * `description` and `close` answer the dialog's own). `open` is the caller's; Escape, Cancel and
 * Android's back send `onRequestedClose`. `className` merges over the popup's classes.
 */
export const AlertDialog = <M>(
  h: Html.H<M>,
  options: {
    readonly key?: string
    readonly open: boolean
    readonly className?: string
    readonly onRequestedClose: M
    readonly view: (parts: Parts) => View.Children<M, never>
  }
) =>
  AlertDialogBase(h, {
    key: options.key,
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => options.onRequestedClose,
      Settled: () => undefined
    },
    view: parts =>
      h.div
        .class('contents')
        .children(
          parts
            .portal(h.div)
            ?.children(
              parts.backdrop(h.div)?.class(backdropClass),
              parts
                .popup(h.div)
                .class(cn(popupClass, options.className))
                .children(options.view(parts))
            )
        )
  })
