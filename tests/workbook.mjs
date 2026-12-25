// The synthetic exercise sheet is the only source used by this browser test.
// Set SHITI_LIVE_LAYOUT or SHITI_LIVE_LESSON explicitly to use the configured service.
import { chromium } from 'playwright-core'
import { createApp } from '../server/index.mjs'
import { config } from '../server/config.mjs'
import { workbookFixture } from './workbook-fixture.mjs'
import { once } from 'node:events'
import { readFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PDFDocument, PDFName, rgb } from 'pdf-lib'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { DatabaseSync } from 'node:sqlite'
const root = process.env.SHITI_TEST_DIR || 'scratch'
await mkdir(root, { recursive: true })
const out = await mkdtemp(root + '/book-')
console.log(out)
const liveLayout = !!process.env.SHITI_LIVE_LAYOUT
const liveLesson = !!process.env.SHITI_LIVE_LESSON
const options = config()
if (liveLayout || liveLesson) assert(options.deepseek.vision && options.deepseek.apiKey)
else
  options.deepseek = {
    vision: true,
    apiKey: 'synthetic',
    model: 'fixture',
    endpoint: 'http://127.0.0.1:1',
    timeoutMs: 2000,
  }
const database = out + '/test.sqlite'
const app = createApp({ ...options, database, secureCookie: false, allowRegistration: true })
app.listen(0, '127.0.0.1')
await once(app, 'listening')
const url = 'http://127.0.0.1:' + app.address().port
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--disable-background-networking'],
})
const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
p.setDefaultTimeout(20000)
const errors = []
const wait = (selector) => p.locator(selector).first().waitFor()
const click = (s) => p.getByText(s, { exact: true }).first().click()
const shot = async (name) => {
  await p.waitForTimeout(250)
  await p.screenshot({ path: out + '/' + name + '.png', fullPage: true })
}
const download = async (label, name) => {
  const event = p.waitForEvent('download', { timeout: 90000 })
  await click(label)
  await (await event).saveAs(out + '/' + name)
}
const fit = async () =>
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page overflow')
const upload = async (file) => {
  const chooser = p.waitForEvent('filechooser')
  await click('还原空白卷')
  await (await chooser).setFiles(file)
  await wait('.blank-sheet')
  await p.locator('.blank-export .primary:enabled').waitFor({ timeout: 260000 })
}
let captures = 0
p.on('pageerror', (e) => errors.push(e.message.slice(0, 150)))
try {
  const fixture = await workbookFixture(p)
  const src = Buffer.from(fixture.filled.split(',')[1], 'base64')
  const clean = Buffer.from(fixture.pristine.split(',')[1], 'base64')
  await writeFile(out + '/input.png', src)
  await writeFile(out + '/reference.png', clean)
  let layout = JSON.parse(await readFile('tests/reprint.json', 'utf8'))
  await p.route('**/api/ai/blank', async (route) => {
    captures++
    if (liveLayout && captures === 1) {
      const response = await route.fetch({ timeout: 250000 })
      assert(response.ok())
      layout = await response.json()
      await writeFile(out + '/layout.json', JSON.stringify(layout))
      return route.fulfill({ response })
    }
    await route.fulfill({
      json:
        captures === 3 ? { schema: 1, blocks: [{ type: 'grid', rows: [['2 + 3 = ______']] }] } : layout,
    })
  })
  if (!liveLesson)
    await p.route('**/api/ai/lesson', async (route) =>
      route.fulfill({ json: JSON.parse(await readFile('tests/workbook-lesson.json', 'utf8')) }),
    )
  await p.goto(url)
  await click('还没有账号？创建账号')
  await p.fill('[name=username]', '空白卷测试')
  await p.fill('[name=password]', randomUUID())
  await p.locator('form button').click()
  await wait('.dropzone')
  await shot('home')
  await upload({ name: '小学综合练习.png', mimeType: 'image/png', buffer: src })
  await shot('editor')
  await click('原卷')
  await shot('original')
  // Even with the photograph visible the exported sheet must be typeset.
  await download('本页 PNG', 'blank.png')
  await click('空白卷')
  const { data: pixels, info } = await sharp(out + '/blank.png')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  assert.equal(info.height, 4096)
  assert.equal(info.width, Math.round((4096 * 1600) / 2200))
  let print = 0
  for (let i = 0; i < pixels.length; i += 3) {
    if (pixels[i] !== pixels[i + 1] || pixels[i] !== pixels[i + 2])
      assert.fail('source pen or photo leaked')
    if (pixels[i] < 180) print++
  }
  assert(print > 20000 && print < info.height * info.width * 0.15)
  await download('整卷 PDF', 'blank.pdf')
  await p.locator('.proof-list button').first().click()
  await p.getByLabel('校对文字').fill('文字校对测试')
  await click('保存校对')
  await p.getByText('文字校对测试').waitFor()
  await p.getByTitle('撤销', { exact: true }).click()
  await p.getByTitle('重做', { exact: true }).click()
  await p.getByTitle('撤销', { exact: true }).click()
  await click('习题讲解')
  const task = p.locator('.task-list button')
  await task
    .filter({ hasText: /26.*18/ })
    .first()
    .click()
  await wait('.number-line')
  await click('播放讲解')
  await wait('.jump-path')
  await click('暂停')
  await p.waitForTimeout(1100)
  await shot('math')
  await click('下一步')
  await click('下一步')
  await wait('.lesson-final')
  assert.match(await p.locator('.lesson-final').innerText(), /44/)
  await p.keyboard.press('Escape')
  await task.filter({ hasText: /9.*6/ }).first().click()
  await wait('.demo-groups')
  assert.equal(await p.locator('.demo-group').count(), 9)
  await p.keyboard.press('Escape')
  if (liveLesson)
    p.on('response', async (r) => {
      if (r.url().endsWith('ai/lesson') && r.ok())
        await writeFile(out + '/lesson.json', JSON.stringify(await r.json()))
    })
  await task.filter({ hasText: /7.*5/ }).first().click()
  await p.locator('.lesson-player,dialog .warning').waitFor({ timeout: 300000 })
  assert.equal(await p.locator('dialog .warning').count(), 0)
  console.log('lesson', liveLesson ? 'live' : 'fixture', await p.locator('.lesson-header').innerText())
  await p.locator('.lesson-track button').last().click()
  await wait('.lesson-final')
  assert.equal(await p.locator('.demo-match path').count(), 3)
  await p.waitForTimeout(1400)
  await shot('matching')
  await p.keyboard.press('Escape')
  await p.reload()
  await wait('.blank-sheet')
  await wait('.blank-export .primary:enabled')
  assert.equal(captures, 1)
  await p.setViewportSize({ width: 390, height: 850 })
  await shot('mobile')
  await fit()
  // On phones the editor has its own back button instead of the global nav.
  await p.getByTitle('返回',{exact:true}).first().click()
  await wait('.dropzone')
  await fit()
  await p.setViewportSize({ width: 1350, height: 910 })
  const pdf = await PDFDocument.create()
  const first = pdf.addPage([480, 660])
  first.drawImage(await pdf.embedPng(src), { x: 0, y: 0, width: 480, height: 660 })
  const second = pdf.addPage([660, 480])
  second.drawText('2 + 3 = ______', { x: 65, y: 340, size: 32 })
  second.drawLine({
    start: { x: 65, y: 295 },
    end: { x: 566, y: 295 },
    thickness: 1,
    color: rgb(0.15, 0.25, 0.4),
  })
  const note = pdf.context.obj({
    Type: 'Annot',
    Subtype: 'Ink',
    Rect: [190, 330, 245, 390],
    InkList: [[200, 375, 230, 375, 200, 365, 226, 359, 230, 341, 200, 341]],
    C: [1, 0, 0],
    Border: [0, 0, 4],
    F: 4,
  })
  second.node.set(PDFName.of('Annots'), pdf.context.obj([pdf.context.register(note)]))
  const bytes = Buffer.from(await pdf.save())
  await upload({ name: '混排.pdf', mimeType: 'application/pdf', buffer: bytes })
  await p.getByTitle('下一页').click()
  await wait('.blank-export .primary:enabled')
  await shot('landscape')
  await download('整卷 PDF', 'mixed.pdf')
  await download('整卷图片 ZIP', 'mixed.zip')
  const verify = await PDFDocument.load(await readFile(out + '/mixed.pdf'))
  const sizes = verify.getPages().map((x) => [x.getWidth(), x.getHeight()])
  assert.deepEqual(sizes, [
    [480, 660],
    [660, 480],
  ])
  console.log('PDF points', sizes)
  const db = new DatabaseSync(database, { readOnly: true })
  assert.equal(db.prepare('select count(*) n from mistakes').get().n, 0)
  db.close()
  assert.deepEqual(errors, [])
  console.log('WORKBOOK PASS')
} catch (e) {
  console.log('errors', errors, (await p.locator('body').innerText()).slice(-500))
  await shot('failure')
  throw e
} finally {
  await browser.close()
  app.close()
}
