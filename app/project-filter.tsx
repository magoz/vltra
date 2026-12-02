'use client'

import { FunnelIcon } from 'lucide-react'
import { useImperativeHandle, useMemo, useState } from 'react'
import type { Ref } from 'react'
import { useVltra } from '@/app/vltra-context'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxSearch,
  ComboboxTrigger,
  ComboboxValue
} from '@/components/ui/combobox'
import { projectName, sessionProjects } from '@/lib/data/vltra/board'
import { cn } from '@/lib/utils'

/** What the page's `/` key reaches: opening the picker with its search field focused. */
export type ProjectFilterHandle = { readonly open: () => void }

/** A picker row: a project, or `null` for every project (no `?project=`). */
type ProjectOption = { readonly id: string | null; readonly name: string }

const allProjects: ProjectOption = { id: null, name: 'All projects' }

/**
 * The Agents and Stats tabs' project filter (`?project=`): a searchable select (`/` opens it,
 * type to narrow the projects). `labelled` (Stats): `Project` before it and, while filtered, a
 * chip with ×. `bare` (Agents' sidebar): a funnel inside the select, which takes the width, so it
 * reads as a filter and not as a noun its neighbours could borrow. `compact` (the phone's Agents
 * header): the same funnel and name in a 40px box only as wide as its name.
 */
export function ProjectFilter({
  filterRef,
  variant = 'labelled',
  className
}: {
  readonly filterRef: Ref<ProjectFilterHandle>
  readonly variant?: 'labelled' | 'bare' | 'compact'
  readonly className?: string
}) {
  const { view, nav } = useVltra()
  const [open, setOpen] = useState(false)

  useImperativeHandle(filterRef, () => ({ open: () => setOpen(true) }), [])

  const options = useMemo((): ReadonlyArray<ProjectOption> => {
    const projects = sessionProjects(view).map(project => ({ id: project.id, name: project.name }))

    return nav.project === undefined || projects.some(project => project.id === nav.project)
      ? projects
      : [...projects, { id: nav.project, name: projectName(view, nav.project) }]
  }, [view, nav.project])

  const items = useMemo(() => [allProjects, ...options], [options])
  const current = options.find(project => project.id === nav.project)
  const bare = variant !== 'labelled'

  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2', className)}>
      <Combobox
        items={items}
        value={current ?? allProjects}
        onValueChange={option => nav.setProject(option?.id ?? undefined)}
        isItemEqualToValue={(item, value) => item.id === value.id}
        itemToStringLabel={option => option.name}
        open={open}
        onOpenChange={setOpen}
        autoHighlight
      >
        {bare ? (
          <ComboboxTrigger
            aria-label="Project filter"
            className={
              variant === 'compact'
                ? 'h-10 max-w-[60vw] rounded-md pr-2.5 pl-3 text-[13px] md:h-10 md:pl-3 md:text-[13px]'
                : 'w-full'
            }
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <FunnelIcon
                aria-hidden="true"
                className={cn(
                  'text-muted-foreground shrink-0',
                  variant === 'compact' ? 'size-[15px]' : 'size-3'
                )}
              />
              <span className="min-w-0 truncate">
                <ComboboxValue />
              </span>
            </span>
          </ComboboxTrigger>
        ) : (
          <div className="flex items-center gap-2">
            <ComboboxLabel>Project</ComboboxLabel>
            <ComboboxTrigger className="max-w-56">
              <ComboboxValue />
            </ComboboxTrigger>
          </div>
        )}
        <ComboboxContent aria-label="Projects">
          <ComboboxSearch placeholder="Search projects" aria-label="Search projects" />
          <ComboboxEmpty>No matching projects.</ComboboxEmpty>
          <ComboboxList>
            {(option: ProjectOption) => (
              <ComboboxItem key={option.id ?? ''} value={option}>
                {option.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {bare || current === undefined ? null : (
        <span className="border-foreground flex items-center gap-1 border py-0.5 pr-0.5 pl-2 text-xs">
          {current.name}
          <button
            type="button"
            aria-label={`Clear the ${current.name} filter`}
            onClick={() => nav.setProject(undefined)}
            className="hover:bg-accent focus-visible:ring-ring/50 flex size-5 items-center justify-center outline-none focus-visible:ring-[3px]"
          >
            ×
          </button>
        </span>
      )}
    </div>
  )
}
