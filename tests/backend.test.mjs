import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createApp } from '../server/index.mjs'
import { config } from '../server/config.mjs'
import { modelConfig } from '../server/deepseek.mjs'

const listen = async (server) => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
test('authenticated backup isolation, session logout, server-only DeepSeek settings', async (t) => {
  let calls = 0,
    error = false,
    reply = '测试解析',
    capture
  const mock = createServer(async (req, res) => {
    calls++
    let raw = ''
    for await (const chunk of req) raw += chunk
    capture = { auth: req.headers.authorization, path: req.url, body: JSON.parse(raw) }
    res.writeHead(error ? 401 : 200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify(
        error ? { error: req.headers.authorization } : { choices: [{ message: { content: reply } }] },
      ),
    )
  })
  const baseUrl = await listen(mock)
  const options = { ...config({}), database: ':memory:', allowRegistration: true, secureCookie: false }
  options.deepseek = modelConfig(
    { baseUrl, model: 'test-model', maxTokens: 1000, timeoutMs: 2000 },
    { DEEPSEEK_API_KEY: 'fake-local-key' },
  )
  const app = createApp(options)
  const url = await listen(app)
  t.after(() => {
    mock.close()
    app.close()
  })
  const request = async (method, path, account = {}, data) => {
    const res = await fetch(url + '/api/' + path, {
      method,
      headers: {
        'X-Shiti-Request': '1',
        'X-Shiti-User': account.id || '',
        cookie: account.cookie || '',
        'Content-Type': 'application/json',
      },
      body: data ? JSON.stringify(data) : undefined,
    })
    const raw = await res.text()
    assert(!raw.includes('fake-local-key'))
    return { status: res.status, body: JSON.parse(raw), cookie: res.headers.get('set-cookie') }
  }
  const auth = async (username, action = 'register') => {
    const r = await request('POST', 'auth/' + action, {}, { username, password: 'test-pass-1234' })
    assert.equal(r.status, 200)
    assert.match(r.cookie, /HttpOnly; SameSite=Lax/)
    return { id: r.body.user.id, cookie: r.cookie.split(';')[0] }
  }
  assert.equal((await fetch(url + '/server/config.local.json')).status, 404)
  assert.equal((await fetch(url + '/server/data/shiti.sqlite')).status, 404)
  assert.equal((await fetch(url + '/api/auth/login', { method: 'POST' })).status, 403)
  assert.equal((await request('GET', 'papers')).status, 401)
  assert.equal((await request('GET', 'mistakes')).status, 401)
  assert.equal((await request('GET', 'mistakes/q/image')).status, 401)
  assert.equal((await request('POST', 'ai/variations')).status, 401)
  assert.equal((await request('POST', 'ai/analyze')).status, 401)
  assert.equal(
    (await request('POST', 'auth/register', {}, { username: '测试', password: '123' })).status,
    400,
  )
  const first = await auth('小明')
  const second = await auth('小红')
  assert.notEqual(first.id, second.id)
  assert.equal(
    (await request('POST', 'auth/register', {}, { username: '小明', password: 'test-pass-1234' }))
      .status,
    409,
  )
  const doc = {
    name: '数学试卷',
    id: 'math',
    subject: '数学',
    updated: Date.now(),
    pages: [{ url: '/samples/math.jpg', width: 1560, height: 2200 }],
    questions: [],
  }
  assert.equal((await request('PUT', 'papers/math', first, { ...doc, questions: [{}] })).status, 400)
  assert.equal((await request('PUT', 'papers/math', first, doc)).status, 200)
  assert.equal((await request('GET', 'papers', first)).body.papers.length, 1)
  assert.equal((await request('GET', 'papers', second)).body.papers.length, 0)
  assert.equal((await request('GET', 'papers/math', second)).status, 404)
  assert.equal(
    (await request('PUT', 'papers/math', { id: first.id, cookie: second.cookie }, doc)).status,
    401,
  )
  await request('DELETE', 'papers/math', second)
  assert.deepEqual((await request('GET', 'papers/math', first)).body, doc)
  const jpg = await readFile('public/samples/math.jpg')
  const entry = {
    sourceId: doc.id,
    sourceName: doc.name,
    subject: doc.subject,
    pageNo: 1,
    prompt: '2x=8',
    picture: jpg.toString('base64'),
    width: 1560,
    height: 2200,
  }
  const list = async (account) => (await request('GET', 'mistakes', account)).body.items
  const mark = (account, archived) => request('PATCH', 'mistakes', account, { ids: ['q'], archived })
  const image = (account) =>
    fetch(url + '/api/mistakes/q/image', { headers: { cookie: account.cookie } })
  assert.equal((await request('PUT', 'mistakes/q', first, { ...entry, picture: 'invalid' })).status, 400)
  assert.equal((await request('PUT', 'mistakes/q', first, entry)).status, 200)
  assert.equal((await list(first)).length, 1)
  assert.equal((await list(first))[0].picture, undefined)
  assert.equal((await list(second)).length, 0)
  assert.equal((await image(second)).status, 404)
  const response = await image(first)
  assert.equal(response.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpg)
  assert.equal((await mark(second, true)).body.changed, 0)
  assert.equal((await request('PATCH', 'mistakes/q', second, { prompt: 'wrong' })).status, 404)
  assert.equal((await request('DELETE', 'mistakes/q', second)).body.changed, 0)
  assert.equal((await request('PATCH', 'mistakes/q', first, { prompt: '2x = 8' })).status, 200)
  assert.equal((await mark(first, true)).body.changed, 1)
  const archivedAt = (await list(first))[0].archived
  assert.ok(archivedAt)
  await request('PUT', 'mistakes/q', first, { ...entry, prompt: '' })
  assert.equal((await list(first)).length, 1)
  assert.equal((await list(first))[0].archived, archivedAt)
  assert.equal((await list(first))[0].prompt, '2x = 8')
  assert.equal((await mark(first, false)).body.changed, 1)
  assert.equal((await list(first))[0].archived, null)
  await request('PUT', 'mistakes/q', second, { ...entry, prompt: '3x=12' })
  assert.equal((await request('DELETE', 'mistakes/q', second)).body.changed, 1)
  assert.equal((await list(second)).length, 0)
  assert.equal((await list(first)).length, 1)
  const question = { subject: '数学', question: '2x=8，求x', pages: doc.pages }
  assert.equal((await request('POST', 'ai/analyze', first, question)).body.answer, '测试解析')
  assert.equal(capture.path, '/chat/completions')
  assert.equal(capture.auth, 'Bearer fake-local-key')
  assert.equal(capture.body.model, 'test-model')
  assert(!JSON.stringify(capture.body).includes('math.jpg'))
  const questions = [{ subject: '数学', prompt: '2x=8' }]
  assert.equal((await request('POST', 'ai/variations', first, { questions: [] })).status, 400)
  assert.equal((await request('POST', 'ai/variations', first, { questions })).status, 502)
  const items = [{ prompt: '2x=10，求 x', answer: 'x=5' }]
  reply = JSON.stringify({ items })
  assert.deepEqual(
    (
      await request('POST', 'ai/variations', first, {
        questions: questions.map((q) => ({ ...q, picture: 'private' })),
      })
    ).body,
    { items },
  )
  assert(!JSON.stringify(capture.body).includes('private'))
  error = true
  assert.equal((await request('POST', 'ai/analyze', first, question)).status, 502)
  options.deepseek.apiKey = ''
  assert.equal((await request('POST', 'ai/analyze', first, question)).status, 503)
  assert.equal(
    (await request('POST', 'ai/variations', first, { questions: [{ prompt: '2x=8', subject: '数学' }] }))
      .status,
    503,
  )
  assert.equal(calls, 4)
  await request('POST', 'auth/logout', first)
  assert.equal((await request('GET', 'papers', first)).status, 401)
  assert.equal(
    (await request('POST', 'auth/login', {}, { username: '小明', password: 'wrong-test-pass' })).status,
    401,
  )
  const fresh = await auth('小明', 'login')
  assert.notEqual(first.cookie, fresh.cookie)
  assert.equal((await request('GET', 'papers/math', fresh)).status, 200)
  await request('DELETE', 'papers/math', fresh)
  assert.equal((await request('GET', 'papers/math', fresh)).status, 404)
  assert.equal((await list(fresh))[0].prompt, '2x = 8')
  await request('DELETE', 'mistakes/q', fresh)
  assert.equal((await image(fresh)).status, 404)
})

test('first-admin-only registration locks after initial account even under concurrency', async (t) => {
  const options = { ...config({}), database: ':memory:', secureCookie: false }
  assert.equal(options.allowRegistration, 'first')
  const app = createApp(options)
  const url = await listen(app)
  t.after(() => app.close())

  const call = async (method, path, data) => {
    const res = await fetch(url + '/api/' + path, {
      method,
      headers: {
        'X-Shiti-Request': '1',
        'Content-Type': 'application/json',
      },
      body: data ? JSON.stringify(data) : undefined,
    })
    return { status: res.status, body: await res.json() }
  }

  const before = await call('GET', 'session')
  assert.equal(before.body.registration, true)
  assert.equal(before.body.firstSetup, true)

  const [r1, r2] = await Promise.all([
    call('POST', 'auth/register', { username: 'admin1', password: 'strong-password-1' }),
    call('POST', 'auth/register', { username: 'admin2', password: 'strong-password-2' }),
  ])
  const statuses = [r1.status, r2.status].sort()
  assert.deepEqual(statuses, [200, 403])

  const after = await call('GET', 'session')
  assert.equal(after.body.registration, false)
  assert.equal(after.body.firstSetup, false)

  const blocked = await call('POST', 'auth/register', {
    username: 'stranger',
    password: 'strong-password-3',
  })
  assert.equal(blocked.status, 403)

  const winner = r1.status === 200 ? 'admin1' : 'admin2'
  const winnerPass = r1.status === 200 ? 'strong-password-1' : 'strong-password-2'
  const login = await call('POST', 'auth/login', { username: winner, password: winnerPass })
  assert.equal(login.status, 200)
  assert.equal(login.body.user.username, winner)
})

test('paper cloud sync returns updated metadata and deletion tombstones', async (t) => {
  const options = { ...config({}), database: ':memory:', allowRegistration: true, secureCookie: false }
  const app = createApp(options)
  const url = await listen(app)
  t.after(() => app.close())

  const req = async (method, path, acc = {}, data) => {
    const res = await fetch(url + '/api/' + path, {
      method,
      headers: {
        'X-Shiti-Request': '1',
        'X-Shiti-User': acc.id || '',
        cookie: acc.cookie || '',
        'Content-Type': 'application/json',
      },
      body: data ? JSON.stringify(data) : undefined,
    })
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') }
  }

  const reg = await req('POST', 'auth/register', {}, { username: 'syncuser', password: 'strong-password-9' })
  assert.equal(reg.status, 200)
  const acc = { id: reg.body.user.id, cookie: reg.cookie.split(';')[0] }

  const doc = {
    id: 'paper-sync-1',
    name: '数学期中卷',
    subject: '数学',
    updated: 1700000000000,
    pages: [{ url: '/samples/math.jpg', width: 1560, height: 2200 }],
    questions: [],
  }
  assert.equal((await req('PUT', 'papers/paper-sync-1', acc, doc)).status, 200)
  const list1 = await req('GET', 'papers', acc)
  assert.equal(list1.body.papers.length, 1)
  assert.equal(list1.body.papers[0].updated, 1700000000000)
  assert.equal(list1.body.deleted.length, 0)

  assert.equal((await req('DELETE', 'papers/paper-sync-1', acc)).status, 200)
  const list2 = await req('GET', 'papers', acc)
  assert.equal(list2.body.papers.length, 0)
  assert.equal(list2.body.deleted.length, 1)
  assert.equal(list2.body.deleted[0].id, 'paper-sync-1')

  // Re-uploading clears tombstone
  assert.equal((await req('PUT', 'papers/paper-sync-1', acc, { ...doc, updated: Date.now() })).status, 200)
  const list3 = await req('GET', 'papers', acc)
  assert.equal(list3.body.papers.length, 1)
  assert.equal(list3.body.deleted.length, 0)
})
