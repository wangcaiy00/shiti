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
const live = process.argv.includes('--live')
const app = createApp({
  ...config(live?process.env:{}),
  database: dir + '/test.sqlite',
  allowRegistration: true,
  secureCookie: false,
  ...(!live && {deepseek: { apiKey: '', model: 'test', vision: false }}),
})
app.listen(0, '127.0.0.1')
await once(app, 'listening')
const base = 'http://127.0.0.1:' + app.address().port
const browser = await chromium.launch({
  args:['--disable-background-networking'],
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
const plans=[]
await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
page.on('response',async response=>{
  if(response.url().endsWith('/api/ai/variations')) {
    const result=await response.json().catch(()=>({}))
    plans.push({status:response.status(),kinds:result.items?.map(x=>x.kind||'fallback')})
  }
})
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
  const plain = [
    '闰年有（ ）天，平年有（ ）天，平年共几个星期零几天？',
    '判断题：7角3分＝0.73元。（ ）',
    '一桶豆油连桶重42.6千克，倒出一半后连桶重22.3千克。空桶重多少千克？',
  ]
  const samples = [
    ...plain,
    '看图，观察长方体。从上面看，应该选择哪个图形？',
    '数一数下面的图中一共有几个正方形、长方形、三角形和圆形。',
    '文具店价签上有尺子、铅笔、笔记本和文具盒。比一比，哪件文具比另一件贵多少元？',
    '找出下图中一组互相平行的线段和一组互相垂直的线段。',
    '下面是四种水果的统计表，苹果、梨、橘子、草莓哪种最多，哪种最少，苹果和草莓一共有几个？',
    '下图是孩子们最喜欢的运动，分别是跑步、游泳、跳远、打篮球。喜欢哪项的人最多？最少？喜欢跑步和游泳的共有几人？',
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
  const started=Date.now()
  await label('变式小卷').click()
  await page.locator('.mini-editor').waitFor()
  await page.locator('.mini-editor .checking').waitFor({state:'hidden',timeout:90000})
  const duration=Date.now()-started
  if(live) {
    assert.equal(plans.length,Math.ceil(samples.length/5))
    assert.ok(plans.every(r=>r.status===200&&r.kinds.length))
    console.log('Structured plans:',JSON.stringify(plans))
  }
  const cards=page.locator('.mini-editor section')
  assert.equal(await cards.count(),samples.length)
  assert.equal(await page.locator('.mini-editor [role=alert]').count(),0)
  for(const card of await cards.all()){
    assert.ok(await card.locator('textarea.variant-answer').inputValue())
    assert.ok(await card.locator('textarea[aria-label^="变式题"]').inputValue())
  }
  const survey=cards.filter({hasText:'编辑类别与数量'}).filter({hasText:'跑步'}).first()
  await survey.locator('.variant-controls summary').click()
  const amount=survey.locator('input[aria-label="跑步数量"]')
  const answer=survey.locator('.variant-answer')
  const before=await answer.inputValue()
  const previousPicture=await survey.locator('.variant-img img').getAttribute('src')
  const amounts=await survey.locator('input[type=number]').evaluateAll(els=>els.map(e=>Number(e.value)))
  const value=Array.from({length:16},(_,i)=>16-i).find(n=>!amounts.includes(n))
  await amount.fill(String(value))
  await amount.press('Enter')
  assert.notEqual(before,await answer.inputValue())
  assert.ok(previousPicture!==await survey.locator('.variant-img img').getAttribute('src'))
  await survey.getByText('调整排列',{exact:true}).click()
  await survey.locator('.variant-controls summary').click()
  await page.waitForTimeout(220)
  const imgs = page.locator('img[alt="新生成的题干与题图"]')
  assert.equal(await imgs.count(), samples.length-plain.length)
  for (const img of await imgs.all()) {
    const data = (await img.getAttribute('src')).split(',')[1]
    const meta = await sharp(Buffer.from(data, 'base64')).metadata()
    assert.ok(meta.height > 100)
    const rgb = await sharp(Buffer.from(data, 'base64')).resize(200, 200).removeAlpha().raw().toBuffer()
    assert.ok([...rgb].some((v) => v < 100))
    for (let i = 0; i < rgb.length; i += 3)
      assert.ok(!(rgb[i] > 180 && rgb[i + 1] < 60 && rgb[i + 2] < 60), 'original red fixture leaked')
  }
  for(const [device,width,height] of [['phone',402,874],['tablet',1080,645]]) {
    await page.setViewportSize({width,height})
    await page.waitForTimeout(320)
    assert.ok(await cards.evaluateAll(els=>els.every(el=>el.scrollWidth<=el.clientWidth+2)))
    assert.ok(await page.locator('.mini-editor textarea').evaluateAll(els=>els.every(el=>el.scrollHeight<=el.clientHeight+2)))
    assert.ok(await imgs.evaluateAll(els=>els.every(im=>im.naturalWidth && Math.abs(im.naturalWidth/im.naturalHeight-im.clientWidth/im.clientHeight)<.08)))
    await survey.locator('.variant-img').evaluate(e=>e.scrollIntoView({block:'center'}))
    await page.screenshot({path:dir+'/'+device+'-variants.png'})
  }
  await page.setViewportSize({width:402,height:874})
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
  await page.waitForTimeout(600)
  const saved = await page.request.get(base + '/api/papers', { headers })
  assert.equal(saved.status(), 200)
  const {papers}=await saved.json()
  assert.equal(papers.length,1)
  const paper=await (await page.request.get(base+'/api/papers/'+papers[0].id,{headers})).json()
  assert.equal(paper.questions.length,samples.length)
  assert.equal(paper.kind,'variant')
  assert.ok(!paper.settings.answers)
  assert.ok(paper.questions.every(q=>q.text && q.answer && !q.text.includes('回忆原题')))
  assert.equal(paper.questions.filter(q=>q.figure?.items.length).length,samples.length-plain.length)
  assert.match(paper.questions.find(q=>q.text.includes('闰年')).answer,/366；365；52；1/)
  const proposition=paper.questions.find(q=>q.text.includes('角')&&q.text.includes('元')&&!q.figure)
  assert.match(proposition.answer,/^[√×]/)
  const weight=paper.questions.find(q=>q.text.includes('空桶'))
  const [whole,after]=weight.text.match(/\d+(?:\.\d+)?/g).map(x=>Math.round(+x*10))
  assert.ok(weight.answer.endsWith((2*after-whole)/10+'（千克）。'))
  const graph=paper.questions.find(q=>q.figure.data?.kind==='pictograph')
  const data=graph.figure.data
  assert.equal(data.values[data.labels.indexOf('跑步')],value)
  assert.equal(graph.figure.items.filter(it=>!['lines','label'].includes(it.icon)).length,data.values.reduce((a,b)=>a+b))
  assert.equal(graph.text.match(/（\s*）/g).length,5)
  const [i,j]=data.pair
  assert.ok(graph.answer.includes('＝'+(data.values[i]+data.values[j])+'人'))
  assert.equal(errors.length, 0, errors.join('\n'))
  console.log(
    'PASS: '+samples.length+' variants including '+(samples.length-plain.length)+' diagrams in '+duration+'ms, phone and tablet, PDF ' + pdf.getPageCount() + ' page(s); ' + dir,
  )
} finally {
  await browser.close()
  app.close()
}
