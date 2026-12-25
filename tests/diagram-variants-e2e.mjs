import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { PDFDocument } from 'pdf-lib'
import sharp from 'sharp'
import { createApp } from '../server/index.mjs'
import { config } from '../server/config.mjs'

await mkdir('scratch', { recursive: true })
const dir = await mkdtemp('scratch/diagram-variants-')
const app = createApp({
  ...config({}),
  database: dir + '/test.sqlite',
  allowRegistration: true,
  secureCookie: false,
  deepseek: { apiKey: '', model: 'test', vision: false },
})
app.listen(0, '127.0.0.1')
await once(app, 'listening')
const base = 'http://127.0.0.1:' + app.address().port
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (process.platform === 'win32'
      ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
      : '/usr/bin/chromium'),
})
const page = await browser.newPage({
  viewport: { width: 402, height: 874 },
  hasTouch: true,
  isMobile: true,
})
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(12000)
const label = (s) => page.getByText(s, { exact: true }).first()
try {
  await page.goto(base)
  await label('还没有账号？创建账号').click()
  await page.fill('[name=username]', '图题验收')
  await page.fill('[name=password]', randomUUID())
  await page.locator('form button').click()
  await page.locator('.dropzone').waitFor()
  const session = await (
    await page.request.get(base + '/api/session', { headers: { 'X-Shiti-Request': '1' } })
  ).json()
  const headers = {
    'X-Shiti-Request': '1',
    'X-Shiti-User': session.user.id,
    'Content-Type': 'application/json',
  }
  const picture = await sharp({
    create: { width: 320, height: 180, channels: 3, background: '#ff0000' },
  })
    .jpeg()
    .toBuffer()
  const samples = [
    '读一读，写一写。（左图：人民币纸币和硬币）____元；（右图：人民币纸币和硬币）____元。',
    '下面是“A市—E市”沿线各大站的火车里程表。\nA市—B市185千米，A市—C市423千米，A市—D市650千米，A市—E市916千米。\n(1)B市到C市有多少千米？画一画，算一算。\n(2)B市到E市有多少千米？',
    '在点子图上画一个钝角。',
    '看图求圆的面积。',
  ]
  for (let i = 0; i < samples.length; i++) {
    const r = await page.request.put(base + '/api/mistakes/diagram' + i, {
      headers,
      data: {
        sourceId: 'synthetic',
        sourceName: '图题合成验收',
        subject: '数学',
        pageNo: 1,
        prompt: samples[i],
        picture: picture.toString('base64'),
        width: 320,
        height: 180,
      },
    })
    assert.equal(r.status(), 200, await r.text())
  }
  await label('错题本').click()
  await page.locator('.history .note').first().waitFor()
  await label('全选').click()
  await label('变式小卷').click()
  await page.locator('.mini-editor').waitFor()
  const imgs = page.locator('img[alt="新生成的题干与题图"]')
  assert.equal(await imgs.count(), 4)
  for (const img of await imgs.all()) {
    const data = (await img.getAttribute('src')).split(',')[1]
    const meta = await sharp(Buffer.from(data, 'base64')).metadata()
    assert.ok(meta.height > 100)
    const rgb = await sharp(Buffer.from(data, 'base64')).resize(200, 200).removeAlpha().raw().toBuffer()
    assert.ok([...rgb].some((v) => v < 100))
    for (let i = 0; i < rgb.length; i += 3)
      assert.ok(!(rgb[i] > 180 && rgb[i + 1] < 60 && rgb[i + 2] < 60), 'original red fixture leaked')
  }
  await page.screenshot({ path: dir + '/phone-variants.png', fullPage: true })
  await label('保存并排版').click()
  await page.locator('.preview img').first().waitFor()
  const printable = await page.locator('.preview img').first().getAttribute('src')
  assert.ok(printable.startsWith('data:image/jpeg'))
  await page.screenshot({ path: dir + '/phone-paper.png', fullPage: true })
  await page.setViewportSize({ width: 1080, height: 645 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: dir + '/tablet-paper.png', fullPage: true })
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载 PDF' }).click()
  const file = dir + '/worksheet.pdf'
  await (await download).saveAs(file)
  const pdf = await PDFDocument.load(await readFile(file))
  assert.ok(pdf.getPageCount() >= 1)
  const saved = await page.request.get(base + '/api/papers', { headers })
  assert.equal(saved.status(), 200)
  assert.equal(errors.length, 0, errors.join('\n'))
  console.log(
    'PASS: three visual variants, phone and tablet, PDF ' + pdf.getPageCount() + ' page(s); ' + dir,
  )
} finally {
  await browser.close()
  app.close()
}
