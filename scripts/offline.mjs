// Bundle a single file for opening from disk without a local server.
import { build } from 'esbuild'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
const read = (path) => readFileSync(path, 'utf8')
const base64 = (path) => readFileSync(path).toString('base64')
const svg = (file) => 'data:image/svg+xml;base64,' + base64('public/' + file)
const samples = Object.fromEntries(
  readdirSync('public/samples').map((file) => [
    file,
    'data:image/jpeg;base64,' + base64('public/samples/' + file),
  ]),
)
const binaries = {}
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
  const root = 'node_modules/pdfjs-dist/' + dir + '/'
  for (const name of readdirSync(root)) {
    if (!name.startsWith('LICENSE')) binaries[name] = base64(root + name)
  }
}
const output = await build({
  entryPoints: ['src/main.tsx'],
  outdir: 'scratch',
  bundle: true,
  write: false,
  minify: true,
  format: 'esm',
  jsx: 'automatic',
  platform: 'browser',
  target: 'es2022',
  define: {
    __STANDALONE__: process.env.SITE_BUILD ? 'false' : 'true',
    'process.env.NODE_ENV': '"production"',
  },
  plugins: [
    {
      name: 'offline',
      setup(build) {
        build.onLoad(
          { filter: /\/src\/(main\.tsx|Account\.tsx|Home\.tsx|model\.ts|image\.ts)$/ },
          (args) => {
            let source = read(args.path)
              .replace(/src="\/(\w+\.svg)"/g, (_, file) => 'src="' + svg(file) + '"')
              .replace(/'\/samples\/' \+ (c\.id|id) \+ '\.jpg'/g, "embeddedPapers[$1 + '.jpg']")
              .replace(
                /pdfjs\.GlobalWorkerOptions\.workerSrc = \([\s\S]*?\)\.default/,
                'pdfjs.GlobalWorkerOptions.workerSrc = embeddedWorker',
              )
              .replace(
                'pdfjs.getDocument({',
                'pdfjs.getDocument({ BinaryDataFactory: EmbeddedBinaryData, useWorkerFetch: false,',
              )
            return { contents: source, loader: args.path.endsWith('.tsx') ? 'tsx' : 'ts' }
          },
        )
      },
    },
  ],
})
const css = output.outputFiles.find((f) => f.path.endsWith('.css')).text
const js = output.outputFiles.find((f) => f.path.endsWith('.js')).text
const bundle = `
const embeddedPapers=${JSON.stringify(samples)}
const embeddedBinary=${JSON.stringify(binaries)}
function unpack(s){ return Uint8Array.from(atob(s), ch=>ch.charCodeAt(0)) }
class EmbeddedBinaryData {async fetch({filename}){ return unpack(embeddedBinary[filename]) }}
const embeddedWorker=URL.createObjectURL(new Blob([unpack('${base64('node_modules/pdfjs-dist/build/pdf.worker.min.mjs')}')], {type:'text/javascript'}))
${js}
`
const html = read('index.html')
  .replace('/logo.svg', svg('logo.svg'))
  .replace('</head>', () => '<style>' + css + '</style></head>')
  .replace(
    '<div id="root"></div>',
    '<div id="root"><p style="margin:32px">拾题正在加载。如果本页一直停在这里，请先保存文件，再用新版 Chrome 或 Edge 浏览器打开。</p></div>',
  )
  .replace(
    '<script type="module" src="/src/main.tsx"></script>',
    () => '<script type="module">' + bundle.replace(/<\/script/gi, '<\\/script') + '</script>',
  )
writeFileSync(process.env.SITE_BUILD ? 'scratch/site.html' : 'Shiti.html', html)
