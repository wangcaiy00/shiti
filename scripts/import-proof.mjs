import { DatabaseSync } from 'node:sqlite'
import { readFile } from 'node:fs/promises'
import { config } from '../server/config.mjs'
import { installProof } from '../server/proofs.mjs'
const db = new DatabaseSync(config().database, { readOnly: true })
try {
  const input = JSON.parse(await readFile(process.argv[2], 'utf8'))
  await installProof(db, input)
  console.log('已为唯一匹配的本机账号保存独立校对稿。原件与数据库未更改。')
} finally {
  db.close()
}
