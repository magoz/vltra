'use client'

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import type { ComponentProps } from 'react'

import { useCloseOnBack } from '@/components/ui/use-close-on-back'
import { cn } from '@/lib/utils'

// Vltra's bottom sheet (a Base UI dialog pinned to the foot of the screen), in the paper-and-ink
// look: popover ground, a hairline on top, no shadow, no rounded corners. The phone's usage
// details, snooze picker and chat menu use it; a tap on the scrim, Escape or Android's back
// closes it.

type SheetProps = Omit<DialogPrimitive.Root.Props, 'open' | 'onOpenChange'> & {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}

/** Controlled, so the system back (`useCloseOnBack`) can close it like the scrim does. */
function Sheet({ open, onOpenChange, ...props }: SheetProps) {
  useCloseOnBack(open, () => onOpenChange(false))

  return (
    <DialogPrimitive.Root data-slot="sheet" open={open} onOpenChange={onOpenChange} {...props} />
  )
}

function SheetContent({ className, ...props }: DialogPrimitive.Popup.Props) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="sheet-overlay"
        className="data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 fixed inset-0 isolate z-50 bg-black/30 duration-150 dark:bg-black/60"
      />
      <DialogPrimitive.Popup
        data-slot="sheet-content"
        className={cn(
          'bg-popover text-popover-foreground data-open:animate-in data-open:slide-in-from-bottom data-closed:animate-out data-closed:slide-out-to-bottom fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-y-auto overscroll-contain border-t pb-[env(safe-area-inset-bottom)] font-mono text-sm duration-150 outline-none motion-reduce:animate-none',
          className
        )}
        {...props}
      />
    </DialogPrimitive.Portal>
  )
}

/** The sheet's first row: its title, and anything beside it (`children` after the title). */
function SheetHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn(
        'border-hairline flex min-h-12 shrink-0 items-center justify-between gap-4 border-b px-4 py-3',
        className
      )}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="sheet-title"
      className={cn('shrink-0 text-[15px] font-semibold', className)}
      {...props}
    />
  )
}

function SheetDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-muted-foreground min-w-0 truncate text-xs', className)}
      {...props}
    />
  )
}

/** A tappable row of a sheet (a choice, a menu item): 52px, the label left, anything else right. */
const sheetRow =
  'border-hairline focus-visible:ring-ring/50 active:bg-accent/60 flex h-13 w-full shrink-0 items-center justify-between gap-4 border-b px-4 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-inset'

function SheetClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="sheet-close" {...props} />
}

export { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, sheetRow }
