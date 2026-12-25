import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'

test('Worker isolates papers and SQL mistakes with the site identity', async (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(await readFile('sites/shiti/dist/drizzle/0000_mistakes.sql', 'utf8'))
  const source = await readFile('sites/shiti/dist/server/index.js')
  const { default: worker } = await import('data:text/javascript;base64,' + source.toString('base64'))
  const objects = new Map()
  const env = {
    DB: {
      prepare(stmt) {
        return {
          bind: (...args) => ({
            all: () => ({ results: db.prepare(stmt).all(...args) }),
            run: () => ({ meta: db.prepare(stmt).run(...args) }),
          }),
        }
      },
    },
    BUCKET: {
      put(key, body, meta) {
        objects.set(key, { key, body, ...meta })
      },
      get(key) {
        return objects.get(key)
      },
      list({ prefix }) {
        return { objects: [...objects.values()].filter((o) => o.key.startsWith(prefix)) }
      },
      delete(key) {
        objects.delete(key)
      },
    },
  }
  const fetchAs = (name, path, method = 'GET', data) =>
    worker.fetch(
      new Request('https://example.org/' + path, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-shiti-request': '1',
          'x-shiti-user': name,
          'oai-authenticated-user-id': name,
        },
        body: data ? JSON.stringify(data) : undefined,
      }),
      env,
    )
  assert.equal((await fetchAs('', '')).status, 302)
  assert.equal((await fetchAs('', 'api/papers')).status, 401)
  assert.equal((await fetchAs('a', '')).status, 200)
  const session = await (await fetchAs('a', 'api/session')).json()
  assert.equal(session.provider, 'sites')
  assert.equal(session.ai.configured, false)
  const paper = {
    id: 'math',
    name: '数学测试卷',
    subject: '数学',
    pages: [{ url: '/samples/math.jpg', width: 1560, height: 2200 }],
    questions: [],
    updated: Date.now(),
  }
  assert.equal((await fetchAs('a', 'api/papers/math', 'PUT', paper)).status, 200)
  assert.equal((await (await fetchAs('a', 'api/papers')).json()).papers[0].name, paper.name)
  assert.equal((await fetchAs('b', 'api/papers/math')).status, 404)
  assert.deepEqual(await (await fetchAs('a', 'api/papers/math')).json(), paper)
  await fetchAs('a', 'api/papers/math', 'DELETE')
  assert.equal(objects.size, 0)
  const jpg = await readFile('public/samples/math.jpg')
  const entry = {
    sourceId: 'math',
    sourceName: '数学',
    subject: '数学',
    pageNo: 1,
    prompt: '2x+3=5',
    picture: jpg.toString('base64'),
    width: 1560,
    height: 2200,
  }
  assert.equal((await fetchAs('a', 'api/mistakes/q', 'PUT', entry)).status, 200)
  assert.equal((await fetchAs('b', 'api/mistakes/q/image')).status, 404)
  assert.deepEqual(Buffer.from(await (await fetchAs('a', 'api/mistakes/q/image')).arrayBuffer()), jpg)
  const list = async (uid) => (await (await fetchAs(uid, 'api/mistakes')).json()).items
  assert.equal((await list('b')).length, 0)
  assert.equal((await list('a'))[0].prompt, entry.prompt)
  const result = await (
    await fetchAs('a', 'api/mistakes', 'PATCH', { ids: ['q'], archived: true })
  ).json()
  assert.equal(result.changed, 1)
  assert.ok((await list('a'))[0].archived)
})
