import { PlusIcon, SettingsIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { vltraHref } from '@/domain/VltraHref'
import type { VltraScreen } from '@/domain/VltraHref'
import { Logo } from '@/components/brand/logo'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/** The tabs (header and phone tab bar): Agents, Projects, Stats, Settings. */
const tabs: ReadonlyArray<{
  readonly screen: VltraScreen
  readonly label: string
  readonly icon?: LucideIcon
}> = [
  { screen: 'agents', label: 'Agents' },
  { screen: 'projects', label: 'Projects' },
  { screen: 'stats', label: 'Stats' },
  { screen: 'settings', label: 'Settings', icon: SettingsIcon }
]

/** The Agents list: a few rows. */
const rows = ['a', 'b', 'c', 'd', 'e']

/** The docked sections' headers: Working, Done. */
const headers = ['working', 'done']

/** The Agents tab: the sidebar (filter row, list, docked headers) and a quiet right side. */
function AgentsSkeleton() {
  return (
    <div aria-label="Loading sessions" className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="flex flex-col lg:min-h-0 lg:w-[26rem] lg:shrink-0 lg:border-r">
        <div className="flex gap-2 px-3 pt-3 pb-2">
          <Skeleton className="h-7 flex-1" />
          <Skeleton className="h-7 w-32 max-lg:hidden" />
        </div>
        <ul className="border-t lg:flex-1">
          {rows.map(row => (
            <li key={row} className="flex flex-col gap-2 border-b py-2 pr-3 pl-3">
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
            </li>
          ))}
        </ul>
        {headers.map(header => (
          <div key={header} className="flex justify-between border-t px-3 py-2.5">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-6" />
          </div>
        ))}
      </div>
      <div className="flex flex-1 items-center justify-center max-lg:hidden">
        <Skeleton className="h-4 w-48" />
      </div>
    </div>
  )
}

/**
 * The dashboard's prerendered stand-in (the one page's static shell): the same desktop header and
 * phone tab bar with working tabs, and Agents' frame. The prerender cannot see `?view=`, so Projects
 * and the rest show it too, Agents marked, until the live tab replaces it.
 */
export function VltraDashboardSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col font-mono text-sm lg:h-dvh" aria-busy="true">
      <header className="sticky top-0 z-20 flex h-12 items-center gap-x-4 border-b px-4 max-lg:hidden">
        <h1 className="mr-6 flex items-center self-stretch">
          <Link href={vltraHref('agents', {})} className="flex items-center self-stretch">
            <Logo />
          </Link>
        </h1>
        <nav aria-label="Pages" className="-ml-4 flex self-stretch">
          {tabs.map(item => (
            <Link
              key={item.screen}
              href={vltraHref(item.screen, {})}
              aria-current={item.screen === 'agents' ? 'page' : undefined}
              className="text-muted-foreground aria-[current=page]:border-b-foreground aria-[current=page]:text-foreground flex items-center border-b-2 border-b-transparent px-3"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <Skeleton className="mr-auto h-3.5 w-64" />
        <Skeleton className="h-3 w-10" />
      </header>
      <main className="flex min-h-0 flex-1 flex-col max-lg:pb-[calc(3.5rem+env(safe-area-inset-bottom))]">
        <AgentsSkeleton />
      </main>
      <nav
        aria-label="Pages"
        className="bg-background fixed inset-x-0 bottom-0 z-20 flex border-t pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {tabs.map(item => (
          <Link
            key={item.screen}
            href={vltraHref(item.screen, {})}
            aria-current={item.screen === 'agents' ? 'page' : undefined}
            className={cn(
              'text-muted-foreground aria-[current=page]:border-t-foreground aria-[current=page]:text-foreground -mt-px flex h-14 items-center justify-center border-t-2 border-t-transparent text-[13px] aria-[current=page]:font-semibold',
              item.icon === undefined ? 'flex-1' : 'w-13'
            )}
          >
            {item.icon === undefined ? (
              item.label
            ) : (
              <>
                <item.icon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
                <span className="sr-only">{item.label}</span>
              </>
            )}
          </Link>
        ))}
        <span
          aria-hidden="true"
          className="text-attention flex h-14 w-15 items-center justify-center border-l"
        >
          <PlusIcon className="size-4.5" strokeWidth={1.6} />
        </span>
      </nav>
    </div>
  )
}
