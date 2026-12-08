import type { Html } from 'effect/ui/html'
import { twMerge } from 'tailwind-merge'

/**
 * Joins class tokens, skipping `false`, `null`, `undefined` and `''`, and drops each Tailwind
 * class a later one overrides: `cn('border-transparent', 'border-border')` is `'border-border'`
 * (o-o's `kit/ClassNames.ts`, the Next app's `cn`). `.class()` appends without merging, so pass
 * overrides through `cn`, never in a chained `.class()`.
 */
export const cn = (...tokens: ReadonlyArray<Html.ClassToken>): string => twMerge(...tokens)
