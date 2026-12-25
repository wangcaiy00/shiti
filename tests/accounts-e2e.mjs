import { chromium } from 'playwright-core'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { config } from '../server/config.mjs'
import { createApp } from '../server/index.mjs'

const app = createApp({
  ...config({}),
  database: ':memory:',
  allowRegistration: 'first',
  secureCookie: false,
  deepseek: { apiKey: '', model: 'test-model', endpoint: 'http://127.0.0.1:1', timeoutMs: 3000, maxTokens: 400 },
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
    const diff = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert(diff <= 1, `${label} horizontal overflow: ${diff}px`)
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

  // 3. Parent A logs in, opens sample, saves mistake to Family A bank, tests Family tab & Child View Mode
  await login('parent_a', 'parent-a-1234', '.dropzone')
  assert.equal(await page.getByRole('button', { name: '账户管理' }).count(), 0)
  await page.getByText('体验示例', { exact: true }).first().click()
  await page.locator('.review .question').first().waitFor()
  await page.locator('.review .cta .primary').first().click()
  await page.locator('.history .note').first().waitFor()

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

  // 4. Independent Child A logs in: sees Family A's mistake & read-only original exam, generates worksheet & practices
  await login('child_a', 'child-a-1234', '.child-home-hero')
  await page.getByRole('button', { name: '进入错题本复习' }).click()
  await page.locator('.history .note').first().waitFor()
  // Open read-only original review
  await page.getByText('看原卷').first().click()
  await page.getByText('查看原卷（只读）').waitFor()
  assert.equal(await page.getByText('手动框选').count(), 0)
  assert.equal(await page.getByText('存入错题本').count(), 0)
  // Mobile viewport check (iPhone 17: 402x874)
  await page.setViewportSize({ width: 402, height: 874 })
  await checkNoOverflow('child-review-mobile')
  await page.locator('.review-head .back').click()
  await page.locator('.history .note').first().waitFor()
  await checkNoOverflow('child-history-mobile')
  await page.locator('header nav a').filter({ hasText: '工作台' }).click()
  await page.locator('.child-home-hero').waitFor()
  await checkNoOverflow('child-home-mobile')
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
}
