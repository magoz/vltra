import { isAbsolute, relative, sep } from 'node:path'
import type { Plugin } from 'vite'

// From o-o's `platform/vite/client-boundary.ts` (plans/effect-ui-port.md), with Vltra's server
// packages.

type Rule = { readonly test: (pathOrSpecifier: string) => boolean; readonly why: string }

/**
 * Server-only code the browser bundle must never reach: the client imports the wire contract and
 * the pure projections from `src/domain/` and talks to the server only through HTTP. The same rules
 * give editor feedback through `.oxlintrc.json`'s `no-restricted-imports` override for
 * `src/app/**`; this plugin also catches what lint cannot see (an import through a re-export, an
 * alias, a dynamic `import()`).
 */
const serverPaths: ReadonlyArray<Rule> = [
  { test: path => path.startsWith('src/server/'), why: 'src/server/** is server-only' },
  {
    test: path => path.startsWith('src/lib/'),
    why: 'src/lib/** is server code (data, services); share types through src/domain/'
  },
  { test: path => /\.server\.[^/]+$/u.test(path), why: '*.server.* files are server-only' }
]

const isPackage = (id: string, name: string) => id === name || id.startsWith(`${name}/`)

const serverPackages: ReadonlyArray<Rule> = [
  {
    test: id => isPackage(id, '@effect/platform-node'),
    why: "Node's platform is the server's"
  },
  {
    test: id => isPackage(id, '@opencode/client') || isPackage(id, '@opencode/protocol'),
    why: 'only the server talks to OpenCode'
  },
  { test: id => isPackage(id, 'web-push'), why: 'Web Push is sent by the server' }
]

/** Client code: what the allowlist (`clientPaths`) holds to. */
const isClientCode = (path: string) => path.startsWith('src/app/') || path.startsWith('src/domain/')

/**
 * Everything client code may import besides packages: other client code, files Vite serves from
 * `public/`, and installed packages' files (a package's own path, as a `?url` import names one).
 * Anything else in the repository (`platform/`, the Next app, a config file) is not the browser's,
 * whether or not a deny rule above names it.
 */
const clientPaths: Rule = {
  test: path =>
    isClientCode(path) || path.startsWith('public/') || path.startsWith('node_modules/'),
  why: 'client code imports only src/app/**, src/domain/**, public/ and packages'
}

const isAppImporter = (importer: string | undefined): importer is string =>
  importer !== undefined && !importer.includes('/node_modules/') && !importer.startsWith('\0')

// A bare specifier names a package; relative, absolute, `@/` and `#` subpath imports name app
// files.
const isBareSpecifier = (source: string) =>
  !source.startsWith('.') &&
  !source.startsWith('/') &&
  !source.startsWith('@/') &&
  !source.startsWith('#') &&
  !source.startsWith('\0') &&
  !source.startsWith('virtual:')

const rootRelative = (root: string, id: string) => {
  const path = relative(root, id.split('?', 1)[0] ?? id)

  return isAbsolute(path) || path.startsWith('..') ? undefined : path.split(sep).join('/')
}

/**
 * Fails the client environment (dev and build) when app code in its module graph imports
 * server-only code (`src/server/**`, `src/lib/**`, `*.server.*`, Node's platform, the OpenCode
 * client, `web-push`), and when client code (`src/app/**`, `src/domain/**`) imports a repository
 * file outside `clientPaths`. Only imports written in app code are checked; a package's own imports
 * are its business.
 */
export const clientBoundary = (root: string): Plugin => ({
  name: 'vltra:client-boundary',
  enforce: 'pre',
  applyToEnvironment: environment => environment.name === 'client',
  async resolveId(source, importer, options) {
    if (!isAppImporter(importer)) return null

    const from = rootRelative(root, importer) ?? importer

    if (isBareSpecifier(source)) {
      const rule = serverPackages.find(({ test }) => test(source))

      if (rule !== undefined) this.error(`${from} imports '${source}': ${rule.why}.`)

      return null
    }

    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })

    // Virtual modules (`\0…`, a plugin's) are no file of the repository.
    if (resolved === null || resolved.external === true || !isAbsolute(resolved.id)) {
      return resolved
    }

    const path = rootRelative(root, resolved.id)
    const shown = path ?? resolved.id
    const rule = path === undefined ? undefined : serverPaths.find(({ test }) => test(path))

    if (rule !== undefined) this.error(`${from} imports '${source}' (${shown}): ${rule.why}.`)

    if (isClientCode(from) && (path === undefined || !clientPaths.test(path))) {
      this.error(`${from} imports '${source}' (${shown}): ${clientPaths.why}.`)
    }

    return resolved
  }
})
