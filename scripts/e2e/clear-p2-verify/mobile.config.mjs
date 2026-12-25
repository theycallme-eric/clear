import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { calendarFilter, calendarTitle, modes } from './policy.mjs'

// Only e2e:compare selects this overlay. Resolve the original config (and
// therefore its project, public app env and auth) in each checkout separately.
const mode = process.env.CLEAR_P2_CONTROLLED_MODE
const root = process.cwd()
const { default: config } = await import(pathToFileURL(resolve(root, 'playwright.config.ts')).href)
if (!modes.includes(mode) || config.webServer?.command !== 'npm run e2e:server' ||
    config.use.baseURL !== 'http://localhost:5173' || config.webServer.url !== config.use.baseURL) {
  throw Error('Expected an explicitly selected local mobile comparison')
}

// Constrain the stock-capture worker at config level as well as in the CLI.
// It cannot select an authenticated case, even if the CLI filter is removed.
const synthetic = mode === 'synthetic-calendar'
if (synthetic && (!config.grep.test(calendarTitle) || config.use.trace !== 'retain-on-failure' ||
    config.use.screenshot !== 'only-on-failure' || (config.use.video ?? 'off') !== 'off')) {
  throw Error('Unexpected synthetic calendar policy')
}

export default {
  ...config,
  testDir: resolve(root, config.testDir),
  preserveOutput: 'never',
  grep: synthetic ? calendarFilter : config.grep,
  use: synthetic ? config.use : { ...config.use, screenshot: 'off', video: 'off', trace: 'off' },
  webServer: {
    ...config.webServer,
    cwd: root, reuseExistingServer: false,
    command: config.webServer.command + (mode === 'run-reader-off' ? ' -- --mode run-reader-off' : ''),
  },
}
