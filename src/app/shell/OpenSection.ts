import { agentsSections } from '#domain/Board'
import type { AgentsSection } from '#domain/Board'

// Where this browser keeps the Agents dock's open section (`use-open-section.ts`'s key): the
// root reads it before the shell loads, the shell saves it and hears other tabs change it.

export const openSectionKey = 'vltra.agents.section'

/** The docked section a stored value names, if any. */
export const sectionOf = (value: string | undefined): AgentsSection | null =>
  agentsSections.find(section => section === value) ?? null
