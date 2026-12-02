'use client'

import { CheckIcon } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The ticked lists of a project page's confirmations (Clean up, the only-local branches): rows of
// native checkboxes drawn as 14px boxes, every one ticked at first, five shown then `N more`.

/** Rows a list shows before `N more`. */
export const checkFold = 5

/** The confirmations' main button: green for what loses nothing. */
export const filledButton =
  'bg-attention border-attention text-background focus-visible:ring-ring/50 flex items-center justify-center gap-2 rounded-md border font-semibold outline-none focus-visible:ring-[3px] disabled:opacity-50'

/** Red for what cannot be undone (deleting commits that exist nowhere else). */
export const destructiveButton =
  'bg-destructive border-destructive text-background focus-visible:ring-destructive/30 flex items-center justify-center gap-2 rounded-md border font-semibold outline-none focus-visible:ring-[3px] disabled:opacity-50'

export const outlineButton =
  'focus-visible:ring-ring/50 hover:bg-accent active:bg-accent/60 flex items-center justify-center rounded-md border font-medium outline-none focus-visible:ring-[3px] disabled:opacity-50'

/** One row: its key (what the checkbox stands for), name, age and a second line. */
export type CheckItem = {
  readonly key: string
  readonly name: string
  readonly age: string | undefined
  readonly detail: ReactNode
}

export const toggled = (set: ReadonlySet<string>, value: string): ReadonlySet<string> => {
  const next = new Set(set)

  if (!next.delete(value)) next.add(value)

  return next
}

/** A row's checkbox: a native checkbox (keyboard, screen readers) drawn as a 14px box. */
function CheckRow({
  item,
  ticked,
  inset,
  onToggle
}: {
  readonly item: CheckItem
  readonly ticked: boolean
  /** The sheet's 16px sides (the dialog has its own padding). */
  readonly inset: boolean
  readonly onToggle: () => void
}) {
  return (
    <li>
      <label
        className={cn(
          'border-hairline active:bg-accent/60 grid cursor-pointer grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 border-b py-2.5 text-xs leading-[1.2]',
          inset && 'px-4'
        )}
      >
        <input
          type="checkbox"
          checked={ticked}
          onChange={onToggle}
          aria-label={item.name}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className={cn(
            'peer-focus-visible:ring-ring/50 flex size-3.5 items-center justify-center rounded-[2px] border peer-focus-visible:ring-[3px]',
            ticked ? 'bg-foreground border-foreground' : 'border-foreground'
          )}
        >
          {ticked ? <CheckIcon className="text-background size-3" strokeWidth={3} /> : null}
        </span>
        <span className="truncate text-[13px] leading-[1.25] font-medium">{item.name}</span>
        <span className="text-muted-foreground text-right">{item.age}</span>
        <span className="col-start-2 col-end-4 truncate">{item.detail}</span>
      </label>
    </li>
  )
}

/**
 * A list of checkbox rows, five then `N more · all ticked` (unfolding the rest); `unticked` holds
 * the keys left out, so new rows come ticked.
 */
export function CheckList({
  label,
  heading,
  items,
  unticked,
  onToggle,
  phone
}: {
  readonly label: string
  /** A small heading over the rows, when the confirmation has more than one list. */
  readonly heading?: string | undefined
  readonly items: ReadonlyArray<CheckItem>
  readonly unticked: ReadonlySet<string>
  readonly onToggle: (key: string) => void
  readonly phone: boolean
}) {
  const [unfolded, setUnfolded] = useState(false)
  const shown = unfolded ? items : items.slice(0, checkFold)
  const more = items.slice(shown.length)
  const moreTicked = more.filter(item => !unticked.has(item.key)).length

  return (
    <>
      {heading === undefined ? null : (
        <p
          aria-hidden="true"
          className={cn(
            'border-hairline text-muted-foreground border-b pt-3 pb-1.5 text-[11px] tracking-wider uppercase',
            phone && 'px-4'
          )}
        >
          {heading}
        </p>
      )}
      <ul aria-label={label}>
        {shown.map(item => (
          <CheckRow
            key={item.key}
            item={item}
            ticked={!unticked.has(item.key)}
            inset={phone}
            onToggle={() => onToggle(item.key)}
          />
        ))}
        {more.length === 0 ? null : (
          <li>
            <button
              type="button"
              onClick={() => setUnfolded(true)}
              className={cn(
                'border-hairline text-muted-foreground grid w-full grid-cols-[18px_1fr] items-center gap-x-2.5 border-b py-2.5 text-left text-xs outline-none',
                phone && 'px-4'
              )}
            >
              <span aria-hidden="true" className="size-3.5 rounded-[2px] border" />
              {more.length} more ·{' '}
              {moreTicked === more.length ? 'all ticked' : `${moreTicked} ticked`}
            </button>
          </li>
        )}
      </ul>
    </>
  )
}
