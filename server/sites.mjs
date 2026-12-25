// This adapter runs only behind the Sites identity gateway. The standalone
// Node application never accepts client-supplied identity headers.
import { api } from './api.mjs'
import { modelConfig, requireThat } from './deepseek.mjs'
import settings from './config.example.json'
import html from '../scratch/site.html'

const buckets = new Map()
function limit(uid) {
  const minute = Math.floor(Date.now() / 60000)
  const previous = buckets.get(uid)
  const count = previous?.minute === minute ? previous.count + 1 : 1
  buckets.set(uid, { minute, count })
  requireThat(count <= 8, 429, '请求过于频繁，请稍后再试。')
}
function storage(bucket, uid) {
  const prefix = 'papers/' + encodeURIComponent(uid) + '/'
  const key = (id) => prefix + id + '.json'
  return {
    async list() {
      const { objects } = await bucket.list({ prefix, include: ['customMetadata'] })
      return objects.map((o) => JSON.parse(decodeURIComponent(o.customMetadata.paper)))
    },
    async get(id) {
      const saved = await bucket.get(key(id))
      return saved?.body
    },
    async put(id, raw, data) {
      const list = await bucket.list({ prefix, limit: 51 })
      requireThat(
        list.objects.length < 50 || list.objects.some((o) => o.key === key(id)),
        409,
        '每个账号最多备份 50 份试卷。',
      )
      await bucket.put(key(id), raw, {
        customMetadata: { paper: encodeURIComponent(JSON.stringify(data)) },
      })
    },
    async remove(id) {
      await bucket.delete(key(id))
    },
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const id = request.headers.get('oai-authenticated-user-id')
    if (url.pathname.startsWith('/api/')) {
      return api(request, {
        provider: 'sites',
        sql: {
          all: async (stmt, ...args) =>
            (
              await env.DB.prepare(stmt)
                .bind(...args)
                .all()
            ).results,
          run: async (stmt, ...args) =>
            (
              await env.DB.prepare(stmt)
                .bind(...args)
                .run()
            ).meta.changes,
        },
        registration: false,
        user: () =>
          id
            ? { id, username: request.headers.get('oai-authenticated-user-email') || 'ChatGPT 用户' }
            : null,
        model: modelConfig(settings.deepseek, env),
        limit,
        storage: (uid) => storage(env.BUCKET, uid),
      })
    }
    if (!id) return Response.redirect(url.origin + '/signin-with-chatgpt?return_to=/', 302)
    if (url.pathname !== '/' && url.pathname !== '/index.html')
      return new Response('Not found', { status: 404 })
    return new Response(request.method === 'HEAD' ? null : html, {
      headers: {
        'Content-Type': 'text/html;charset=UTF-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  },
}
