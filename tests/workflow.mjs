import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { PDFDocument, rgb } from 'pdf-lib'
import { createServer } from 'vite'

const server = process.env.APP_URL
  ? null
  : await createServer({ mode: 'test', server: { host: '127.0.0.1', port: 4321 } })
await server?.listen()
const url = process.env.APP_URL || server.resolvedUrls.local[0]
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
try {
  const p = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    offline: url.startsWith('file:'),
  })
  p.setDefaultTimeout(8000)
  const exceptions = []
  p.on('pageerror', (err) => exceptions.push(err.message))
  p.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text())
  })
  await mkdir('scratch', { recursive: true })
  const text = (s) => p.getByText(s, { exact: true }).first()
  const click = (s) => text(s).click()
  const el = (s) => p.locator(s)
  const wait = (s) => el(s).first().waitFor()
  const load = async (files) => {
    await el('input[type=file]').setInputFiles(files)
    await wait('.board')
  }
  const drag = async (x, y, a, b) => {
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(a, b, { steps: 8 })
    await p.mouse.up()
  }
  const screen = async (name) => p.screenshot({ path: 'scratch/' + name + '.png', fullPage: true })
  const fits = async () =>
    assert.equal(await p.evaluate(() => document.body.scrollWidth <= innerWidth), true)
  const layout = async () => {
    await wait('.preview img')
    await p.waitForFunction(() => document.querySelector('.generate .cta .primary:enabled'))
  }
  if (url.startsWith('file:')) {
    // The managed test browser disallows file: navigation. Only fulfill the
    // top-level document from disk, with every network request offline.
    const document = await readFile(new URL(url))
    await p.route('https://offline.invalid/', (route) =>
      route.fulfill({ body: document, contentType: 'text/html; charset=utf-8' }),
    )
    await p.goto('https://offline.invalid/')
  } else await p.goto(url)
  if (!url.startsWith('file:')) {
    await click('还没有账号？创建账号')
    await el('[name=username]').fill('测试' + Date.now())
    await el('[name=password]').fill('test-only-credential')
    await click('注册并登录')
  }
  await wait('.dropzone')
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 850 })
    await fits()
  }
  await click('使用帮助')
  await wait('dialog')
  await p.keyboard.press('Escape')
  await el('input[type=file]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('test'),
  })
  await wait('.toast')
  assert.match(await el('.toast').innerText(), /格式|类型/)
  await el('.toast button').click()
  await click('体验示例')
  await wait('.qbox')
  const checkCrops = async (expected) => {
    const boxes = await el('.qbox').evaluateAll((nodes) =>
      nodes.map((e) => [parseFloat(e.style.top), parseFloat(e.style.height)]),
    )
    assert.equal(boxes.length, expected.length)
    boxes.forEach(([y, h], i) => {
      // Ensure the stem AND answer choices fit within each region but
      // the adjacent question does not.
      const base = (490 + expected[i] * 205) / 22
      assert(
        y < base - 1.4 && y > base - 5 && y + h > base + 3.55 && y + h < base + 7.8,
        JSON.stringify([y, h, base]),
      )
    })
  }
  await checkCrops([0, 2, 4, 5])
  const chooser = p.waitForEvent('filechooser')
  await el('[title="追加试卷页"]').click()
  await (await chooser).setFiles('public/samples/english.jpg')
  await text('2 / 2').waitFor()
  await checkCrops([1, 2, 6])
  await el('[title="移除本页"]').click()
  await click('确认移除')
  await text('1 / 1').waitFor()
  await checkCrops([0, 2, 4, 5])
  await click('手动框选')
  const board = await el('.board').boundingBox()
  const { x, y, width: w, height: h } = board
  await drag(x + w * 0.09, y + h * 0.29, x + w * 0.89, y + h * 0.36)
  assert.equal(await el('.question').count(), 5)
  const handle = await el('.qbox.focused .se').boundingBox()
  await drag(handle.x + 5, handle.y + 5, handle.x - 35, handle.y + 15)
  assert((await el('.qbox.focused').boundingBox()).width < w * 0.79)
  await el('.question.current .icon').click()
  assert.equal(await el('.question').count(), 4)
  await click('擦除')
  const rect = await el('.eraser').boundingBox()
  await drag(rect.x + 10, rect.y + 10, rect.x + 30, rect.y + 30)
  await click('撤销')
  assert(await text('撤销').isDisabled())
  await click('完成')
  await el('.question input').last().uncheck()
  const singleRedo = async () =>
    url.startsWith('file:') ? el('.cta .primary').click() : click('单卷重做')
  await singleRedo()
  await layout()
  await click('调整题序')
  await el('[title="下移"]').first().click()
  await click('排版设置')
  await el('.field input').fill('第一次复习')
  await click('宽松')
  await el('.option input').last().check()
  await layout()
  await p.reload()
  await layout()
  assert.equal(await el('.field input').inputValue(), '第一次复习')
  assert.equal(await el('.space .chosen').innerText(), '宽松')
  await click('工作台')
  for (const [name, expected] of [
    ['english', [1, 2, 6]],
    ['physics', [0, 3, 5]],
    ['chinese', [0, 1, 4, 6]],
  ]) {
    await load('public/samples/' + name + '.jpg')
    await checkCrops(expected)
    await click('工作台')
  }
  console.log('All four sample sheets, resizing, eraser, validation and persistence passed')
  const pdf = await PDFDocument.create()
  for (const name of ['math', 'english']) {
    const img = await pdf.embedJpg(await readFile('public/samples/' + name + '.jpg'))
    const sheet = pdf.addPage([595, 842])
    sheet.drawImage(img, { x: 0, y: 0, width: 595, height: 842 })
  }
  const vector = pdf.addPage([595, 842])
  for (let i = 0; i < 4; i++) {
    const y = 730 - i * 80
    vector.drawText(i + 1 + '. This is question ' + (i + 1) + '. Choose the best answer.', {
      x: 40,
      y,
      size: 14,
    })
    const stroke = (x1, y1, x2, y2) =>
      vector.drawLine({
        start: { x: x1, y: y + y1 },
        end: { x: x2, y: y + y2 },
        thickness: 2,
        color: rgb(0.9, 0.1, 0.1),
      })
    if (i % 2 === 0) {
      stroke(460, 19, 486, -6)
      stroke(460, -6, 486, 19)
    } else {
      stroke(460, 10, 470, -5)
      stroke(470, -5, 496, 22)
    }
  }
  await load({
    name: '数学复习资料.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await pdf.save()),
  })
  assert.equal(await el('.question').count(), 9)
  await el('[title=下一页]').click()
  await checkCrops([1, 2, 6])
  await el('[title=下一页]').click()
  assert.equal(await el('.qbox').count(), 2)
  await singleRedo()
  await layout()
  assert((await el('.preview img').count()) > 1)
  const [download] = await Promise.all([p.waitForEvent('download'), click('下载 PDF')])
  await download.saveAs('scratch/check.pdf')
  const result = await PDFDocument.load(await readFile('scratch/check.pdf'))
  assert.equal(result.getPageCount(), await el('.preview img').count())
  assert.equal(Math.round(result.getPage(0).getWidth()), 595)
  const printed = await PDFDocument.load(await p.pdf({ preferCSSPageSize: true, printBackground: true }))
  assert.equal(printed.getPageCount(), result.getPageCount())
  console.log('PDF import, vector pen marks, multi-page export and print passed')
  await click('错题本')
  await wait('.note')
  assert.equal(await el('.note').count(), 12)
  await el('.selection input').check()
  await el('.basket .primary').click()
  await layout()
  await p.setViewportSize({ width: 390, height: 844 })
  await fits()
  await screen('combined')
  await click('完成并返回工作台')
  await click('查看全部')
  await click('错题组卷')
  assert.equal(await el('.exam-card').count(), url.startsWith('file:') ? 0 : 1)
  await click('原始试卷')
  await el('.card-menu').first().click()
  await click('重命名')
  await el('dialog input').fill('本周复习')
  await click('保存')
  await wait('.exam-card')
  await el('.search input').fill('本周')
  assert.equal(await el('.exam-card').count(), 1)
  await el('.card-menu').first().click()
  await click('删除试卷')
  await click('确认删除')
  await click('工作台')
  await load('scratch/check.pdf')
  assert.equal(await el('.question').count(), 0)
  await fits()
  await click('手动框选')
  const m = await el('.board').boundingBox()
  await drag(m.x + 2, m.y + 60, m.x + m.width - 10, m.y + 140)
  await wait('.qbox')
  await singleRedo()
  await layout()
  await click('完成并返回工作台')
  await load('public/samples/math.jpg')
  await singleRedo()
  if (await el('.mobile-pane-tabs').isVisible()) await click('排版与题序')
  await el('.field input').fill('七年级数学 · 错题练习卷')
  if (await el('.mobile-pane-tabs').isVisible()) await p.getByRole('tab', { name: /试卷预览/ }).click()
  await layout()
  const samplePdf = p.waitForEvent('download')
  await click('下载 PDF')
  await (await samplePdf).saveAs('scratch/sample.pdf')
  console.log('Cross-paper selection, library, red-mark cleanup, mobile manual mode passed')
  assert.deepEqual(exceptions, [])
} finally {
  await browser.close()
  await server?.close()
}
