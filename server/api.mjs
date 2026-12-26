import { mistakeStore } from './mistakes.mjs'
import { planVariations, validateQuestions } from './variation-plans.mjs'
import { analyze, variations, ApiError, requireThat as check } from './deepseek.mjs'

export const paperLimit = 24 * 1024 * 1024
const namePattern = /^[a-zA-Z0-9_-]{1,80}$/
const isList = (x, n) => Array.isArray(x) && x.length <= n
const rect = (r) =>
  r &&
  [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
  r.w > 0 &&
  r.h > 0 &&
  r.x + r.w <= 1.00001 &&
  r.y + r.h <= 1.00001
function validatePaper(e, id) {
  const valid =
    e.id === id &&
    typeof e.name === 'string' &&
    e.name.trim() &&
    e.name.length <= 80 &&
    typeof e.subject === 'string' &&
    e.subject.length <= 20 &&
    Number.isSafeInteger(e.updated) &&
    isList(e.pages, 80) &&
    e.pages.length &&
    e.pages.every(
      (p) =>
        p &&
        [p.width, p.height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096) &&
        typeof p.url === 'string' &&
        (/^\/samples\/(math|english|physics|chinese)\.jpg$/.test(p.url) ||
          (p.url.startsWith('data:image/jpeg;base64,/9j/') && !/[^A-Za-z0-9+/=]/.test(p.url.slice(23)))),
    ) &&
    isList(e.questions, 600) &&
    e.questions.every(
      (q) =>
        rect(q) &&
        typeof q.id === 'string' &&
        namePattern.test(q.id) &&
        Number.isInteger(q.page) &&
        q.page >= 0 &&
        q.page < e.pages.length &&
        typeof q.selected === 'boolean' &&
        isList(q.masks, 300) &&
        q.masks.every(rect) &&
        (q.parts === undefined ||
          (isList(q.parts, 8) && q.parts.every(p => rect(p.rect) &&
            ['material', 'continuation'].includes(p.role) && Number.isInteger(p.page) &&
            p.page >= 0 && p.page < e.pages.length &&
            (!p.masks || (isList(p.masks, 300) && p.masks.every(rect)))))) &&
        (!q.text || (typeof q.text === 'string' && q.text.length <= 5000)) &&
        (!q.analysis || (typeof q.analysis === 'string' && q.analysis.length <= 60000)),
    ) &&
    (!e.settings ||
      (typeof e.settings.title === 'string' &&
        e.settings.title.length <= 80 &&
        (e.settings.keepNumbers === undefined || typeof e.settings.keepNumbers === 'boolean') &&
        [10, 110, 215].includes(e.settings.space) &&
        ['clean', 'lines', 'fields'].every((k) => typeof e.settings[k] === 'boolean')))
  check(valid, 400, '试卷内容不完整或格式不支持。')
}
export function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  })
}
async function payload(req, limit = 32768) {
  check(req.headers.get('content-type')?.split(';')[0] === 'application/json', 415, '需要 JSON 请求。')
  const tooLarge =
    limit === paperLimit
      ? '单份备份上限为 24 MB，请拆分后重试。'
      : '提交内容过大，请缩小选框或减少文字。'
  check(Number(req.headers.get('content-length')) <= limit, 413, tooLarge)
  const stream = req.body?.getReader()
  let size = 0,
    raw = ''
  const decoder = new TextDecoder()
  if (stream)
    while (true) {
      const { done, value } = await stream.read()
      if (done) break
      size += value.length
      if (size > limit) {
        await stream.cancel()
        throw new ApiError(413, tooLarge)
      }
      raw += decoder.decode(value, { stream: true })
    }
  try {
    const obj = JSON.parse(raw + decoder.decode())
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
  } catch {}
  throw new ApiError(400, '请求内容有误。')
}

// Only the host-specific session adapter can determine the account. A stale
// browser tab must never write into a newly logged-in account.
export async function api(request, context) {
  try {
    const { pathname: path } = new URL(request.url)
    const method = request.method
    if (method !== 'GET') {
      check(
        request.headers.get('x-shiti-request') === '1' &&
          ['same-origin', 'none', null].includes(request.headers.get('sec-fetch-site')),
        403,
        '请在站点内操作。',
      )
    }
    const user = await context.user()
    if (path === '/api/session' && method === 'GET')
      return json({
        user,
        provider: context.provider,
        registration: context.registration,
        firstSetup: Boolean(context.firstSetup),
        ai: user
          ? {
              configured: Boolean(context.model.apiKey),
              model: context.model.model,
              vision: Boolean(context.local && context.model.apiKey && context.model.vision),
            }
          : null,
      })
    if (
      method === 'POST' &&
      context.authenticate &&
      ['/api/auth/register', '/api/auth/login'].includes(path)
    ) {
      return await context.authenticate(path.endsWith('/register'), await payload(request, 4096))
    }
    check(user, 401, '请重新登录。')
    const ownerId = user.accountId || user.id
    const effectiveRole = user.effectiveRole || user.role || 'parent'
    const isChild = effectiveRole === 'child'
    const isAdmin = user.role === 'admin' && effectiveRole === 'admin'
    const requireParent = () => check(!isChild, 403, '孩子学习模式下不支持此操作，请由家长操作。')
    const requireAdmin = () => check(isAdmin, 403, '仅管理员可执行此操作。')

    const bank = mistakeStore(context.sql, ownerId)
    const service = context.local?.(ownerId)
    const originalId = path.match(/^\/api\/originals\/([a-f0-9]{64})$/)?.[1]
    if (service && originalId && method === 'GET') return service.files.download(originalId)
    const scanId = path.match(/^\/api\/scans\/([a-f0-9]{64})$/)?.[1]
    if (service && scanId && method === 'GET') return service.original(scanId)
    const imageId = path.match(/^\/api\/mistakes\/([A-Za-z0-9_-]{1,80})\/image$/)?.[1]
    if (imageId && method === 'GET') return await bank.image(imageId)
    check(request.headers.get('x-shiti-user') === user.id, 401, '登录账号已变更，请刷新页面。')
    if (path === '/api/auth/logout' && method === 'POST' && context.logout) return context.logout()
    if (path === '/api/auth/view-mode' && method === 'POST' && context.setViewMode)
      return json(await context.setViewMode(user, await payload(request, 4096)))
    if (path === '/api/auth/password' && method === 'POST' && context.changePassword) {
      requireParent()
      return json(await context.changePassword(user, await payload(request, 4096)))
    }

    // Family account member management (strictly scoped to user.accountId, Parent/Admin only)
    if (context.family && path === '/api/family/members') {
      requireParent()
      if (method === 'GET') return json(context.family.list(user))
      if (method === 'POST') return json(await context.family.createMember(user, await payload(request, 4096)))
    }
    if (context.family && path === '/api/family' && method === 'PATCH') {
      requireParent()
      return json(context.family.rename(user, await payload(request, 4096)))
    }
    const famMemberId = path.match(/^\/api\/family\/members\/([a-zA-Z0-9_-]{1,80})$/)?.[1]
    if (context.family && famMemberId) {
      requireParent()
      if (method === 'PATCH')
        return json(await context.family.updateMember(user, famMemberId, await payload(request, 4096)))
      if (method === 'DELETE') return json(context.family.deleteMember(user, famMemberId))
    }

    // Admin account/member directory management (strictly metadata only; zero access to other accounts' study data)
    if (context.admin && path === '/api/admin/accounts') {
      requireAdmin()
      if (method === 'GET') return json(context.admin.listAccounts())
      if (method === 'POST') return json(await context.admin.createAccount(await payload(request, 8192)))
    }
    const adminAccMembers = path.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]{1,80})\/members$/)?.[1]
    if (context.admin && adminAccMembers && method === 'POST') {
      requireAdmin()
      return json(await context.admin.addMember(adminAccMembers, await payload(request, 4096)))
    }
    const adminAccId = path.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]{1,80})$/)?.[1]
    if (context.admin && adminAccId) {
      requireAdmin()
      if (method === 'PATCH')
        return json(context.admin.updateAccount(user, adminAccId, await payload(request, 4096)))
      if (method === 'DELETE') return json(context.admin.deleteAccount(user, adminAccId))
    }
    const adminUserId = path.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]{1,80})$/)?.[1]
    if (context.admin && adminUserId) {
      requireAdmin()
      if (method === 'PATCH')
        return json(await context.admin.updateUser(user, adminUserId, await payload(request, 4096)))
      if (method === 'DELETE') return json(context.admin.deleteUser(user, adminUserId))
    }

    if (service && path === '/api/originals' && method === 'POST') {
      return json(await service.files.store(request))
    }
    if (service && method === 'POST' && (path === '/api/ai/blank' || path === '/api/ai/lesson')) {
      if (path === '/api/ai/blank') {
        requireParent()
        const body = await payload(request, paperLimit)
        return json(await service.blank(body))
      }
      const body = await payload(request, paperLimit)
      await context.limit(user.id)
      return json(await service.lesson(body))
    }
    if (service && path === '/api/ai/proofread' && method === 'POST') {
      requireParent()
      await context.limit(user.id)
      return json(await service.proofread(await payload(request, paperLimit)))
    }
    if (service && path === '/api/ai/group' && method === 'POST') {
      return json(await service.group(await payload(request, paperLimit)))
    }
    if (service && ['/api/ai/scan', '/api/ai/scan-pair'].includes(path) && method === 'POST') {
      const body = await payload(request, paperLimit)
      if (isChild) {
        check(
          body.mode === 'homework',
          403,
          '孩子学习模式下仅支持 AI 检查作业，上传已批改试卷请由家长操作。',
        )
      }
      return json(path.endsWith('scan-pair') ? await service.scanPair(body) : await service.scan(body))
    }
    if (service && path === '/api/practice' && method === 'POST')
      return json(service.practice(await payload(request)))
    if (path === '/api/ai/analyze' && method === 'POST') {
      await context.limit(user.id)
      return json(await analyze(context.model, await payload(request)))
    }
    if (path === '/api/ai/variations' && method === 'POST') {
      await context.limit(user.id)
      const body = await payload(request, 65536)
      const questions = body?.questions
      validateQuestions(questions)
      if (body.format === 'plans') return json(await planVariations(context.model, questions))
      const generate = (batch) => service && context.model.vision
        ? service.variants(batch)
        : variations(context.model, { questions: batch })
      if (questions.length === 1) return json(await generate(questions))
      // Preserve the original endpoint for old clients while isolating a
      // rejected exercise from its siblings. Never shift the response order.
      const generated = await Promise.allSettled(questions.map(q => generate([q])))
      if (generated.every(r => r.status === 'rejected')) throw generated[0].reason
      return json({items:generated.map(r => r.status === 'fulfilled' ? r.value.items[0] :
        {prompt:'',answer:'',error:'本题未通过核验，请单独重试。'})})
    }
    if (path === '/api/mistakes') {
      if (method === 'GET') {
        const page = await bank.list(new URL(request.url).searchParams.get('cursor'))
        service?.enrich(page.items)
        return json(page)
      }
      if (method === 'PATCH') {
        requireParent()
        return json({ changed: await bank.archive(await payload(request)) })
      }
    }
    const qid = path.match(/^\/api\/mistakes\/([A-Za-z0-9_-]{1,80})$/)?.[1]
    if (qid) {
      requireParent()
      if (method === 'PUT') {
        const body = await payload(request, 900000)
        await bank.save(qid, body)
        service?.confirm(qid, body.scanDigest, body.editedCrop === true)
        return json({ ok: true })
      }
      if (method === 'PATCH') {
        await bank.edit(qid, (await payload(request)).prompt)
        return json({ ok: true })
      }
      if (method === 'DELETE') return json({ changed: await bank.remove(qid) })
    }
    const store = context.storage(ownerId)
    if (path === '/api/papers' && method === 'GET')
      return json({
        papers: await store.list(),
        deleted: (await store.deleted?.()) || [],
      })
    const id = path.match(/^\/api\/papers\/([a-zA-Z0-9_-]{1,80})$/)?.[1]
    if (id) {
      if (method === 'GET') {
        const raw = await store.get(id)
        check(raw, 404, '当前账号服务中未找到这份试卷。')
        return new Response(raw, {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      }
      if (method === 'PUT') {
        const paper = await payload(request, paperLimit)
        validatePaper(paper, id)
        if (isChild) {
          const isChildWritable = (p) =>
            p && (p.kind === 'history' || p.kind === 'variant' || p.gradingMode === 'homework')
          check(
            isChildWritable(paper),
            403,
            '孩子学习模式只能保存练习卷、变式小卷或 AI 检查作业，不能修改原卷或空白卷。',
          )
          const existingRaw = await store.get(id)
          if (existingRaw) {
            let existing = null
            try {
              existing = JSON.parse(existingRaw)
            } catch {}
            check(
              isChildWritable(existing),
              403,
              '孩子学习模式不能覆盖原有试卷。',
            )
          }
        }
        await store.put(id, JSON.stringify(paper), {
          id,
          name: paper.name,
          subject: paper.subject,
          updated: paper.updated,
          time: Date.now(),
        })
        return json({ ok: true })
      }
      if (method === 'DELETE') {
        requireParent()
        await store.remove(id)
        return json({ ok: true })
      }
    }
    throw new ApiError(404, '接口不存在。')
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status)
    console.error('[shiti api 500]', request.method, new URL(request.url).pathname, error?.message || error)
    return json({ error: '服务暂时不可用，请稍后重试。' }, 500)
  }
}
