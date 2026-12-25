import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { config } from '../server/config.mjs'
import { createApp } from '../server/index.mjs'
import assert from 'node:assert/strict'

const listen = async (app) => {
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  return 'http://127.0.0.1:' + app.address().port
}
const mock = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json')
  res.end(
    JSON.stringify({ choices: [{ message: { content: '模拟解析：移项并将等式两边同除以 2。' } }] }),
  )
})
const endpoint = await listen(mock)
const app = createApp({
  ...config({}),
  database: ':memory:',
  allowRegistration: true,
  secureCookie: false,
  deepseek: { apiKey: 'not-a-real-key', model: 'test-model', endpoint, timeoutMs: 5000, maxTokens: 600 },
})
const url = await listen(app)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
try {
  await mkdir('scratch', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text())
  })
  page.setDefaultTimeout(6000)
  const click = (text) => page.getByText(text, { exact: true }).first().click()
  const shot = (name) => page.screenshot({ path: 'scratch/' + name + '.png' })
  const wait = (selector) => page.locator(selector).first().waitFor()
  const sign = async (name, register) => {
    await wait('form')
    if (register) await click('还没有账号？创建账号')
    await page.fill('[name=username]', name)
    await page.fill('[name=password]', 'fictional-test-credential')
    await page.locator('form button').click()
    await wait('.dropzone').catch(async (e) => {
      console.log(page.url(), (await page.locator('body').innerText()).slice(0, 250))
      throw e
    })
  }
  const logout = async () => {
    await page.locator('.avatar').click()
    await click('退出登录')
    await wait('form')
  }
  await page.goto(url)
  await wait('form')
  await shot('login')
  await sign('星河一号', true)
  await click('体验示例')
  await wait('.question')
  await shot('authenticated-review')
  await click('AI 解析')
  assert((await page.locator('textarea').inputValue()).includes('2x'))
  await click('生成解析')
  await wait('.answer')
  await shot('tutor')
  await click('保存并关闭')
  await page.locator('.avatar').click()
  await click('备份试卷')
  await wait('.success')
  await page.keyboard.press('Escape')
  await logout()
  await sign('星河二号', true)
  await page.locator('.avatar').click()
  await wait('.no-backup')
  await page.keyboard.press('Escape')
  await logout()
  await sign('星河一号', false)
  await page.locator('.avatar').click()
  await wait('.cloud-row')
  await shot('profile')
  page.on('dialog', (dialog) => dialog.accept())
  await click('恢复')
  await click('查看解析')
  await wait('.answer')
  assert.deepEqual(errors, [])
  console.log('Authenticated UI, analysis, backup, account switching and restore OK')
  await page.close()
  process.env.APP_URL = url
  await import('./workflow.mjs')
} finally {
  await browser.close()
  app.close()
  mock.close()
}
