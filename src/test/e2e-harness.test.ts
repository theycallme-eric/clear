import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { REQUIRED_SCREENS } from '../../e2e/required-routes'
import { SCREENS } from '../../e2e/screens'
import playwrightConfig, {
  browserSupabaseEnv,
  browserTestIgnoreForTarget,
  MOBILE_VIEWPORT,
  vercelProtectionHeaders,
} from '../../playwright.config'
import { routes } from '../app/router'
import { undeclaredRoutes, unservedRequiredRoutes } from './route-inventory'

/**
 * ENV-07 — the harness's own acceptance criteria, asserted on the files that
 * carry them.
 *
 * The E2E suite cannot prove these about itself: a suite that is misconfigured
 * to run only on desktop still passes, and a suite nobody can run in CI passes
 * loudest of all. So the shape of the harness is checked here, in the unit
 * suite that runs on every pull request with no credentials at all, exactly
 * the way ENV-03's deploy contract is checked.
 */

const repoRoot = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf-8')

const packageJson = JSON.parse(read('package.json')) as {
  scripts: Record<string, string>
  devDependencies: Record<string, string>
}

const projects = playwrightConfig.projects ?? []

describe('the default Playwright project is a phone (ENV-07)', () => {
  it('lists mobile first, so a bare `playwright test` runs it', () => {
    expect(projects[0]?.name).toBe('mobile')
  })

  it('is 390×844 with touch and a coarse pointer', () => {
    const mobile = projects[0]?.use

    expect(MOBILE_VIEWPORT).toEqual({ width: 390, height: 844 })
    expect(mobile?.viewport).toEqual(MOBILE_VIEWPORT)
    expect(mobile?.hasTouch).toBe(true)
    // Chromium derives `(pointer: coarse)` and `(hover: none)` from this pair;
    // `e2e/viewport.spec.ts` asserts the media queries themselves in a browser.
    expect(mobile?.isMobile).toBe(true)
  })

  it('runs only the owner-approved mobile project, never wider-device projects', () => {
    const names = projects.map((project) => project.name)

    expect(names).toEqual(['mobile'])
  })
})

describe('a failure keeps a trace and a screenshot (ENV-07)', () => {
  it('retains both, and only for the run that failed', () => {
    expect(playwrightConfig.use?.trace).toBe('retain-on-failure')
    expect(playwrightConfig.use?.screenshot).toBe('only-on-failure')
  })

  it('writes them somewhere git ignores', () => {
    const gitignore = read('.gitignore')

    expect(playwrightConfig.outputDir).toBe('./test-results')
    expect(gitignore).toMatch(/^test-results\/$/m)
    expect(gitignore).toMatch(/^playwright-report\/$/m)
  })
})

describe('the suite runs locally and in CI (ENV-07)', () => {
  const workflow = read('.github/workflows/e2e.yml')
  const rlsWorkflow = read('.github/workflows/rls-standing.yml')

  it('claims only `e2e/*.spec.ts`, leaving `src/**/*.test.ts` to Vitest', () => {
    expect(playwrightConfig.testDir).toBe('./e2e')
    expect(String(playwrightConfig.testMatch)).toContain('spec')
    expect(String(playwrightConfig.testMatch)).not.toContain('test')
  })

  it.each([
    'http://localhost:5173',
    'http://proof.localhost:5173',
    'http://127.0.0.1:5173',
    'http://127.42.17.3:5173',
    'http://[::1]:5173',
  ])('keeps every local visual proof discoverable at %s', (baseURL) => {
    expect(browserTestIgnoreForTarget(baseURL)).toEqual([])
  })

  it.each([
    'https://preview.example.invalid',
    'https://localhost.example.invalid',
  ])('excludes local-only modules and the refinement proofs before loading at %s', (baseURL) => {
    expect(browserTestIgnoreForTarget(baseURL)).toEqual([
      '**/ui-polish-b05-*.spec.ts',
      '**/ui-polish-integrated.spec.ts',
      '**/library-error-role.spec.ts',
      '**/refinement/**',
    ])
  })

  it('applies the target policy during file discovery as well as case selection', () => {
    expect(playwrightConfig.testIgnore).toEqual(
      browserTestIgnoreForTarget(playwrightConfig.use!.baseURL!),
    )
  })

  it('starts the dev server locally, and starts nothing when given a URL', () => {
    // This process has no `E2E_BASE_URL`, which is the local case.
    expect(playwrightConfig.webServer).toBeDefined()
    expect(packageJson.scripts['e2e:server']).toContain('vite')
    expect(packageJson.scripts.e2e).toBe('playwright test --project=mobile')
  })

  it('gives a local browser only the public Supabase configuration', () => {
    expect(browserSupabaseEnv('https://project.supabase.co', 'anon-public')).toEqual({
      VITE_SUPABASE_URL: 'https://project.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'anon-public',
    })
    expect(browserSupabaseEnv(null, null)).toEqual({})
    expect(JSON.stringify(browserSupabaseEnv('https://project.supabase.co', 'anon-public')))
      .not.toContain('SERVICE_ROLE')
  })

  it('runs in CI against the preview deployment, not a server it built', () => {
    expect(workflow).toContain('deployment_status')
    expect(workflow).toContain(
      'E2E_BASE_URL: ${{ github.event.deployment_status.environment_url }}',
    )
    expect(workflow).toContain('npm run e2e')
    // The pull-request lane is previews only; the one Production lane is the
    // trusted post-merge walk asserted below.
    expect(workflow).toContain("github.event.deployment.environment == 'Preview'")
  })

  it('never exposes privileged backend credentials to preview code', () => {
    const previewJob = workflow.slice(
      workflow.indexOf('  preview-e2e:'),
      workflow.indexOf('  backend-e2e:'),
    )

    expect(previewJob).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
    expect(previewJob).not.toContain('npm run e2e:reset')
    expect(previewJob).toContain(
      'VERCEL_AUTOMATION_BYPASS_SECRET: ${{ secrets.VERCEL_AUTOMATION_BYPASS_SECRET }}',
    )
    expect(previewJob).toContain('npm run e2e')
  })

  it('uses the documented Vercel headers only when a bypass is supplied', () => {
    expect(vercelProtectionHeaders(undefined)).toBeUndefined()
    expect(vercelProtectionHeaders('test-only-value')).toEqual({
      'x-vercel-protection-bypass': 'test-only-value',
      'x-vercel-set-bypass-cookie': 'true',
      'x-vercel-skip-toolbar': '1',
    })
  })

  it('is a workflow GitHub will pick up at all', () => {
    // A file GitHub cannot parse never runs, and it says so on the Actions tab
    // rather than in the pull request that broke it.
    expect(workflow).not.toContain('\t')
    expect(rlsWorkflow).not.toContain('\t')
    const jobs = workflow.slice(workflow.indexOf('\njobs:'))
    const rlsJobs = rlsWorkflow.slice(rlsWorkflow.indexOf('\njobs:'))

    expect(
      [...jobs.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map((match) => match[1]),
    ).toEqual(['preview-e2e', 'backend-e2e', 'deployed-journeys', 'live-model-canary'])
    expect(
      [...rlsJobs.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map((match) => match[1]),
    ).toEqual(['rls-standing'])
  })

  it('re-proves row-level security on every pull request (REQ-007)', () => {
    const rlsJob = rlsWorkflow.slice(rlsWorkflow.indexOf('  rls-standing:'))

    expect(rlsWorkflow).toContain('pull_request:')
    expect(rlsWorkflow).not.toContain('deployment_status:')
    expect(rlsWorkflow).not.toMatch(/^\s+push:$/m)
    expect(rlsJob).toContain('npx playwright test e2e/rls.spec.ts')
    // Select the secret name before lookup. An unset HYROX value must
    // never fall through to the default application's credentials.
    for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
      expect(rlsJob).toContain(
        key + ": ${{ secrets[github.base_ref == 'build/hyrox-2026-12-22' && 'HYROX_" + key + "' || '" + key + "'] }}",
      )
    }
    // A fork receives no secret, so the job must skip rather than fail.
    expect(rlsJob).toContain(
      'github.event.pull_request.head.repo.full_name == github.repository',
    )
    // And it waits for the reused project to actually hold this schema —
    // TASK-072's gate. Unset is skipped, which is the safe default.
    expect(rlsJob).toContain("vars.E2E_LIVE_SCHEMA_READY == 'true'")
  })

  it('gives each pull request its own namespace, and clears it after', () => {
    const rlsJob = rlsWorkflow.slice(rlsWorkflow.indexOf('  rls-standing:'))

    expect(rlsJob).toContain(
      'E2E_NAMESPACE: pr-${{ github.event.pull_request.number }}',
    )
    const guard = rlsJob.indexOf('id: target')
    expect(guard).toBeGreaterThan(0)
    expect(guard).toBeLessThan(rlsJob.indexOf('npm run e2e:reset'))
    expect(rlsJob).toContain("createHash('sha256').update(url)")
    expect(rlsJob).toContain('claims?.role !== role')
    expect(rlsJob).toContain('claims?.ref !== new URL(url).hostname')
    expect(rlsJob).toMatch(/if \[\[ "\$GITHUB_BASE_REF" == 'build\/hyrox-2026-12-22' \]\]; then\n\s+npm run e2e:reset\n\s+else\n\s+npm run e2e:reset -- --stale\n\s+fi/)
    expect(rlsJob.match(/--stale/g)).toHaveLength(1)
    expect(rlsJob).toMatch(/if: always\(\) && steps\.target\.outcome == 'success'\n\s+run: npm run e2e:reset/)
  })

  const backendJobOf = (source: string) =>
    source.slice(source.indexOf('  backend-e2e:'), source.indexOf('  deployed-journeys:'))

  it('runs privileged no-model backend checks only from trusted main', () => {
    const backendJob = backendJobOf(workflow)

    expect(backendJob).toContain("github.event_name == 'push'")
    expect(backendJob).toContain("github.ref == 'refs/heads/main'")
    expect(backendJob).toContain('SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}')
    expect(backendJob).not.toContain('VERCEL_AUTOMATION_BYPASS_SECRET')
    expect(backendJob).toContain('e2e/auth-otp.spec.ts e2e/rls.spec.ts')
    expect(backendJob).not.toContain('e2e/generation-persistence.spec.ts')
    expect(backendJob).not.toContain('e2e/core-loop.spec.ts')
    expect(backendJob.match(/npm run e2e:reset/g)).toHaveLength(2)
  })

  it('runs the D6 regression where there is a database to run it against', () => {
    const backendJob = backendJobOf(workflow)
    // SES-01b. Its schema half runs in every lane — it needs no credentials —
    // but the half that performs a swap, logs sets and reads the three
    // reconstructions back needs a project, and this is the only job that has
    // one. A spec nobody runs is not a standing regression test.
    expect(backendJob).toContain('e2e/d6-swap-persistence.spec.ts')
  })

  it('walks Settings to appearance where a user can be signed in', () => {
    const backendJob = backendJobOf(workflow)

    // REQ-010. The journey needs a seeded, onboarded session, so its browser
    // half runs only in the job that holds the key to mint one.
    expect(backendJob).toContain('e2e/settings-appearance.spec.ts')
  })

  it('keeps automatic deployment journeys model-free', () => {
    const deployedJob = workflow.slice(
      workflow.indexOf('  deployed-journeys:'),
      workflow.indexOf('  live-model-canary:'),
    )

    // Only a finished production deployment, and only once its SHA is main's.
    expect(deployedJob).toContain("github.event_name == 'deployment_status'")
    expect(deployedJob).toContain("github.event.deployment.environment == 'Production'")
    expect(deployedJob).toContain('ref: ${{ github.event.deployment.sha }}')
    expect(deployedJob).toContain('DEPLOYED_SHA: ${{ github.event.deployment.sha }}')
    expect(deployedJob).toContain('git fetch --no-tags --depth=1 origin main')
    expect(deployedJob).toMatch(/"\$MAIN_SHA" != "\$DEPLOYED_SHA"[\s\S]*exit 1/)
    // The SHA check comes before anything that could report a pass.
    expect(deployedJob.indexOf('DEPLOYED_SHA')).toBeLessThan(
      deployedJob.indexOf('npx playwright test'),
    )

    expect(deployedJob).toContain(
      'E2E_BASE_URL: ${{ github.event.deployment_status.environment_url }}',
    )
    expect(deployedJob).toContain(
      'SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}',
    )
    expect(deployedJob).not.toContain('e2e/core-loop.spec.ts')
    expect(deployedJob).not.toContain('e2e/generation-persistence.spec.ts')
  })

  it('allows one paid model call only through an explicit release canary', () => {
    const canary = workflow.slice(workflow.indexOf('  live-model-canary:'))

    expect(workflow).toContain('workflow_dispatch:')
    expect(canary).toContain("github.event_name == 'workflow_dispatch'")
    expect(canary).toContain('group: clear-paid-model-canary')
    expect(canary).toContain('cancel-in-progress: false')
    expect(canary).toContain("LIVE_MODEL_TESTS: '1'")
    expect(canary).toContain('Paid workout generations: exactly 1.')
    expect(canary).toContain('2 maximum only for a retryable failure.')
    expect(canary).toContain(
      'npx playwright test e2e/core-loop.spec.ts --project=mobile --retries=0',
    )
    expect(canary).not.toContain('e2e/generation-persistence.spec.ts')
  })

  it('requires an explicit opt-in inside every paid spec', () => {
    for (const spec of ['e2e/core-loop.spec.ts', 'e2e/generation-persistence.spec.ts']) {
      const source = read(spec)
      expect(source).toContain("from './support/live-model'")
      expect(source).toContain('test.skip(!liveModelEnabled, liveModelReason)')
    }
  })

  it('walks History to session detail against the deployed merged head (REQ-010)', () => {
    const deployedJob = workflow.slice(
      workflow.indexOf('  deployed-journeys:'),
      workflow.indexOf('  live-model-canary:'),
    )

    // Only the Production deployment Vercel builds from reviewed `main`, never
    // a preview: this job holds the service-role key.
    expect(deployedJob).toContain("github.event_name == 'deployment_status'")
    expect(deployedJob).toContain("github.event.deployment_status.state == 'success'")
    expect(deployedJob).toContain("github.event.deployment.environment == 'Production'")
    expect(deployedJob).not.toContain("== 'Preview'")
    // The deployed origin, and the deployed commit's own spec.
    expect(deployedJob).toContain(
      'E2E_BASE_URL: ${{ github.event.deployment_status.environment_url }}',
    )
    expect(deployedJob).toContain('ref: ${{ github.event.deployment.sha }}')
    expect(deployedJob).toContain('SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}')
    expect(deployedJob).toContain(
      'npx playwright test e2e/history-detail.spec.ts --project=mobile',
    )
  })

  it('uploads the trace and screenshot when it fails', () => {
    expect(workflow).toContain('upload-artifact')
    expect(workflow).toContain('test-results/')
  })

  it('has one command each for seed and reset', () => {
    expect(packageJson.scripts['e2e:seed']).toBe('node scripts/e2e/seed.mjs')
    expect(packageJson.scripts['e2e:reset']).toBe('node scripts/e2e/reset.mjs')
  })

  it('pins the runner and the accessibility engine as dev dependencies', () => {
    expect(packageJson.devDependencies['@playwright/test']).toBeDefined()
    expect(packageJson.devDependencies['@axe-core/playwright']).toBeDefined()
  })
})

describe('no test-only branches in src/ (ENV-07)', () => {
  /** Every app-owned source file, excluding the vendored design system. */
  function appSources(): string[] {
    const found: string[] = []

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'design-system') continue

        const full = resolve(dir, entry.name)
        if (entry.isDirectory()) {
          walk(full)
        } else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          !/\.test\.(ts|tsx)$/.test(entry.name)
        ) {
          found.push(full)
        }
      }
    }

    walk(resolve(repoRoot, 'src'))
    return found
  }

  it('never imports the harness or its service-role client from the bundle', () => {
    const offenders = appSources().filter((file) => {
      const source = readFileSync(file, 'utf-8')
      return /from\s+'[^']*(?:\/e2e\/|playwright)/.test(source)
    })

    expect(offenders).toEqual([])
  })

  it('never reads a service-role key from app-owned source', () => {
    const offenders = appSources().filter((file) =>
      /SERVICE_ROLE/.test(readFileSync(file, 'utf-8')),
    )

    expect(offenders).toEqual([])
  })
})

describe('axe-core runs against every screen the suite visits (CORE-05)', () => {
  const e2eDir = resolve(repoRoot, 'e2e')
  const specs = readdirSync(e2eDir).filter((name) => name.endsWith('.spec.ts'))

  it('has specs to check', () => {
    expect(specs.length).toBeGreaterThan(0)
  })

  it('routes every navigation through the scanning fixture', () => {
    // `visit` navigates *and* scans, so the only way to reach a screen without
    // an axe run is to call `page.goto` directly. No spec may.
    const offenders = specs.filter((name) =>
      readFileSync(resolve(e2eDir, name), 'utf-8').includes('page.goto('),
    )

    expect(offenders).toEqual([])
  })

  it('keeps the scan inside the fixture, where a spec cannot skip it', () => {
    const fixtures = read('e2e/fixtures.ts')

    expect(fixtures).toContain("from '@axe-core/playwright'")
    expect(fixtures).toContain('await page.goto(path)')
    expect(fixtures).toContain('await checkA11y()')
  })

  it('fails the run on a violation rather than reporting it', () => {
    const fixtures = read('e2e/fixtures.ts')

    // The attachment is for diagnosis; the assertion is what fails the build.
    expect(fixtures).toContain('results.violations')
    expect(fixtures).toMatch(/expect\([\s\S]*violations[\s\S]*\)\s*\.toEqual\(\[\]\)/)
  })

  /**
   * The fixture guarantees that every *visited* screen is scanned. Which
   * screens are visited is REQ-010's required inventory, not the router: the
   * router is held to the inventory, so a required route the router stops
   * serving fails here rather than silently leaving the suite with it.
   * `required-routes.test.ts` proves that direction on fixture routers.
   */
  it('fails when the router does not serve a required route (REQ-010)', () => {
    expect(unservedRequiredRoutes(routes, REQUIRED_SCREENS)).toEqual([])
  })

  it('visits every required screen a preview build contains (REQ-010)', () => {
    const visited = new Set(SCREENS.map((screen) => screen.route))
    const expected = REQUIRED_SCREENS.filter(
      (entry) => entry.route !== null && entry.guard !== 'dev-only',
    ).map((entry) => entry.route)

    expect(expected.length).toBeGreaterThan(0)
    expect([...visited].sort()).toEqual([...expected].sort())
    expect(read('e2e/screens.ts')).toContain("from './required-routes'")
  })

  it('still asks the inventory to name any screen the router gains', () => {
    expect(undeclaredRoutes(routes, REQUIRED_SCREENS)).toEqual([])
  })

  it('walks that list from the specs rather than restating it', () => {
    for (const spec of ['e2e/app-shell.spec.ts', 'e2e/reduced-motion.spec.ts']) {
      expect(read(spec)).toContain("from './screens'")
    }
  })
})
