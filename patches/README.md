# Dependency patches

pnpm-managed patches (`pnpm-workspace.yaml#patchedDependencies`; `pnpm-lock.yaml` holds the hash).
Use `pnpm patch` / `pnpm patch-commit`, never edits under `node_modules`.

| Package  | Version | Patch                                                                                  |
| -------- | ------- | -------------------------------------------------------------------------------------- |
| `effect` | `4.2.1` | o-o's, as is: ui-kit `ToastProvider` (a scroll outside keeps a tapped stack; one toast |
|          |         | left collapses) and `VirtualList` (`followEnd` stays on through content that grows)    |

The `effect` patch is o-o's `patches/effect@4.2.1.patch` (its `patches/README.md` explains both
fixes; upstream effect#11641/#11642 and effect#11687/#11688). Vltra's toasts (`src/app/kit/Toast.ts`)
are o-o's, so they need it. Drop it when a release ships the fixes; a version bump fails loudly until
it is rebased or removed.
