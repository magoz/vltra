'use client'

import dynamic from 'next/dynamic'
import { AgentsTab } from '@/app/agents-tab'
import { useVltra } from '@/app/vltra-context'
import { ProjectsGrid } from '@/app/projects-grid'
import { SettingsPage } from '@/app/settings-page'
import { StatsPageSkeleton } from '@/app/stats-skeleton'

// Charts (Recharts) load with the Stats tab, not with the dashboard; its skeleton shows meanwhile.
const StatsPage = dynamic(() => import('@/app/stats-page').then(module => module.StatsPage), {
  ssr: false,
  loading: () => <StatsPageSkeleton />
})

/**
 * The tab in `?view=` (DESIGN.md "Clients" → Web): Agents (plain `/`), Projects, Stats or
 * Settings. Tabs switch in place on the one page, so each mounts fresh and none stays alive hidden.
 */
export function CurrentTab() {
  const { nav } = useVltra()

  switch (nav.screen) {
    case 'agents':
      return <AgentsTab />
    case 'projects':
      return <ProjectsGrid />
    case 'stats':
      return <StatsPage />
    case 'settings':
      return <SettingsPage />
  }
}
