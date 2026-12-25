import { relative, resolve } from 'node:path'
import { calendar } from './policy.mjs'

// Emit case identity and attempt metadata only. No test output, error messages,
// attachments, URLs, credentials, launch environment or serialized config.
export default class MobileReporter {
  onBegin(config, suite) {
    this.config = config
    this.suite = suite
  }

  onEnd(result) {
    const tests = this.suite.allTests()
    const project = tests[0]?.parent.project()
    if (!project || tests.some(test => test.parent.project()?.name !== 'mobile')) throw Error('Expected mobile')
    const rows = tests.map(test => ({
      id: [relative(resolve('e2e'), test.location.file), ...test.titlePath().slice(3)].join(' :: '),
      attempts: test.results.map(({ retry, status }) => ({ retry, status })),
    }))
    const server = this.config.webServer
    let mode
    if (server && server.reuseExistingServer === false && this.config.preserveOutput === 'never' &&
        project.use.baseURL === 'http://localhost:5173') {
      if (['trace', 'screenshot', 'video'].every(key => project.use[key] === 'off')) {
        if (server.command === 'npm run e2e:server -- --mode run-reader-off') mode = 'run-reader-off'
        if (server.command === 'npm run e2e:server') mode = 'default'
      } else if (server.command === 'npm run e2e:server' && rows.length === 1 && rows[0].id === calendar &&
          project.use.trace === 'retain-on-failure' && project.use.screenshot === 'only-on-failure' &&
          (project.use.video ?? 'off') === 'off') {
        mode = 'synthetic-calendar'
      }
    }
    const record = {
      mode, capture: project.use.trace,
      status: result.status,
      external: project.use.baseURL === 'https://preview.invalid',
      server: !!this.config.webServer,
      filters: [project.grep, project.grepInvert, project.testMatch, project.testIgnore].map(String),
      playwright: this.config.version,
      rows,
    }
    process.stdout.write('\nCLEAR_MOBILE ' + JSON.stringify(record) + '\n')
  }
  printsToStdio() { return true }
}
