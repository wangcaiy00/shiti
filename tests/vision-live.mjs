// Explicit live acceptance test. Only the two synthetic arithmetic sheets are sent.
import { chromium } from 'playwright-core'
import { config } from '../server/config.mjs'
import { createApp } from '../server/index.mjs'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
const root = process.env.SHITI_TEST_DIR || 'scratch'
await mkdir(root, { recursive: true })
const dir = await mkdtemp(root + '/live-')
console.log(dir)
const options = config()
assert(options.deepseek.vision && options.deepseek.apiKey, '需要启用测试使用的视觉模型')
const database = dir + '/app.sqlite'
const app = createApp({ ...options, database, secureCookie: false, allowRegistration: true })
app.listen(0, '127.0.0.1')
await once(app, 'listening')
const url = 'http://127.0.0.1:' + app.address().port
const db = new DatabaseSync(database, { readOnly: true })
const rows = (sql) => db.prepare(sql).all()
const count = (table) => rows('select count(*) as n from ' + table)[0].n
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--disable-background-networking'],
})
const p = await browser.newPage({ viewport: { width: 1360, height: 970 } })
p.setDefaultTimeout(16000)
const errors = []
p.on('pageerror', (e) => errors.push(e.name))
const click = (s) => p.getByText(s, { exact: true }).first().click()
const shot = async (n) => {
  await p.waitForTimeout(250)
  await p.screenshot({ path: dir + '/' + n + '.png', fullPage: true })
}
const wait = (sel) => p.locator(sel).first().waitFor()
async function signup(tab, name) {
  await tab.goto(url)
  await tab.getByText('还没有账号？创建账号').click()
  await tab.fill('[name=username]', name)
  await tab.fill('[name=password]', randomUUID())
  await tab.locator('form button').click()
  await tab.locator('.dropzone').waitFor()
}
async function upload(file, n) {
  await wait('.dropzone')
  if (n === 3) await p.route('**/api/ai/scan', (route) => route.abort('failed'), { times: 1 })
  const chooser = p.waitForEvent('filechooser')
  await click('上传试卷')
  await (await chooser).setFiles('tests/' + file + '.jpg')
  if (n === 3) {
    await wait('.scan-error')
    assert.equal(count('mistakes'), 2)
    await click('重试失败页')
    await p.locator('.progress').waitFor({ state: 'hidden', timeout: 280000 })
  } else if (n === 1) await wait('.progress')
  await p.locator('.scan-state').waitFor({ timeout: 280000 })
  console.log(file, await p.locator('.scan-state').innerText())
  await shot('review' + n)
  assert.equal(await p.locator('.scan-error').count(), 0)
  assert.equal(await p.locator('.question').count(), 4)
}
async function pdf(name) {
  await wait('.preview img')
  await click('另附参考答案页')
  await p.locator('.preview img').nth(1).waitFor()
  const download = p.waitForEvent('download')
  await click('下载 PDF')
  await (await download).saveAs(dir + '/' + name + '.pdf')
  await shot(name)
  await p.pdf({ path: dir + '/' + name + '-print.pdf', preferCSSPageSize: true, printBackground: true })
  for (const suffix of ['', '-print']) {
    const doc = await PDFDocument.load(await readFile(dir + '/' + name + suffix + '.pdf'))
    console.log(name + suffix, doc.getPageCount())
    assert.equal(doc.getPageCount(), await p.locator('.preview img').count())
    assert(doc.getPageCount() >= 2)
  }
}
try {
  await signup(p, '合成测试')
  await shot('home')
  await upload('sheet', 1)
  assert.equal(count('mistakes'), 2)
  await click('工作台')
  await upload('sheet', 2)
  assert.equal(count('mistakes'), 2)
  assert.equal(count('scans'), 1)
  assert.equal(count('practice_log'), 2)
  await click('工作台')
  await upload('sheet2', 3)
  const scans = rows('select result from scans order by created').map((r) => JSON.parse(r.result))
  const items = scans.flatMap((r) => r.items)
  console.table(
    items.map(({ prompt, box, student, mark, solution, verdict }) => ({
      prompt,
      box: box.join(','),
      student,
      mark,
      solution,
      verdict,
    })),
  )
  assert.deepEqual(
    items.map((i) => i.student),
    ['52', '48', '62', '9', '57', '58', '42', '6'],
  )
  assert.deepEqual(
    items.map((i) => i.verdict),
    ['wrong', 'right', 'wrong', 'right', 'wrong', 'right', 'right', 'wrong'],
  )
  assert.equal(count('scans'), 2)
  assert.equal(count('originals'), 2)
  assert.equal(count('mistakes'), 4)
  assert.equal(count('annotations'), 4)
  assert(rows('select * from mistakes').every((q) => q.subject === '数学' && q.page_no === 1))
  assert(items.every((i) => i.verified))
  await click('生成试卷（2）')
  await pdf('direct-quiz')
  await click('错题本')
  await wait('.note')
  await shot('history')
  assert.equal(await p.locator('.note').count(), 4)
  await p.locator('.evidence summary').first().click()
  const src = await p.locator('.evidence a').first().getAttribute('href')
  assert.equal((await p.request.get(url + src)).status(), 200)
  const original = await p.getByText('下载原文件', { exact: true }).first().getAttribute('href')
  assert.deepEqual(
    await (await p.request.get(url + original)).body(),
    await readFile('tests/sheet2.jpg'),
  )
  const other = await browser.newPage()
  await signup(other, '隔离测试')
  assert.equal((await other.request.get(url + src)).status(), 404)
  assert.equal((await other.request.get(url + original)).status(), 404)
  await other.getByText('错题本', { exact: true }).click()
  await other.getByText('暂无待复习的错题').waitFor()
  await other.close()
  await p.getByLabel('知识点').selectOption({ index: 1 })
  assert((await p.locator('.note').count()) < 4)
  await p.getByLabel('知识点').selectOption({ index: 0 })
  await click('自动组卷 · 4 题')
  await pdf('history-quiz')
  await click('记录练习结果')
  await click('答错了')
  await wait('.practice-item strong')
  await click('答对了')
  await p.locator('.practice-item strong').nth(1).waitFor()
  await click('完成记录')
  await click('错题本')
  await wait('.note')
  assert.equal(count('practice_log'), 10)
  await click('快速变式小卷')
  await p
    .locator('.mini-editor .info')
    .filter({ hasText: /已二次核验答案/ })
    .or(p.locator('.mini-editor .auth-error'))
    .waitFor({ timeout: 300000 })
  await shot('variants')
  assert.equal(await p.locator('.mini-editor .auth-error').count(), 0)
  const variants = await p
    .locator('.mini-editor section')
    .evaluateAll((ss) =>
      ss.map((s) => [
        s.querySelector('textarea[aria-label^="变式题"]').value,
        s.querySelector('[aria-label^="参考答案"]').value,
      ]),
    )
  console.log(variants)
  assert.equal(variants.length, 3)
  await click('保存并排版')
  await pdf('variant-quiz')
  await p.evaluate(() =>
    window.addEventListener('beforeprint', () => (document.body.dataset.hasPrinted = 'yes'), {
      once: true,
    }),
  )
  await click('打印')
  await p.waitForFunction(() => document.body.dataset.hasPrinted === 'yes')
  await click('错题本')
  await wait('.note')
  await click('掌握归档')
  await p.getByText('已掌握 1', { exact: true }).waitFor()
  await p.reload()
  await click('已掌握 1')
  await wait('.note')
  assert.equal(rows('select id from mistakes where archived_at is not null').length, 1)
  await click('恢复复习')
  await p.getByText('待复习 4', { exact: true }).waitFor()
  await click('待复习 4')
  await wait('.note')
  assert.equal(rows('select id from mistakes where archived_at is not null').length, 0)
  console.table(rows('select action,count(*) as n from practice_log group by action'))
  await p.locator('.evidence summary').first().click()
  await shot('restored')
  await click('校对')
  await click('模型校对')
  await p.locator('.suggestion').waitFor({ timeout: 260000 })
  await shot('suggestion')
  const previous = await p.locator('.handwriting textarea').inputValue()
  await click('采用建议')
  await click('还原文字')
  assert.equal(await p.locator('.handwriting textarea').inputValue(), previous)
  await p.locator('.handwriting textarea').fill(previous + ' _____')
  await click('更新错题')
  await p.locator('.handwriting').waitFor({ state: 'hidden' })
  assert.equal(rows("select * from practice_log where action='校对前'").length, 1)
  assert.deepEqual(
    rows('select result from scans order by created').map((r) => JSON.parse(r.result)),
    scans,
  )
  await p.setViewportSize({ width: 390, height: 844 })
  await shot('mobile')
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  assert.deepEqual(errors, [])
  console.log('LIVE PASS')
} catch (e) {
  await shot('failure')
  console.log((await p.locator('body').innerText()).slice(-450))
  throw e
} finally {
  await browser.close()
  db.close()
  app.close()
}
