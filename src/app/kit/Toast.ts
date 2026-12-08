import type { View } from 'effect/ui'
import { ToasterRelay, ToastProvider } from 'effect/ui/kit'
import type { ToastData, ToastProviderProps } from 'effect/ui/kit'
import type { Html } from 'effect/ui/html'
import { Schema } from 'effect'
import { Icon } from './Icon.ts'
import { ToastAction } from './ToastAction.ts'

/**
 * What a toast says about itself, as the Next app's sonner calls: `message` is a plain `toast()`
 * (no icon), `success` is `toast.success()` and `error` `toast.error()`, each with its icon, `message-undo` a plain one with an Undo
 * (`toast(title, { action })`, Done and Snooze). From o-o's `kit/Toast.ts`.
 */
export const ToastTypeSchema = Schema.Literals([
  'message',
  'success',
  'error',
  'message-undo',
  'message-reload'
])

export type ToastType = typeof ToastTypeSchema.Type

/**
 * A request to show a toast, for `$.send(ToastProvider, ...)` from any `update` below `Toasts`.
 * The `id` names it for a later update or close; one that shows already is replaced.
 */
export const addToast = (toast: ToastData & { readonly type: ToastType }) => ({
  _tag: 'RequestedAdd' as const,
  toast
})

/** A toast's icon and its action button's label, if any. */
const looks: Record<
  ToastType,
  { readonly icon: 'octagonX' | 'circleCheck' | undefined; readonly action: string | undefined }
> = {
  message: { icon: undefined, action: undefined },
  success: { icon: 'circleCheck', action: undefined },
  error: { icon: 'octagonX', action: undefined },
  'message-undo': { icon: undefined, action: 'Undo' },
  'message-reload': { icon: undefined, action: 'Reload' }
}

const isToastType = Schema.is(ToastTypeSchema)

// Sonner's top-right stack where the Next app puts it (`vltra-dashboard.tsx`): 60px from the top
// (under the desktop header), 16px from the right, 356px wide; on phones (under 600px) across the
// top, 12px from the edges and under the safe area. As tall as the front toast, which the toasts
// behind peek below. Sans type: sonner's own `font-family` beats the Next `Toaster`'s `font-mono`,
// so its toasts read in the system sans.
const viewportClass = [
  'fixed inset-auto top-[60px] right-4 z-[999999999] m-0 h-(--toast-frontmost-height) w-[356px]',
  'max-[600px]:top-[calc(env(safe-area-inset-top)+12px)] max-[600px]:right-3 max-[600px]:left-3',
  'max-[600px]:w-auto overflow-visible border-0 bg-transparent p-0 font-sans outline-none'
].join(' ')

/**
 * One toast as sonner draws it top-right (`[data-sonner-toast][data-styled]`, Vltra's `Toaster`
 * colours: popover ground, border, the theme's radius): 16px padding, 13px text, items centred 6px
 * apart. Collapsed, a toast behind the front one is the front one's height, 14px lower and 5%
 * smaller per place, its content hidden; expanded (pointer or focus on the stack) each sits 14px
 * below the one in front. It comes down from above and leaves upward, over 400ms; swiped up or
 * right it goes on from where it was let go. o-o's bottom-right toast, turned over.
 */
const toastClass = [
  'absolute top-0 right-0 flex w-full items-center gap-1.5 rounded-(--radius) border border-border',
  'bg-popover p-4 text-[13px] text-popover-foreground shadow-[0_4px_12px_rgba(0,0,0,0.1)]',
  'z-[calc(100_-_var(--toast-index,0))] origin-bottom wrap-anywhere outline-none',
  'transition-[translate,scale,opacity,height] duration-400',
  '[--toast-y:calc(var(--toast-index,0)*14px)] scale-[calc(1_-_var(--toast-index,0)*0.05)]',
  '[&:not([data-expanded]):has(>[data-behind])]:h-(--toast-frontmost-height)',
  'data-expanded:[--toast-y:calc(var(--toast-offset-y,0px)_+_var(--toast-index,0)*14px)]',
  'data-expanded:scale-100',
  '[--toast-swipe-x:var(--toast-swipe-movement-x,0px)]',
  '[--toast-swipe-y:var(--toast-swipe-movement-y,0px)]',
  'translate-x-(--toast-swipe-x) translate-y-[calc(var(--toast-y)_+_var(--toast-swipe-y))]',
  'data-swiping:select-none',
  '[&:not([data-expanded]):has(>[data-behind])>*]:opacity-0',
  '[&:not([data-expanded]):has(>[data-behind])>*]:pointer-events-none',
  '*:transition-opacity *:duration-400',
  'data-starting-style:-translate-y-full data-starting-style:opacity-0',
  'data-ending-style:-translate-y-full data-ending-style:opacity-0',
  'data-swipe-direction:data-ending-style:translate-y-[calc(var(--toast-y)_+_var(--toast-swipe-y))]',
  'data-[swipe-direction=right]:data-ending-style:[--toast-swipe-x:calc(var(--toast-swipe-movement-x,0px)_+_100%)]',
  'data-[swipe-direction=up]:data-ending-style:[--toast-swipe-y:calc(var(--toast-swipe-movement-y,0px)_-_100%)]',
  'data-swipe-direction:data-ending-style:duration-200 data-swipe-direction:data-ending-style:ease-[ease-out]',
  'data-limited:pointer-events-none data-limited:opacity-0',
  'data-expanded:after:absolute data-expanded:after:inset-x-0 data-expanded:after:top-full',
  "data-expanded:after:h-[15px] data-expanded:after:content-['']",
  'focus-visible:ring-[3px] focus-visible:ring-ring/50',
  'motion-reduce:transition-none'
].join(' ')

/** Sonner's for a top-right stack: up and right. */
const swipeDirections = ['up', 'right'] as const

/** Sonner 2's swipe feel (o-o's measurements, `kit/Toast.ts`). */
const swipeFeel = {
  swipeLock: 1,
  swipeDistance: 45,
  swipeVelocity: 0.11,
  swipeVelocityType: 'average',
  swipeResistance: { stiffness: 1.5, limit: 20 }
} as const satisfies Partial<ToastProviderProps>

/** Sonner's icon box: 16px, pulled 3px left and 4px from the text. */
const iconClass = '-ml-[3px] mr-1 flex size-4 shrink-0 items-center justify-start'

/** Sonner's description: 91% grey in the dark, `#3f3f3f` in the light. */
const descriptionClass = 'leading-[1.4] font-normal text-[#3f3f3f] dark:text-[hsl(0,0%,91%)]'

/**
 * The app's toasts: `effect/ui/kit`'s `ToastProvider` around `children`, which post to it with
 * `addToast`, its stack drawn as the Next app's sonner `Toaster`: top right under the header, 4 s a
 * toast unless it says otherwise (Done's 6 s), three at once, no close button. A swipe up or right
 * closes it, as does Escape on the focused one. A toast with Undo reports to `ToastActions`, which
 * the caller provides. Services below post through `Toaster` (the caller provides `Toaster.layer`),
 * which its `ToasterRelay` passes on.
 */
export const Toasts = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: { readonly children: C }
) =>
  ToastProvider(h, {
    props: { timeout: 4000, limit: 3, swipeDirections, ...swipeFeel },
    view: toastProvider =>
      h.div.class('contents').children(
        options.children,
        ToasterRelay(h, {}),
        toastProvider
          .viewport(h.div)
          .class(viewportClass)
          .children(
            toastProvider.toasts.map(toast => {
              const { type } = toast
              const look = isToastType(type) ? looks[type] : looks.message

              return toastProvider
                .root({ element: h.div, toast })
                .class(toastClass)
                .children(
                  look.icon !== undefined &&
                    h.span
                      .attr('data-slot', 'toast-icon')
                      .class(iconClass)
                      .children(Icon(h, look.icon, '-ml-px size-4')),
                  toastProvider
                    .content({ element: h.div, toast })
                    .class('flex min-w-0 flex-1 flex-col gap-0.5')
                    .children(
                      toast.title !== undefined &&
                        toastProvider
                          .title({ element: h.div, toast })
                          .class('leading-normal font-medium')
                          .children(toast.title),
                      toast.description !== undefined &&
                        toastProvider
                          .description({ element: h.div, toast })
                          .class(descriptionClass)
                          .children(toast.description)
                    ),
                  look.action !== undefined &&
                    ToastAction(h, { key: toast.id, props: { id: toast.id, label: look.action } })
                )
            })
          )
      )
  })
