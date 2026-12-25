import { relative, resolve } from 'node:path'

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
    const record = {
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
