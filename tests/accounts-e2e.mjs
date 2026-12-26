import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { config } from '../server/config.mjs'
import { createApp } from '../server/index.mjs'

const mockItems = [
  {
    prompt: '2.5 + 3.2 =',
    student: '5.7',
    answer: '5.7',
    explanation: '小数点对齐相加得 5.7',
    reason: '',
    topic: '小数加法',
    mark: 'tick',
    sourceNumber: '1',
    diagram: false,
    confidence: 0.98,
    box: [60, 180, 900, 300],
  },
  {
    prompt: '6.4 - 2.8 =',
    student: '4.6',
    answer: '3.6',
    explanation: '十分位借一得 3.6',
    reason: '退位减法漏减 1',
    topic: '小数减法',
    mark: 'cross',
    sourceNumber: '2',
    diagram: false,
    confidence: 0.98,
    box: [60, 420, 900, 540],
  },
]

const mock = createServer(async (req, res) => {
  let body = ''
  for await (const c of req) body += c
  const { messages } = JSON.parse(body)
  const guide = messages?.[0]?.content || ''
  let out
  if (guide.includes('分套') || guide.includes('groups') || guide.includes('pageNo')) {
    out = { subject: '数学', title: '口算作业', pageNo: 1 }
  } else if (guide.includes('checks')) {
    out = { checks: mockItems.map(() => true), matches: mockItems.map(() => null) }
  } else if (guide.includes('items')) {
    out = { subject: '数学', items: mockItems }
  } else {
    const input = messages?.[1]?.content?.[0]?.text || ''
    const q = mockItems.find((item) => input.includes(item.prompt.trim())) || mockItems[1]
    out = { ...q, studentCorrect: q.mark === 'tick' }
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }))
})
mock.listen(0, '127.0.0.1')
await once(mock, 'listening')

const app = createApp({
  ...config({}),
  database: ':memory:',
  allowRegistration: 'first',
  secureCookie: false,
  deepseek: {
    apiKey: 'mock-key',
    model: 'mock-vision',
    endpoint: 'http://127.0.0.1:' + mock.address().port,
    timeoutMs: 5000,
    maxTokens: 1024,
    vision: true,
  },
})
app.listen(0, '127.0.0.1')
await once(app, 'listening')
const url = 'http://127.0.0.1:' + app.address().port

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--disable-background-networking'],
})

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  page.setDefaultTimeout(10000)

  const checkNoOverflow = async (label) => {
    const info = await page.evaluate(() => {
      const docDiff = document.documentElement.scrollWidth - window.innerWidth
      const badCards = [...document.querySelectorAll('.child-action-card, .child-home-hero, .exam-card')]
        .map((el) => {
          const r = el.getBoundingClientRect()
          return {
            cls: el.className,
            rightOver: Math.round(r.right - window.innerWidth),
            innerOver: Math.round(el.scrollWidth - el.clientWidth),
          }
        })
        .filter((x) => x.rightOver > 1 || x.innerOver > 1)
      return { docDiff, badCards }
    })
    assert(info.docDiff <= 1, `${label} horizontal overflow: ${info.docDiff}px`)
    assert.deepEqual(info.badCards, [], `${label} clipped cards: ${JSON.stringify(info.badCards)}`)
  }
  const login = async (username, password, expectSelector = '.dropzone, .child-home-hero') => {
    await page.locator('form input[name=username]').waitFor()
    await page.fill('[name=username]', username)
    await page.fill('[name=password]', password)
    await page.locator('form button[type=submit], form button.primary').first().click()
    await page.locator(expectSelector).first().waitFor()
  }
  const logout = async () => {
    await page.locator('.avatar').click()
    await page.getByText('退出登录', { exact: true }).first().click()
    await page.locator('form input[name=username]').waitFor()
  }

  // 1. First setup creates Admin
  await page.goto(url)
  await page.getByText('初始化管理员账号').waitFor()
  await login('sysadmin', 'admin-pass-1234', '.dropzone')
  await page.getByRole('button', { name: '账户管理' }).waitFor()
  await checkNoOverflow('admin-home-desktop')

  // 2. Admin Console: create Family A (parent_a + child_a) & Family B (parent_b)
  await page.getByRole('button', { name: '账户管理' }).click()
  await page.getByText('数据严格隔离').waitFor()
  await page.getByRole('button', { name: '新建家庭账户' }).click()
  await page.fill('input[placeholder*="张同学家"]', '阳光家庭A')
  await page.fill('input[placeholder="家长用户名"]', 'parent_a')
  await page.fill('input[placeholder="如：张妈妈"]', '张妈妈')
  await page.locator('.admin-create-form input[type=password]').nth(0).fill('parent-a-1234')
  await page.fill('input[placeholder="孩子用户名"]', 'child_a')
  await page.fill('input[placeholder="如：小张"]', '小张')
  await page.locator('.admin-create-form input[type=password]').nth(1).fill('child-a-1234')
  await page.getByRole('button', { name: '创建家庭账户' }).click()
  await page.getByText('阳光家庭A').waitFor()

  // Create Family B without child initially
  await page.getByRole('button', { name: '新建家庭账户' }).click()
  await page.fill('input[placeholder*="张同学家"]', '星光家庭B')
  await page.fill('input[placeholder="家长用户名"]', 'parent_b')
  await page.fill('input[placeholder="如：张妈妈"]', '李爸爸')
  await page.locator('.admin-create-form input[type=password]').nth(0).fill('parent-b-1234')
  await page.locator('.admin-create-form input[type=checkbox]').uncheck()
  await page.getByRole('button', { name: '创建家庭账户' }).click()
  await page.getByText('星光家庭B').waitFor()
  await page.keyboard.press('Escape')

  await logout()

  // 3. Parent A logs in, uploads a real original exam (so 原始试卷 has 1 exam) & opens sample to save mistakes
  await mkdir('scratch', { recursive: true })
  const origImg = 'scratch/parent-orig-test.jpg'
  await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect width="100%" height="100%" fill="white"/><text x="60" y="250" font-size="54">1. 2.5 + 3.2 = 5.7</text><text x="60" y="490" font-size="54">2. 6.4 - 2.8 = 4.6</text></svg>',
    ),
  )
    .jpeg()
    .toFile(origImg)

  await login('parent_a', 'parent-a-1234', '.dropzone')
  assert.equal(await page.getByRole('button', { name: '账户管理' }).count(), 0)
  const parentChoose = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '上传试卷' }).first().click()
  await (await parentChoose).setFiles([origImg])
  await page.locator('.review .question').first().waitFor({ timeout: 20000 })
  // Simulate deletion from the notebook while this original-paper review
  // still has stale "saved" flags. Clicking save must put the missing row
  // back by its original ID, not report success without a database row.
  await page.waitForFunction(async () => {
    const session = await fetch('/api/session').then(r => r.json())
    if (!session.user?.id) return false
    const list = await fetch('/api/mistakes', {headers:{'X-Shiti-Request':'1','X-Shiti-User':session.user.id}}).then(r=>r.json())
    return list.items?.length === 1
  }, { timeout: 20000 })
  const missingId = await page.evaluate(async () => {
    const {user} = await fetch('/api/session').then(r => r.json())
    const headers={'X-Shiti-Request':'1','X-Shiti-User':user.id}
    const {items} = await fetch('/api/mistakes',{headers}).then(r=>r.json())
    const id=items[0].id
    const removed=await fetch('/api/mistakes/'+id,{method:'DELETE',headers})
    if(!removed.ok)throw Error('test deletion failed')
    return id
  })
  await page.locator('.review .cta .primary').first().click()
  await page.locator('.history .note').first().waitFor()
  const savedIds=await page.evaluate(async()=>{
    const {user}=await fetch('/api/session').then(r=>r.json())
    const {items}=await fetch('/api/mistakes',{headers:{'X-Shiti-Request':'1','X-Shiti-User':user.id}}).then(r=>r.json())
    return items.map(row=>row.id)
  })
  assert.deepEqual(savedIds,[missingId])

  // Open Profile -> check Family tab shows both parent_a and child_a
  await page.locator('.avatar').click()
  await page.getByRole('tab', { name: '家庭成员' }).click()
  await page.locator('.member-list').getByText('小张').waitFor()
  await page.locator('.member-list').getByText('张妈妈').waitFor()

  // Switch into Child Learning Mode on same device
  await page.getByRole('button', { name: '切换为孩子学习模式' }).click()
  await page.locator('.child-home-hero').waitFor()
  assert.equal(await page.locator('.dropzone').count(), 0)
  await page.getByRole('button', { name: '孩子模式' }).waitFor()

  // Check Child History has no upload / delete / archive / proofread buttons, and lightbox works
  await page.getByRole('button', { name: '进入错题本复习' }).click()
  await page.locator('.history .note').first().waitFor()
  assert.equal(await page.getByRole('button', { name: '上传试卷' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '删除错题' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '掌握归档' }).count(), 0)
  await page.locator('.history .source-picture summary').first().click()
  await page.locator('.history .note-crop').first().click()
  await page.locator('dialog.lightbox-dialog[open]').waitFor()
  await page.keyboard.press('Escape')

  // Exit Child Mode: wrong password stays in child mode with inline error (no reload)
  await page.getByRole('button', { name: '孩子模式' }).click()
  await page.fill('.child-unlock-form input[type=password]', 'wrong-pass-999')
  await page.getByRole('button', { name: '退出孩子学习模式' }).click()
  await page.getByText('家长密码不正确').waitFor()

  // Correct password restores parent mode
  await page.fill('.child-unlock-form input[type=password]', 'parent-a-1234')
  await page.getByRole('button', { name: '退出孩子学习模式' }).click()
  await page.locator('.dropzone').waitFor()
  await logout()

  // 4. Independent Child A logs in: checks mobile card layout (no right clipping!),
  //    opens 原始试卷 from Home, runs AI 检查作业, and checks mobile views
  await login('child_a', 'child-a-1234', '.child-home-hero')
  await mkdir('scratch', { recursive: true })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.waitForTimeout(200)
  await checkNoOverflow('child-home-375')
  await page.screenshot({ path: 'scratch/child-home-mobile.png' })

  // Tapping 原始试卷 card on Child Home MUST open 试卷归档 on the 原始试卷 tab (not 错题组卷!)
  await page.locator('.child-action-card').filter({ hasText: '原始试卷' }).click()
  await page.getByRole('tab', { name: /原始试卷/, selected: true }).waitFor()
  await page.locator('.exam-card').first().waitFor()
  await checkNoOverflow('child-archive-original-375')
  await page.screenshot({ path: 'scratch/child-archive-mobile.png' })
  // Open original exam in read-only Review + test 全屏原图 lightbox
  await page.locator('.exam-card .open-card').first().click()
  await page.getByText('查看原卷（只读）').waitFor()
  assert.equal(await page.getByText('手动框选').count(), 0)
  assert.equal(await page.getByText('存入错题本').count(), 0)
  await checkNoOverflow('child-review-mobile')
  await page.screenshot({ path: 'scratch/child-review-mobile.png' })
  await page.getByRole('button', { name: '全屏原图' }).click()
  await page.locator('dialog.lightbox-dialog[open]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.review-head .back').click()
  await page.getByRole('tab', { name: /原始试卷/ }).waitFor()

  // Child AI 检查作业 flow (upload homework photo -> AI grades -> shows 对/错 & syncs)
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.locator('header nav a').filter({ hasText: '工作台' }).click()
  await page.locator('.child-home-hero').waitFor()
  const hwImg = 'scratch/child-hw-test.jpg'
  await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect width="100%" height="100%" fill="white"/><text x="60" y="250" font-size="54">1. 2.5 + 3.2 = 5.7</text><text x="60" y="490" font-size="54">2. 6.4 - 2.8 = 4.6</text></svg>',
    ),
  )
    .jpeg()
    .toFile(hwImg)
  const choose = page.waitForEvent('filechooser')
  await page.locator('.child-home-hero').getByRole('button', { name: 'AI 检查作业' }).click()
  await (await choose).setFiles([hwImg])
  await page.getByText('AI 检查作业').first().waitFor()
  await page.locator('.scan-state').waitFor({ timeout: 20000 })
  const hwState = await page.locator('.scan-state').innerText()
  assert.match(hwState, /对\s*1.*错\s*1/)
  assert.equal(await page.getByText('存入错题本').count(), 0)

  // Mobile History check: compact checkbox, compact top buttons, tap question -> toggle pic, tap evidence -> toggle analysis
  await page.setViewportSize({ width: 402, height: 874 })
  await page.locator('.review-head .back').click()
  await page.locator('header nav a').filter({ hasText: '错题本' }).click()
  await page.locator('.history .note').first().waitFor()
  await checkNoOverflow('child-history-mobile')
  const toggleBox = await page.locator('.history .note .toggle').first().boundingBox()
  assert(toggleBox && toggleBox.width <= 24 && toggleBox.height <= 24, `toggle too large: ${JSON.stringify(toggleBox)}`)
  const autoGenBox = await page.locator('.history .compact-actions .split-cta .primary').first().boundingBox()
  assert(autoGenBox && autoGenBox.height <= 36, `top CTA too tall: ${JSON.stringify(autoGenBox)}`)
  const statusBtnBox = await page.locator('.history .compact-status button').first().boundingBox()
  assert(statusBtnBox && statusBtnBox.height <= 30, `status tab too tall: ${JSON.stringify(statusBtnBox)}`)
  // Click question text -> toggles screenshot open/close
  const picDetails = page.locator('.history .note .source-picture').first()
  const wasPicOpen = await picDetails.evaluate((el) => el.hasAttribute('open'))
  await page.locator('.history .note > p.note-prompt').first().click()
  assert.equal(await picDetails.evaluate((el) => el.hasAttribute('open')), !wasPicOpen)
  await page.locator('.history .note > p.note-prompt').first().click()
  assert.equal(await picDetails.evaluate((el) => el.hasAttribute('open')), wasPicOpen)
  // Click evidence brief (anywhere on evidence box) -> toggles analysis details open/close
  const evDetails = page.locator('.history .note .evidence details').first()
  assert.equal(await evDetails.evaluate((el) => el.hasAttribute('open')), false)
  await page.locator('.history .note .evidence-brief').first().click()
  assert.equal(await evDetails.evaluate((el) => el.hasAttribute('open')), true)
  await page.screenshot({ path: 'scratch/child-history-mobile.png' })
  await page.locator('.history .note .evidence-brief').first().click()
  assert.equal(await evDetails.evaluate((el) => el.hasAttribute('open')), false)
  await page.setViewportSize({ width: 1280, height: 820 })
  await logout()

  // 5. Family B (parent_b) sees ZERO mistakes/backups from Family A
  await login('parent_b', 'parent-b-1234', '.dropzone')
  await page.locator('header nav a').filter({ hasText: '错题本' }).click()
  await page.getByText('暂无待复习的').waitFor()
  assert.equal(await page.locator('.history .note').count(), 0)
  await logout()

  // 6. Admin sees ZERO mistakes from Family A/B in personal workspace, but sees all 3 families in Admin Console
  await login('sysadmin', 'admin-pass-1234', '.dropzone')
  await page.locator('header nav a').filter({ hasText: '错题本' }).click()
  await page.getByText('暂无待复习的').waitFor()
  assert.equal(await page.locator('.history .note').count(), 0)
  await page.getByRole('button', { name: '账户管理' }).click()
  await page.getByText('阳光家庭A').waitFor()
  await page.getByText('星光家庭B').waitFor()
  await page.keyboard.press('Escape')

  assert.deepEqual(errors, [])
  console.log('Accounts E2E (Admin console, Family isolation, Child mode & unlock, Mobile layout) OK')
} finally {
  await browser.close()
  app.close()
  mock.close()
}
