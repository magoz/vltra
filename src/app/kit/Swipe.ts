import { Effect, Queue, Schema, Stream } from 'effect'
import { Mount } from 'effect/ui'

// The Next app's `use-swipe.ts` as a mount: a finger swipes a row or card left or right past
// `swipeDistance` to act (Done, the snooze picker); the row follows the finger and snaps back.

/** How far (px) a row must travel left or right to count as a swipe. */
export const swipeDistance = 80

/** Movement (px) before a touch is read as horizontal (swipe) or vertical (scroll). */
const slop = 8

export const SwipeSide = Schema.Literals(['left', 'right'])

export type SwipeSide = typeof SwipeSide.Type

/** The finger's travel `dx` held to the sides that have an action (`left`: negative). */
export const swipeTravel = (
  dx: number,
  sides: { readonly left: boolean; readonly right: boolean }
) => Math.min(sides.right ? Infinity : 0, Math.max(sides.left ? -Infinity : 0, dx))

/** Where a released swipe of `offset` px lands: an action's side, or nothing. */
export const swipeOutcome = (offset: number): SwipeSide | undefined =>
  offset <= -swipeDistance ? 'left' : offset >= swipeDistance ? 'right' : undefined

/** A finished swipe: the row's `data-swipe-row` and the way it went. */
export const Swiped = Schema.Struct({ row: Schema.String, side: SwipeSide })

export type Swiped = typeof Swiped.Type

/** A swipeable row's attributes: its id and the sides that act. */
export const swipeRowAttrs = (
  row: string,
  sides: { readonly left: boolean; readonly right: boolean }
) => ({
  'data-swipe-row': row,
  'data-swipe-left': String(sides.left),
  'data-swipe-right': String(sides.right)
})

/**
 * Follows a finger (touch pointers only) on the rows under the element it is mounted on, each a
 * `data-swipe-row` (`swipeRowAttrs`): the row moves by `--swipe-x` and says which way in
 * `data-swipe` (`left`, `right`), set on the element, so a drag renders nothing; the labels under
 * it show by that attribute. A release past `swipeDistance` reports the row and its side; any
 * release snaps back. A side without its action does not move. The click that ends a swipe is
 * swallowed, so the row's link does not open. One mount serves a whole page (rows come and go
 * without mounts of their own). Pair each row with `touch-pan-y`, so vertical scrolling still
 * works.
 */
export const TrackSwipes = Mount.makeStream('TrackSwipes', { args: {} }, (node: HTMLElement) =>
  Stream.callback<Swiped>(queue => {
    let gesture:
      | {
          readonly id: number
          readonly row: HTMLElement
          readonly sides: { readonly left: boolean; readonly right: boolean }
          readonly x: number
          readonly y: number
          direction: 'undecided' | 'horizontal' | 'vertical'
        }
      | undefined

    let offset = 0
    let swiped = false

    const place = (row: HTMLElement, next: number) => {
      offset = next
      row.style.setProperty('--swipe-x', `${next}px`)

      if (next < 0) row.dataset['swipe'] = 'left'
      else if (next > 0) row.dataset['swipe'] = 'right'
      else delete row.dataset['swipe']
    }

    const reset = () => {
      if (gesture !== undefined) place(gesture.row, 0)

      gesture = undefined
    }

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || !(event.target instanceof Element)) return

      const row = event.target.closest<HTMLElement>('[data-swipe-row]')

      if (row === null || !node.contains(row)) return

      const sides = {
        left: row.dataset['swipeLeft'] === 'true',
        right: row.dataset['swipeRight'] === 'true'
      }

      if (!sides.left && !sides.right) return

      swiped = false
      gesture = {
        id: event.pointerId,
        row,
        sides,
        x: event.clientX,
        y: event.clientY,
        direction: 'undecided'
      }
    }

    const onMove = (event: PointerEvent) => {
      if (gesture === undefined || gesture.id !== event.pointerId) return

      const dx = event.clientX - gesture.x
      const dy = event.clientY - gesture.y

      if (gesture.direction === 'undecided') {
        if (Math.abs(dx) < slop && Math.abs(dy) < slop) return

        gesture.direction = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical'
      }

      if (gesture.direction === 'vertical') return

      swiped = true
      place(gesture.row, swipeTravel(dx, gesture.sides))
    }

    const onUp = (event: PointerEvent) => {
      if (gesture === undefined || gesture.id !== event.pointerId) return

      const row = gesture.row.dataset['swipeRow']
      const landed = gesture.direction === 'horizontal' ? swipeOutcome(offset) : undefined

      reset()

      if (landed !== undefined && row !== undefined) {
        Queue.offerUnsafe(queue, { row, side: landed })
      }
    }

    const onClick = (event: MouseEvent) => {
      if (!swiped) return

      swiped = false
      event.preventDefault()
      event.stopPropagation()
    }

    return Effect.acquireRelease(
      Effect.sync(() => {
        node.addEventListener('pointerdown', onDown)
        node.addEventListener('pointermove', onMove)
        node.addEventListener('pointerup', onUp)
        node.addEventListener('pointercancel', reset)
        node.addEventListener('click', onClick, { capture: true })
      }),
      () =>
        Effect.sync(() => {
          node.removeEventListener('pointerdown', onDown)
          node.removeEventListener('pointermove', onMove)
          node.removeEventListener('pointerup', onUp)
          node.removeEventListener('pointercancel', reset)
          node.removeEventListener('click', onClick, { capture: true })
        })
    )
  })
)

/** The swiped row (where `TrackSwipe` mounts): its labels and content read its `data-swipe`. */
export const swipeGroupClass = 'group/swipe'

/** A swiped row's content: it moves by `--swipe-x`, and eases back unless a finger holds it. */
export const swipeContentClass =
  'translate-x-(--swipe-x,0px) transition-transform group-data-[swipe]/swipe:transition-none'
