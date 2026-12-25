import { local } from './local.mjs'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { Readable } from 'node:stream'
import { requireThat as check } from './deepseek.mjs'
import { api, json } from './api.mjs'

const derive = promisify(scrypt)
const passwordHash = (password, salt) =>
  derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
const digest = (value) => createHash('sha256').update(value).digest('hex')
const validId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(s)
const cleanUsername = (raw) => {
  const name = typeof raw === 'string' ? raw.normalize('NFKC').trim().toLowerCase() : ''
  check(
    /^[\p{L}\p{N}_.-]{2,32}$/u.test(name),
    400,
    '用户名应为 2 至 32 位字母、汉字、数字、点、下划线或短横线。',
  )
  return name
}
const cleanPassword = (raw) => {
  check(
    typeof raw === 'string' && raw.trim().length >= 8 && raw.length <= 128,
    400,
    '密码需要 8 至 128 个字符。',
  )
  return raw
}
const cleanLabel = (raw, fallback = '', max = 40) => {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
  const out = s || fallback
  check(out.length > 0 && out.length <= max, 400, `名称不能为空且不超过 ${max} 个字符。`)
  return out
}

export function createApi(config) {
  if (config.database !== ':memory:')
    mkdirSync(dirname(config.database), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(config.database)
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      disabled INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      salt TEXT NOT NULL,
      password BLOB NOT NULL,
      account_id TEXT,
      role TEXT NOT NULL DEFAULT 'parent',
      display_name TEXT NOT NULL DEFAULT '',
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY,
      owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL,
      acting_role TEXT
    );
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS papers (
      owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, metadata TEXT NOT NULL,
      body TEXT NOT NULL, PRIMARY KEY(owner,id)
    );
    CREATE TABLE IF NOT EXISTS deleted_papers (
      owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, deleted_at INTEGER NOT NULL,
      PRIMARY KEY(owner,id)
    );
  `)
  db.exec(readFileSync(new URL('./migrations/0000_mistakes.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('./migrations/0001_local.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('./migrations/0002_sources.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('./migrations/0003_boundaries.sql', import.meta.url), 'utf8'))

  // Idempotent schema upgrade for existing databases (e.g. production SQLite)
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name))
  if (!userCols.has('account_id')) db.exec('ALTER TABLE users ADD COLUMN account_id TEXT')
  if (!userCols.has('role')) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'parent'")
  if (!userCols.has('display_name'))
    db.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''")
  if (!userCols.has('disabled'))
    db.exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0')
  if (!userCols.has('created_at'))
    db.exec('ALTER TABLE users ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0')
  db.exec('CREATE INDEX IF NOT EXISTS users_by_account ON users(account_id)')

  const sessCols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name))
  if (!sessCols.has('acting_role')) db.exec('ALTER TABLE sessions ADD COLUMN acting_role TEXT')

  // Seamless zero-loss migration of legacy single-user rows into family accounts:
  // each legacy user keeps account_id = users.id so all papers/mistakes/scans/originals stay intact.
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      db.exec('COMMIT')
      return out
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  tx(() => {
    const legacyUsers = db
      .prepare("SELECT rowid, id, username, role, display_name, created_at FROM users WHERE account_id IS NULL OR account_id = '' ORDER BY rowid ASC")
      .all()
    if (legacyUsers.length) {
      let hasAdmin = Boolean(db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get())
      const now = Date.now()
      for (const u of legacyUsers) {
        const nextRole = !hasAdmin ? 'admin' : ['admin', 'parent', 'child'].includes(u.role) ? u.role : 'parent'
        if (nextRole === 'admin') hasAdmin = true
        const displayName = u.display_name || u.username
        const createdAt = u.created_at || now
        db.prepare(
          'INSERT OR IGNORE INTO accounts(id,name,created_at,disabled) VALUES(?,?,?,0)',
        ).run(u.id, (u.username + '的家庭').slice(0, 40), createdAt)
        db.prepare(
          'UPDATE users SET account_id=?, role=?, display_name=?, created_at=? WHERE id=?',
        ).run(u.id, nextRole, displayName, createdAt, u.id)
      }
    }
    // Ensure every referenced account_id has an accounts record
    const missingAccounts = db
      .prepare(
        'SELECT DISTINCT u.account_id AS aid, u.username FROM users u LEFT JOIN accounts a ON a.id=u.account_id WHERE u.account_id IS NOT NULL AND a.id IS NULL',
      )
      .all()
    const now = Date.now()
    for (const m of missingAccounts) {
      db.prepare('INSERT OR IGNORE INTO accounts(id,name,created_at,disabled) VALUES(?,?,?,0)').run(
        m.aid,
        (m.username + '的家庭').slice(0, 40),
        now,
      )
    }
  })

  const sql = {
    all: (stmt, ...args) => db.prepare(stmt).all(...args),
    run: (stmt, ...args) => db.prepare(stmt).run(...args).changes,
  }
  function storage(owner) {
    return {
      list: () =>
        db
          .prepare('SELECT metadata FROM papers WHERE owner=?')
          .all(owner)
          .map((row) => JSON.parse(row.metadata)),
      deleted: () =>
        db
          .prepare('SELECT id, deleted_at AS time FROM deleted_papers WHERE owner=?')
          .all(owner),
      get: (id) => db.prepare('SELECT body FROM papers WHERE owner=? AND id=?').get(owner, id)?.body,
      put(id, body, metadata) {
        const { total } = db
          .prepare('SELECT count(*) AS total FROM papers WHERE owner=? AND id!=?')
          .get(owner, id)
        check(total < 200, 409, '每个账号最多同步 200 份试卷。')
        db.prepare('DELETE FROM deleted_papers WHERE owner=? AND id=?').run(owner, id)
        db.prepare('INSERT OR REPLACE INTO papers(owner,id,metadata,body) VALUES(?,?,?,?)').run(
          owner,
          id,
          JSON.stringify(metadata),
          body,
        )
      },
      remove(id) {
        db.prepare('DELETE FROM papers WHERE owner=? AND id=?').run(owner, id)
        db.prepare('INSERT OR REPLACE INTO deleted_papers(owner,id,deleted_at) VALUES(?,?,?)').run(
          owner,
          id,
          Date.now(),
        )
      },
    }
  }
  const counters = new Map()
  function throttle(key, max) {
    const now = Date.now()
    if (counters.size > 1000) for (const [k, v] of counters) if (v.end <= now) counters.delete(k)
    let entry = counters.get(key)
    if (!entry || entry.end <= now) {
      entry = { count: 0, end: now + 60000 }
      counters.set(key, entry)
    }
    check(++entry.count <= max, 429, '请求过于频繁，请稍后再试。')
  }
  const ttl = config.sessionHours * 3600
  const cookieName = config.secureCookie ? '__Host-shiti' : 'shiti_sid'
  function sessionCookie(token) {
    return {
      'Set-Cookie':
        cookieName +
        '=' +
        token +
        '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
        (token ? ttl : 0) +
        (config.secureCookie ? '; Secure' : ''),
    }
  }
  let hashing = 0
  async function hashPwd(password, salt = randomBytes(16).toString('hex')) {
    check(hashing < 4, 429, '服务繁忙，请稍后再试。')
    hashing++
    try {
      const key = await passwordHash(password, salt)
      return { salt, key }
    } finally {
      hashing--
    }
  }
  const hasUsers = () => Boolean(db.prepare('SELECT 1 FROM users LIMIT 1').get())
  const firstSetup = () => config.allowRegistration === 'first' && !hasUsers()
  const registrationOpen = () => config.allowRegistration === true || firstSetup()

  const formatMember = (row) => ({
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    role: row.role,
    accountId: row.account_id,
    disabled: Boolean(row.disabled),
    isPrimary: row.id === row.account_id,
    createdAt: row.created_at || 0,
  })

  const buildSessionUser = (row) => {
    if (!row || row.userDisabled || row.accountDisabled) return null
    const role = ['admin', 'parent', 'child'].includes(row.role) ? row.role : 'parent'
    const viewMode = role !== 'child' && row.actingRole === 'child' ? 'child' : 'normal'
    return {
      id: row.id,
      username: row.username,
      displayName: row.displayName || row.username,
      role,
      effectiveRole: viewMode === 'child' ? 'child' : role,
      viewMode,
      accountId: row.accountId,
      accountName: row.accountName,
    }
  }

  function revokeUserSessions(userId) {
    db.prepare('DELETE FROM sessions WHERE owner=?').run(userId)
  }

  function revokeAccountSessions(accountId) {
    db.prepare('DELETE FROM sessions WHERE owner IN (SELECT id FROM users WHERE account_id=?)').run(
      accountId,
    )
  }

  function activeAdminCount(excludeUserId = '', excludeAccountId = '') {
    return db
      .prepare(
        `SELECT count(*) AS n FROM users u JOIN accounts a ON a.id=u.account_id
         WHERE u.role='admin' AND u.disabled=0 AND a.disabled=0 AND u.id!=? AND u.account_id!=?`,
      )
      .get(excludeUserId, excludeAccountId).n
  }

  function context(req) {
    const token = (req.headers.cookie || '')
      .split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1)
    const hash = digest(token || '')
    const revoke = () => db.prepare('DELETE FROM sessions WHERE hash=?').run(hash)
    const currentUser = () =>
      token
        ? buildSessionUser(
            db
              .prepare(
                `SELECT u.id, u.username, u.display_name AS displayName, u.role,
                        u.account_id AS accountId, u.disabled AS userDisabled,
                        a.name AS accountName, a.disabled AS accountDisabled,
                        s.acting_role AS actingRole
                 FROM sessions s
                 JOIN users u ON u.id = s.owner
                 JOIN accounts a ON a.id = u.account_id
                 WHERE s.hash = ? AND s.expires > ?`,
              )
              .get(hash, Date.now()),
          )
        : null

    return {
      provider: 'node',
      sql,
      registration: registrationOpen(),
      firstSetup: firstSetup(),
      model: config.deepseek,
      storage,
      local: (uid) => local(db, uid, config.deepseek, (id) => throttle('scan:' + id, 24)),
      limit: (uid) => throttle('ai:' + uid, 8),
      user: currentUser,
      logout() {
        revoke()
        return json({ ok: true }, 200, sessionCookie(''))
      },
      async authenticate(register, { username, password, displayName, accountName }) {
        throttle('ip:' + req.socket.remoteAddress, 30)
        if (register) {
          check(
            registrationOpen(),
            403,
            config.allowRegistration === 'first'
              ? '管理员账号已初始化，当前未开放注册。'
              : '当前未开放注册。',
          )
        }
        const name = cleanUsername(username)
        cleanPassword(password)
        throttle('user:' + name, 10)
        const record = db
          .prepare(
            `SELECT u.*, a.name AS accountName, a.disabled AS accountDisabled
             FROM users u LEFT JOIN accounts a ON a.id = u.account_id
             WHERE u.username=?`,
          )
          .get(name)
        const { salt, key } = await hashPwd(password, register || !record ? undefined : record.salt)
        let sessionUser
        if (register) {
          const uid = randomUUID()
          const now = Date.now()
          const disp = cleanLabel(displayName, name, 32)
          const famName = cleanLabel(accountName, name + '的家庭', 40)
          sessionUser = tx(() => {
            const existsAny = Boolean(db.prepare('SELECT 1 FROM users LIMIT 1').get())
            if (config.allowRegistration === 'first') {
              check(!existsAny, 403, '管理员账号已初始化，当前未开放注册。')
            }
            const role = !existsAny ? 'admin' : 'parent'
            const insertUser = db.prepare(
              'INSERT OR IGNORE INTO users(id,username,salt,password,account_id,role,display_name,disabled,created_at) VALUES(?,?,?,?,?,?,?,0,?)',
            )
            check(insertUser.run(uid, name, salt, key, uid, role, disp, now).changes === 1, 409, '用户名已被注册。')
            db.prepare('INSERT INTO accounts(id,name,created_at,disabled) VALUES(?,?,?,0)').run(
              uid,
              famName,
              now,
            )
            return {
              id: uid,
              username: name,
              displayName: disp,
              role,
              effectiveRole: role,
              viewMode: 'normal',
              accountId: uid,
              accountName: famName,
            }
          })
        } else {
          check(record && timingSafeEqual(key, record.password), 401, '用户名或密码不正确。')
          check(!record.disabled && !record.accountDisabled, 403, '该账号或所属家庭账户已被停用，请联系管理员。')
          sessionUser = buildSessionUser({
            id: record.id,
            username: record.username,
            displayName: record.display_name,
            role: record.role,
            accountId: record.account_id,
            userDisabled: record.disabled,
            accountName: record.accountName,
            accountDisabled: record.accountDisabled,
            actingRole: null,
          })
        }
        const fresh = randomBytes(32).toString('hex')
        revoke()
        db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now())
        db.prepare('INSERT INTO sessions(hash,owner,expires,acting_role) VALUES(?,?,?,NULL)').run(
          digest(fresh),
          sessionUser.id,
          Date.now() + ttl * 1000,
        )
        return json({ user: sessionUser }, 200, sessionCookie(fresh))
      },
      async setViewMode(user, { mode, password }) {
        check(user.role === 'parent' || user.role === 'admin', 403, '孩子账号不能切换身份模式。')
        check(mode === 'child' || mode === 'parent', 400, '无效的视图模式。')
        if (mode === 'child') {
          db.prepare("UPDATE sessions SET acting_role='child' WHERE hash=?").run(hash)
          return { user: currentUser() }
        }
        throttle('viewmode:' + user.id, 10)
        check(typeof password === 'string' && password.length > 0, 400, '请输入家长密码以退出孩子学习模式。')
        const rec = db.prepare('SELECT salt,password FROM users WHERE id=?').get(user.id)
        check(rec, 401, '请重新登录。')
        const { key } = await hashPwd(password, rec.salt)
        check(timingSafeEqual(key, rec.password), 401, '家长密码不正确，无法退出孩子学习模式。')
        db.prepare('UPDATE sessions SET acting_role=NULL WHERE hash=?').run(hash)
        return { user: currentUser() }
      },
      async changePassword(user, { currentPassword, newPassword }) {
        throttle('pwd:' + user.id, 10)
        check(typeof currentPassword === 'string' && currentPassword.length > 0, 400, '请输入当前密码。')
        cleanPassword(newPassword)
        const rec = db.prepare('SELECT salt,password FROM users WHERE id=?').get(user.id)
        check(rec, 401, '请重新登录。')
        const { key: curKey } = await hashPwd(currentPassword, rec.salt)
        check(timingSafeEqual(curKey, rec.password), 401, '当前密码不正确。')
        const { salt, key } = await hashPwd(newPassword)
        db.prepare('UPDATE users SET salt=?,password=? WHERE id=?').run(salt, key, user.id)
        db.prepare('DELETE FROM sessions WHERE owner=? AND hash!=?').run(user.id, hash)
        return { ok: true }
      },
      family: {
        list(user) {
          const account = db
            .prepare('SELECT id,name,created_at AS createdAt,disabled FROM accounts WHERE id=?')
            .get(user.accountId)
          const members = db
            .prepare(
              'SELECT id,username,display_name,role,account_id,disabled,created_at FROM users WHERE account_id=? ORDER BY (id=account_id) DESC, created_at ASC, rowid ASC',
            )
            .all(user.accountId)
            .map(formatMember)
          return { account: { ...account, disabled: Boolean(account?.disabled) }, members }
        },
        rename(user, { name }) {
          const next = cleanLabel(name, '', 40)
          db.prepare('UPDATE accounts SET name=? WHERE id=?').run(next, user.accountId)
          return { ok: true, name: next }
        },
        async createMember(user, { username, password, displayName, role = 'child' }) {
          check(['parent', 'child'].includes(role), 400, '成员角色只能是家长或孩子。')
          const name = cleanUsername(username)
          cleanPassword(password)
          const disp = cleanLabel(displayName, name, 32)
          const count = db.prepare('SELECT count(*) AS n FROM users WHERE account_id=?').get(user.accountId).n
          check(count < 10, 409, '每个家庭账户最多添加 10 位成员。')
          const { salt, key } = await hashPwd(password)
          const uid = randomUUID()
          const now = Date.now()
          const res = db
            .prepare(
              'INSERT OR IGNORE INTO users(id,username,salt,password,account_id,role,display_name,disabled,created_at) VALUES(?,?,?,?,?,?,?,0,?)',
            )
            .run(uid, name, salt, key, user.accountId, role, disp, now)
          check(res.changes === 1, 409, '用户名已被占用，请更换。')
          return {
            member: formatMember({
              id: uid,
              username: name,
              display_name: disp,
              role,
              account_id: user.accountId,
              disabled: 0,
              created_at: now,
            }),
          }
        },
        async updateMember(user, memberId, body) {
          check(validId(memberId), 400, '成员标识无效。')
          const target = db
            .prepare('SELECT * FROM users WHERE id=? AND account_id=?')
            .get(memberId, user.accountId)
          check(target, 404, '未在本家庭账户中找到该成员。')
          const isPrimary = target.id === target.account_id
          let nextDisplay = target.display_name || target.username
          let nextRole = target.role
          let nextDisabled = target.disabled
          if (body.displayName !== undefined) nextDisplay = cleanLabel(body.displayName, target.username, 32)
          if (body.role !== undefined && body.role !== target.role) {
            check(['parent', 'child'].includes(body.role), 400, '成员角色只能是家长或孩子。')
            check(target.role !== 'admin', 403, '不可在此修改管理员角色。')
            check(!isPrimary && target.id !== user.id, 400, '不可降级当前登录账号或家庭主账号。')
            nextRole = body.role
          }
          if (body.disabled !== undefined) {
            check(typeof body.disabled === 'boolean', 400, '状态参数有误。')
            if (body.disabled) {
              check(target.id !== user.id && !isPrimary, 400, '不可停用当前登录账号或家庭主账号。')
            }
            nextDisabled = body.disabled ? 1 : 0
          }
          let pwdPair = null
          if (body.password !== undefined && body.password !== '') {
            cleanPassword(body.password)
            pwdPair = await hashPwd(body.password)
          }
          tx(() => {
            if (pwdPair) {
              db.prepare(
                'UPDATE users SET display_name=?, role=?, disabled=?, salt=?, password=? WHERE id=? AND account_id=?',
              ).run(nextDisplay, nextRole, nextDisabled, pwdPair.salt, pwdPair.key, memberId, user.accountId)
            } else {
              db.prepare(
                'UPDATE users SET display_name=?, role=?, disabled=? WHERE id=? AND account_id=?',
              ).run(nextDisplay, nextRole, nextDisabled, memberId, user.accountId)
            }
            if (pwdPair || nextDisabled || nextRole !== target.role) {
              if (memberId !== user.id) revokeUserSessions(memberId)
            }
          })
          return {
            member: formatMember({
              ...target,
              display_name: nextDisplay,
              role: nextRole,
              disabled: nextDisabled,
            }),
          }
        },
        deleteMember(user, memberId) {
          check(validId(memberId), 400, '成员标识无效。')
          const target = db
            .prepare('SELECT id,account_id,role FROM users WHERE id=? AND account_id=?')
            .get(memberId, user.accountId)
          check(target, 404, '未在本家庭账户中找到该成员。')
          check(target.id !== user.id, 400, '不可删除当前登录账号。')
          check(target.id !== target.account_id, 400, '不可直接删除家庭主账号。')
          check(target.role !== 'admin', 403, '不可在此删除管理员账号。')
          db.prepare('DELETE FROM users WHERE id=? AND account_id=?').run(memberId, user.accountId)
          return { ok: true }
        },
      },
      admin: {
        // Strictly metadata only: admin NEVER reads other families' papers, mistakes, scans, or originals.
        listAccounts() {
          const accounts = db
            .prepare('SELECT id,name,created_at AS createdAt,disabled FROM accounts ORDER BY created_at ASC, rowid ASC')
            .all()
          const users = db
            .prepare(
              'SELECT id,username,display_name,role,account_id,disabled,created_at FROM users ORDER BY (id=account_id) DESC, created_at ASC, rowid ASC',
            )
            .all()
          const byAccount = new Map()
          for (const u of users) {
            const list = byAccount.get(u.account_id) || []
            list.push(formatMember(u))
            byAccount.set(u.account_id, list)
          }
          return {
            accounts: accounts.map((a) => ({
              id: a.id,
              name: a.name,
              disabled: Boolean(a.disabled),
              createdAt: a.createdAt || 0,
              members: byAccount.get(a.id) || [],
            })),
          }
        },
        async createAccount({ name, parent, child }) {
          check(parent && typeof parent === 'object', 400, '请填写初始家长账号信息。')
          const pName = cleanUsername(parent.username)
          cleanPassword(parent.password)
          const pDisp = cleanLabel(parent.displayName, pName, 32)
          const famName = cleanLabel(name, pDisp + '的家庭', 40)
          let cInfo = null
          if (child && (child.username || child.password || child.displayName)) {
            const cName = cleanUsername(child.username)
            check(cName !== pName, 400, '家长和孩子的登录用户名不能相同。')
            cleanPassword(child.password)
            cInfo = {
              username: cName,
              displayName: cleanLabel(child.displayName, cName, 32),
              ...(await hashPwd(child.password)),
            }
          }
          const pHash = await hashPwd(parent.password)
          const accountId = randomUUID()
          const now = Date.now()
          const members = tx(() => {
            const insertUser = db.prepare(
              'INSERT OR IGNORE INTO users(id,username,salt,password,account_id,role,display_name,disabled,created_at) VALUES(?,?,?,?,?,?,?,0,?)',
            )
            check(
              insertUser.run(accountId, pName, pHash.salt, pHash.key, accountId, 'parent', pDisp, now).changes === 1,
              409,
              '家长用户名已被占用。',
            )
            db.prepare('INSERT INTO accounts(id,name,created_at,disabled) VALUES(?,?,?,0)').run(
              accountId,
              famName,
              now,
            )
            const out = [
              formatMember({
                id: accountId,
                username: pName,
                display_name: pDisp,
                role: 'parent',
                account_id: accountId,
                disabled: 0,
                created_at: now,
              }),
            ]
            if (cInfo) {
              const cid = randomUUID()
              check(
                insertUser.run(cid, cInfo.username, cInfo.salt, cInfo.key, accountId, 'child', cInfo.displayName, now)
                  .changes === 1,
                409,
                '孩子用户名已被占用。',
              )
              out.push(
                formatMember({
                  id: cid,
                  username: cInfo.username,
                  display_name: cInfo.displayName,
                  role: 'child',
                  account_id: accountId,
                  disabled: 0,
                  created_at: now,
                }),
              )
            }
            return out
          })
          return {
            account: { id: accountId, name: famName, disabled: false, createdAt: now, members },
          }
        },
        updateAccount(adminUser, accountId, body) {
          check(validId(accountId), 400, '家庭账户标识无效。')
          const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(accountId)
          check(acc, 404, '未找到该家庭账户。')
          const nextName = body.name !== undefined ? cleanLabel(body.name, acc.name, 40) : acc.name
          let nextDisabled = acc.disabled
          if (body.disabled !== undefined) {
            check(typeof body.disabled === 'boolean', 400, '状态参数有误。')
            if (body.disabled) {
              check(accountId !== adminUser.accountId, 400, '不可停用当前管理员所在的家庭账户。')
              check(activeAdminCount('', accountId) >= 1, 400, '至少需保留一位可用管理员。')
            }
            nextDisabled = body.disabled ? 1 : 0
          }
          tx(() => {
            db.prepare('UPDATE accounts SET name=?, disabled=? WHERE id=?').run(
              nextName,
              nextDisabled,
              accountId,
            )
            if (nextDisabled) revokeAccountSessions(accountId)
          })
          return { ok: true, id: accountId, name: nextName, disabled: Boolean(nextDisabled) }
        },
        deleteAccount(adminUser, accountId) {
          check(validId(accountId), 400, '家庭账户标识无效。')
          check(accountId !== adminUser.accountId, 400, '不可删除当前管理员所在的家庭账户。')
          const acc = db.prepare('SELECT id FROM accounts WHERE id=?').get(accountId)
          check(acc, 404, '未找到该家庭账户。')
          check(activeAdminCount('', accountId) >= 1, 400, '至少需保留一位可用管理员。')
          tx(() => {
            revokeAccountSessions(accountId)
            db.prepare('DELETE FROM mistakes WHERE owner=?').run(accountId)
            db.prepare('DELETE FROM users WHERE account_id=? AND id!=?').run(accountId, accountId)
            db.prepare('DELETE FROM users WHERE id=?').run(accountId)
            db.prepare('DELETE FROM accounts WHERE id=?').run(accountId)
          })
          return { ok: true }
        },
        async addMember(accountId, { username, password, displayName, role = 'child' }) {
          check(validId(accountId), 400, '家庭账户标识无效。')
          check(db.prepare('SELECT 1 FROM accounts WHERE id=?').get(accountId), 404, '未找到该家庭账户。')
          check(['admin', 'parent', 'child'].includes(role), 400, '角色无效。')
          const name = cleanUsername(username)
          cleanPassword(password)
          const disp = cleanLabel(displayName, name, 32)
          const count = db.prepare('SELECT count(*) AS n FROM users WHERE account_id=?').get(accountId).n
          check(count < 10, 409, '每个家庭账户最多添加 10 位成员。')
          const { salt, key } = await hashPwd(password)
          const uid = randomUUID()
          const now = Date.now()
          const res = db
            .prepare(
              'INSERT OR IGNORE INTO users(id,username,salt,password,account_id,role,display_name,disabled,created_at) VALUES(?,?,?,?,?,?,?,0,?)',
            )
            .run(uid, name, salt, key, accountId, role, disp, now)
          check(res.changes === 1, 409, '用户名已被占用，请更换。')
          return {
            member: formatMember({
              id: uid,
              username: name,
              display_name: disp,
              role,
              account_id: accountId,
              disabled: 0,
              created_at: now,
            }),
          }
        },
        async updateUser(adminUser, targetUserId, body) {
          check(validId(targetUserId), 400, '成员标识无效。')
          const target = db.prepare('SELECT * FROM users WHERE id=?').get(targetUserId)
          check(target, 404, '未找到该用户。')
          const isPrimary = target.id === target.account_id
          let nextDisplay = target.display_name || target.username
          let nextRole = target.role
          let nextDisabled = target.disabled
          if (body.displayName !== undefined) nextDisplay = cleanLabel(body.displayName, target.username, 32)
          if (body.role !== undefined && body.role !== target.role) {
            check(['admin', 'parent', 'child'].includes(body.role), 400, '角色无效。')
            if (target.role === 'admin' && body.role !== 'admin') {
              check(target.id !== adminUser.id, 400, '不可取消当前登录管理员自身的管理员身份。')
              check(activeAdminCount(target.id) >= 1, 400, '至少需保留一位可用管理员。')
            }
            if (isPrimary && body.role === 'child') {
              check(false, 400, '家庭主账号不可改为孩子角色。')
            }
            nextRole = body.role
          }
          if (body.disabled !== undefined) {
            check(typeof body.disabled === 'boolean', 400, '状态参数有误。')
            if (body.disabled) {
              check(target.id !== adminUser.id, 400, '不可停用当前登录管理员账号。')
              if (target.role === 'admin') check(activeAdminCount(target.id) >= 1, 400, '至少需保留一位可用管理员。')
            }
            nextDisabled = body.disabled ? 1 : 0
          }
          let pwdPair = null
          if (body.password !== undefined && body.password !== '') {
            cleanPassword(body.password)
            pwdPair = await hashPwd(body.password)
          }
          tx(() => {
            if (pwdPair) {
              db.prepare(
                'UPDATE users SET display_name=?, role=?, disabled=?, salt=?, password=? WHERE id=?',
              ).run(nextDisplay, nextRole, nextDisabled, pwdPair.salt, pwdPair.key, targetUserId)
            } else {
              db.prepare('UPDATE users SET display_name=?, role=?, disabled=? WHERE id=?').run(
                nextDisplay,
                nextRole,
                nextDisabled,
                targetUserId,
              )
            }
            if (pwdPair || nextDisabled || nextRole !== target.role) {
              if (targetUserId !== adminUser.id) revokeUserSessions(targetUserId)
            }
          })
          return {
            member: formatMember({
              ...target,
              display_name: nextDisplay,
              role: nextRole,
              disabled: nextDisabled,
            }),
          }
        },
        deleteUser(adminUser, targetUserId) {
          check(validId(targetUserId), 400, '成员标识无效。')
          const target = db.prepare('SELECT id,account_id,role FROM users WHERE id=?').get(targetUserId)
          check(target, 404, '未找到该用户。')
          check(target.id !== adminUser.id, 400, '不可删除当前登录管理员账号。')
          check(
            target.id !== target.account_id,
            400,
            '该用户是家庭主账号；如需清理整个家庭账户及其数据，请使用「删除家庭账户」。',
          )
          if (target.role === 'admin') check(activeAdminCount(target.id) >= 1, 400, '至少需保留一位可用管理员。')
          db.prepare('DELETE FROM users WHERE id=?').run(targetUserId)
          return { ok: true }
        },
      },
    }
  }

  async function handler(req, res) {
    try {
      const request = new Request('http://localhost' + req.url, {
        method: req.method,
        headers: req.headers,
        ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' }),
      })
      const response = await api(request, context(req))
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch {
      if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end('{"error":"请求无法处理。"}')
    }
  }
  return { handler, close: () => db.close() }
}
