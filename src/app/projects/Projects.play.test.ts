import type { LauncherList } from '#domain/Vltra'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Option, Predicate, Queue, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { makeMemoryLaunches } from '../launches/testing/MemoryLaunches.ts'
import { makeMemoryPage } from '../page/testing/MemoryPage.ts'
import { LauncherDialogLazy, SettingsPageLazy, SnoozeDialogLazy } from '../Pages.ts'
import { makeMemoryPush } from '../push/testing/MemoryPush.ts'
import { AppRoute } from '../routes.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import { makeMemoryUserSettings } from '../settings/testing/MemoryUserSettings.ts'
import { currentUrl, harnessOf, shellPlatform } from '../shell/testing/ShellHarness.ts'
import { changeOf, now } from '../testing/Fixtures.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { makeMemoryProjects } from './testing/MemoryProjects.ts'
import {
  anvil,
  featOld,
  featX,
  idleA,
  idleB,
  leftoverBranches,
  projectsLauncher,
  projectsSnapshot,
  twoIdle,
  vltra,
  vltraDone,
  vltraPi
} from './testing/ProjectsFixtures.ts'

// The Projects tab (the Next app's `projects-tab.test.tsx` and `projects-phone.test.tsx`): the
// list, its keys and search, a project's page, its worktrees, Retire, Clean up, Retire all, the
// branches only on this machine, Done, the `⋯` menu and Delete; the phone's screens and sheets.

const mountProjects = (list: LauncherList = projectsLauncher(), phone = false) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now)
    yield* Effect.promise(() =>
      Promise.all([
        SnoozeDialogLazy.preload(),
        LauncherDialogLazy.preload(),
        SettingsPageLazy.preload()
      ])
    )

    const vltraMemory = yield* makeMemoryVltra(projectsSnapshot())

    yield* Ref.set(vltraMemory.launcherList, list)

    const sessions = yield* makeMemorySessions
    const launches = yield* makeMemoryLaunches
    const push = yield* makeMemoryPush
    const page = yield* makeMemoryPage
    const userSettings = yield* makeMemoryUserSettings(vltraMemory)
    const projects = yield* makeMemoryProjects
    const route = Option.getOrThrow(AppRoute.parse(yield* currentUrl))

    const play = yield* HtmlPlay.make(
      harnessOf(
        Layer.mergeAll(
          vltraMemory.layer,
          sessions.layer,
          launches.layer,
          push.layer,
          page.layer,
          userSettings.layer,
          projects.layer
        )
      ),
      { route, hostRange: '10m', phone }
    )

    const connection = yield* Queue.take(vltraMemory.connections)

    yield* Queue.offer(connection, changeOf({ initial: true }))
    yield* play.expect(phone ? listRow('prj_vltra') : article('vltra')).toExist()

    return { play, sessions, launches, projects, launcherList: vltraMemory.launcherList }
  })

type Mounted = Effect.Success<ReturnType<typeof mountProjects>>

const projectList = Locator.attr('aria-label', 'Project list')

const listRow = (project: string) => Locator.attr('data-project', project)

const anyRow = Locator.attr('data-project')

const listed = (play: Mounted['play']) => play.root.all(anyRow).map(node => Locator.textOf(node))

const selected = Locator.and(anyRow, Locator.attr('aria-current', 'true'))

const article = (name: string) => HtmlLocator.role('article', { name })

const button = (name: string | RegExp) => HtmlLocator.role('button', { name })

const inArticle = (name: string, locator: Locator.Locator) => Locator.inside(article(name), locator)

const chip = (name: RegExp) => inArticle('vltra', button(name))

const worktreeRow = (directory: string) => Locator.attr('data-worktree', directory)

const inWorktree = (directory: string, locator: Locator.Locator) =>
  Locator.inside(worktreeRow(directory), locator)

const alert = (name?: string | RegExp) =>
  HtmlLocator.role('alertdialog', name === undefined ? undefined : { name })

const inAlert = (locator: Locator.Locator) => Locator.inside(alert(), locator)

const checkbox = (name: string) => HtmlLocator.role('checkbox', { name })

const region = (name: string) => HtmlLocator.role('region', { name })

const toast = (text: string) => Locator.text(text, { exact: true })

const writes = (projects: Mounted['projects']) => Ref.get(projects.calls)

const openMaintenance = (play: Mounted['play']) =>
  Effect.gen(function* () {
    yield* play.expect(region('Maintenance')).toBeAbsent()
    yield* play.press(',')
    yield* play.click(button('Maintenance'))
    yield* play.expect(region('Maintenance')).toExist()
  })

/** Same branch names in the active and quiet repositories. */
const acrossProjects = (): LauncherList => {
  const list = projectsLauncher([featOld], leftoverBranches)

  return {
    ...list,
    entries: list.entries.map(entry =>
      entry.directory === anvil ? { ...entry, branches: leftoverBranches } : entry
    )
  }
}

layer(shellPlatform('/?view=projects'), { buildPerTest: true })('Projects', it => {
  it.effect('lists projects by activity with what is there, Other last, quiet ones folded', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()

      assert.deepStrictEqual(listed(play), [
        'vltra1m4 need you · 3 working · 1 PR · 2 to retire',
        'box5h1 done',
        'Other10m1 done'
      ])
      yield* play
        .expect(Locator.inside(projectList, Locator.text('4 need you', { exact: true })))
        .toHaveAttribute('class', /text-attention/)

      const fold = button(/1 quiet for 30 days/)

      yield* play.expect(fold).toHaveAttribute('aria-expanded', 'false')
      yield* play.click(fold)
      assert.strictEqual(listed(play).at(-1), 'anvilno sessions yet')
    })
  )

  it.effect('shows the first project without a selection; a click selects it in the URL', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()

      yield* play.expect(selected).toHaveAttribute('data-project', 'prj_vltra')
      yield* play
        .expect(listRow('prj_box'))
        .toHaveAttribute('href', '/?view=projects&project=prj_box')
      yield* play.click(listRow('prj_box'))
      assert.strictEqual(yield* currentUrl, '/?view=projects&project=prj_box')
      yield* play.expect(selected).toHaveAttribute('data-project', 'prj_box')
      yield* play.expect(article('box')).toExist()
    })
  )

  it.effect('finds a project by name, the quiet ones too; a quiet one shown opens the fold', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()

      const find = HtmlLocator.role('textbox', { name: 'Find a project' })

      yield* play.type(find, 'anv')
      assert.deepStrictEqual(listed(play), ['anvilno sessions yet'])
      yield* play.click(listRow(anvil))
      yield* play.focus(find)
      yield* play.press('Escape')
      // The search left, the quiet project chosen: the fold opens to show it.
      yield* play.expect(selected).toHaveAttribute('data-project', anvil)
      yield* play.expect(button(/1 quiet for 30 days/)).toHaveAttribute('aria-expanded', 'true')
    })
  )

  it.effect('j / k and the arrows select projects, Enter opens Agents filtered', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()

      yield* play.press('j')
      yield* play.expect(selected).toHaveAttribute('data-project', 'prj_box')
      yield* play.press('ArrowDown')
      yield* play.expect(selected).toHaveAttribute('data-project', 'other')
      // The end of the list while the quiet fold is shut.
      yield* play.press('j')
      yield* play.expect(selected).toHaveAttribute('data-project', 'other')
      yield* play.click(button(/quiet for 30 days/))
      yield* play.press('j')
      yield* play.expect(selected).toHaveAttribute('data-project', anvil)
      yield* play.press('k')
      yield* play.press('ArrowUp')
      yield* play.expect(selected).toHaveAttribute('data-project', 'prj_box')
      yield* play.press('Enter')
      assert.strictEqual(yield* currentUrl, '/?project=prj_box')
    })
  )

  it.effect('the arrows step from the search too; Escape there clears it', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()
      const find = HtmlLocator.role('textbox', { name: 'Find a project' })

      yield* play.focus(find)
      yield* play.press('ArrowDown')
      yield* play.expect(selected).toHaveAttribute('data-project', 'prj_box')
      yield* play.type(find, 'zz')
      yield* play.expect(Locator.text('No matching projects.')).toExist()
      yield* play.press('Escape')
      yield* play.expect(find).toHaveValue('')
    })
  )

  it.effect('a page has its name, path and counts, and New session in the repository', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mountProjects()

      yield* play
        .expect(inArticle('vltra', HtmlLocator.role('heading', { name: 'vltra' })))
        .toExist()
      yield* play
        .expect(inArticle('vltra', Locator.text('~/dev/repos/vltra · 3 worktrees · 2 done')))
        .toExist()
      yield* play.click(inArticle('vltra', button('New session')))
      assert.deepStrictEqual(yield* Ref.get(launches.created), [vltra])
      assert.strictEqual(yield* currentUrl, '/?session=ses_new_1')
    })
  )

  it.effect('New worktree… opens the launcher on the form, the repository chosen', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()

      yield* play.click(inArticle('vltra', button('New worktree…')))
      yield* play.expect(Locator.text('New worktree in vltra')).toExist()
    })
  )

  it.effect('Other has no start buttons; box says when nothing is going on', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()

      yield* play.click(listRow('other'))
      yield* play.expect(inArticle('Other', button('New session'))).toBeAbsent()
      yield* play
        .expect(inArticle('Other', Locator.text('sessions outside a repository · 1 done')))
        .toExist()
      yield* play.click(listRow('prj_box'))
      yield* play.expect(inArticle('box', Locator.text('Nothing going on'))).toExist()
      yield* play.expect(inArticle('box', region('Clean up'))).toBeAbsent()
    })
  )

  it.effect('Now lists what needs you, then what works; a click opens the chat beside it', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()
      const nowList = Locator.inside(article('vltra'), HtmlLocator.role('list', { name: 'Now' }))

      const ids = play.root
        .all(Locator.inside(nowList, Locator.attr('data-session')))
        .map(node => (Predicate.isTagged(node, 'Element') ? node.attrs['data-session'] : undefined))

      // Blocked, then finished, each newest first; then the working ones.
      assert.deepStrictEqual(ids.slice(0, 4), [
        'ses_wait_new',
        'ses_wait_old',
        'ses_done_new',
        'ses_done_old'
      ])
      assert.deepStrictEqual(ids.toSorted(), [
        'ses_busy',
        'ses_done_new',
        'ses_done_old',
        'ses_retry',
        'ses_run',
        'ses_wait_new',
        'ses_wait_old'
      ])
      yield* play
        .expect(Locator.inside(nowList, Locator.attr('data-session', 'ses_retry')))
        .toHaveText(/feat\/x · /)
      yield* play.click(Locator.inside(nowList, HtmlLocator.role('link', { name: 'Busy run' })))
      assert.strictEqual(yield* currentUrl, '/?view=projects&session=ses_busy')
      yield* play.expect(region('Session')).toExist()
      yield* play.expect(article('vltra')).toExist()
      yield* play.press('Escape')
      yield* play.expect(region('Session')).toBeAbsent()
    })
  )

  it.effect('e marks the open finished session done beside the page and keeps it open', () =>
    Effect.gen(function* () {
      const { play, sessions } = yield* mountProjects()

      yield* play.click(inArticle('vltra', HtmlLocator.role('link', { name: 'Done new' })))
      yield* play.press('e')
      assert.deepStrictEqual(
        (yield* Ref.get(sessions.writes)).filter(write => write.op !== 'markViewed'),
        [{ op: 'markHandled', sessionID: 'ses_done_new' }]
      )
      assert.strictEqual(yield* currentUrl, '/?view=projects&session=ses_done_new')
      yield* play.expect(toast('Done')).toExist()
    })
  )

  it.effect('filters worktrees by stage with counts, opening on In progress', () =>
    Effect.gen(function* () {
      const { play } = yield* mountProjects()

      yield* play.expect(chip(/^In progress/)).toHaveText('In progress1')
      yield* play.expect(chip(/^In progress/)).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(chip(/^In review/)).toHaveText('In review0')
      yield* play.expect(chip(/^Idle/)).toHaveText('Idle0')
      yield* play.expect(chip(/^Merged/)).toHaveText('Merged2')
      yield* play.expect(inWorktree(featX, Locator.text('1 working'))).toExist()
      yield* play
        .expect(inWorktree(featX, HtmlLocator.role('link', { name: '#7 open' })))
        .toHaveAttribute('href', 'https://github.com/o/vltra/pull/7')
      yield* play.expect(inWorktree(featX, HtmlLocator.role('link', { name: '#4' }))).toExist()
      // Busy: no Retire.
      yield* play.expect(inWorktree(featX, button('Retire'))).toBeAbsent()

      yield* play.click(chip(/^Merged/))
      yield* play.expect(worktreeRow(featX)).toBeAbsent()
      yield* play.expect(inWorktree(vltraDone, Locator.text('#5 merged'))).toExist()
      yield* play.expect(inWorktree(vltraPi, Locator.text('pi', { exact: true }))).toExist()
      yield* play
        .expect(inWorktree(vltraPi, Locator.text('#3 closed', { exact: true })))
        .toHaveAttribute('class', /text-destructive/)

      // The chip stays per project while the page lives.
      yield* play.press('j')
      yield* play.press('k')
      yield* play.expect(chip(/^Merged/)).toHaveAttribute('aria-pressed', 'true')
    })
  )

  it.effect('retires one worktree after a confirmation, saying what became of its branch', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects()

      yield* Ref.set(projects.retired, input =>
        input.directory === vltraDone
          ? {
              branch: { name: 'feat/done', outcome: 'deleted' },
              testDatabases: { outcome: 'removed', count: 1, volumes: 1 }
            }
          : {
              branch: {
                name: 'pi/thing',
                outcome: 'kept',
                reason: '3 commits only on this machine'
              }
            }
      )

      yield* play.click(chip(/^Merged/))
      yield* play.click(inWorktree(vltraDone, button('Retire')))
      yield* play.expect(alert('Retire feat/done?')).toExist()
      yield* play.expect(alert()).toHaveText(/Its Docker containers and named volumes are removed/)
      yield* play.click(inAlert(button('Retire')))
      assert.deepStrictEqual(yield* writes(projects), [
        { action: 'retire', input: { projectID: 'prj_vltra', directory: vltraDone } }
      ])
      yield* play.expect(alert()).toBeAbsent()
      yield* play
        .expect(toast('Retired feat/done and deleted its branch; test database and volume removed'))
        .toExist()

      // A Pi worktree: worktree-manage retires it.
      yield* play.click(inWorktree(vltraPi, button('Retire')))
      yield* play.expect(alert()).toHaveText(/Vltra retires the Pi worktree/)
      yield* play.click(inAlert(button('Retire')))
      yield* play
        .expect(toast('Retired pi/thing; branch kept: 3 commits only on this machine'))
        .toExist()
    })
  )

  it.effect('a refused retirement says why; Keep it closes the confirmation', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects()

      yield* Ref.set(projects.refusals, new Map([[vltraDone, 'Checkout dirty; kept']]))
      yield* play.click(chip(/^Merged/))
      yield* play.click(inWorktree(vltraDone, button('Retire')))
      yield* play.click(inAlert(button('Keep it')))
      yield* play.expect(alert()).toBeAbsent()
      assert.deepStrictEqual(yield* writes(projects), [])

      yield* play.click(inWorktree(vltraDone, button('Retire')))
      yield* play.click(inAlert(button('Retire')))
      yield* play.expect(toast('Could not retire feat/done: Checkout dirty; kept')).toExist()
    })
  )

  it.effect("Retire all offers an idle stage's worktrees in one go, ticked", () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects(projectsLauncher(twoIdle))

      // One retirable worktree in progress or merged has none.
      yield* play.expect(inArticle('vltra', button(/^Retire all/))).toBeAbsent()
      yield* play.click(chip(/^Idle/))
      yield* play.click(inArticle('vltra', button('Retire all 2…')))
      yield* play.expect(alert('Retire 2 idle worktrees')).toExist()
      yield* play.expect(inAlert(checkbox('mock/a'))).toHaveAttribute('aria-label', 'mock/a')
      yield* play.expect(inAlert(Locator.text('no PR · pi'))).toExist()
      yield* play.click(inAlert(button('Retire 2')))
      assert.deepStrictEqual(yield* writes(projects), [
        { action: 'retire', input: { projectID: 'prj_vltra', directory: idleA, keepBranch: true } },
        { action: 'retire', input: { projectID: 'prj_vltra', directory: idleB, keepBranch: true } },
        {
          action: 'deleteBranches',
          input: {
            repo: vltra,
            branches: [
              { kind: 'github', name: 'mock/a' },
              { kind: 'github', name: 'mock/b' }
            ]
          }
        }
      ])
      yield* play.expect(toast('Retired 2 worktrees, deleted 2 branches')).toExist()
    })
  )

  it.effect("Clean up counts the merged or closed, then retires the ticked ones, Pi's too", () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects(projectsLauncher([featOld]))
      const box = inArticle('vltra', region('Clean up'))

      yield* play.expect(box).toHaveText('3 merged or closed.Retire 3…')
      yield* play.click(Locator.inside(box, button('Retire 3…')))
      yield* play.expect(alert('Retire 3 worktrees')).toExist()
      yield* play.expect(inAlert(Locator.text('closed #3 · pi'))).toExist()
      yield* play.click(inAlert(checkbox('feat/old')))
      yield* play.click(inAlert(button('Retire 2')))
      assert.deepStrictEqual(yield* writes(projects), [
        {
          action: 'retire',
          input: { projectID: 'prj_vltra', directory: vltraDone, keepBranch: true }
        },
        {
          action: 'retire',
          input: { projectID: 'prj_vltra', directory: vltraPi, keepBranch: true }
        },
        {
          action: 'deleteBranches',
          input: {
            repo: vltra,
            branches: [
              { kind: 'github', name: 'feat/done' },
              { kind: 'github', name: 'pi/thing' }
            ]
          }
        }
      ])
      yield* play.expect(toast('Retired 2 worktrees, deleted 2 branches')).toExist()
    })
  )

  it.effect('Clean up says per worktree what was refused, and adds up the test databases', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects(projectsLauncher([featOld]))

      yield* Ref.set(projects.refusals, new Map([[vltraPi, 'Checkout dirty; checkout kept']]))
      yield* Ref.set(projects.retired, input =>
        input.directory === featOld.directory
          ? { testDatabases: { outcome: 'removed', count: 2, volumes: 1 } }
          : { testDatabases: { outcome: 'unchecked', reason: 'Docker unreachable' } }
      )
      yield* play.click(inArticle('vltra', button('Retire 3…')))
      yield* play.click(inAlert(button('Retire 3')))
      yield* play
        .expect(
          toast(
            'Retired 2 of 3, deleted 2 branches, removed 2 test databases and 1 volume; could not retire pi/thing (Checkout dirty; checkout kept); test databases not checked (Docker unreachable)'
          )
        )
        .toExist()
    })
  )

  it.effect('Clean up deletes the ticked old branches with the worktrees', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects(projectsLauncher([featOld], leftoverBranches))

      yield* Ref.set(projects.deleted, input => ({
        branches: input.branches.map(branch =>
          branch.name === 'feat/done'
            ? { name: branch.name, outcome: 'kept', reason: '2 commits only on this machine' }
            : { name: branch.name, outcome: 'deleted' }
        )
      }))

      const box = inArticle('vltra', region('Clean up'))

      // Only the two on GitHub: the only-local and unknown ones are not Clean up's.
      yield* play.expect(box).toHaveText('3 merged or closed, 2 old branches.Clean up 5…')
      yield* play.click(Locator.inside(box, button('Clean up 5…')))
      yield* play.expect(alert('Clean up 3 worktrees, 2 branches')).toExist()
      yield* play
        .expect(inAlert(HtmlLocator.role('list', { name: 'Old branches to delete' })))
        .toHaveText(/Bump deps/)
      yield* play.click(inAlert(checkbox('feat/old')))
      yield* play.click(inAlert(checkbox('chore/old-a')))
      yield* play.click(inAlert(button('Clean up 3')))

      const calls = yield* writes(projects)

      assert.deepStrictEqual(calls.at(-1), {
        action: 'deleteBranches',
        input: {
          repo: vltra,
          branches: [
            { kind: 'github', name: 'feat/done' },
            { kind: 'github', name: 'pi/thing' },
            { kind: 'github', name: 'fix/merged-bb' }
          ]
        }
      })
      yield* play
        .expect(
          toast(
            'Retired 2 worktrees, deleted 2 of 3 branches; kept feat/done (2 commits only on this machine)'
          )
        )
        .toExist()
    })
  )

  it.effect(
    'Settings maintenance includes quiet projects outside search and scopes checks to each repo',
    () =>
      Effect.gen(function* () {
        const { play, projects } = yield* mountProjects(acrossProjects())
        const find = HtmlLocator.role('textbox', { name: 'Find a project' })

        yield* play.type(find, 'vltra')
        yield* openMaintenance(play)
        yield* play.click(button('Clean up 4 old branches…'))
        yield* play.expect(alert('Delete 4 old branches')).toExist()
        yield* play.expect(inAlert(checkbox('spike/parser'))).toBeAbsent()
        yield* play.expect(inAlert(checkbox('feat/pending'))).toBeAbsent()
        yield* play.expect(inAlert(checkbox('feat/old'))).toBeAbsent()

        const inRepo = (name: string, branch: string) =>
          Locator.inside(
            HtmlLocator.role('list', { name: `Old branches in ${name}` }),
            checkbox(branch)
          )

        yield* play.click(inRepo('vltra', 'chore/old-a'))
        yield* play.click(inRepo('anvil', 'fix/merged-bb'))
        yield* play.click(inAlert(button('Delete 2')))
        yield* play.expect(toast('Deleted 2 branches')).toExist()
        assert.sameDeepMembers(Array.from(yield* writes(projects)), [
          {
            action: 'deleteBranches',
            input: { repo: vltra, branches: [{ kind: 'github', name: 'fix/merged-bb' }] }
          },
          {
            action: 'deleteBranches',
            input: { repo: anvil, branches: [{ kind: 'github', name: 'chore/old-a' }] }
          }
        ])
      })
  )

  it.effect(
    'global cleanup reports a failed repo alongside deletions and branches kept after rechecking',
    () =>
      Effect.gen(function* () {
        const { play, projects } = yield* mountProjects(acrossProjects())
        yield* Ref.set(projects.refusals, new Map([[vltra, 'Repository missing']]))
        yield* Ref.set(projects.deleted, input => ({
          branches: input.branches.map(({ name }) =>
            name === 'chore/old-a'
              ? { name, outcome: 'kept', reason: 'checked out in old-a' }
              : { name, outcome: 'deleted' }
          )
        }))

        yield* openMaintenance(play)
        yield* play.click(button('Clean up 4 old branches…'))
        yield* play.click(inAlert(button('Delete 4')))
        yield* play
          .expect(
            toast(
              'Deleted 1 branch; vltra: Repository missing; anvil: kept chore/old-a (checked out in old-a)'
            )
          )
          .toExist()
      })
  )

  it.effect('opening Maintenance refreshes the branch list before review', () =>
    Effect.gen(function* () {
      const { play, launcherList } = yield* mountProjects(acrossProjects())
      yield* Ref.set(launcherList, projectsLauncher([], leftoverBranches))
      yield* openMaintenance(play)
      yield* play.expect(button('Clean up 2 old branches…')).toExist()
    })
  )

  it.effect('a launcher refresh cannot add branches to an open confirmation', () =>
    Effect.gen(function* () {
      const { play, projects, launcherList } = yield* mountProjects(
        projectsLauncher([], leftoverBranches)
      )

      yield* openMaintenance(play)
      yield* play.click(button('Clean up 2 old branches…'))
      yield* Ref.set(launcherList, acrossProjects())
      yield* TestClock.adjust('5 seconds')
      yield* play.expect(button('Clean up 4 old branches…')).toExist()
      yield* play.expect(alert('Delete 2 old branches')).toExist()
      yield* play.click(inAlert(button('Delete 2')))
      yield* play.expect(toast('Deleted 2 branches')).toExist()
      assert.deepStrictEqual(
        (yield* writes(projects)).map(call => call.action === 'deleteBranches' && call.input.repo),
        [vltra]
      )
    })
  )

  it.effect('branches only on this machine: all ticked, deleted in red with their tips', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects(projectsLauncher([], leftoverBranches))
      const box = inArticle('vltra', region('Only on this machine'))

      yield* play.expect(box).toHaveText('2 branches only on this machine.Delete 2…')
      yield* play.click(Locator.inside(box, button('Delete 2…')))
      yield* play.expect(alert('Delete 2 branches')).toExist()
      yield* play
        .expect(inAlert(HtmlLocator.role('list', { name: 'Branches to delete' })))
        .toHaveText(/spike\/parser3h3 commits · Try a faster parser/)
      yield* play
        .expect(
          inAlert(
            Locator.text(
              'Their commits exist nowhere else; Git drops them for good after about two weeks.'
            )
          )
        )
        .toExist()
      // Red, not green: it loses work.
      yield* play.expect(inAlert(button('Delete 2'))).toHaveAttribute('class', /bg-destructive/)
      yield* play.click(inAlert(checkbox('wip/notes')))
      yield* play.click(inAlert(button('Delete 1')))
      assert.deepStrictEqual(yield* writes(projects), [
        {
          action: 'deleteBranches',
          input: {
            repo: vltra,
            branches: [{ kind: 'local', name: 'spike/parser', tip: 'c'.repeat(40) }]
          }
        }
      ])
      yield* play.expect(toast('Deleted 1 branch')).toExist()
    })
  )

  it.effect('Done shows the done sessions open, a search narrows them, Reopen, hide folds', () =>
    Effect.gen(function* () {
      const { play, sessions } = yield* mountProjects()
      const done = inArticle('vltra', region('Done'))
      const fold = Locator.inside(done, button(/ done · last 2h/))
      const rows = Locator.inside(done, HtmlLocator.role('list', { name: 'vltra done' }))

      yield* play.expect(fold).toHaveText(/^2 done · last 2h/)
      yield* play.expect(fold).toHaveAttribute('aria-expanded', 'true')
      // No time limit: the 30-day-old one is there too.
      yield* play.expect(Locator.inside(rows, Locator.attr('data-session'))).toHaveCount(2)
      yield* play.type(
        Locator.inside(done, HtmlLocator.role('textbox', { name: 'Find a done session' })),
        'ancient'
      )
      yield* play.expect(Locator.inside(rows, Locator.attr('data-session'))).toHaveCount(1)
      yield* play.click(Locator.inside(rows, button('Reopen')))
      assert.deepStrictEqual(
        (yield* Ref.get(sessions.writes)).filter(write => write.op !== 'markViewed'),
        [{ op: 'reopen', sessionID: 'ses_ancient' }]
      )
      // Reopened at once: it leaves Done for Now.
      yield* play.expect(fold).toHaveText(/^1 done/)
      yield* play.click(fold)
      yield* play.expect(fold).toHaveAttribute('aria-expanded', 'false')
      yield* play.expect(rows).toBeAbsent()
    })
  )

  it.effect('⋯ opens Agents filtered; Delete is refused while busy, else asks, then deletes', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* mountProjects()

      yield* play.click(button('More for vltra'))

      const remove = HtmlLocator.role('menuitem', { name: /^Delete project/ })

      yield* play.expect(remove).toHaveAttribute('aria-disabled', 'true')
      yield* play.expect(remove).toHaveText(/5 sessions there are working or blocked/)
      yield* play.click(HtmlLocator.role('menuitem', { name: 'Open in Agents' }))
      assert.strictEqual(yield* currentUrl, '/?project=prj_vltra')

      yield* play.press('p')
      yield* play.click(listRow('prj_box'))
      yield* play.click(button('More for box'))
      yield* play.click(HtmlLocator.role('menuitem', { name: 'Delete project…' }))
      yield* play.expect(alert('Delete box?')).toExist()
      yield* play.expect(alert()).toHaveText(/1 session, with their messages/)
      assert.deepStrictEqual(yield* writes(projects), [])
      yield* play.click(inAlert(button('Delete')))
      assert.deepStrictEqual(yield* writes(projects), [
        { action: 'deleteProject', project: 'prj_box' }
      ])
      yield* play.expect(toast('Deleted box')).toExist()
    })
  )
})

layer(shellPlatform('/?view=projects'), { buildPerTest: true })('Projects on the phone', it => {
  const phoneProjects = (list?: LauncherList) => mountProjects(list, true)

  it.effect('lists the projects under the wordmark, quiet ones folded; Find narrows them', () =>
    Effect.gen(function* () {
      const { play } = yield* phoneProjects()

      assert.deepStrictEqual(listed(play), [
        'vltra1m4 need you · 3 working · 1 PR · 2 to retire',
        'box5h1 done',
        'Other10m1 done'
      ])
      yield* play.click(button(/1 quiet for 30 days/))
      assert.strictEqual(listed(play).at(-1), 'anvilno sessions yet')

      yield* play.click(button('Find'))
      yield* play.type(HtmlLocator.role('textbox', { name: 'Find a project' }), 'bo')
      assert.deepStrictEqual(listed(play), ['box5h1 done'])
      yield* play.click(button('Stop finding'))
      yield* play.expect(button('Find')).toExist()
    })
  )

  it.effect('opens a project as its own screen (a history entry); back returns to the list', () =>
    Effect.gen(function* () {
      const { play } = yield* phoneProjects()

      yield* play.click(listRow('prj_vltra'))
      assert.strictEqual(yield* currentUrl, '/?view=projects&project=prj_vltra')
      yield* play.expect(article('vltra')).toExist()
      yield* play.expect(chip(/^Review/)).toExist()
      yield* play.click(button('Back to projects'))
      assert.strictEqual(yield* currentUrl, '/?view=projects')
      yield* play.expect(listRow('prj_vltra')).toExist()
    })
  )

  it.effect('has a ⋯ sheet: Open in Agents, Delete project (why not), Cancel', () =>
    Effect.gen(function* () {
      const { play } = yield* phoneProjects()

      yield* play.click(listRow('prj_vltra'))
      yield* play.click(button('More for vltra'))

      const actions = HtmlLocator.role('navigation', { name: 'Project actions' })

      yield* play
        .expect(Locator.inside(actions, button(/^Delete project/)))
        .toHaveText(/5 sessions there are working or blocked/)
      yield* play.click(button('Cancel'))
      yield* play.expect(actions).toBeAbsent()
      yield* play.click(button('More for vltra'))
      yield* play.click(Locator.inside(actions, button('Open in Agents')))
      assert.strictEqual(yield* currentUrl, '/?project=prj_vltra')
    })
  )

  it.effect('reviews old branches in Settings → Maintenance without opening a project', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* phoneProjects(projectsLauncher([], leftoverBranches))
      yield* openMaintenance(play)
      yield* play.click(button('Clean up 2 old branches…'))
      yield* play.click(checkbox('chore/old-a'))
      yield* play.click(checkbox('fix/merged-bb'))
      yield* play.expect(button('Delete 0')).toBeDisabled()
      yield* play.click(button('Cancel'))
      assert.deepStrictEqual(yield* writes(projects), [])
      yield* play.click(button('Clean up 2 old branches…'))
      yield* play.click(button('Delete 2'))
      yield* play.expect(toast('Deleted 2 branches')).toExist()
      assert.strictEqual(yield* currentUrl, '/?view=settings')
    })
  )

  it.effect('cleans up and deletes only-local branches from sheets', () =>
    Effect.gen(function* () {
      const { play, projects } = yield* phoneProjects(projectsLauncher([featOld], leftoverBranches))

      yield* play.click(listRow('prj_vltra'))
      yield* play.click(Locator.inside(region('Clean up'), button('Clean up…')))
      yield* play.expect(checkbox('feat/done')).toExist()
      yield* play.click(button('Clean up 5'))
      yield* play.expect(toast('Retired 3 worktrees, deleted 5 branches')).toExist()

      yield* play.click(Locator.inside(region('Only on this machine'), button('Delete…')))
      yield* play.click(checkbox('wip/notes'))
      yield* play.click(button('Delete 1'))
      assert.deepStrictEqual((yield* writes(projects)).at(-1), {
        action: 'deleteBranches',
        input: {
          repo: vltra,
          branches: [{ kind: 'local', name: 'spike/parser', tip: 'c'.repeat(40) }]
        }
      })
    })
  )
})
