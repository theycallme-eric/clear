import { build } from 'vite'
import { relative } from 'node:path'

const [, , outDir, mode] = process.argv
await build({
  mode, envDir: false, logLevel: 'silent', build: { outDir },
  plugins: [{
    name: 'clear-p2:ordinary-boundary',
    generateBundle(_, bundle) {
      // Include transitive and dynamically loaded modules, even if tree-shaken.
      for (const id of this.getModuleIds()) {
        if (/^(?:e2e\/|scripts\/e2e\/|vite\.clear-p2)/.test(relative(process.cwd(), id))) {
          throw Error('Test dependency in ordinary app')
        }
      }
      for (const item of Object.values(bundle)) {
        const text = item.type === 'chunk' ? item.code : Buffer.from(item.source).toString()
        if (/clear-p2-sample|sample-run\.(png|jpeg)|Refresh to reset all edits|CLEAR phone sample/.test(item.fileName + text)) {
          throw Error('Sample output in ordinary app')
        }
      }
    },
  }],
})
