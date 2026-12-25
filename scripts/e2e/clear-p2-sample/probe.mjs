// Exercise the approved entry without replacing any checked-in file. The only
// output is a list of case IDs and gate outcomes, never a generated bundle.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'vite'

const cases = {
  id: "window.config = {id_token:'synthetic-only'}",
  session: "window.config = {sessionToken:'synthetic-only'}",
  aws: "window.config = {aws_session_token:'synthetic-only'}",
  ga: "window.ga('send','pageview')",
  plausible: "window.plausible('Sample Opened')",
  paq: "window._paq.push(['trackPageView'])",
  arbitrary: "window['unfamiliar' + 'Hook']?.('sample')",
}
const target = resolve('e2e/support/clear-p2-scenarios.ts')

async function probe(stage, payload) {
  let injected = false
  const inject = {
    name: 'synthetic-integrity-probe',
    load(id) {
      if (stage === 'input' && id === target) {
        injected = true
        return readFileSync(id, 'utf8') + '\n;' + payload
      }
    },
    generateBundle(_, bundle) {
      if (stage === 'input') return
      for (const item of Object.values(bundle)) {
        if (stage === 'chunk' && item.type === 'chunk' && item.isEntry) {
          item.code += '\n;' + payload
          injected = true
        }
        if (stage === 'style' && item.fileName.endsWith('.css')) {
          item.source = String(item.source) + payload
          injected = true
        }
      }
    },
  }
  try {
    await build({
      configFile: 'vite.clear-p2.config.ts', plugins: [inject], logLevel: 'silent', build: { write: false },
    })
    return 'accepted'
  } catch (error) {
    if (!injected) return 'probe did not run'
    const phase = stage === 'input' ? 'input' : 'output'
    return error.message.includes('Unsafe sample dependency: unreviewed ' + phase) ? 'rejected' : 'unrelated failure'
  }
}

const outcomes = {}
for (const stage of ['input', 'chunk']) {
  for (const [key, payload] of Object.entries(cases)) outcomes[stage + '-' + key] = await probe(stage, payload)
}
// A declaration cannot survive tree-shaking. An output-only check misses it.
outcomes.erased = await probe('input', 'type Unreviewed = string')
outcomes.style = await probe('style', 'body{opacity:.999}')
process.stdout.write(JSON.stringify(outcomes))
