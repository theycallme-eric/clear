import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import type { Parser, Root } from 'postcss'
import ts from 'typescript'
import type { Plugin } from 'vite'

export const unsafe = (category: string) => { throw Error('Unsafe sample dependency: ' + category) }

// Only the generated chunk contains React's diagnostic prefix, DOM namespaces
// and Zod's schema identifiers. Never exempt a host, prefix or input module.
const inert = new Set([
  'https://react.dev/errors/',
  'http://www.w3.org/2000/svg', 'http://www.w3.org/1998/Math/MathML',
  'http://www.w3.org/1999/xlink', 'http://www.w3.org/XML/1998/namespace',
  'https://json-schema.org/draft/2020-12/schema',
  'http://json-schema.org/draft-07/schema#', 'http://json-schema.org/draft-04/schema#',
])

// Decode escape sequences and join constant keys/URLs before testing them.
// Scan each part as well, including unreferenced code before tree-shaking.
function constant(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isParenthesizedExpression(node)) return constant(node.expression)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = constant(node.left)
    const right = constant(node.right)
    if (left !== undefined && right !== undefined) return left + right
  }
}

export function inspectScript(path: string, code: string, emitted = false) {
  const tree = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true)
  function visit(node: ts.Node) {
    if (ts.isTemplateExpression(node)) {
      // Zod validates IPv6 syntax by parsing a bracketed address locally.
      const ipv6 = emitted && ts.isNewExpression(node.parent) && node.parent.expression.getText() === 'URL' &&
        node.head.text === 'http://[' && node.templateSpans.length === 1 &&
        ts.isIdentifier(node.templateSpans[0].expression) && node.templateSpans[0].literal.text === ']'
      if (!ipv6) check([node.head.text, ...node.templateSpans.map(span => span.literal.text)].join(''))
    }
    const value = ts.isIdentifier(node) ? node.text : constant(node)
    if (value !== undefined && !(emitted && ts.isStringLiteralLike(node) && inert.has(value))) check(value)
    if (ts.isNewExpression(node) && node.expression.getText() === 'Image') unsafe('remote image sink')
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      !ts.isStringLiteralLike(node.arguments[0])) unsafe('unresolved dynamic import')
    ts.forEachChild(node, visit)
  }
  function check(value: string) {
    const name = value.replace(/[-_\s]/g, '').toLowerCase()
    if (/(?:secret|apikey|anonkey|privatekey|publishablekey|servicerole|accesstoken|authtoken|refreshtoken|supabase)/.test(name) ||
      /(?:datalayer|telemetry|analytics|sendbeacon|posthog|mixpanel|sentry|amplitude)/.test(name) ||
      /^(?:gtag|fetch|xmlhttprequest|websocket|eventsource|authorization|bearer|indexeddb|sessionstorage)$/.test(name)) unsafe('private input or I/O')
    if (/\b(?:https?|wss?|ftp):|^\s*[/\\]{2}/i.test(value)) unsafe('remote address')
  }
  visit(tree)
}

// These assets bypass the JS module graph. Pin the reviewed reader bootstrap,
// worker, engine, language, licenses and synthetic downloads byte for byte.
const fixed = new Map([
  ['ocr/v7/LICENSES.txt', 'ffb60eea7914d8eb957baa1040a2d387437e42391fda81fe0e5ffe829d73e56d'],
  ['ocr/v7/eng.traineddata.gz', '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91'],
  ['ocr/v7/reader.js', 'f5883bbfcaf91eb421f4deb90d9030fdb4dde12748a0d4ff2cff99a3fec2d592'],
  ['ocr/v7/tesseract-core-lstm.wasm.js', 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680'],
  ['ocr/v7/worker.min.js', '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d'],
  ['ocr/v7/worker.min.js.LICENSE.txt', '45f54171aeaa1d10c0c1a66f374b7bba1f02472b1487fbe892eec04f840002ac'],
  ['sample-run.jpeg', '356a9b039907a1ab26a0560c3129725abf1d10b33986381b11c3e0888d35111f'],
  ['sample-run.png', '7a41812b4753c27c55105228124f3b8b98bbc95c2b301ef0529577ed93d0a3f0'],
])
const digest = (source: string | Uint8Array) => createHash('sha256').update(source).digest('hex')

// Admission is positive. Name and syntax checks alone cannot recognize every
// credential, telemetry sink or computed address. Each pin covers an entire
// sorted list of [portable path, SHA-256(bytes)] pairs, including multiplicity.
// Updating either requires independent review of the diff and the clean build.
// Never derive the expected fingerprints from the running build.
const reviewed = {
  input: '87a3f387f804cc4dd20cb71da02b9d8e8b8c313a58fcd2a512e092d0f3bbf942',
  output: '81fb47c6afd196139cd5b314e6d6056187f94b0f4ed381b27f50893c03a62bc8',
}
type Inventory = [string, string][]

function verify(stage: keyof typeof reviewed, files: Inventory) {
  files.sort(([a, b], [c, d]) => a === c ? (b < d ? -1 : b > d ? 1 : 0) : a < c ? -1 : 1)
  const actual = digest(JSON.stringify(files))
  if (actual !== reviewed[stage]) unsafe('unreviewed ' + stage + ' inventory')
}

export function checkInputs(repo: string, parse: Parser<Root>) {
  const files: Inventory = []
  const portable = (id: string) => id.startsWith('\0') ? id : relative(repo, id).split(sep).join('/')
  // CSS @import reads bypass the Vite transform hook, including fonts.
  const parser: Parser<Root> = (css, options) => {
    const root = parse(css, options)
    const input = root.source?.input
    if (!input?.file) throw Error('Unsafe sample dependency: unidentified stylesheet')
    files.push(['style:' + portable(input.file), digest(input.css)])
    return root
  }
  const plugin: Plugin = {
    name: 'clear-p2:approved-inputs',
    enforce: 'pre',
    buildStart() { files.length = 0 },
    transform(code, id) {
      // Check what Vite actually loaded, not a later reread of the disk path.
      files.push([portable(id), digest(code)])
    },
    generateBundle() { verify('input', files) },
  }
  return { plugin, parser }
}

export function checkOutput(repo: string): Plugin {
  return {
    name: 'clear-p2:isolated-output',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        // Include all generated code, HTML and assets, even with write:false.
        const files: Inventory = []
        for (const [name, item] of Object.entries(bundle)) {
          if (name !== item.fileName) unsafe('inconsistent output name')
          files.push([name, digest(item.type === 'chunk' ? item.code : item.source)])
        }
        verify('output', files)
        for (const item of Object.values(bundle)) {
          const name = item.fileName
          if (item.type === 'chunk') {
            if (item.imports.length || item.dynamicImports.length) unsafe('external chunk')
            if (/\b(?:localStorage|sessionStorage|indexedDB|sendBeacon|fetch)\b/.test(item.code)) unsafe('browser I/O')
            inspectScript(name, item.code, true)
            continue
          }
          if (fixed.has(name)) {
            if (fixed.get(name) !== digest(item.source)) unsafe('altered fixed asset')
            continue
          }
          const font = name.match(/^assets\/((oxanium|rajdhani|space-grotesk)-latin-[4567]00-normal)-[\w-]+\.(woff2?)$/)
          if (font) {
            const original = resolve(repo, 'node_modules/@fontsource', font[2], 'files', font[1] + '.' + font[3])
            if (digest(readFileSync(original)) !== digest(item.source)) unsafe('altered font')
            continue
          }
          if (name !== 'index.html' && !/^assets\/index-[\w-]+\.css$/.test(name)) unsafe('unrecognized asset')
          const text = Buffer.from(item.source).toString()
          // Only a bundled font, an existing fragment or the vendored inline
          // SVG texture may be referenced from CSS. Reject residual imports.
          if (/@import\b/i.test(text)) unsafe('stylesheet import')
          for (const match of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) {
            const url = match[1] ?? match[2] ?? match[3]
            if (url === '#clr-phosphor-echo' || (url.startsWith('/assets/') && bundle[url.slice(1)])) continue
            if (!textures.has(digest(url))) unsafe('stylesheet URL')
          }
          if (/\b(?:https?|wss?|ftp):|["'(]\s*\/\//i.test(text.replaceAll("xmlns='http://www.w3.org/2000/svg'", ''))) unsafe('resource')
        }
      },
    },
  }
}

const textures = new Set([
  'e46e13c88d10446a45fd3173e9933ca4c666a21bcee4a944e5760060b871603f',
  'b9ce2550db9dccb16ab14a97258ffb271c092619b32e77e8e094767493ca7fb6',
])
