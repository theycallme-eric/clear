import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Only e2e:compare selects this overlay. Resolve the original config (and
// therefore its project, public app env and auth) in each checkout separately.
const mode = process.env.CLEAR_P2_CONTROLLED_MODE
const root = process.cwd()
const { default: config } = await import(pathToFileURL(resolve(root, 'playwright.config.ts')).href)
if (!['default', 'run-reader-off'].includes(mode) || config.webServer?.command !== 'npm run e2e:server' ||
    config.use.baseURL !== 'http://localhost:5173' || config.webServer.url !== config.use.baseURL) {
  throw Error('Expected an explicitly selected local mobile comparison')
}

export default {
  ...config,
  testDir: resolve(root, config.testDir),
  preserveOutput: 'never',
  use: { ...config.use, screenshot: 'off', video: 'off', trace: 'off' },
  webServer: {
    ...config.webServer,
    cwd: root, reuseExistingServer: false,
    command: config.webServer.command + (mode === 'run-reader-off' ? ' -- --mode run-reader-off' : ''),
  },
}
