import type { VltraState } from '#domain/Vltra'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'

const stateNames: Readonly<Record<VltraState, string>> = {
  blocked: 'Blocked',
  working: 'Working',
  finished: 'Finished',
  handled: 'Done'
}

const label = (state: VltraState, failed: boolean, waiting: boolean) => {
  if (failed && state === 'finished') return 'Finished · failed'

  if (waiting && state === 'working') return 'Working · waiting'

  return stateNames[state]
}

const markerClass = [
  'border-muted-foreground relative inline-block size-2.5 shrink-0 border',
  'data-[state=blocked]:border-attention data-[state=blocked]:bg-attention',
  'data-[state=working]:border-foreground data-[state=working]:bg-[linear-gradient(to_right,var(--foreground)_50%,transparent_50%)]',
  'data-[state=working]:data-[waiting=true]:border-muted-foreground data-[state=working]:data-[waiting=true]:bg-[linear-gradient(to_right,var(--muted-foreground)_50%,transparent_50%)]',
  'data-[state=finished]:border-foreground data-[state=finished]:bg-foreground data-[state=finished]:m-0.5 data-[state=finished]:size-1.5',
  'data-[state=finished]:data-[failed=true]:border-destructive data-[state=finished]:data-[failed=true]:bg-destructive'
].join(' ')

/**
 * The state marker: shape and fill, no icons. Filled green square: blocked; half-filled: working
 * (grey when its agent only waits); small filled: finished (red when the run failed); empty: done.
 */
export const StateMarker = <M>(
  h: Html.H<M>,
  options: {
    readonly state: VltraState
    readonly failed?: boolean
    readonly waiting?: boolean
    readonly className?: string
  }
) => {
  const failed = options.failed ?? false
  const waiting = options.waiting ?? false

  return h.span
    .attrs({
      role: 'img',
      'aria-label': label(options.state, failed, waiting),
      'data-state': options.state,
      'data-failed': String(failed),
      'data-waiting': String(waiting)
    })
    .class(cn(markerClass, options.className))
}
