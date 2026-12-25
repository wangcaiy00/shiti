import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createApi } from './server/node.mjs'
import { config } from './server/config.mjs'
import { cpSync, mkdirSync } from 'node:fs'

function serveApi(server) {
  const options = config()
  if (server.config.mode === 'test') {
    options.database = ':memory:'
    options.deepseek.apiKey = ''
    options.allowRegistration = true
    options.secureCookie = false
  }
  const service = createApi(options)
  server.httpServer?.once('close', service.close)
  server.middlewares.use((req, res, next) => {
    if (req.url?.startsWith('/api/')) return service.handler(req, res)
    next()
  })
}
// Serve PDF.js support files locally, including CJK mappings for embedded fonts.
export default defineConfig({
  optimizeDeps: { include: ["onnxruntime-web/wasm"] },
  server: {
    fs: { deny: ['.env', '.env.*', '**/*.sqlite*', '**/server/**', '*.{crt,pem}', '**/.git/**'] },
  },
  plugins: [
    { name: 'shiti-api', configureServer: serveApi, configurePreviewServer: serveApi },
    react(),
    {
      name: 'pdf-resources',
      configureServer(server) {
        server.middlewares.use((req, _, next) => {
          if (req.url?.startsWith('/pdf-assets/'))
            req.url = req.url.replace('/pdf-assets/', '/node_modules/pdfjs-dist/')
          next()
        })
      },
      writeBundle({ dir }) {
        mkdirSync(dir + '/pdf-assets', { recursive: true })
        for (const name of ['cmaps', 'standard_fonts', 'wasm', 'LICENSE']) {
          cpSync('node_modules/pdfjs-dist/' + name, dir + '/pdf-assets/' + name, { recursive: true })
        }
      },
    },
  ],
})
