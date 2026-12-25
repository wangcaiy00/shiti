import { createHash } from 'node:crypto'
import { requireThat as check } from './deepseek.mjs'

const maxFile = 20 * 1024 * 1024
function extension(bytes) {
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg'
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (bytes.toString('ascii', 0, 5) === '%PDF-') return 'pdf'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    return 'webp'
}
export function originals(db, owner) {
  async function store(req) {
    check(req.headers.get('Content-Type') === 'application/octet-stream', 415, '需要二进制文件请求。')
    const n = Number(req.headers.get('Content-Length'))
    check(n > 0 && n <= maxFile, 413, '原文件上限为 20 MB。')
    check(req.body, 400, '缺少文件内容。')
    const chunks = []
    let total = 0
    for await (const chunk of req.body) {
      total += chunk.byteLength
      check(total <= maxFile, 413, '文件过大。')
      chunks.push(chunk)
    }
    const bytes = Buffer.concat(chunks)
    const ext = extension(bytes)
    check(ext && total === n, 400, '无法核对原文件，请使用 JPG、PNG、WebP 或 PDF。')
    const digest = createHash('sha256').update(bytes).digest('hex')
    db.prepare('INSERT OR IGNORE INTO originals(owner,digest,ext,content) VALUES(?,?,?,?)').run(
      owner,
      digest,
      ext,
      bytes,
    )
    return { digest }
  }
  function download(digest) {
    const row = db
      .prepare('SELECT ext,content FROM originals WHERE owner=? AND digest=?')
      .get(owner, digest)
    check(row, 404, '找不到原文件。')
    return new Response(row.content, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition':
          'attachment; filename="original-' + digest.slice(0, 10) + '.' + row.ext + '"',
        'Cache-Control': 'private, no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    })
  }
  function link(digest, fileId) {
    if (!fileId) return
    check(
      typeof fileId === 'string' &&
        /^[0-9a-f]{64}$/.test(fileId) &&
        db.prepare('SELECT 1 FROM originals WHERE owner=? AND digest=?').get(owner, fileId),
      404,
      '找不到原文件，请重新上传。',
    )
    db.prepare('INSERT OR IGNORE INTO scan_files(owner,digest,original) VALUES(?,?,?)').run(
      owner,
      digest,
      fileId,
    )
  }
  return { store, download, link }
}
