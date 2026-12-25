import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApi } from './node.mjs'
import { config } from './config.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
}
export function createApp(options) {
  const { handler, close } = createApi(options)
  const server = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.setHeader('Referrer-Policy', 'same-origin')
    if (req.url.startsWith('/api/')) return handler(req, res)
    let file, stat
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      file = resolve(dist, path === '/' ? 'index.html' : '.' + path)
      stat = statSync(file)
      if (
        !['GET', 'HEAD'].includes(req.method) ||
        !file.startsWith(resolve(dist) + sep) ||
        !stat.isFile()
      )
        throw new Error()
    } catch {
      res.writeHead(404).end()
      return
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
    )
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
    res.setHeader('Content-Length', stat.size)
    if (file.startsWith(resolve(dist, 'ocr') + sep))
      res.setHeader('Cache-Control', 'private, max-age=604800')
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
  })
  server.on('close', close)
  return server
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = config()
  const server = createApp(options)
    .on('error', (err) => {
      console.error(
        err.code === 'EADDRINUSE'
          ? '端口已使用。如果拾题已启动，请打开 http://' + options.host + ':' + options.port
          : '拾题启动失败，请检查本地端口和数据目录。',
      )
      process.exitCode = 1
    })
    .listen(options.port, options.host, () =>
      console.log('拾题已启动 http://' + options.host + ':' + options.port),
    )
  const shutdown = () => {
    server.close()
    server.closeIdleConnections?.()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
