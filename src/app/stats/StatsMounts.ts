import { Effect, Queue, Schema, Stream } from 'effect'
import { Mount, UiSchema } from 'effect/ui'

// The Stats tab's two mounts: a chart's width and pointer (for its geometry and its tooltip), and
// a card that draws its chart once it nears the visible part of the page.

/** What a chart hears from the page: its width, the pointer over it, the pointer leaving. */
export const ChartPointerEvent = UiSchema.TaggedEnum({
  Resized: { width: Schema.Number },
  Moved: { x: Schema.Number, y: Schema.Number },
  Left: {}
})

export type ChartPointerEvent = typeof ChartPointerEvent.Type

/**
 * A chart's width (at once, then on every resize) and the pointer over it, in pixels from its
 * top left corner, until it leaves (a finger's tap moves it too, as Recharts' did).
 */
export const ChartPointer = Mount.makeStream('ChartPointer', { args: {} }, (node: HTMLElement) =>
  Stream.callback<ChartPointerEvent>(queue => {
    const resized = () =>
      Queue.offerUnsafe(queue, ChartPointerEvent.Resized({ width: node.clientWidth }))

    const moved = (event: PointerEvent) => {
      const box = node.getBoundingClientRect()

      Queue.offerUnsafe(
        queue,
        ChartPointerEvent.Moved({ x: event.clientX - box.left, y: event.clientY - box.top })
      )
    }

    const left = () => Queue.offerUnsafe(queue, ChartPointerEvent.Left())

    return Effect.acquireRelease(
      Effect.sync(() => {
        const observer =
          typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resized)

        observer?.observe(node)
        resized()
        node.addEventListener('pointermove', moved)
        node.addEventListener('pointerdown', moved)
        node.addEventListener('pointerleave', left)

        return observer
      }),
      observer =>
        Effect.sync(() => {
          observer?.disconnect()
          node.removeEventListener('pointermove', moved)
          node.removeEventListener('pointerdown', moved)
          node.removeEventListener('pointerleave', left)
        })
    )
  })
)

/** How far past the visible part of the page a card's chart is drawn ahead of the scroll. */
export const drawAhead = '600px'

/** The nearest ancestor that scrolls (the desktop's page column); none: the viewport. */
const scrollParent = (element: Element): Element | null => {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent)

    if (overflowY === 'auto' || overflowY === 'scroll') return parent
  }

  return null
}

/**
 * Answers once its element is within `drawAhead` of the visible part of the page (the column that
 * scrolls is the root, so the margin reaches past what it clips); without `IntersectionObserver`,
 * at once. Most charts are below the fold: drawing them all at once holds the main thread.
 */
export const NearViewport = Mount.make('NearViewport', {}, (node: Element) =>
  typeof IntersectionObserver === 'undefined'
    ? Effect.succeed(true)
    : Effect.callback<boolean>(resume => {
        const observer = new IntersectionObserver(
          entries => {
            if (entries.some(entry => entry.isIntersecting)) resume(Effect.succeed(true))
          },
          { root: scrollParent(node), rootMargin: `${drawAhead} 0px` }
        )

        observer.observe(node)

        return Effect.sync(() => observer.disconnect())
      })
)
