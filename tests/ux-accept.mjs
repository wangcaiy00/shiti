import {chromium} from 'playwright-core'
import {config} from '../server/config.mjs'
import {createApp} from '../server/index.mjs'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {once} from 'node:events'
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import sharp from 'sharp'
const root=process.env.SHITI_TEST_DIR||'scratch/ux'
await mkdir(root,{recursive:true})
const dir=await mkdtemp(root+'/case-')
console.log(dir)
const fixtures=process.env.SHITI_FIXTURES||join(process.env.TEMP||'scratch','shiti-ux-acceptance')
const files=['UX_test_1','UX_test_2','UX_handwriting_test'].map(x=>join(fixtures,x+'.jpg'))
const database=dir+'/test.sqlite'
const options=config()
const replay=process.env.SHITI_UX_REPLAY
const capture=async file=>JSON.parse(await readFile(join(replay,file+'.json'),'utf8'))
import {createServer} from 'node:http'
import {PDFDocument} from 'pdf-lib'
const exercises=[
 [['2.6 + 4.2','6.8','6.8'],['5.3 - 2.1','3.1','3.2'],['3 × 4','12','12']],
 [['12 ÷ 3','4','4'],['7.5 - 3.4','4.2','4.1'],['5角8分','5.8元','0.58元']],
 [['9.3 - 7.2','21','2.1']]
]
for(const [i,file] of files.entries())if(!existsSync(file)){
 const height=i===2?400:1500
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="'+height+'"><rect width="100%" height="100%" fill="white"/>'+exercises[i].map(([q,s,a],j)=>{
 const y=i===2?230:j*320+400
 return '<text x="85" y="'+y+'" font-size="54">'+(i<2?i*3+j+1+'. ':'')+q+' = '+s+'</text><text x="925" y="'+y+'" fill="red" font-size="75">'+(s===a?'✓':'×')+'</text>'
}).join('')+'</svg>'
 files[i]=dir+'/input'+i+'.jpg'
 await sharp(Buffer.from(svg)).jpeg().toFile(files[i])
}
let fixture=2,layoutPage=0
const mock=createServer(async(req,res)=>{
 let data=''
 for await(const chunk of req)data+=chunk
 const {messages}=JSON.parse(data)
 const guide=messages[0].content
 const i=fixture
 const items=replay?(await capture(i===2?'hand-1':'math-'+(i+1))).items:exercises[i].map(([left,student,answer],j)=>{
   const suffix=i===1?student:''
   return {prompt:left+' = '+suffix,student:i===1?left+' = '+student:student,answer,explanation:'复算得到'+answer,reason:'',topic:left.includes('角')?'人民币换算':'运算',mark:student===answer||i===2?'tick':'cross',sourceNumber:i<2?String(3*i+j+1):'',diagram:false,confidence:.98,box:i===2?[50,310,970,700]:[60,210+j*215,955,300+j*215]}
 })
 let result
 if(guide.includes('排版员')||guide.includes('印刷内容')&&guide.includes('blocks')){
   const n=layoutPage++%2
   result=replay?await capture('paper-'+(n+1)):{blocks:[{type:'title',text:'数学验收试卷'},{type:'text',text:'合成测试数据 第 '+(n+1)+' 页 / 共 2 页'},...exercises[n].map(([q,s],j)=>({type:'question',text:(n*3+j+1)+'. '+q+' = '+s}))]}
 }else if(guide.includes('checks'))result={checks:items.map(()=>true),matches:items.map(()=>null)}
 else if(guide.includes('items'))result={subject:'数学',items}
 else {
 const input=messages[1].content?.[0]?.text||''
 const q=items.find(q=>input.includes(q.prompt.trim()))||items[0]
 result={...q,studentCorrect:q.mark==='tick'}
 }
 res.writeHead(200,{'content-type':'application/json'})
 res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}))
})
mock.listen(0,'127.0.0.1')
await once(mock,'listening')
options.deepseek={model:'fixture',apiKey:'synthetic-only',endpoint:'http://127.0.0.1:'+mock.address().port,timeoutMs:8000,maxTokens:8192,vision:true}
const app=createApp({...options,database,secureCookie:false,allowRegistration:true})
app.listen(0,'127.0.0.1')
await once(app,'listening')
const base='http://127.0.0.1:'+app.address().port
const db=new DatabaseSync(database,{readOnly:true})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking']})
const p=await browser.newPage({viewport:{width:1080,height:645}})
const errors=[]
p.on('pageerror',e=>{console.error(e.message.slice(0,140));errors.push(e.message)})
p.on('dialog',d=>d.accept())
p.setDefaultTimeout(8000)
const button=s=>p.getByRole('button',{name:s,exact:true}).first()
const click=async s=>await p.getByText(s,{exact:true}).first().click()
const title=s=>p.getByTitle(s,{exact:true}).first().click()
const wait=async(sel,timeout=16000)=>await p.locator(sel).first().waitFor({timeout})
const shot=async name=>{await p.waitForTimeout(250);await p.screenshot({path:dir+'/'+name+'.png'})}
async function signup(){
  await p.goto(base)
  await click('还没有账号？创建账号')
  await p.fill('[name=username]','平板验收')
  await p.fill('[name=password]',randomUUID())
  await p.locator('form button').click()
  await wait('.dropzone')
}
async function upload(label,which){
 const choose=p.waitForEvent('filechooser')
 await click(label)
 await (await choose).setFiles(which.map(i=>files[i]))
}
async function grouping(){
 await p.route('**/api/ai/group',async r=>{
 const pages=r.request().postDataJSON().pages
 await r.fulfill({json:{autoApply:true,pageMetas:pages.map(()=>null),groups:[{action:'create',subject:'数学',title:pages.length===2?'三年级数学验收':'单页练习',pageIndices:pages.map((_,i)=>i),insertAt:'end',targetExamId:'',confidence:1,reason:''}]}})
 })
}

const delay=ms=>p.waitForTimeout(ms)
const nav=async s=>p.locator('nav a').filter({hasText:s}).first().click()
const editTitle=async s=>{await p.getByPlaceholder('错题练习卷').fill(s);await delay(500);await wait('.preview-sheet img')}
const check=async(name)=>{
 await shot(name)
 const width=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
 assert(width<=1,name+' overflow '+width)
}
const mode=async(w,h,name)=>{await p.setViewportSize({width:w,height:h});await check(name)}
const pad=async name=>mode(1080,645,name)
const popup=async name=>{
 await wait('dialog[open]')
 const info=await p.locator('dialog[open]').first().evaluate(d=>{
 const scrollables=[d,...d.querySelectorAll('*')].filter(n=>!['TEXTAREA','SELECT'].includes(n.tagName)&&/(auto|scroll)/.test(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+2)
 const outside=[...d.querySelectorAll('.actions.end button,.modal-footer button,.backup button,.bar:first-child>button.icon')].filter(n=>{const a=n.getBoundingClientRect();return a.top<0||a.bottom>innerHeight+1||a.left<0||a.right>innerWidth+1})
 return [scrollables.map(s=>s.className),outside.map(b=>b.innerText)]
 })
 console.log('modal',name,info)
 await check(name)
 assert(info[0].length<=1&&info[1].length===0,name+' modal')
 await p.keyboard.press('Escape')
}
const download=async(label,file)=>{
 const event=p.waitForEvent('download',{timeout:60000})
 await button(label).click()
 await (await event).saveAs(dir+'/'+file)
 if(file.endsWith('.pdf'))return (await PDFDocument.load(await readFile(dir+'/'+file))).getPageCount()
}
const state=()=>p.locator('.scan-state').innerText()
const nextPage=()=>title('下一页')
const waitCount=async(sel,n)=>p.waitForFunction(([sel,n])=>document.querySelectorAll(sel).length===n,[sel,n],{timeout:16000})
try{
 await signup()
 await grouping()
 await p.route('**/api/ai/variations',r=>r.fulfill({json:{items:[{prompt:'6角7分 = 元',answer:'0.67元'}]}}))
 await p.route('**/api/ai/analyze',r=>r.fulfill({json:{answer:'按相同单位对齐。'.repeat(55)}}))
 await check('home')
 const h=await p.locator('.home-grid').boundingBox()
 console.log('home height',h.height)
 await button('使用帮助').click()
 await popup('help')
 await click('体验示例')
 await wait('.review')
 await p.route('**/api/ai/scan',r=>r.abort(),{times:1})
 await button('AI 批改本页').click()
 await wait('.scan-error')
 assert(!/批改完成|正确率/.test(await state()))
 await check('failed-sample')
 await nav('工作台')
 await upload('手写错题',[2])
 await wait('.scan-state',90000)
 console.log('hand',await state())
 assert.match(await state(),/已入库 1/)
 await check('hand')
 await nav('工作台')
 fixture=0
 let fail2=true
 await p.route('**/api/ai/scan',r=>{
   const n=r.request().postDataJSON().pageNo
   if(n===2&&fail2){fail2=false;return r.abort()}
   fixture=n-1
   return r.continue()
 })
 await upload('上传试卷',[0,1])
 await wait('.scan-error',90000)
 assert(!/批改完成|正确率/.test(await state()))
 await check('partial')
 await click('重试失败页')
 await waitCount('.review .question',6)
 await p.locator('.progress').waitFor({state:'hidden'})
 console.log('dual',await state())
 assert.equal(db.prepare('select count(*) n from mistakes').get().n,4)
 await check('review')
 await title('放大')
 await title('缩小')
 await nextPage()
 await p.locator('.question.current .q-erase').click()
 await wait('.modal-footer')
 const bounds=await p.locator('.eraser').boundingBox()
 await p.mouse.move(bounds.x+12,bounds.y+8);await p.mouse.down()
 await p.mouse.move(bounds.x+50,bounds.y+24,{steps:5});await p.mouse.up()
 await click('撤销')
 assert(await button('撤销').isDisabled())
 await click('完成')
 await p.locator('.question.current [title="移除选框"]').click()
 await click('撤销移除')
 await waitCount('.review .question',6)
 await p.locator('.question.current').first().getByText('校对文字').click()
 await popup('transcription')
 await click('AI 解析')
 await click('生成解析')
 await wait('.answer')
 await popup('analysis')
 await mode(1194,834,'review-landscape')
 await mode(834,1194,'review-tablet')
 // Pad: clicking active question crop image opens full-screen lightbox
 await p.locator('.workspace.review .question.current .mini').click()
 await wait('dialog.lightbox-dialog[open]')
 await check('lightbox-review-tablet')
 await p.locator('dialog.lightbox-dialog .lightbox-close').click()
 await p.locator('dialog.lightbox-dialog').waitFor({state:'hidden'})
 await mode(375,812,'review-iphone-375')
 const [zoomBox375,frameBox375]=await Promise.all([
   p.locator('.review-toolbar .zoom-group').boundingBox(),
   p.locator('.review-toolbar .frame-toggle').boundingBox(),
 ])
 assert(zoomBox375 && frameBox375 && Math.abs(zoomBox375.y-frameBox375.y)<8,'mobile toolbar wrapped at 375px')
 await mode(390,844,'review-phone')
 await pad('review-detail')
 await title('还原空白卷')
 await wait('.blank-export .primary:enabled,.scan-error',60000)
 await check('blank')
 await click('原卷')
 await check('source')
 await click('空白卷')
 const proof=await p.locator('.proof-list').innerText()
 assert(!/6\.8|3\.1|=\s*12/.test(proof))
 await download('本页 PNG','blank.png')
 await nextPage()
 await check('blank-2')
 assert(!/4\.2|5\.8|=\s*4\b/.test(await p.locator('.proof-list').innerText()))
 assert.equal(await download('整卷 PDF','blank.pdf'),2)
 await download('整卷图片 ZIP','blank.zip')
 await p.locator('.proof-list button').last().click()
 await wait('.paper-editor')
 await click('原卷')
 await click('空白卷')
 await click('保存校对')
 await p.getByTitle('撤销',{exact:true}).click()
 await mode(390,844,'blank-phone')
 await mode(834,1194,'blank-tablet')
 await pad('blank-back')
 await nav('工作台')
 await check('recent')
 await mode(402,874,'home-iphone17')
 const recentCardBox=await p.locator('.cards .exam-card').first().boundingBox()
 assert(recentCardBox && recentCardBox.y < 660, 'iPhone 17 home first card too low: '+JSON.stringify(recentCardBox))
 await mode(390,844,'home-phone')
 await mode(834,1194,'home-tablet')
 await pad('home-back')
 await button('我的账号').click()
 await popup('backup')
 await nav('错题本')
 await waitCount('.history .note',4)
 await check('book')
 await p.getByLabel('来源试卷').selectOption({label:'三年级数学验收'})
 await waitCount('.history .note',3)
 // M05: deterministic Grade-3 step-by-step lessons for decimals and RMB unit conversions
 await p.locator('.note').filter({hasText:'7.5'}).first().getByText('分步讲解',{exact:true}).click()
 await wait('.lesson-player')
 assert.equal(await p.locator('.lesson-track button').count(),4)
 await p.locator('.lesson-track button').last().click()
 await wait('.lesson-final')
 assert.match(await p.locator('.lesson-final').innerText(),/4\.1/)
 await mode(402,874,'lesson-iphone17')
 await p.keyboard.press('Escape')
 await pad('book-after-lesson1')
 await p.locator('.note').filter({hasText:'角8分'}).first().getByText('分步讲解',{exact:true}).click()
 await wait('.lesson-player')
 await p.locator('.lesson-track button').last().click()
 await wait('.lesson-final')
 assert.match(await p.locator('.lesson-final').innerText(),/0\.58元/)
 await p.keyboard.press('Escape')
 // M01 + M02 on iPhone 17 (402x874): open exact page 2 Q6 from Mistake Bank and return with filters intact
 await mode(402,874,'book-iphone17')
 const firstNoteBox=await p.locator('.history .note').first().boundingBox()
 assert(firstNoteBox && firstNoteBox.y < 360, 'iPhone 17 mistake card pushed too low: '+JSON.stringify(firstNoteBox))
 // Phone: clicking mistake image in Mistake Bank opens full-screen lightbox (with real zoom & close)
 await p.locator('.history .note .source-picture summary').first().click()
 await p.locator('.history .note .note-crop').first().click()
 await wait('dialog.lightbox-dialog[open]')
 const lbBefore=await p.locator('dialog.lightbox-dialog .lightbox-frame').boundingBox()
 await p.locator('dialog.lightbox-dialog [title="放大"]').click()
 const lbAfter=await p.locator('dialog.lightbox-dialog .lightbox-frame').boundingBox()
 assert(lbBefore && lbAfter && lbAfter.width > lbBefore.width * 1.35, 'lightbox did not zoom: '+JSON.stringify([lbBefore,lbAfter]))
 await check('lightbox-book-iphone17')
 await p.locator('dialog.lightbox-dialog .lightbox-close').click()
 await p.locator('dialog.lightbox-dialog').waitFor({state:'hidden'})
 await p.locator('.note').filter({hasText:'角8分'}).first().getByText('看原卷',{exact:true}).click()
 await wait('.review')
 await delay(250)
 await check('m01-review-iphone17')
 await p.getByRole('tab',{name:/错题列表|批改结果/}).click()
 assert.match(await p.locator('.question.current').innerText(),/5角8分/)
 assert.match(await p.locator('.question.current').innerText(),/第 2 页/)
 // Phone: clicking mistake crop image in Review list opens full-screen lightbox
 await p.locator('.workspace.review .question.current .mini').click()
 await wait('dialog.lightbox-dialog[open]')
 await check('lightbox-review-iphone17')
 await p.locator('dialog.lightbox-dialog .lightbox-close').click()
 await p.locator('dialog.lightbox-dialog').waitFor({state:'hidden'})
 await p.getByTitle('返回',{exact:true}).first().click()
 await waitCount('.history .note',3)
 assert.match(await p.locator('.active-filter-chips').innerText(),/三年级数学验收/)
 await pad('book-after-return')
 assert.equal(await p.locator('.history .note').count(),3)
 await p.getByPlaceholder(/搜.*题干或来源/).fill('角')
 await waitCount('.history .note',1)
 await click('掌握归档')
 await p.locator('.compact-status button').last().click()
 await wait('.note .entry-actions')
 await check('archived')
 await click('恢复复习')
 await p.locator('.compact-status button').first().click()
 await waitCount('.history .note',1)
 assert.equal(await p.getByPlaceholder(/搜.*题干或来源/).inputValue(),'角')
 await p.getByPlaceholder(/搜.*题干或来源/).fill('')
 await waitCount('.history .note',3)
 await mode(390,844,'book-phone')
 await mode(834,1194,'book-tablet')
 await pad('book-filtered')
 await p.locator('.split-cta button').click()
 const name='【UX验收】数学错题卷·3题'
 await editTitle(name)
 await click('另附参考答案页')
 await waitCount('.preview img',2)
 await click('整页')
 await check('whole')
 await click('实际大小')
 await click('适应宽度')
 await click('收起设置');await click('展开设置')
 await click('调整题序')
 await check('order')
 const positions=await p.locator('.generate .cta button').evaluateAll(bs=>bs.map(b=>{const a=b.getBoundingClientRect();return[a.x,a.y,a.right,a.bottom]}))
 assert(positions.every(([l,t,r,b])=>l>=0&&t>=0&&r<=1080&&b<=645),'actions outside '+JSON.stringify(positions))
 assert.equal(await download('下载 PDF','review.pdf'),2)
 await download('图片包','review.zip')
 await p.pdf({path:dir+'/print.pdf',preferCSSPageSize:true,printBackground:true})
 await mode(390,844,'generate-phone')
 const mobileBox=await p.locator('.generate .preview').boundingBox()
 assert(mobileBox.height>=350,'phone preview too short')
 await mode(834,1194,'generate-tablet')
 await pad('order-final')
 await click('完成并返回工作台')
 await p.getByTitle(name,{exact:true}).waitFor()
 await delay(850)
 await p.reload()
 assert(db.prepare('select metadata from papers').all().some(r=>JSON.parse(r.metadata).name===name),'updated title missing from account')
 await p.getByTitle(name,{exact:true}).click()
 assert.equal(await p.getByPlaceholder('错题练习卷').inputValue(),name)
 await nav('错题本')
 await waitCount('.history .note',4)
 await p.locator('.note').filter({hasText:'角8分'}).first().getByRole('button',{name:'选择题目'}).click()
 await p.locator('.compact-actions').getByText('变式小卷',{exact:true}).click()
 await wait('.mini-editor textarea:enabled')
 assert.match(await p.locator('.mini-editor textarea').first().inputValue(),/（　　）/)
 // Verify variant answer textarea wraps long text on iPhone 17 without horizontal overflow
 await p.locator('.mini-editor .variant-answer').first().fill('0.67元（提示：1元=10角=100分，6角=0.6元，7分=0.07元，合起来等于0.67元，小数点后第一位表示角第二位表示分）')
 await mode(402,874,'variants-iphone17')
 const noHorizOverflow=await p.locator('.mini-editor textarea').evaluateAll(els=>els.every(e=>e.scrollWidth<=e.clientWidth+2))
 assert(noHorizOverflow,'variant textarea horizontal overflow on iPhone 17')
 await pad('variants')
 await p.locator('.mini-editor .variant-answer').first().fill('0.67元')
 const saveBox=await button('保存并排版').boundingBox();assert(saveBox.y+saveBox.height<=645)
 await click('保存并排版')
 const variant='【UX验收】单位换算变式'
 await editTitle(variant)
 await check('variant')
 await download('下载 PDF','variant.pdf')
 await click('完成并返回工作台')
 await p.getByTitle(variant,{exact:true}).waitFor()
 await delay(850)
 await p.reload()
 assert(db.prepare('select metadata from papers').all().some(r=>JSON.parse(r.metadata).name===variant),'variant title missing from account')
 await p.getByTitle(variant,{exact:true}).click()
 assert.equal(await p.getByPlaceholder('错题练习卷').inputValue(),variant)
 await nav('试卷归档')
 await wait('.exam-card')
 await check('archive')
 // M03: strict subject filter across Chinese, English, Math samples
 await click('示例')
 await p.locator('.subject-pills').getByText('语文',{exact:true}).click()
 await waitCount('.exam-card',1)
 assert.match(await p.locator('.exam-card').first().innerText(),/语文/)
 assert(!/英语/.test(await p.locator('.cards').innerText()))
 await p.locator('.subject-pills').getByText('英语',{exact:true}).click()
 await waitCount('.exam-card',1)
 assert.match(await p.locator('.exam-card').first().innerText(),/英语/)
 await p.locator('.subject-pills').getByText('数学',{exact:true}).click()
 await waitCount('.exam-card',1)
 assert.match(await p.locator('.exam-card').first().innerText(),/数学/)
 await p.locator('.subject-pills').getByText('全部',{exact:true}).click()
 await waitCount('.exam-card',3)
 // M04: open saved blank paper from Archive on iPhone 17 and return to Archive -> Blank tab
 await p.locator('.seg-tabs').getByText('空白试卷').click()
 await waitCount('.exam-card',1)
 await mode(402,874,'archive-blank-iphone17')
 await p.locator('.open-card').first().click()
 await wait('.blank-work')
 await check('blank-from-archive-iphone17')
 await p.getByTitle('返回',{exact:true}).first().click()
 await wait('.exam-card')
 assert.equal(await p.locator('.seg-tabs button[aria-selected="true"]').innerText().then(s=>s.includes('空白试卷')),true)
 await pad('archive-back')
 await p.locator('.seg-tabs').getByText('原始试卷').click()
 await waitCount('.exam-card',2)
 await click('合并为一套')
 await p.locator('.open-card').nth(0).click()
 await p.locator('.open-card').nth(1).click()
 await p.locator('.merge-banner .primary').click()
 await waitCount('.exam-card',1)
 await p.locator('.open-card').first().click()
 await waitCount('.page-chip',3)
 await nav('错题本')
 await waitCount('.history .note',4)
 assert.equal(await p.locator('.source-select option').count(),2)
 assert.equal(await p.locator('.note-source').filter({hasText:'第 3 页'}).count(),2)
 assert.equal(await p.locator('.source-select option').nth(1).innerText(),'三年级数学验收')
 await p.locator('.toast button').first().click().catch(()=>{})
 await check('merged-book')
 // M06: proofread saved question on original exam -> syncs to Mistake Bank & offers explicit refresh on saved worksheet
 await nav('试卷归档')
 await p.locator('.open-card').first().click()
 await wait('.review')
 const targetCard=p.locator('.question').filter({hasText:'角8分'}).first()
 await targetCard.click()
 await targetCard.getByText('校对文字',{exact:true}).click()
 await wait('.handwriting textarea')
 await p.locator('.handwriting textarea').fill('5角8分 = （　　）元（校对版）')
 await click('确认文字')
 await delay(250)
 await nav('错题本')
 await wait('.history .note')
 assert(await p.locator('.history .note').filter({hasText:'5角8分 = （　　）元（校对版）'}).count() >= 1,'M06: proofread stem did not sync to mistake bank')
 await nav('试卷归档')
 await p.locator('.seg-tabs').getByText('错题组卷').click()
 await p.locator('.open-card').filter({hasText:name}).first().click()
 await wait('.stale-stem-bar')
 await click('刷新最新题干')
 await delay(250)
 assert.equal(await p.locator('.stale-stem-bar').count(),0)
 await nav('试卷归档')
 await p.locator('.seg-tabs').getByText('原始试卷').click()
 await p.locator('.open-card').first().click()
 await waitCount('.page-chip',3)
 await p.locator('.page-chip').nth(2).click()
 await title('将本页前移')
 await title('将本页后移')
 assert.equal(await p.locator('.page-no').innerText(),'3 / 3')
 await title('把本页拆出成一套独立试卷')
 await waitCount('.page-chip',0)
 await delay(350)
 assert.equal(await p.locator('.page-no').innerText(),'1 / 1')
 await check('split')
 await p.reload()
 await wait('.page-no')
 assert.equal(await p.locator('.page-no').innerText(),'1 / 1')
 await nav('试卷归档')
 await waitCount('.exam-card',2)
 await p.locator('.open-card').filter({hasText:'共 2 页'}).first().click()
 // D01: also verify splitting page 1 (index 0)
 await title('把本页拆出成一套独立试卷')
 await waitCount('.page-chip',0)
 await delay(300)
 assert.equal(await p.locator('.page-no').innerText(),'1 / 1')
 await nav('试卷归档')
 await waitCount('.exam-card',3)
 assert.deepEqual(errors,[])
 console.log('UX PASS')
}catch(e){await shot('failure');console.log((await p.locator('body').innerText()).slice(0,460));throw e}
finally{mock.closeAllConnections();mock.close();await browser.close();db.close();app.closeAllConnections();app.close()}
