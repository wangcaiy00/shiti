import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, scryptSync } from 'node:crypto'
import { config } from '../server/config.mjs'
import { createApp } from '../server/index.mjs'

const tinyJpgB64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=='
const tinyJpg = 'data:image/jpeg;base64,' + tinyJpgB64
const tinyJpgBytes = Buffer.from(tinyJpgB64, 'base64')

async function stop(app) {
  app.closeAllConnections?.()
  await new Promise((resolve) => app.close(resolve))
}

async function start(overrides = {}) {
  const app = createApp({
    ...config({}),
    database: ':memory:',
    allowRegistration: 'first',
    secureCookie: false,
    deepseek: { apiKey: '', model: 'test-model', endpoint: 'http://127.0.0.1:1', timeoutMs: 2000, maxTokens: 400 },
    ...overrides,
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  return { app, url: 'http://127.0.0.1:' + app.address().port }
}

function makeClient(url) {
  let cookie = ''
  let uid = ''
  const req = async (path, method = 'GET', body, rawBytes) => {
    const headers = {}
    if (cookie) headers.Cookie = cookie
    if (uid) headers['X-Shiti-User'] = uid
    if (method !== 'GET') headers['X-Shiti-Request'] = '1'
    let payload
    if (rawBytes) {
      headers['Content-Type'] = 'application/octet-stream'
      payload = rawBytes
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const res = await fetch(url + '/api/' + path, { method, headers, body: payload })
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    const isJson = res.headers.get('content-type')?.includes('application/json')
    const data = isJson ? await res.json() : Buffer.from(await res.arrayBuffer())
    if (isJson && data?.user?.id) uid = data.user.id
    return { status: res.status, data }
  }
  return {
    req,
    get id() {
      return uid
    },
    setId(next) {
      uid = next
    },
  }
}

const makePaper = (id, kind, extra = {}) => ({
  id,
  name: '测试试卷-' + id,
  subject: '数学',
  ...(kind ? { kind } : {}),
  ...extra,
  updated: Date.now(),
  pages: [{ url: tinyJpg, width: 100, height: 100 }],
  questions: [
    { id: 'q1', page: 0, x: 0.1, y: 0.1, w: 0.5, h: 0.3, selected: true, masks: [], text: '1+1=?' },
  ],
  settings: { title: '测试试卷-' + id, space: 110, clean: true, lines: false, fields: true },
})

const makeMistake = (sourceId = 'paper-a') => ({
  subject: '数学',
  sourceId,
  sourceName: '单元测试卷',
  pageNo: 1,
  prompt: '2.5 + 3.7 = ?',
  picture: tinyJpgB64,
  width: 100,
  height: 100,
})

test('legacy single-user SQLite database migrates with zero data loss into admin family account', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shiti-migrate-'))
  const dbPath = join(dir, 'legacy.sqlite')
  try {
    const db = new DatabaseSync(dbPath)
    const legacyUid = 'legacy-owner-001'
    const salt = randomBytes(16).toString('hex')
    const pwd = scryptSync('legacy-pass-1234', salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password BLOB NOT NULL);
      CREATE TABLE sessions (hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
      CREATE TABLE papers (owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, metadata TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(owner,id));
      CREATE TABLE deleted_papers (owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(owner,id));
      CREATE TABLE mistakes (owner TEXT NOT NULL, id TEXT NOT NULL, source_id TEXT NOT NULL, source_name TEXT NOT NULL, subject TEXT NOT NULL, page_no INTEGER NOT NULL, prompt TEXT NOT NULL, picture TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER, PRIMARY KEY(owner,id));
    `)
    db.prepare('INSERT INTO users(id,username,salt,password) VALUES(?,?,?,?)').run(legacyUid, 'oldowner', salt, pwd)
    const legacyPaper = makePaper('legacy-paper-1')
    const now = Date.now()
    db.prepare('INSERT INTO papers(owner,id,metadata,body) VALUES(?,?,?,?)').run(
      legacyUid,
      legacyPaper.id,
      JSON.stringify({ id: legacyPaper.id, name: legacyPaper.name, subject: legacyPaper.subject, updated: legacyPaper.updated, time: now }),
      JSON.stringify(legacyPaper),
    )
    db.prepare(
      'INSERT INTO mistakes(owner,id,source_id,source_name,subject,page_no,prompt,picture,width,height,created_at,updated_at,archived_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL)',
    ).run(legacyUid, 'legacy-m1', legacyPaper.id, legacyPaper.name, '数学', 1, '3 × 9 = ?', tinyJpgB64, 100, 100, now, now)
    db.close()

    const { app, url } = await start({ database: dbPath })
    try {
      const client = makeClient(url)
      const login = await client.req('auth/login', 'POST', { username: 'oldowner', password: 'legacy-pass-1234' })
      assert.equal(login.status, 200)
      assert.equal(login.data.user.id, legacyUid)
      assert.equal(login.data.user.accountId, legacyUid)
      assert.equal(login.data.user.role, 'admin')
      assert.equal(login.data.user.effectiveRole, 'admin')

      const papers = await client.req('papers')
      assert.equal(papers.status, 200)
      assert.deepEqual(papers.data.papers.map((p) => p.id), ['legacy-paper-1'])

      const mistakes = await client.req('mistakes')
      assert.equal(mistakes.status, 200)
      assert.equal(mistakes.data.items.length, 1)
      assert.equal(mistakes.data.items[0].id, 'legacy-m1')
      assert.equal(mistakes.data.items[0].prompt, '3 × 9 = ?')

      const adminList = await client.req('admin/accounts')
      assert.equal(adminList.status, 200)
      assert.equal(adminList.data.accounts.length, 1)
      assert.equal(adminList.data.accounts[0].id, legacyUid)
    } finally {
      await stop(app)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('family account data sharing, strict cross-account & admin isolation, child RBAC, and view-mode unlock', async () => {
  const { app, url } = await start()
  try {
    const admin = makeClient(url)
    const reg = await admin.req('auth/register', 'POST', {
      username: 'rootadmin',
      password: 'admin-password-1',
    })
    assert.equal(reg.status, 200)
    assert.equal(reg.data.user.role, 'admin')

    // Admin creates Family A (parentA + childA) and Family B (parentB + childB)
    const famA = await admin.req('admin/accounts', 'POST', {
      name: '张同学家',
      parent: { username: 'parent_a', displayName: '张妈妈', password: 'parent-a-password' },
      child: { username: 'child_a', displayName: '小张', password: 'child-a-password' },
    })
    assert.equal(famA.status, 200)
    assert.equal(famA.data.account.members.length, 2)

    const famB = await admin.req('admin/accounts', 'POST', {
      name: '李同学家',
      parent: { username: 'parent_b', displayName: '李爸爸', password: 'parent-b-password' },
      child: { username: 'child_b', displayName: '小李', password: 'child-b-password' },
    })
    assert.equal(famB.status, 200)

    const parentA = makeClient(url)
    const childA = makeClient(url)
    const parentB = makeClient(url)
    const childB = makeClient(url)

    assert.equal((await parentA.req('auth/login', 'POST', { username: 'parent_a', password: 'parent-a-password' })).status, 200)
    assert.equal((await childA.req('auth/login', 'POST', { username: 'child_a', password: 'child-a-password' })).status, 200)
    assert.equal((await parentB.req('auth/login', 'POST', { username: 'parent_b', password: 'parent-b-password' })).status, 200)
    assert.equal((await childB.req('auth/login', 'POST', { username: 'child_b', password: 'child-b-password' })).status, 200)

    // Non-admins blocked from admin endpoints
    assert.equal((await parentA.req('admin/accounts')).status, 403)
    assert.equal((await childA.req('admin/accounts')).status, 403)

    // Parent A uploads original file, saves original paper, saves mistake
    const origRes = await parentA.req('originals', 'POST', undefined, tinyJpgBytes)
    assert.equal(origRes.status, 200)
    const origDigest = origRes.data.digest
    assert.equal((await parentA.req('papers/paper-a', 'PUT', makePaper('paper-a'))).status, 200)
    assert.equal((await parentA.req('mistakes/m-a', 'PUT', makeMistake('paper-a'))).status, 200)

    // 1. Child A (same family) shares read access + practice + generating worksheets + AI homework check
    const childAPapers = await childA.req('papers')
    assert.equal(childAPapers.status, 200)
    assert.deepEqual(childAPapers.data.papers.map((p) => p.id), ['paper-a'])
    assert.equal((await childA.req('papers/paper-a')).status, 200)
    const childAMistakes = await childA.req('mistakes')
    assert.equal(childAMistakes.status, 200)
    assert.equal(childAMistakes.data.items.length, 1)
    assert.equal((await childA.req('mistakes/m-a/image')).status, 200)
    assert.equal((await childA.req('originals/' + origDigest)).status, 200)
    assert.equal(
      (await childA.req('practice', 'POST', { ids: ['m-a'], action: '练习答对', title: '数学练习' })).status,
      200,
    )
    assert.equal((await childA.req('papers/prac-a', 'PUT', makePaper('prac-a', 'history'))).status, 200)
    assert.equal((await childA.req('papers/var-a', 'PUT', makePaper('var-a', 'variant'))).status, 200)
    // Child can upload homework originals and save homework-checked exams
    assert.equal((await childA.req('originals', 'POST', undefined, tinyJpgBytes)).status, 200)
    assert.equal(
      (await childA.req('papers/hw-a', 'PUT', makePaper('hw-a', undefined, { gradingMode: 'homework' }))).status,
      200,
    )

    // 2. Child A is strictly blocked (403) from parent-only mutations
    assert.equal(
      (await childA.req('ai/scan', 'POST', { mode: 'graded', sourceId: 'paper-a', name: '卷', pageNo: 1, refresh: false, url: tinyJpg })).status,
      403,
    )
    assert.equal((await childA.req('mistakes/m-new', 'PUT', makeMistake('paper-a'))).status, 403)
    assert.equal((await childA.req('mistakes/m-a', 'PATCH', { prompt: '改题干' })).status, 403)
    assert.equal((await childA.req('mistakes/m-a', 'DELETE')).status, 403)
    assert.equal((await childA.req('mistakes', 'PATCH', { ids: ['m-a'], archived: true })).status, 403)
    assert.equal((await childA.req('papers/paper-a', 'DELETE')).status, 403)
    assert.equal((await childA.req('papers/new-orig', 'PUT', makePaper('new-orig'))).status, 403)
    assert.equal((await childA.req('papers/paper-a', 'PUT', makePaper('paper-a', 'history'))).status, 403)
    assert.equal(
      (await childA.req('papers/paper-a', 'PUT', makePaper('paper-a', undefined, { gradingMode: 'homework' }))).status,
      403,
    )
    assert.equal((await childA.req('family/members')).status, 403)
    assert.equal((await childA.req('auth/view-mode', 'POST', { mode: 'parent', password: 'child-a-password' })).status, 403)

    // 3. Strict cross-account isolation: Family B sees NOTHING from Family A
    assert.deepEqual((await parentB.req('papers')).data.papers, [])
    assert.deepEqual((await parentB.req('mistakes')).data.items, [])
    assert.equal((await parentB.req('papers/paper-a')).status, 404)
    assert.equal((await parentB.req('mistakes/m-a/image')).status, 404)
    assert.equal((await parentB.req('originals/' + origDigest)).status, 404)
    assert.deepEqual((await childB.req('mistakes')).data.items, [])

    // 4. Strict admin isolation: Admin manages accounts metadata ONLY and sees ZERO study data of Family A/B
    assert.deepEqual((await admin.req('papers')).data.papers, [])
    assert.deepEqual((await admin.req('mistakes')).data.items, [])
    assert.equal((await admin.req('papers/paper-a')).status, 404)
    assert.equal((await admin.req('mistakes/m-a/image')).status, 404)
    assert.equal((await admin.req('originals/' + origDigest)).status, 404)
    const dir = await admin.req('admin/accounts')
    assert.equal(dir.status, 200)
    assert.equal(dir.data.accounts.length, 3)

    // 5. Parent A one-click Child Learning Mode + password-protected unlock
    const enterChild = await parentA.req('auth/view-mode', 'POST', { mode: 'child' })
    assert.equal(enterChild.status, 200)
    assert.equal(enterChild.data.user.effectiveRole, 'child')
    assert.equal(enterChild.data.user.viewMode, 'child')
    // Blocked from parent APIs while in child mode
    assert.equal((await parentA.req('mistakes/m-a', 'DELETE')).status, 403)
    assert.equal((await parentA.req('papers/paper-a', 'DELETE')).status, 403)
    assert.equal((await parentA.req('family/members')).status, 403)
    assert.equal((await parentA.req('mistakes')).status, 200)
    // Wrong password rejected (401)
    assert.equal(
      (await parentA.req('auth/view-mode', 'POST', { mode: 'parent', password: 'wrong-password' })).status,
      401,
    )
    assert.equal((await parentA.req('family/members')).status, 403)
    // Correct password restores parent mode
    const exitChild = await parentA.req('auth/view-mode', 'POST', { mode: 'parent', password: 'parent-a-password' })
    assert.equal(exitChild.status, 200)
    assert.equal(exitChild.data.user.effectiveRole, 'parent')
    assert.equal(exitChild.data.user.viewMode, 'normal')
    assert.equal((await parentA.req('family/members')).status, 200)

    // 6. Family member management scoped to own family
    const coParent = await parentA.req('family/members', 'POST', {
      role: 'parent',
      username: 'dad_a',
      displayName: '张爸爸',
      password: 'dad-a-password',
    })
    assert.equal(coParent.status, 200)
    const parentBId = famB.data.account.members[0].id
    assert.equal((await parentA.req('family/members/' + parentBId, 'DELETE')).status, 404)
    // Deleting secondary co-parent does NOT delete Family A data
    assert.equal((await parentA.req('family/members/' + coParent.data.member.id, 'DELETE')).status, 200)
    assert.equal((await parentA.req('papers/paper-a')).status, 200)

    // 7. Admin disables Family B -> immediate session invalidation & login block; then deletes Family B
    assert.equal((await admin.req('admin/accounts/' + famB.data.account.id, 'PATCH', { disabled: true })).status, 200)
    assert.equal((await parentB.req('papers')).status, 401)
    assert.equal((await childB.req('papers')).status, 401)
    assert.equal((await parentB.req('auth/login', 'POST', { username: 'parent_b', password: 'parent-b-password' })).status, 403)
    // Admin cannot delete own account
    assert.equal((await admin.req('admin/accounts/' + reg.data.user.accountId, 'DELETE')).status, 400)
    // Admin deletes Family B cleanly
    assert.equal((await admin.req('admin/accounts/' + famB.data.account.id, 'DELETE')).status, 200)
    assert.equal((await admin.req('admin/accounts')).data.accounts.length, 2)
    // Family A remains untouched
    assert.equal((await parentA.req('papers/paper-a')).status, 200)
  } finally {
    await stop(app)
  }
})
