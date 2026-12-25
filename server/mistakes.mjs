import { requireThat as check } from './deepseek.mjs'

const validId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(s)
const label = (s, n) => typeof s === 'string' && s.trim() && s.length <= n
const columns =
  'id,source_id AS sourceId,source_name AS sourceName,subject,page_no AS pageNo,prompt,width,height,created_at AS created,updated_at AS updated,archived_at AS archived'

// Both adapters use parameterized SQLite statements. Crops are retrieved
// individually, keeping the list small and independent of the source paper.
export function mistakeStore(sql, owner) {
  return {
    async list(cursor) {
      let after = '',
        args = [owner]
      if (cursor) {
        const [time, id] = cursor.split(':')
        check(Number.isSafeInteger(+time) && validId(id), 400, '分页参数无效。')
        after = ' AND (created_at,id) < (?,?)'
        args.push(+time, id)
      }
      const rows = await sql.all(
        'SELECT ' +
          columns +
          ' FROM mistakes WHERE owner=?' +
          after +
          ' ORDER BY created_at DESC,id DESC LIMIT 51',
        ...args,
      )
      const items = rows.slice(0, 50)
      const last = items.at(-1)
      return { items, next: rows.length > 50 ? last.created + ':' + last.id : null }
    },
    async image(id) {
      const [row] = await sql.all('SELECT picture FROM mistakes WHERE owner=? AND id=?', owner, id)
      check(row, 404, '找不到题图。')
      const bytes =
        typeof Buffer !== 'undefined'
          ? Buffer.from(row.picture, 'base64')
          : Uint8Array.from(atob(row.picture), (ch) => ch.charCodeAt(0))
      return new Response(bytes, {
        headers: {
          'Content-Type': 'image/jpeg',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
          'Cross-Origin-Resource-Policy': 'same-origin',
        },
      })
    },
    async save(id, { sourceId, sourceName, subject, pageNo, prompt, picture, width, height }) {
      check(
        validId(id) &&
          validId(sourceId) &&
          label(sourceName, 60) &&
          label(subject, 20) &&
          Number.isInteger(pageNo) &&
          pageNo >= 1 &&
          pageNo <= 1000 &&
          typeof prompt === 'string' &&
          prompt.length <= 5000 &&
          [width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 2400) &&
          typeof picture === 'string' &&
          picture.startsWith('/9j/') &&
          picture.length <= 820000 &&
          picture.length % 4 === 0 &&
          !/[^a-zA-Z0-9+/=]/.test(picture),
        400,
        '请检查题目文字和图片大小。',
      )
      const now = Date.now()
      await sql.run(
        `INSERT INTO mistakes(owner,id,source_id,source_name,subject,page_no,prompt,picture,width,height,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,id) DO UPDATE SET
        source_id=excluded.source_id,source_name=excluded.source_name,subject=excluded.subject,
        page_no=excluded.page_no,prompt=CASE WHEN excluded.prompt='' THEN mistakes.prompt ELSE excluded.prompt END,
        picture=excluded.picture,width=excluded.width,height=excluded.height,updated_at=excluded.updated_at`,
        owner,
        id,
        sourceId,
        sourceName.trim(),
        subject,
        pageNo,
        prompt.trim(),
        picture,
        width,
        height,
        now,
        now,
      )
    },
    async edit(id, prompt) {
      check(
        typeof prompt === 'string' && prompt.trim() && prompt.length <= 5000,
        400,
        '请输入题目文字。',
      )
      const changed = await sql.run(
        'UPDATE mistakes SET prompt=?, updated_at=? WHERE owner=? AND id=?',
        prompt.trim(),
        Date.now(),
        owner,
        id,
      )
      check(changed, 404, '错题不存在。')
    },
    async archive({ ids, archived }) {
      check(
        Array.isArray(ids) &&
          ids.length > 0 &&
          ids.length <= 80 &&
          ids.every(validId) &&
          typeof archived === 'boolean',
        400,
        '一次可操作 1 至 80 道题。',
      )
      return sql.run(
        'UPDATE mistakes SET archived_at=?,updated_at=? WHERE owner=? AND id IN (' +
          ids.map(() => '?').join(',') +
          ')',
        archived ? Date.now() : null,
        Date.now(),
        owner,
        ...ids,
      )
    },
    remove(id) {
      return sql.run('DELETE FROM mistakes WHERE owner=? AND id=?', owner, id)
    },
  }
}
