import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { mkdir, mkdtemp } from 'node:fs/promises'
import assert from 'node:assert/strict'
await mkdir('scratch', { recursive: true })
const out = await mkdtemp('scratch/figure-gallery-')
const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 0 },
  plugins: [
    {
      name: 'diagram-test-page',
      configureServer(v) {
        v.middlewares.use('/__diagram-test', (_, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end('<!doctype html><meta charset="utf-8"><title>小学题图组件测试</title><body></body>')
        })
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (process.platform === 'win32'
      ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
      : '/usr/bin/chromium'),
})
const page = await browser.newPage({ viewport: { width: 1260, height: 850 } })
try {
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/__diagram-test')
  const results = await page.evaluate(async () => {
    const { figureCatalog, createFigureVariant } = await import('/src/diagramVariants.ts')
    const { drawFigure } = await import('/src/figures.ts')
    const { typesetQuestion } = await import('/src/questionLayout.ts')
    document.body.style.cssText =
      'margin:20px;background:#fff;color:#171717;font-family:Arial,"Microsoft YaHei",sans-serif;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px'
    return Object.entries(figureCatalog).map(([id, name]) => {
      const q = createFigureVariant(
        id,
        id === 'dots'
          ? '点子图上画一个钝角'
          : id === 'plane'
            ? '圆的面积'
            : id === 'fraction'
              ? '圆形分数'
              : id === 'probability'
                ? '转盘'
                : '',
      )
      const c = document.createElement('canvas')
      c.width = 500
      c.height = Math.ceil(q.figure.height / 2)
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#111'
      ctx.strokeStyle = '#111'
      drawFigure(ctx, q.figure.items, 0, 0, c.width, c.height, 24, true)
      const pixels = ctx.getImageData(0, 0, c.width, c.height).data
      let ink = 0
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] < 180 && pixels[i + 1] < 180 && pixels[i + 2] < 180) ink++
      const full = typesetQuestion(q.prompt, 1420, undefined, undefined, q.figure)
      const box = document.createElement('section')
      box.style.cssText = 'border:1px solid #dcdfe5;border-radius:8px;padding:12px;break-inside:avoid'
      const heading = document.createElement('strong')
      heading.textContent = name
      box.append(heading)
      c.style.cssText = 'width:100%;height:auto;display:block;margin-top:6px'
      box.append(c)
      const text = document.createElement('p')
      text.textContent = q.prompt
      text.style.cssText = 'font-size:13px;line-height:1.6;margin:4px'
      box.append(text)
      document.body.append(box)
      return { id, ink, height: full.height }
    })
  })
  assert.equal(results.length, 30)
  for (const result of results) assert.ok(result.ink > 30 && result.height > 100, JSON.stringify(result))
  await page.screenshot({ path: out + '/catalog.png', fullPage: true })
  await page.pdf({
    path: out + '/catalog.pdf',
    format: 'A4',
    printBackground: true,
    margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
  })
  console.log('PASS all ' + results.length + ' diagram types rendered: ' + out)
} finally {
  await browser.close()
  await server.close()
}
