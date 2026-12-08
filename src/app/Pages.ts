import { Component } from 'effect/ui'

/**
 * What loads in a chunk of its own, on its first use (`Component.lazy`, o-o's `Pages.ts`): the
 * shell (the dashboard: its tabs, the chat, the RPC client) and the dialogs it opens. Only their
 * parents draw them; a test preloads the ones it shows. Nothing may import their modules
 * statically, which would pull them back into the entry chunk. The tabs' pages join as they come.
 */

export const ShellPage = Component.lazy('Shell', () =>
  import('./shell/Shell.ts').then(module => module.Shell)
)

export const SnoozeDialogLazy = Component.lazy('SnoozeDialog', () =>
  import('./components/SnoozeDialog.ts').then(module => module.SnoozeDialog)
)

export const ShortcutsDialogLazy = Component.lazy('ShortcutsDialog', () =>
  import('./components/ShortcutsDialog.ts').then(module => module.ShortcutsDialog)
)

export const LauncherDialogLazy = Component.lazy('LauncherDialog', () =>
  import('./components/LauncherDialog.ts').then(module => module.LauncherDialog)
)

export const SettingsPageLazy = Component.lazy('SettingsPage', () =>
  import('./settings/SettingsPage.ts').then(module => module.SettingsPage)
)

export const StatsPageLazy = Component.lazy('StatsPage', () =>
  import('./stats/StatsPage.ts').then(module => module.StatsPage)
)
