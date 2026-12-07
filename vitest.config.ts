import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const integrationGlob = '**/*.integration.test.ts'

// Effect UI's client (`src/app/`) and the domain both sides share (`src/domain/`): Story, Scene
// and Play need no DOM, so they run in Node (plans/effect-ui-port.md).
const appGlobs = ['src/app/**/*.test.ts', 'src/domain/**/*.test.ts']

const sharedExclude = ['**/node_modules/**', '**/.next/**', '**/tools/oxlint/anti-slop/**']

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true
  },
  test: {
    environment: 'jsdom',
    exclude: sharedExclude,
    testTimeout: 30000,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'jsdom',
          exclude: [...sharedExclude, integrationGlob, ...appGlobs],
          testTimeout: 30000
        }
      },
      {
        extends: true,
        test: {
          name: 'app',
          environment: 'node',
          include: appGlobs,
          exclude: [...sharedExclude, integrationGlob],
          unstubEnvs: true,
          unstubGlobals: true,
          restoreMocks: true,
          testTimeout: 30000
        }
      },
      {
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: [integrationGlob],
          exclude: sharedExclude,
          testTimeout: 120000,
          hookTimeout: 120000,
          fileParallelism: false
        }
      }
    ]
  }
})
