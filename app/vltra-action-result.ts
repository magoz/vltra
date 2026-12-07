import { Data, Effect } from 'effect'
import { failureMessage } from '@/server/vltra-api/failure'
import type { VltraActionError } from '@/server/vltra-api/failure'

// Not a validation boundary. Construct the owner case, then project to a plain, tag-first object
// for the action wire.
export type VltraActionResult =
  | { readonly _tag: 'Error'; readonly message: string }
  | { readonly _tag: 'Success' }

const VltraActionResultCases = Data.taggedEnum<VltraActionResult>()

export const VltraActionResult = {
  Error: (fields: Parameters<typeof VltraActionResultCases.Error>[0]) => {
    const { _tag, ...payload } = VltraActionResultCases.Error(fields)

    return { _tag, ...payload }
  },
  Success: () => {
    const { _tag } = VltraActionResultCases.Success()

    return { _tag }
  }
}

/** The failure case of every action result. */
export type VltraActionFailure = Extract<VltraActionResult, { readonly _tag: 'Error' }>

/** An action result that carries a value on success (launch id, session id, suggestion). */
export type VltraActionValue<A> =
  | VltraActionFailure
  | { readonly _tag: 'Success'; readonly value: A }

interface VltraActionValueDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: VltraActionValue<this['A']>
}

const VltraActionValueCases = Data.taggedEnum<VltraActionValueDefinition>()

export const VltraActionValue = {
  Success: <A>(value: A): VltraActionValue<A> => {
    const { _tag } = VltraActionValueCases.Success({ value })

    return { _tag, value }
  }
}

/**
 * Shared tail of every Vltra server action: report unexpected failures, then map expected ones
 * to user-safe messages.
 */
export const toActionResult =
  (operation: string) =>
  <A, R>(
    effect: Effect.Effect<A, VltraActionError, R>
  ): Effect.Effect<A | VltraActionFailure, never, R> =>
    effect.pipe(
      Effect.withSpan(operation),
      Effect.tapError(error => Effect.logWarning(`${operation} failed`, error._tag, error.message)),
      Effect.catch(error =>
        Effect.succeed(VltraActionResult.Error({ message: failureMessage(error) }))
      )
    )
