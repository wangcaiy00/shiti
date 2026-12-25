// Produce original, graded practice sheets. Each file goes through the same
// detector and cropper as a user-selected JPEG.
import { chromium } from 'playwright-core'
import { writeFile } from 'node:fs/promises'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
const page = await browser.newPage()
import { exams } from '../src/samples.ts'
for (const exam of exams) {
  const url = await page.evaluate(([type, title, header, qs, wrong]) => {
    const c = document.createElement('canvas')
    c.width = 1560
    c.height = 2200
    const g = c.getContext('2d')
    g.fillStyle = '#fff'
    g.fillRect(0, 0, 1560, 2200)
    const font = '"Liberation Serif","Noto Serif CJK SC",serif'
    function label(str, x, y, size = 36, bold = false, max = 1260) {
      g.fillStyle = '#141a21'
      g.font = (bold ? 'bold ' : '') + size + 'px ' + font
      g.fillText(str, x, y, max)
    }
    g.textAlign = 'center'
    label(title, 780, 136, 62, true)
    label(
      '班级  _______________　　　  姓名  _______________　　　  学号  _______________',
      780,
      232,
      32,
    )
    g.textAlign = 'left'
    g.fillRect(95, 280, 1370, 3)
    label(header, 100, 368, 39, true)
    function line(path, color = '#171a22', width = 3) {
      g.strokeStyle = color
      g.lineWidth = width
      g.lineCap = 'round'
      g.stroke(new Path2D(path))
    }
    qs.forEach(([a, b], i) => {
      let y = 490 + 205 * i
      let size = type === 'english' ? 39 : 36
      label(i + 1 + '.  ' + a, 102, y, size, false, 1225)
      label(b, 159, y + 76, size, false, 1170)
      if (type === 'physics' && i === 0) {
        g.save()
        g.translate(1010, y + 30)
        line('M0 36h265M35 36v-93h101v93M136 -10h119l-20 -10m20 10-20 10', undefined, 5)
        label('F', 214, -32, 34, true)
        label('A', 73, 3, 32)
        for (let n = 0; n < 12; n++) line('M' + n * 22 + ' 50l12 -14')
        g.restore()
      }
      g.save()
      g.translate(1385 + (i % 3) * 9, y + 15)
      g.rotate(-0.1 + (i % 4) * 0.065)
      if (wrong.includes(i)) {
        line('M-64 -58 Q-33 -46 61 65M38 -69 Q3 -4 -56 64', '#ed3538', 11)
        line('M-72 -63 Q-30 -45 67 72M45 -79 Q5 -1 -60 72', '#e52b34', 4)
      } else {
        line('M-83 3 Q-48 12 -21 48 Q20 -24 95 -83', '#ee3735', 11)
        line('M-90 0 Q-48 12 -21 49 Q21 -29 109 -93', '#e53333', 4)
      }
      g.restore()
    })
    g.textAlign = 'center'
    label('—    1    —', 780, 2130, 28)
    return c.toDataURL('image/jpeg', 0.94)
  }, exam)
  await writeFile('public/samples/' + exam[0] + '.jpg', Buffer.from(url.split(',')[1], 'base64'))
}
await browser.close()
