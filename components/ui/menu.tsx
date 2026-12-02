'use client'

import { Menu as MenuPrimitive } from '@base-ui/react/menu'

import { cn } from '@/lib/utils'

// Vltra's dropdown menu (Base UI), in the paper-and-ink look: popover ground, hairline border, no
// shadow, 4px corners. A project page's `⋯` uses it on the desktop (the phone gets a sheet).

const Menu = MenuPrimitive.Root

const MenuTrigger = MenuPrimitive.Trigger

function MenuContent({
  className,
  align = 'end',
  sideOffset = 4,
  ...props
}: MenuPrimitive.Popup.Props & Pick<MenuPrimitive.Positioner.Props, 'align' | 'sideOffset'>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner align={align} sideOffset={sideOffset} className="isolate z-50">
        <MenuPrimitive.Popup
          data-slot="menu-content"
          className={cn(
            'bg-popover text-popover-foreground data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 min-w-48 origin-(--transform-origin) rounded-md border py-1 font-mono text-xs duration-100 outline-none',
            className
          )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function MenuItem({ className, ...props }: MenuPrimitive.Item.Props) {
  return (
    <MenuPrimitive.Item
      data-slot="menu-item"
      className={cn(
        'data-highlighted:bg-accent flex min-h-8 w-full cursor-default items-center gap-2 px-3 text-left outline-none select-none data-disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
}

export { Menu, MenuContent, MenuItem, MenuTrigger }
