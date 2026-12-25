import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readPaper } from './reprint.mjs'

// Optional, locally reviewed transcriptions alongside the SQLite file.
// The web API can only *read* a proof for a source already held by this
// account. No raw user id, filename or caller-provided path enters the path.
function location(db, owner, source) {
  if (typeof source !== 'string' || !/^([0-9a-f]{64})-[1-9]\d{0,3}-[0-3]$/.test(source)) return
  const file = db.prepare("SELECT file FROM pragma_database_list WHERE name='main'").get()?.file
  if (
    !file ||
    !db.prepare('SELECT 1 FROM originals WHERE owner=? AND digest=?').get(owner, source.slice(0, 64))
  )
    return
  const name = createHash('sha256')
    .update(JSON.stringify([owner, source]))
    .digest('hex')
  return join(dirname(file), 'proofs', name + '.json')
}
export async function loadProof(db, owner, source) {
  const file = location(db, owner, source)
  if (!file) return
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'))
    if (saved.source === source) return { ...readPaper(saved), reviewed: true }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}
// An explicit local import only. Do not guess between multiple accounts
// holding the same original or replace an existing correction.
export async function installProof(db, input) {
  const source = input?.source
  const paper = readPaper(input)
  if (typeof source !== 'string') throw Error('缺少校对稿原件编号。')
  const holders = db.prepare('SELECT owner FROM originals WHERE digest=?').all(source.slice(0, 64))
  const file = holders.length === 1 && location(db, holders[0].owner, source)
  if (!file) throw Error('无法唯一匹配原件，请在本人账号的原卷页导入。')
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ source, blocks: paper.blocks }), { flag: 'wx', mode: 0o600 })
}
