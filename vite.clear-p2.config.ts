import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { localVendorFontParser } from './vite.config.ts'
import { runReaderAssets } from './scripts/run-reader-assets.mjs'

const repo = import.meta.dirname
const root = resolve(repo, 'e2e/support/clear-p2-sample')
const entry = resolve(root, 'index.html')
const replacements = new Set([
  'src/app/hyrox/access', 'src/app/hyrox/activity-access',
  'src/data/hyrox-track', 'src/state/history-queries', 'src/state/summary-queries',
])

// This HTML exists only in the standalone build. No dev-server entry, client
// env, public directory, app bootstrap, gallery, service worker or SPA fallback.
const html = `<!doctype html>
<html lang="en" data-skin="clear">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; worker-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'">
  <title>CLEAR phone sample</title>
</head>
<body><div id="root"><div id="clear-p2-sample"></div></div><script type="module" src="./main.tsx"></script></body>
</html>`

const unsafe = (category: string) => { throw Error('Unsafe sample dependency: ' + category) }
const remote = /(?:https?|wss?|ftp):\/\/|["'`(]\s*\/\/[a-z0-9]/i
const forbidden = [
  remote,
  /(?:import\s*\.\s*meta|process)\s*(?:\.\s*env|\[\s*['"]env['"])/,
  /\b(?:VITE_\w+|SUPABASE\w*|service[_-]?role|authorization|bearer|secret|password(?=['"]?\s*[:=]))\b/i,
  /\b(?:(?:api|anon|private|publishable|service[_-]?role)[_-]?key|(?:access|refresh|auth)[_-]?token)\b/i,
  /\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_(?:secret|publishable)_\w+)\b/,
  /\b(?:telemetry|analytics|gtag|sentry|posthog|mixpanel|sendBeacon|XMLHttpRequest|WebSocket|EventSource|fetch)\b/i,
]


function isolate(): Plugin {
  return {
    name: 'clear-p2:isolated-inputs',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === entry) return entry
      if (id.startsWith('//') || remote.test(id) || /(?:^|[/@.-])(?:supabase|sentry|posthog|analytics|telemetry|firebase|segment|amplitude)(?:[/.-]|$)/i.test(id)) unsafe('import')
      if (!importer || !id.startsWith('.')) return
      const path = relative(repo, resolve(dirname(importer), id))
      if (path === 'src/state/visual-effects' && importer.startsWith(resolve(repo, 'src/ui') + '/')) {
        return resolve(root, 'memory.ts')
      }
      if (replacements.has(path) && importer.startsWith(resolve(repo, 'src/app/hyrox') + '/')) {
        return resolve(root, 'memory.ts')
      }
    },
    load(id) {
      if (id === entry) return html
    },
    transform(code, id) {
      if (id.startsWith('\0')) return
      const path = relative(repo, id.split('?')[0])
      if (path.startsWith('node_modules/')) {
        if (!/^node_modules\/(?:react|react-dom|scheduler|zod|@fontsource)\//.test(path)) unsafe('package ' + path)
        return
      }
      if (!/^(?:src\/(?:app\/hyrox\/|app\/(?:Screen\.tsx|screen-registry\.ts)$|state\/|ui\/|data\/database\.types\.ts$|styles\/|design-system\/)|e2e\/support\/clear-p2-(?:sample\/|scenarios\.ts$))/.test(path)) unsafe('module ' + path)
      if (/\.(?:css|html|json|[cm]?[jt]sx?)$/.test(path)) {
        const text = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
        if (forbidden.some(pattern => pattern.test(text))) unsafe('source ' + path)
      }
    },
    generateBundle(_, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk') {
          if (/\b(?:localStorage|sessionStorage|indexedDB|sendBeacon|fetch)\b/.test(item.code)) unsafe('browser I/O')
        } else if (/\.(css|html)$/.test(item.fileName)) {
          // The vendored backdrop embeds a local SVG with an XML namespace.
          const resource = String(item.source).replaceAll("xmlns='http://www.w3.org/2000/svg'", '')
          if (remote.test(resource)) unsafe('resource')
        }
      }
      for (const type of ['png', 'jpeg']) {
        const fileName = 'sample-run.' + type
        this.emitFile({ type: 'asset', fileName, source: readFileSync(resolve(repo, 'scripts/e2e/clear-p2-sample', fileName)) })
      }
    },
  }
}

export default defineConfig({
  root, publicDir: false, envDir: false, appType: 'mpa',
  plugins: [isolate(), runReaderAssets()],
  css: { postcss: { parser: localVendorFontParser } },
  build: {
    outDir: resolve(repo, 'node_modules/.clear-p2-preview'), emptyOutDir: true,
    modulePreload: false, rolldownOptions: { input: entry },
  },
  preview: { host: '127.0.0.1', cors: false, headers: { 'Cache-Control': 'no-store' } },
})
