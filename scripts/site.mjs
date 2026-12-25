import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const folder = resolve('sites/shiti')
const manifest = JSON.parse(readFileSync(folder + '/.openai/hosting.json', 'utf8'))
if (manifest.d1 !== 'DB' || manifest.r2 !== 'BUCKET' || manifest.static)
  throw new Error('Expected Worker hosting with DB and BUCKET')
for (const dir of ['/drizzle', '/dist/drizzle'])
  cpSync('server/migrations', folder + dir, { recursive: true })
mkdirSync('scratch', { recursive: true })
process.env.SITE_BUILD = '1'
await import('./offline.mjs')
const output = await build({
  entryPoints: ['server/sites.mjs'],
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  loader: { '.html': 'text' },
})
for (const path of ['worker', 'dist/server', 'dist/.openai'])
  mkdirSync(folder + '/' + path, { recursive: true })
const source = output.outputFiles[0].text
writeFileSync(folder + '/worker/index.js', source)
writeFileSync(folder + '/dist/server/index.js', source)
writeFileSync(folder + '/dist/.openai/hosting.json', JSON.stringify(manifest))
