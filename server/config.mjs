import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelConfig } from './deepseek.mjs'

const dir = dirname(fileURLToPath(import.meta.url))
const read = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('服务端配置文件格式错误，请检查 JSON。')
  }
}
export function config(env = process.env) {
  const basePath = resolve(dir, 'config.json')
  const base = read(existsSync(basePath) ? basePath : resolve(dir, 'config.example.json'))
  const path = resolve(dir, 'config.local.json')
  const overrides = existsSync(path) ? read(path) : {}
  const options = { ...base, ...overrides }
  options.port = Number(env.PORT || options.port)
  options.host = env.HOST || options.host
  options.database = resolve(dir, env.SHITI_DATABASE || options.database)
  if (
    !Number.isInteger(options.port) ||
    options.port < 1 ||
    options.port > 65535 ||
    !Number.isInteger(options.sessionHours) ||
    options.sessionHours < 1 ||
    options.sessionHours > 720 ||
    ![true, false, 'first'].includes(options.allowRegistration) ||
    typeof options.secureCookie !== 'boolean'
  ) {
    throw new Error('请检查端口、会话时长（1–720 小时）和注册/安全配置。')
  }
  // A machine-wide key alone is not an opt-in to send schoolwork to another provider.
  const custom = overrides.deepseek
  const allowEnv = Boolean(custom || env.DEEPSEEK_BASE_URL)
  const vision = Boolean(custom?.vision)
  const merged = {
    ...base.deepseek,
    ...(vision && { maxTokens: 8192, timeoutMs: 120000 }),
    ...custom,
  }
  options.deepseek = modelConfig(merged, allowEnv ? env : {})
  options.deepseek.vision = vision
  return options
}
