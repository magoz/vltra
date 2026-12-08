# Dependency patches

pnpm-managed patches (`pnpm-workspace.yaml#patchedDependencies`; `pnpm-lock.yaml` holds the hash).
Use `pnpm patch` / `pnpm patch-commit`, never edits under `node_modules`.

| Package  | Version | Patch                                                                                |
| -------- | ------- | ------------------------------------------------------------------------------------ |
| `effect` | `4.2.1` | o-o's: ui-kit `ToastProvider` (a scroll outside keeps a tapped stack; one toast left |
|          |         | collapses) and `VirtualList` (`followEnd` stays on through content that grows); and  |
|          |         | Vltra's: a hoverable tooltip closes when the pointer moves into an iframe            |

The `effect` patch is o-o's `patches/effect@4.2.1.patch` (its `patches/README.md` explains both
fixes; upstream effect#11641/#11642 and effect#11687/#11688). Vltra's toasts (`src/app/kit/Toast.ts`)
are o-o's, so they need it. Drop it when a release ships the fixes; a version bump fails loudly until
it is rebased or removed.

Vltra's own hunk (`internal/hoverArea`): a hoverable tooltip's mount learns the pointer left its
area from `pointermove`s on Vltra's document, or a `pointerout` whose `relatedTarget` is `null`
(out of the window). A pointer that moves into the chat's OpenCode iframe does neither: the iframe's
own document gets its moves, and `relatedTarget` is the iframe. So the header's usage and host
tooltips stayed open over an open chat. The hunk takes a `pointerout` into an `iframe`, `frame`,
`object` or `embed` outside the area as leaving; `src/app/kit/TooltipFrame.dom.test.ts` holds it.
Upstream: effect#11731 (issue) and effect#11732 (fix PR); drop this hunk when a release ships it.

Vltra's second hunk (`Toast`): `ToastProvider` pauses its timers on the window's `blur`. Focus that
moves into the chat's OpenCode iframe blurs Vltra's window although the user is still on the page,
so a toast (Done, Undo) stayed until focus came back to Vltra. The hunk ignores a `blur` while
`document.hasFocus()` is still true (focus in a frame of the page), and while paused checks it every
500 ms, since focus that returns straight into a frame sends the window no `focus` event.
`src/app/kit/ToastFrame.dom.test.ts` holds it. Upstream: effect#11740 (issue) and effect#11741 (fix
PR); drop this hunk when a release ships it.
