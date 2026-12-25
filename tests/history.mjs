import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createApp } from '../server/index.mjs'
import { config } from '../server/config.mjs'
import { once } from 'node:events'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'

await mkdir('scratch', { recursive: true })
const database = (await mkdtemp('scratch/history-')) + '/app.sqlite'
const server = createApp({
  ...config({}),
  database,
  allowRegistration: true,
  secureCookie: false,
  deepseek: { apiKey: '', model: 'test' },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
const p = await browser.newPage({ viewport: { width: 1280, height: 840 } })
p.setDefaultTimeout(10000)
p.on('pageerror', (e) => console.log('error', e.message.slice(0, 250)))
p.on('console', (m) => {
  if (['error', 'warning'].includes(m.type())) console.log(m.text().slice(0, 320))
})
const click = (s) => p.getByText(s, { exact: true }).first().click()
const wait = (sel) => p.locator(sel).first().waitFor()
const shot = async (n) => {
  await p.waitForTimeout(200)
  await p.screenshot({ path: 'scratch/' + n + '.png', fullPage: true })
}
async function signin(tab, register) {
  await tab.goto(url)
  if (register) await tab.getByText('还没有账号？创建账号').click()
  await tab.fill('[name=username]', 'student')
  await tab.fill('[name=password]', 'use-only-for-tests')
  await tab.locator('form button').click()
  await tab.locator('.dropzone').waitFor()
}
try {
  await signin(p, true)
  await shot('v3home')
  const chooser = p.waitForEvent('filechooser')
  await click('手写错题')
  await (await chooser).setFiles('tests/hand-equation.png')
  await wait('.handwriting')
  await p.waitForFunction(
    () =>
      document.querySelector('.handwriting textarea')?.value || document.querySelector('.auth-error'),
    undefined,
    { timeout: 30000 },
  )
  await shot('v3read')
  const text = await p.locator('.handwriting textarea').inputValue()
  console.log('Read:', text)
  assert.match(text.replace(/\s/g, ''), /2[x×X]\+5=13/)
  if (text.includes('×')) {
    await click('将等式中的 × 修正为 x')
    assert.match(await p.locator('.handwriting textarea').inputValue(), /x/)
  }
  await p.locator('.handwriting textarea').fill('2x + 5 = 13')
  await click('确认文字')
  await p.locator('select').selectOption('数学')
  await shot('v3review')
  await p.locator('.cta .primary').click()
  await wait('.note')
  const db = new DatabaseSync(database, { readOnly: true })
  const read = () =>
    db.prepare('select id, prompt,archived_at,length(picture) as size from mistakes').all()
  assert.equal(read()[0].prompt, '2x + 5 = 13')
  assert(read()[0].size > 4000)
  await click('掌握归档')
  await wait('.empty')
  assert.ok(read()[0].archived_at)
  await p.reload()
  await click('已掌握 1')
  await wait('.note')
  await click('恢复复习')
  await wait('.empty')
  assert.equal(read()[0].archived_at, null)
  await click('工作台')
  await click('体验示例')
  await wait('.qbox')
  await p.locator('.cta .primary').click()
  await wait('.note')
  assert.equal(read().length, 5)
  await p.locator('.toggle').first().click()
  await shot('v3history')
  await click('清空选择')
  await click('快速变式小卷')
  await wait('.mini-editor')
  await shot('v3variants')
  assert.equal(await p.locator('.mini-editor textarea[aria-label^="变式题"]').count(), 3)
  await click('保存并排版')
  await wait('.preview img')
  await click('另附参考答案页')
  await p.waitForFunction(() => document.querySelectorAll('.preview img').length > 1)
  const download = p.waitForEvent('download')
  await click('下载 PDF')
  await (await download).saveAs('scratch/variant.pdf')
  await click('完成并返回工作台')
  await click('试卷归档')
  await click('错题组卷')
  await wait('.exam-card')
  assert((await p.locator('.exam-card').first().innerText()).includes('变式小卷'))
  const other = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await signin(other, false)
  await other.getByText('错题本', { exact: true }).click()
  await other.locator('.note').first().waitFor()
  assert.equal(await other.locator('.note').count(), 5)
  await other.locator('.selection input').check()
  await other.screenshot({ path: 'scratch/v3mobile.png', fullPage: true })
  assert(
    await other.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'History fits phone width',
  )
  await other.locator('.basket .primary').click()
  await other.locator('.preview img').first().waitFor()
  assert(await other.evaluate(() => document.body.scrollWidth <= window.innerWidth))
  assert.equal(read().length, 5)
  console.log('OCR / SQLite / archive / restore / mini quiz / answers / cross-browser history passed')
  db.close()
} catch (e) {
  await shot('v3failure')
  console.log((await p.locator('body').innerText()).slice(-550))
  throw e
} finally {
  await browser.close()
  server.close()
}
