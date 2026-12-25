// Run after build. --live opts in to sending only the two generated pages.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { config } from '../server/config.mjs'
import { createApp } from '../server/index.mjs'
import { sheets, pages, joined } from './structured-fixture.mjs'

const live = process.argv.includes('--live')
const options = config()
await mkdir('scratch', { recursive: true })
const dir = await mkdtemp('scratch/structured-')
const database = dir + '/test.sqlite'
console.log(dir, live ? 'live' : 'fixture')
const listen = async (server) => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
const mock = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const { messages } = JSON.parse(raw)
  const guide = messages[0].content,
    data = messages[1].content
  let out
  if (guide.includes('sameQuestion')) out = joined
  else if (guide.includes('items')) {
    const img = sharp(Buffer.from(data[1].image_url.url.split(',')[1], 'base64'))
    // The table in the upper right is unique to the first synthetic page.
    const sample = await img
      .resize(300, 425)
      .extract({ left: 175, top: 62, width: 94, height: 72 })
      .greyscale()
      .raw()
      .toBuffer()
    out = pages[sample.some((v) => v < 145) ? 0 : 1]
  } else if (guide.includes('checks')) {
    const items = JSON.parse(data)
    out = { checks: items.map(() => true), matches: items.map(() => null) }
  } else out = pages[0].items[data[0].text.includes('多少本？') && data[0].text.includes('一共') ? 1 : 0]
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }))
})
if (!live)
  options.deepseek = {
    endpoint: await listen(mock),
    model: 'test',
    apiKey: 'synthetic-only',
    vision: true,
    maxTokens: 8192,
    timeoutMs: 9000,
  }
const app = createApp({ ...options, database, secureCookie: false, allowRegistration: true })
const base = await listen(app)
const db = new DatabaseSync(database, { readOnly: true })
const count = (table) => db.prepare('SELECT count(*) AS n FROM ' + table).get().n
const errors = []
let browser, p
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--disable-background-networking'],
  })
  p = await browser.newPage({ viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true })
  p.setDefaultTimeout(8500)
  p.on('pageerror', (e) => errors.push(e.message))
  const byText = (t) => p.getByText(t, { exact: true }).first()
  const el = (sel) => p.locator(sel).first()
  const shot = async (n) => {
    await p.waitForTimeout(180)
    await p.screenshot({ path: dir + '/' + n + '.png' })
  }
  const requests = []
  p.on('response', async (r) => {
    const path = new URL(r.url()).pathname
    if (/\/ai\/scan/.test(path)) {
      requests.push(path)
      const body = await r.json().catch(() => ({}))
      console.log(
        path,
        r.status(),
        body.items?.map((q) => [q.sourceNumber, q.verdict, q.flow || '', q.parts?.length || 0]),
      )
    }
  })
  await p.goto(base)
  await byText('还没有账号？创建账号').click()
  await p.fill('[name=username]', '合成验收')
  await p.fill('[name=password]', randomUUID())
  await el('form button').click()
  await el('.dropzone').waitFor()
  if (!live)
    await p.route('**/api/ai/group', (r) =>
      r.fulfill({
        json: {
          autoApply: true,
          pageMetas: [1, 2].map((pageNo) => ({ subject: '数学', pageNo, pageTotal: 2 })),
          groups: [
            {
              action: 'create',
              title: '小学数学练习卷（合成）',
              subject: '数学',
              pageIndices: [0, 1],
              insertAt: 'end',
            },
          ],
        },
      }),
    )
  const files = (await sheets()).map((buffer, i) => ({
    name: '合成数学练习卷' + (i + 1) + '.jpg',
    mimeType: 'image/jpeg',
    buffer,
  }))
  const chooser = p.waitForEvent('filechooser')
  await byText('批改作业').click()
  await (await chooser).setFiles(files)
  await el('.workspace.review, .group-modal').waitFor({ timeout: live ? 280000 : 42000 })
  if (await el('.group-modal').isVisible()) {
    const confirm = p.locator('.group-modal button.primary').last()
    await confirm.click()
    await el('.workspace.review').waitFor({ timeout: 280000 })
  }
  await shot('phone')
  assert.deepEqual(errors, [])
  assert.equal(await p.locator('.question').count(), 5)
  assert.equal(await p.locator('.qbox').count(), 3)
  assert.equal(count('mistakes'), 0)
  assert.equal(requests.filter((path) => path.endsWith('scan-pair')).length, 1)
  const state = await el('.scan-state').textContent()
  console.log(state)
  assert.match(state, /对 3 · 错 2/)
  assert.equal(await p.locator('.question input:checked').count(), 2)
  const box = (n) => p.locator('.qbox').filter({ hasText: n }).first()
  const current = async (n) => assert((await el('.question.current .q-no').textContent()).includes(n))
  const tab = (name) => p.getByRole('tab', { name })
  const position = async () =>
    p.evaluate(() => [scrollY, document.querySelector('.viewer').scrollLeft, visualViewport.scale])
  const tap = async (loc, twice = false) => {
    const r = await loc.boundingBox()
    const x = r.x + r.width * 0.54,
      y = r.y + r.height * 0.52
    assert(
      x >= 0 && x < p.viewportSize().width && y > 0 && y < p.viewportSize().height,
      JSON.stringify(r),
    )
    await p.touchscreen.tap(x, y)
    if (twice) await p.touchscreen.tap(x, y)
  }
  await tap(box('四-1'))
  await current('四-1')
  await tap(box('四-2').locator('.qstamp'))
  await current('四-2')
  assert((await tab(/查看原卷/).getAttribute('aria-selected')) === 'true')
  assert.equal(await p.locator('.shared-material').count(), 1)
  await p.waitForTimeout(400)
  await tap(box('四-1').locator('.qstamp'), true)
  await el('.mobile-pane-list .question.current').waitFor()
  await current('四-1')
  assert.match(await el('.question.current .review-stem').textContent(), /图书角|故事书.*15/)
  await shot('phone-analysis')
  const visible = await el('.question.current').boundingBox()
  assert(visible.y >= 88 && visible.y < 610, JSON.stringify(visible))
  await tab(/查看原卷/).tap()
  const touch = await p.context().newCDPSession(p)
  const swipe = async (dx, y = 605, dy = 0) => {
    const x = dx < 0 ? 280 : 110
    const send = (type, fraction) => touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{x:x+dx*fraction,y:y+dy*fraction}],
    })
    await send('touchStart',0)
    for (let step=1; step<=5; step++) {
      await p.waitForTimeout(35)
      await send('touchMove',step/5)
    }
    await p.waitForTimeout(80)
    await send('touchEnd',1)
    await p.waitForTimeout(100)
  }
  const onPage = async n => {
    assert((await el('.page-chip[aria-current=page]').textContent()).includes('第 '+n+' 页'))
    assert(await el('.board img[alt="原卷第 '+n+' 页"]').isVisible())
  }
  await swipe(130)
  await onPage(1)
  await swipe(-30)
  await onPage(1)
  await tap(box('5'))
  await swipe(-145, (await box('5').boundingBox()).y+32)
  await onPage(2)
  await current('5')
  await shot('phone-swiped')
  await swipe(-135)
  await onPage(2)
  await swipe(140)
  await onPage(1)
  await current('5')
  await el('.frame-toggle').tap()
  await el('.board.manual').waitFor()
  await swipe(-110, 550, 32)
  await onPage(1)
  assert.equal(await p.locator('.question').count(),6)
  await tab(/分析/).tap()
  await el('.question.current [title="移除选框"]').tap()
  await tab(/查看原卷/).tap()
  await el('.page-chip:nth-child(2)').tap()
  await tap(box('5'))
  await current('5')
  await el('[title="放大"]').tap()
  await byText('125%').waitFor()
  await swipe(130)
  await onPage(2)
  await p.evaluate(() => {
    window.scrollTo(0, 97)
    document.querySelector('.viewer').scrollTo(50, 0)
  })
  await p.waitForTimeout(400)
  const before = await position()
  await tap(box('5'), true)
  await el('.mobile-pane-list .question.current').waitFor()
  await current('5')
  assert.equal(await p.locator('.question.current .question-pages button').count(), 2)
  await shot('continuation-analysis')
  assert.equal(await p.locator('dialog[open]').count(), 0)
  await tab(/查看原卷/).tap()
  await shot('return')
  assert.deepEqual(await position(), before)
  assert.equal(before[2], 1)
  assert((await el('.page-chip.active').innerText()).includes('2'))
  await current('5')
  await el('[title="缩小"]').tap()
  await p.evaluate(() => window.scrollTo(0, 0))
  const dragTouch = async (loc, dy, hold = 0) => {
    const r = await loc.boundingBox()
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    const send = (type, d) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + d }],
      })
    await send('touchStart', 0)
    if (hold) await p.waitForTimeout(hold)
    if (dy) await send('touchMove', dy)
    await send('touchEnd', dy)
  }
  await dragTouch(box('6'), 0, 560)
  await current('5')
  await dragTouch(box('6'), -80)
  await current('5')
  await p.waitForTimeout(400)
  await p.setViewportSize({ width: 1080, height: 645 })
  await p.waitForTimeout(220)
  await el('.page-chip').tap()
  await el('.viewer').evaluate((v) => v.scrollTo(0, 180))
  await p.waitForTimeout(150)
  await tap(box('四-1'))
  await current('四-1')
  await tap(box('四-2').locator('b'))
  await current('四-2')
  await tap(box('四-1'), true)
  await current('四-1')
  await shot('tablet')
  assert((await el('.viewer').isVisible()) && (await el('.question.current').isVisible()))
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  const region = await box('四-1').boundingBox()
  await dragTouch(el('.qbox.focused .se'), 14)
  assert((await box('四-1').boundingBox()).height > region.height)
  await el('.viewer').evaluate((v) => v.scrollTo(0, 0))
  await byText('手动框选').click()
  const board = await el('.board').boundingBox()
  await p.mouse.move(board.x + 35, board.y + 82)
  await p.mouse.down()
  await p.mouse.move(board.x + 285, board.y + 116, { steps: 6 })
  await p.mouse.up()
  assert.equal(await p.locator('.question').count(), 6)
  await el('.question.current [title="移除选框"]').click()
  if (!live) {
    // Re-scan the continuation alone. The first page must come from the
    // existing result; neither the resized question nor the join may duplicate.
    await el('.page-chip:nth-child(2)').tap()
    const paired = p.waitForResponse((r) => r.url().endsWith('/ai/scan-pair'))
    await byText('重批本页').click()
    await paired
    await p.locator('.progress').waitFor({ state: 'hidden', timeout: 25000 })
    assert.equal(requests.filter((path) => path.endsWith('/scan')).length, 3)
    assert.equal(await p.locator('.question').count(), 5)
    assert.equal(await p.locator('.qbox').count(), 3)
    await tap(box('5'))
    await el('.question.current .q-erase').click()
    await byText('续题 · 第 2 页').click()
    const part = await el('.eraser').boundingBox()
    await p.mouse.move(part.x + 10, part.y + 10)
    await p.mouse.down()
    await p.mouse.move(part.x + 32, part.y + 24, { steps: 3 })
    await p.mouse.up()
    assert(await byText('撤销').isEnabled())
    await byText('完成').click()
    await el('.page-chip').tap()
    assert((await box('四-1').boundingBox()).height > region.height)
    await p.setViewportSize({ width: 1360, height: 900 })
    await el('.viewer').evaluate((v) => v.scrollTo(0, 220))
    await box('四-1').click()
    const active = await el('.qbox.focused').boundingBox()
    const x = active.x + active.width / 2,
      y = active.y + active.height / 2
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + 18, y + 8, { steps: 6 })
    await p.mouse.up()
    assert((await el('.qbox.focused').boundingBox()).x > active.x + 10)
  }
  await byText('将 2 道错题存入错题本').click()
  await p.waitForFunction(
    () => location.hash.includes('book') || document.body.innerText.includes('已收录'),
  )
  assert.equal(count('mistakes'), 2)
  const records = db.prepare('SELECT detail,height FROM annotations JOIN mistakes USING(owner,id)').all()
  assert.equal(records.length, 2)
  assert(records.every((row) => JSON.parse(row.detail).parts.length && row.height > 300))
  if (!live) assert(records.some((r) => JSON.parse(r.detail).editedCrop))
  await el('.history .note').waitFor()
  assert.equal(await p.locator('.history .note').count(), 2)
  await el('.split-cta button').click()
  await el('.preview-sheet img').waitFor()
  await byText('调整题序').click()
  await el('.generate .mini canvas').waitFor()
  const heights = await p
    .locator('.generate .mini canvas')
    .evaluateAll((all) => all.map((c) => c.height))
  assert.equal(heights.length, 2)
  assert(heights.every((h) => h > 300))
  await shot('practice')
  const download = p.waitForEvent('download')
  await p.getByRole('button', { name: '下载 PDF', exact: true }).click()
  await (await download).saveAs(dir + '/practice.pdf')
  assert.deepEqual(errors, [])
  console.log('PASS: 402x874, 1080x645, 5 questions, 2 saved with context')
} catch (e) {
  if (p) await p.screenshot({ path: dir + '/failure.png' }).catch(() => {})
  console.log('Page errors', errors)
  throw e
} finally {
  await browser?.close()
  db.close()
  app.close()
  if (!live) mock.close()
}
