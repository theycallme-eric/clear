import { resolve } from 'node:path'

import react from '@vitejs/plugin-react'
import { parse, type Parser, type Root } from 'postcss'
import { defineConfig } from 'vitest/config'

// Explicit extension: Vite's native config loader resolves this file with
// Node's own rules, which do not guess one.
import { specimenServer } from './src/dev/specimen-server.ts'
// PWA-01's icons are rendered by the build rather than committed as binaries.
import { pwaIcons } from './scripts/generate-pwa-icons.mjs'
import { runReaderAssets } from './scripts/run-reader-assets.mjs'

const vendoredSkinPath = resolve(import.meta.dirname, 'src/design-system/css/skin-clear.css')
const appSkinPath = resolve(import.meta.dirname, 'src/styles/skin-clear.css')
const vendoredGoogleFontImport = "url('https://fonts.googleapis.com/css2?family=Oxanium:wght@400;500;600;700&family=Rajdhani:wght@500;600;700&family=Space+Grotesk:wght@400;500;700&display=swap')"
const clearIdentityProperties = new Set([
  '--skin-name', '--structure', '--interaction', '--selection', '--urgency', '--info', '--base', '--ink',
])

// Vite's CSS @import inliner reads nested files directly, not through Vite
// load/transform hooks. It applies this parser to those files before inlining.
// Keep vendor bytes and all other vendor CSS intact; the app skin supplies
// these exact families/weights locally through Fontsource.
export const localVendorFontParser: Parser<Root> = (css, options) => {
  const root = parse(css, options)
  if (root.source?.input.file === vendoredSkinPath) {
    root.walkAtRules('import', (rule) => {
      if (rule.params === vendoredGoogleFontImport) rule.remove()
    })
  } else if (root.source?.input.file === appSkinPath) {
    // The unchanged app skin now follows the public entry. Its global fonts
    // must still win, but its CLEAR identity must not reset an alternate skin.
    // Scope only the first root's eight identity declarations; keep every
    // local face, fallback, alias and other rule in its original global scope.
    const defaultSkin = root.nodes.find((node) => node.type === 'rule' && node.selector === ':root')
    if (defaultSkin?.type === 'rule') {
      const identity = defaultSkin.clone({ selector: '[data-skin="clear"], :root:not([data-skin])', nodes: [] })
      for (const node of [...defaultSkin.nodes]) {
        if (node.type === 'decl' && clearIdentityProperties.has(node.prop)) identity.append(node)
      }
      if (identity.nodes.length > 0) defaultSkin.before(identity)
    }
  }
  return root
}

/** Test files that reach the disposable backend when one is configured: run one at a time. */
const INTEGRATION_TESTS = 'src/**/*.integration.test.{ts,tsx}'

export default defineConfig({
  // Archived reference specimens stay behind the development-only middleware.
  plugins: [react(), specimenServer(), pwaIcons(), runReaderAssets()],
  css: {
    postcss: { parser: localVendorFontParser },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // Every file is collected exactly once, by one of two projects that share
    // the settings above (`include`/`exclude` live only in the projects:
    // `extends` concatenates arrays, so a root list would leak into both). `*.integration.test.ts` files are the ones that reach
    // the disposable backend when `scripts/e2e/env.mjs` finds it (their offline
    // cases run either way); that backend is one small hosted instance whose
    // `authenticated` role cancels a statement at 8 s, and several of these
    // files at once timed out ordinary calls (V4 TASK-012 repair round 3). So
    // they run one file at a time, after the rest; everything else keeps its
    // parallelism.
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: ['src/design-system/_source/**', INTEGRATION_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: 'backend-integration',
          include: [INTEGRATION_TESTS],
          exclude: ['src/design-system/_source/**'],
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
    coverage: {
      // Reported, not gated: no thresholds, ever.
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/design-system/**', // vendored; covered at source, not here
        'src/test/**',
        'src/**/*.test.{ts,tsx}',
        'src/main.tsx',
      ],
      reporter: ['text', 'html', 'lcov'],
    },
  },
})
