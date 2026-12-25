// Interactive Windows entry point. Never stop a process by PID or by port.
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { get } from 'node:http'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const host = '127.0.0.1'
const port = 43127
const url = 'http://' + host + ':' + port + '/'
const data = fileURLToPath(new URL('./data/', import.meta.url))
const state = join(data, 'windows-instance.json')
const action = process.argv[2] || 'start'
const quiet = process.argv.includes('--no-open')
const stopPath = (id) => join(data, 'stop-' + id + '.request')

function current() {
  try {
    const { id, pid } = JSON.parse(readFileSync(state, 'utf8'))
    if (/^[0-9a-f-]{36}$/.test(id) && Number.isSafeInteger(pid) && pid > 0) return { id, pid }
  } catch {}
}

function checkPage(path) {
  return new Promise((resolve, reject) => {
    const req = get(url + path, { agent: false, signal: AbortSignal.timeout(3500) }, (res) => {
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', (s) => {
        if (raw.length + s.length > 32768) res.destroy(new Error('unexpected response'))
        else raw += s
      })
      res.on('error', reject)
      res.on('end', () => resolve({ status: res.statusCode, id: res.headers['x-shiti-instance'], raw }))
    })
    req.on('error', reject)
  })
}

async function probe() {
  let page
  try {
    page = await checkPage('')
  } catch (e) {
    if (e.code === 'ECONNREFUSED') return null
    throw new Error('无法确认本机端口状态。请在 Windows 桌面运行 status-windows.cmd。')
  }
  const running = current()
  if (!running || running.id !== page.id || page.status !== 200 || !page.raw.includes('<title>拾题')) {
    throw new Error(
      '43127 已被其他程序、另一份拾题或旧版服务占用。未打开页面，也未停止进程。请在原启动窗口核对。',
    )
  }
  const session = await checkPage('api/session')
  if (
    session.status !== 200 ||
    session.id !== running.id ||
    JSON.parse(session.raw)?.provider !== 'node'
  )
    throw new Error('拾题会话接口尚未就绪，请稍后检查状态。')
  return running
}

function ready(running) {
  console.log('拾题正在运行，主页与会话检查通过。PID ' + running.pid + '\n' + url)
  if (action !== 'status' && !quiet) {
    // Always use the literal loopback address. No user data in shell arguments.
    execFile('cmd.exe', ['/d', '/c', 'start', url], { windowsHide: true }, (err) => {
      if (err) console.log('请在浏览器手动打开 ' + url)
    })
  }
}

async function stop(instance) {
  const file = stopPath(instance.id)
  if (!existsSync(file)) writeFileSync(file, 'stop', { flag: 'wx' })
  console.log('已通知本目录的拾题服务停止，正在等待当前请求结束…')
  const deadline = Date.now() + 300000
  while (current()?.id === instance.id) {
    if (Date.now() > deadline) throw new Error('仍在等待请求结束，未强制终止。请稍后检查状态。')
    await delay(200)
  }
  console.log('拾题已停止。')
}

async function start() {
  if (!existsSync(fileURLToPath(new URL('../dist/index.html', import.meta.url))))
    throw new Error('缺少前端构建，请在项目目录运行 npm.cmd ci 和 npm.cmd run build。')
  const { config } = await import('./config.mjs')
  const { createApp } = await import('./index.mjs')
  // Ignore ambient HOST and PORT from other local projects.
  const options = config({ ...process.env, HOST: host, PORT: String(port) })
  mkdirSync(data, { recursive: true })
  const id = randomUUID()
  const file = stopPath(id)
  const server = createApp(options)
  server.prependListener('request', (req, res) => {
    if (req.url === '/' || req.url === '/api/session') res.setHeader('X-Shiti-Instance', id)
  })
  server.listen({ host, port, exclusive: true })
  await once(server, 'listening')
  let timer
  function close() {
    if (!server.listening) return
    clearInterval(timer)
    console.log('正在关闭拾题…')
    server.close(() => {
      if (existsSync(file)) unlinkSync(file)
      if (current()?.id === id) unlinkSync(state)
    })
    server.closeIdleConnections?.()
  }
  process.on('SIGINT', close)
  process.on('SIGTERM', close)
  try {
    writeFileSync(state, JSON.stringify({ id, pid: process.pid }))
    // Only a file in this project can request a graceful stop, never an HTTP request.
    timer = setInterval(() => {
      if (existsSync(file)) close()
    }, 750)
    timer.unref()
    const running = await probe()
    if (!running || running.id !== id) throw new Error('启动检查未通过。')
    console.log('请保持此窗口打开，可最小化。使用 stop-windows.cmd 或 Ctrl+C 停止。')
    ready(running)
  } catch (e) {
    close()
    throw e
  }
}

async function main() {
  if (!['start', 'restart', 'stop', 'status'].includes(action)) throw new Error('启动命令不正确。')
  const running = await probe()
  if (action === 'status') {
    if (running) ready(running)
    else {
      console.log('本机 43127 未启动拾题。请双击 start-windows.cmd。')
      process.exitCode = 2
    }
    return
  }
  if (running && action === 'start') {
    ready(running)
    return
  }
  if (running) await stop(running)
  if (action === 'stop') {
    if (!running) console.log('本机 43127 未运行拾题。')
    return
  }
  await start()
}
main().catch((err) => {
  if (err.code === 'EADDRINUSE') console.error('端口 43127 正在使用，未中止其他进程。')
  else if (err.code === 'ERR_MODULE_NOT_FOUND')
    console.error('缺少运行库，请在拾题目录执行 npm.cmd ci。')
  else if (!err.code && /^[\u4e00-\u9fff0-9]/.test(err.message)) console.error(err.message)
  else console.error('操作未完成，请检查 Node.js、运行库、配置和本机目录权限。')
  process.exitCode = 1
})
