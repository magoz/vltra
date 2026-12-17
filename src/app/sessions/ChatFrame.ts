import { KeymapSchema } from '#domain/Keymap'
import { Context, Data, Effect, Layer, Option, Ref, Schema } from 'effect'

export type ChatKey = 'i' | 'u' | 'd' | 'G' | 'terminal'

type ChatSurface = (key: ChatKey) => void

/** The shell's commands target the one mounted Rune pane, if any. */
export class OpenChat extends Context.Service<
  OpenChat,
  { readonly surface: Ref.Ref<Option.Option<ChatSurface>> }
>()('sessions/OpenChat') {
  static readonly layer = Layer.effect(
    OpenChat,
    Effect.map(Ref.make(Option.none<ChatSurface>()), surface => OpenChat.of({ surface }))
  )
}

export const inChat = <Args>(key: (args: Args) => ChatKey) =>
  Effect.map(
    OpenChat,
    chat => (args: Args) =>
      Effect.gen(function* () {
        const surface = yield* Ref.get(chat.surface)

        if (Option.isSome(surface)) surface.value(key(args))
      })
  )

/** What the chat's keys are weighed against (`ChatKeys.ts`' `ChatKeyContext`). */
export const ChatKeysSchema = Schema.Struct({
  keymap: KeymapSchema,
  installed: Schema.Boolean,
  mac: Schema.Boolean,
  leaderAt: Schema.NullOr(Schema.Number)
})

export type ChatEvent = Data.TaggedEnum<{
  RuneUnavailable: Record<never, never>
  UnsupportedBrowser: Record<never, never>
  RequestedNewSession: Record<never, never>
  Loaded: Record<never, never>
  SignedOut: Record<never, never>
  PairingRequired: Record<never, never>
  /** OpenCode moved the chat to a session Vltra lists: Vltra opens it too. */
  Followed: { readonly sessionID: string }
}>

export const ChatEvent = Data.taggedEnum<ChatEvent>()
