import { useState, useEffect, createContext, useContext, type ReactNode } from 'react'
import {
  ArrowRight,
  Baby,
  Ban,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Cloud,
  KeyRound,
  LoaderCircle,
  Lock,
  LogOut,
  PenLine,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react'
import { Crop, ImageLightbox, Popup } from './common'
import { dateTimeOf, migrateLocalSite, setStoreUser, type Exam, type Question } from './model'
import './account.css'

declare const __STANDALONE__: boolean
const offline = typeof __STANDALONE__ !== 'undefined' && __STANDALONE__

export type UserRole = 'admin' | 'parent' | 'child'

export interface SessionUser {
  id: string
  username: string
  displayName?: string
  role?: UserRole
  effectiveRole?: UserRole
  viewMode?: 'normal' | 'child'
  accountId?: string
  accountName?: string
}

export interface Session {
  user: SessionUser | null
  ai: { configured: boolean; model: string; vision?: boolean } | null
  provider: 'node' | 'sites'
  registration: boolean
  firstSetup?: boolean
  refresh?: () => Promise<void>
}

export interface FamilyMember {
  id: string
  username: string
  displayName: string
  role: UserRole
  accountId: string
  disabled: boolean
  isPrimary: boolean
  createdAt: number
}

export interface AdminAccount {
  id: string
  name: string
  disabled: boolean
  createdAt: number
  members: FamilyMember[]
}

export const isChildSession = (s?: Session | null) =>
  (s?.user?.effectiveRole || s?.user?.role) === 'child'

export const isAdminSession = (s?: Session | null) =>
  s?.user?.role === 'admin' && !isChildSession(s)

export const roleLabel = (role?: string) =>
  role === 'admin' ? '管理员' : role === 'child' ? '孩子' : '家长'

const Account = createContext<Session | null>(null)
export const useAccount = () => useContext(Account)

let currentId = ''
let currentAccountId = ''
let currentEffectiveRole = ''

export async function api<T>(
  path: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: {
      'Content-Type': data instanceof Blob ? 'application/octet-stream' : 'application/json',
      'X-Shiti-Request': '1',
      'X-Shiti-User': currentId,
    },
    body: data instanceof Blob ? data : data === undefined ? undefined : JSON.stringify(data),
  })
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw new Error('无法连接拾题后端，请检查服务是否启动。')
  const result = await res.json()
  if (!res.ok) {
    const isPasswordCheck = path === 'auth/view-mode' || path === 'auth/password'
    const sessionExpired = /重新登录|已变更/.test(String(result.error || ''))
    if (res.status === 401 && currentId && (!isPasswordCheck || sessionExpired)) {
      window.location.reload()
    }
    throw new Error(result.error || '服务请求失败，请稍后重试。')
  }
  return result
}

const message = (e: unknown) =>
  e instanceof TypeError
    ? '暂时无法连接服务器，请检查网络。'
    : e instanceof Error
      ? e.message
      : '请求失败，请重试。'

export function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>()
  const [register, setRegister] = useState(false),
    [pending, setPending] = useState(true),
    [error, setError] = useState('')

  async function refresh() {
    setError('')
    setPending(true)
    try {
      const info = await api<Session>('session')
      currentId = info.user?.id || ''
      currentAccountId = info.user?.accountId || info.user?.id || ''
      currentEffectiveRole = info.user?.effectiveRole || info.user?.role || ''
      if (currentId) {
        // Scope browser IndexedDB storage by family accountId so parents & children
        // of the same family share local synced papers while different families stay isolated.
        setStoreUser(currentAccountId)
        if (info.provider === 'sites') await migrateLocalSite(currentId).catch(() => {})
      }
      setRegister(Boolean(info.firstSetup))
      setSession({ ...info, refresh })
    } catch (e) {
      setError(message(e))
    } finally {
      setPending(false)
    }
  }

  useEffect(() => {
    if (offline) return
    refresh()
    function sync() {
      if (currentId && document.visibilityState === 'visible') {
        api<Session>('session')
          .then((s) => {
            const nextUid = s.user?.id || ''
            const nextAid = s.user?.accountId || s.user?.id || ''
            const nextEff = s.user?.effectiveRole || s.user?.role || ''
            if (nextUid !== currentId || nextAid !== currentAccountId || nextEff !== currentEffectiveRole) {
              location.reload()
            }
          })
          .catch(() => {})
      }
    }
    document.addEventListener('visibilitychange', sync)
    const timer = setInterval(sync, 60000)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  if (offline) return children
  if (session?.user) return <Account.Provider value={session}>{children}</Account.Provider>
  return (
    <div className="auth">
      <section className="panel login">
        <div className="brand">
          <img src="/logo.svg" alt="" />
          拾题
        </div>
        <img src="/folder.svg" alt="" className="login-folder" />
        {!session ? (
          <>
            {pending ? (
              <LoaderCircle className="spin" />
            ) : (
              <>
                <p role="alert">{error}</p>
                <button className="secondary" onClick={refresh}>
                  重新连接
                </button>
              </>
            )}
          </>
        ) : session.provider === 'sites' ? (
          <>
            <h2>登录拾题</h2>
            <a className="primary" href="/signin-with-chatgpt?return_to=/" target="_top">
              使用 ChatGPT 登录
            </a>
          </>
        ) : (
          <>
            <h2>
              {session.firstSetup ? '初始化管理员账号' : register ? '创建拾题账号' : '登录拾题'}
            </h2>
            <p>
              {session.firstSetup
                ? '首次使用请创建管理员账号，之后可在管理后台创建家庭账户与成员'
                : register
                  ? '创建独立家庭账户，数据与其他家庭严格隔离'
                  : '支持家长、孩子和管理员账号登录'}
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                const form = new FormData(e.currentTarget)
                setPending(true)
                setError('')
                const isRegister = Boolean(session.firstSetup || register)
                try {
                  await api(
                    'auth/' + (isRegister ? 'register' : 'login'),
                    'POST',
                    Object.fromEntries(form),
                  )
                  await refresh()
                } catch (err) {
                  setError(message(err))
                  setPending(false)
                }
              }}
            >
              <label>
                {session.firstSetup ? '管理员用户名' : '用户名'}
                <input
                  type="text"
                  name="username"
                  required
                  minLength={2}
                  maxLength={32}
                  autoComplete="username"
                  placeholder={session.firstSetup ? '请设置管理员用户名' : '请输入用户名'}
                />
              </label>
              <label>
                密码
                <input
                  type="password"
                  name="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete={session.firstSetup || register ? 'new-password' : 'current-password'}
                  placeholder="至少 8 个字符"
                />
              </label>
              {error && (
                <div role="alert" className="auth-error">
                  {error}
                </div>
              )}
              <button className="primary" disabled={pending}>
                {pending ? (
                  <LoaderCircle className="spin" />
                ) : session.firstSetup ? (
                  '创建管理员并登录'
                ) : register ? (
                  '注册并登录'
                ) : (
                  '登录'
                )}
                <ArrowRight />
              </button>
            </form>
            {session.registration && !session.firstSetup && (
              <button
                className="text"
                disabled={pending}
                onClick={() => {
                  setRegister(!register)
                  setError('')
                }}
              >
                {register ? '已有账号，返回登录' : '还没有账号？创建账号'}
              </button>
            )}
          </>
        )}
      </section>
    </div>
  )
}

interface Backup {
  id: string
  name: string
  subject: string
  time: number
}

function FamilySection({
  session,
  onStatus,
  onError,
}: {
  session: Session
  onStatus: (msg: string) => void
  onError: (msg: string) => void
}) {
  const [accountName, setAccountName] = useState(session.user?.accountName || '')
  const [members, setMembers] = useState<FamilyMember[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newRole, setNewRole] = useState<'child' | 'parent'>('child')
  const [newUsername, setNewUsername] = useState('')
  const [newDisplay, setNewDisplay] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [editingId, setEditingId] = useState('')
  const [editDisplay, setEditDisplay] = useState('')
  const [editPassword, setEditPassword] = useState('')

  async function loadFamily() {
    setLoading(true)
    try {
      const res = await api<{ account: { id: string; name: string }; members: FamilyMember[] }>(
        'family/members',
      )
      setAccountName(res.account?.name || session.user?.accountName || '')
      setMembers(res.members || [])
    } catch (e) {
      onError(message(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadFamily()
  }, [])

  async function runAction(fn: () => Promise<void>) {
    setBusy(true)
    onError('')
    onStatus('')
    try {
      await fn()
    } catch (e) {
      onError(message(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="family-section">
      <form
        className="bar family-rename-row"
        onSubmit={(e) => {
          e.preventDefault()
          void runAction(async () => {
            await api('family', 'PATCH', { name: accountName })
            await session.refresh?.()
            onStatus('家庭名称已更新。')
          })
        }}
      >
        <input
          aria-label="家庭名称"
          value={accountName}
          maxLength={40}
          disabled={busy}
          onChange={(e) => setAccountName(e.target.value)}
          placeholder="例如：小明的家庭"
        />
        <button className="secondary small" disabled={busy || !accountName.trim()}>
          保存名称
        </button>
      </form>

      <div className="bar section-head">
        <h4>
          <Users size={15} /> 家庭成员（{members.length}）
        </h4>
        <button
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() => {
            setAdding((v) => !v)
            onError('')
          }}
        >
          <UserPlus size={14} />
          {adding ? '收起表单' : '添加孩子 / 家长'}
        </button>
      </div>

      <p className="info">
        同一家庭账户下的家长与孩子共享本家庭的试卷与错题本；孩子账号仅用于学习、看解析、练题与记录练习结果，不可删除或修改原卷。
      </p>

      {adding && (
        <form
          className="member-form"
          onSubmit={(e) => {
            e.preventDefault()
            void runAction(async () => {
              await api('family/members', 'POST', {
                role: newRole,
                username: newUsername,
                displayName: newDisplay || newUsername,
                password: newPassword,
              })
              setNewUsername('')
              setNewDisplay('')
              setNewPassword('')
              setAdding(false)
              await loadFamily()
              onStatus('已添加家庭成员，可直接用该用户名和密码登录。')
            })
          }}
        >
          <div className="form-grid">
            <label>
              角色
              <select
                aria-label="成员角色"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as 'child' | 'parent')}
              >
                <option value="child">孩子（学习模式）</option>
                <option value="parent">家长（完整权限）</option>
              </select>
            </label>
            <label>
              称呼
              <input
                type="text"
                maxLength={32}
                value={newDisplay}
                onChange={(e) => setNewDisplay(e.target.value)}
                placeholder={newRole === 'child' ? '如：小明' : '如：妈妈'}
              />
            </label>
            <label>
              登录用户名
              <input
                type="text"
                required
                minLength={2}
                maxLength={32}
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="2-32 位字母/数字/汉字"
              />
            </label>
            <label>
              初始密码
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="至少 8 个字符"
              />
            </label>
          </div>
          <div className="member-form-actions">
            <button type="button" className="text" onClick={() => setAdding(false)}>
              取消
            </button>
            <button className="primary small" disabled={busy}>
              <Plus size={14} />
              创建成员
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="info">正在加载成员列表…</p>
      ) : (
        <div className="member-list">
          {members.map((m) => {
            const isSelf = m.id === session.user?.id
            const isEditing = editingId === m.id
            return (
              <div className={'member-item' + (m.disabled ? ' is-disabled' : '')} key={m.id}>
                <div className="member-row">
                  <div className="member-info">
                    <div className="member-title">
                      <b>{m.displayName}</b>
                      <span className={'role-chip is-' + m.role}>{roleLabel(m.role)}</span>
                      {m.isPrimary && <span className="role-chip is-muted">主账号</span>}
                      {isSelf && <span className="role-chip is-self">当前</span>}
                      {m.disabled && <span className="role-chip is-off">已停用</span>}
                    </div>
                    <small>用户名：{m.username}</small>
                  </div>
                  <div className="member-ops">
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => {
                        if (isEditing) {
                          setEditingId('')
                        } else {
                          setEditingId(m.id)
                          setEditDisplay(m.displayName)
                          setEditPassword('')
                        }
                      }}
                    >
                      <PenLine size={13} />
                      {isEditing ? '收起' : '编辑/改密'}
                    </button>
                    {!isSelf && !m.isPrimary && (
                      <>
                        <button
                          type="button"
                          className="secondary small"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await api('family/members/' + encodeURIComponent(m.id), 'PATCH', {
                                disabled: !m.disabled,
                              })
                              await loadFamily()
                              onStatus(m.disabled ? '已重新启用该成员。' : '已停用该成员并退出其登录。')
                            })
                          }
                        >
                          {m.disabled ? <CheckCircle2 size={13} /> : <Ban size={13} />}
                          {m.disabled ? '启用' : '停用'}
                        </button>
                        <button
                          type="button"
                          className="icon danger"
                          aria-label={'删除成员 ' + m.displayName}
                          title="删除该成员"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              if (!confirm(`确定删除成员「${m.displayName}（${m.username}）」吗？不会删除家庭的试卷和错题。`))
                                return
                              await api('family/members/' + encodeURIComponent(m.id), 'DELETE')
                              await loadFamily()
                              onStatus('已删除该家庭成员。')
                            })
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {isEditing && (
                  <form
                    className="inline-edit-box"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void runAction(async () => {
                        await api('family/members/' + encodeURIComponent(m.id), 'PATCH', {
                          displayName: editDisplay,
                          ...(editPassword ? { password: editPassword } : {}),
                        })
                        setEditingId('')
                        setEditPassword('')
                        await loadFamily()
                        if (isSelf) await session.refresh?.()
                        onStatus('成员信息已更新。')
                      })
                    }}
                  >
                    <label>
                      称呼
                      <input
                        type="text"
                        required
                        maxLength={32}
                        value={editDisplay}
                        onChange={(e) => setEditDisplay(e.target.value)}
                      />
                    </label>
                    <label>
                      重置密码（留空不修改）
                      <input
                        type="password"
                        minLength={8}
                        maxLength={128}
                        value={editPassword}
                        onChange={(e) => setEditPassword(e.target.value)}
                        placeholder="至少 8 位新密码"
                      />
                    </label>
                    <div className="member-form-actions">
                      <button type="button" className="text" onClick={() => setEditingId('')}>
                        取消
                      </button>
                      <button className="primary small" disabled={busy}>
                        保存更改
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function Profile({
  exams,
  active,
  close,
  restore,
  openAdmin,
}: {
  exams: Exam[]
  active?: Exam
  close: () => void
  restore: (e: Exam) => void
  openAdmin?: () => void
}) {
  const session = useAccount()!
  const isChild = isChildSession(session)
  const isAdmin = isAdminSession(session)
  const isChildViewMode = session.user?.viewMode === 'child'
  const [tab, setTab] = useState<'backup' | 'family' | 'password'>('backup')
  const [selected, setSelected] = useState(active?.id || exams[0]?.id || '')
  const [list, setList] = useState<Backup[]>([]),
    [pending, setPending] = useState(false)
  const [status, setStatus] = useState(''),
    [error, setError] = useState('')
  const [unlockPassword, setUnlockPassword] = useState('')
  const [curPwd, setCurPwd] = useState('')
  const [nextPwd, setNextPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')

  async function run(action: () => Promise<void>) {
    setPending(true)
    setError('')
    setStatus('')
    try {
      await action()
    } catch (e) {
      setError(message(e))
    } finally {
      setPending(false)
    }
  }
  async function refreshBackups() {
    const { papers } = await api<{ papers: Backup[] }>('papers')
    setList(papers.sort((a, b) => b.time - a.time))
  }
  useEffect(() => {
    if (!isChild) run(refreshBackups)
  }, [isChild])

  const path = (id: string) => 'papers/' + encodeURIComponent(id)
  const displayName = session.user?.displayName || session.user?.username || ''
  const roleText = isChildViewMode ? '孩子学习模式' : roleLabel(session.user?.role)

  return (
    <Popup title="我的账号" close={close}>
      <div className="bar account-bar">
        <img src="/avatar.svg" alt="" />
        <div>
          <div className="account-name-row">
            <h3>{displayName}</h3>
            <span className={'role-chip is-' + (isChild ? 'child' : session.user?.role || 'parent')}>
              {roleText}
            </span>
          </div>
          <p>
            {session.user?.accountName ? `${session.user.accountName} · ` : ''}
            {session.user?.username}
            {!isChild && ` · DeepSeek ${session.ai?.configured ? session.ai.model : '未配置密钥'}`}
          </p>
        </div>
        {session.provider === 'sites' ? (
          <a className="text" href="/signout-with-chatgpt?return_to=/" target="_top">
            <LogOut />
            退出
          </a>
        ) : (
          <button
            className="text"
            disabled={pending}
            onClick={() =>
              run(async () => {
                await api('auth/logout', 'POST')
                history.replaceState(null, '', location.pathname)
                location.reload()
              })
            }
          >
            <LogOut />
            退出登录
          </button>
        )}
      </div>

      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="success" role="status">
          {status}
        </p>
      )}

      {isChild ? (
        isChildViewMode ? (
          <div className="child-unlock-box">
            <div className="child-unlock-head">
              <Lock size={18} />
              <div>
                <h4>当前处于孩子学习模式</h4>
                <p>
                  孩子可自主 AI 检查作业、查看原始试卷、复习错题与分步讲解、生成练习卷并记录练习结果；编辑/归档/删除错题与原卷已锁定。
                </p>
              </div>
            </div>
            <form
              className="child-unlock-form"
              onSubmit={(e) => {
                e.preventDefault()
                void run(async () => {
                  await api('auth/view-mode', 'POST', { mode: 'parent', password: unlockPassword })
                  setUnlockPassword('')
                  location.hash = 'home'
                  await session.refresh?.()
                  close()
                })
              }}
            >
              <label>
                输入家长登录密码退出孩子模式
                <input
                  type="password"
                  required
                  value={unlockPassword}
                  disabled={pending}
                  onChange={(e) => setUnlockPassword(e.target.value)}
                  placeholder="请输入当前家长账号的登录密码"
                />
              </label>
              <button className="primary" disabled={pending || !unlockPassword}>
                {pending ? <LoaderCircle className="spin" /> : <Unlock size={16} />}
                退出孩子学习模式
              </button>
            </form>
          </div>
        ) : (
          <div className="child-unlock-box is-readonly">
            <div className="child-unlock-head">
              <Baby size={18} />
              <div>
                <h4>孩子学习账号</h4>
                <p>
                  当前登录的是「{session.user?.accountName || '家庭账户'}」的孩子学习账号。你可以在这里 AI 检查作业、查看原始试卷、复习错题、听分步讲解、做变式小卷并记录练习结果。如需校对、归档或删除，请由家长账号操作。
                </p>
              </div>
            </div>
          </div>
        )
      ) : (
        <>
          {session.provider === 'node' && (
            <div className="profile-quick-bar">
              <button
                type="button"
                className="secondary small child-mode-switch-btn"
                disabled={pending}
                onClick={() => {
                  if (
                    !confirm(
                      '即将切换为孩子学习模式（仅开放作业检查、错题复习与练习）。退出孩子模式时需要输入家长登录密码，是否继续？',
                    )
                  )
                    return
                  void run(async () => {
                    await api('auth/view-mode', 'POST', { mode: 'child' })
                    location.hash = 'home'
                    await session.refresh?.()
                    close()
                  })
                }}
              >
                <Baby size={15} />
                切换为孩子学习模式
              </button>
              {isAdmin && openAdmin && (
                <button
                  type="button"
                  className="secondary small admin-open-btn"
                  disabled={pending}
                  onClick={openAdmin}
                >
                  <Shield size={15} />
                  管理员后台
                </button>
              )}
            </div>
          )}

          {session.provider === 'node' && (
            <div className="profile-tabs" role="tablist" aria-label="账号功能分区">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'backup'}
                className={tab === 'backup' ? 'active' : ''}
                onClick={() => {
                  setTab('backup')
                  setError('')
                  setStatus('')
                }}
              >
                <Cloud size={14} />
                我的备份
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'family'}
                className={tab === 'family' ? 'active' : ''}
                onClick={() => {
                  setTab('family')
                  setError('')
                  setStatus('')
                }}
              >
                <Users size={14} />
                家庭成员
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'password'}
                className={tab === 'password' ? 'active' : ''}
                onClick={() => {
                  setTab('password')
                  setError('')
                  setStatus('')
                }}
              >
                <KeyRound size={14} />
                修改密码
              </button>
            </div>
          )}

          {tab === 'backup' && (
            <>
              <h3 className="cloud-label">
                <Cloud /> 我的备份 {pending && <LoaderCircle className="spin" />}
              </h3>
              <p className="info">
                错题本与试卷按家庭账户独立保存，与其他家庭完全隔离。单份上限 24 MB，可手动备份或恢复。
              </p>
              {!list.length && !pending && !error && <p className="no-backup">暂时没有备份</p>}
              {list.map((p) => (
                <div className="bar cloud-row" key={p.id}>
                  <div>
                    <b>{p.name}</b>
                    <p>
                      {p.subject} · {dateTimeOf(p.time)}
                    </p>
                  </div>
                  <div className="cloud-actions">
                    <button
                      className="secondary small cloud-restore"
                      disabled={pending}
                      onClick={() =>
                        run(async () => {
                          if (
                            exams.some((e) => e.id === p.id) &&
                            !confirm('将替换此设备上的同一份试卷，确认恢复？')
                          )
                            return
                          const doc = await api<Exam>(path(p.id))
                          restore(doc)
                        })
                      }
                    >
                      <CloudDownload />
                      恢复
                    </button>
                    <button
                      className="icon danger cloud-delete"
                      disabled={pending}
                      aria-label="删除备份"
                      title="删除账号备份"
                      onClick={() =>
                        run(async () => {
                          if (!confirm('确认删除这份账号备份？同步后，未更新的浏览器副本也会被移除。'))
                            return
                          await api(path(p.id), 'DELETE')
                          await refreshBackups()
                        })
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              ))}
              {exams.length > 0 && (
                <div className="bar backup">
                  <select
                    aria-label="选择备份试卷"
                    value={selected}
                    onChange={(e) => setSelected(e.target.value)}
                  >
                    {exams.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="primary small"
                    disabled={pending}
                    onClick={() =>
                      run(async () => {
                        const exam = exams.find((e) => e.id === selected)
                        if (!exam || !exam.name.trim()) throw new Error('请先填写试卷名称。')
                        await api(path(selected), 'PUT', exam)
                        await refreshBackups()
                        setStatus('试卷已备份到当前账号服务。')
                      })
                    }
                  >
                    <CloudUpload />
                    备份试卷
                  </button>
                </div>
              )}
            </>
          )}

          {tab === 'family' && (
            <FamilySection session={session} onStatus={setStatus} onError={setError} />
          )}

          {tab === 'password' && (
            <form
              className="password-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (nextPwd !== confirmPwd) {
                  setError('两次输入的新密码不一致。')
                  return
                }
                void run(async () => {
                  await api('auth/password', 'POST', {
                    currentPassword: curPwd,
                    newPassword: nextPwd,
                  })
                  setCurPwd('')
                  setNextPwd('')
                  setConfirmPwd('')
                  setStatus('密码已修改，其他设备上的登录已自动下线。')
                })
              }}
            >
              <label>
                当前密码
                <input
                  type="password"
                  required
                  value={curPwd}
                  disabled={pending}
                  onChange={(e) => setCurPwd(e.target.value)}
                />
              </label>
              <label>
                新密码（至少 8 位）
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={nextPwd}
                  disabled={pending}
                  onChange={(e) => setNextPwd(e.target.value)}
                />
              </label>
              <label>
                确认新密码
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={confirmPwd}
                  disabled={pending}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                />
              </label>
              <div className="member-form-actions">
                <button className="primary small" disabled={pending}>
                  保存新密码
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </Popup>
  )
}

export function AdminConsole({ close }: { close: () => void }) {
  const session = useAccount()!
  const [accounts, setAccounts] = useState<AdminAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')

  // Create family account form
  const [creating, setCreating] = useState(false)
  const [famName, setFamName] = useState('')
  const [pUser, setPUser] = useState('')
  const [pDisp, setPDisp] = useState('')
  const [pPwd, setPPwd] = useState('')
  const [withChild, setWithChild] = useState(true)
  const [cUser, setCUser] = useState('')
  const [cDisp, setCDisp] = useState('')
  const [cPwd, setCPwd] = useState('')

  // Inline add member per account
  const [addingAccountId, setAddingAccountId] = useState('')
  const [mRole, setMRole] = useState<UserRole>('child')
  const [mUser, setMUser] = useState('')
  const [mDisp, setMDisp] = useState('')
  const [mPwd, setMPwd] = useState('')

  // Inline rename account
  const [renamingAccountId, setRenamingAccountId] = useState('')
  const [renameValue, setRenameValue] = useState('')

  // Inline edit member
  const [editingMemberId, setEditingMemberId] = useState('')
  const [editDisp, setEditDisp] = useState('')
  const [editRole, setEditRole] = useState<UserRole>('child')
  const [editPwd, setEditPwd] = useState('')

  async function loadAccounts() {
    setLoading(true)
    try {
      const res = await api<{ accounts: AdminAccount[] }>('admin/accounts')
      setAccounts(res.accounts || [])
    } catch (e) {
      setError(message(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAccounts()
  }, [])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await fn()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  const query = search.trim().toLowerCase()
  const filtered = query
    ? accounts.filter(
        (a) =>
          a.name.toLowerCase().includes(query) ||
          a.members.some(
            (m) =>
              m.username.toLowerCase().includes(query) ||
              m.displayName.toLowerCase().includes(query),
          ),
      )
    : accounts

  return (
    <Popup title="管理员后台 · 家庭账户与成员管理" wide close={close}>
      <div className="admin-console">
        <div className="admin-isolation-note">
          <ShieldCheck size={16} />
          <span>
            数据严格隔离：此处仅管理家庭账户、成员角色与密码。不同家庭账户之间的试卷、错题和原图完全隔离，管理员亦无法查看其他家庭的学习数据。
          </span>
        </div>

        <div className="admin-toolbar">
          <label className="search admin-search">
            <Search size={15} />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索家庭名称或成员用户名"
            />
          </label>
          <button
            type="button"
            className="primary small"
            disabled={busy}
            onClick={() => {
              setCreating((v) => !v)
              setError('')
              setStatus('')
            }}
          >
            <Plus size={15} />
            {creating ? '收起新建表单' : '新建家庭账户'}
          </button>
        </div>

        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        {status && (
          <p className="success" role="status">
            {status}
          </p>
        )}

        {creating && (
          <form
            className="member-form admin-create-form"
            onSubmit={(e) => {
              e.preventDefault()
              void run(async () => {
                await api('admin/accounts', 'POST', {
                  name: famName || undefined,
                  parent: {
                    username: pUser,
                    displayName: pDisp || pUser,
                    password: pPwd,
                  },
                  ...(withChild && (cUser || cPwd)
                    ? {
                        child: {
                          username: cUser,
                          displayName: cDisp || cUser,
                          password: cPwd,
                        },
                      }
                    : {}),
                })
                setFamName('')
                setPUser('')
                setPDisp('')
                setPPwd('')
                setCUser('')
                setCDisp('')
                setCPwd('')
                setCreating(false)
                await loadAccounts()
                setStatus('已创建独立家庭账户。')
              })
            }}
          >
            <h4>新建独立家庭账户</h4>
            <div className="form-grid">
              <label className="span-full">
                家庭账户名称（选填）
                <input
                  type="text"
                  maxLength={40}
                  value={famName}
                  onChange={(e) => setFamName(e.target.value)}
                  placeholder="例如：张同学家（留空则自动按家长称呼命名）"
                />
              </label>
              <label>
                家长登录用户名 *
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={32}
                  value={pUser}
                  onChange={(e) => setPUser(e.target.value)}
                  placeholder="家长用户名"
                />
              </label>
              <label>
                家长称呼
                <input
                  type="text"
                  maxLength={32}
                  value={pDisp}
                  onChange={(e) => setPDisp(e.target.value)}
                  placeholder="如：张妈妈"
                />
              </label>
              <label className="span-full">
                家长初始密码（至少 8 位）*
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={pPwd}
                  onChange={(e) => setPPwd(e.target.value)}
                  placeholder="至少 8 个字符"
                />
              </label>
            </div>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={withChild}
                onChange={(e) => setWithChild(e.target.checked)}
              />
              同时创建一个孩子学习账号
            </label>
            {withChild && (
              <div className="form-grid">
                <label>
                  孩子登录用户名 *
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={32}
                    value={cUser}
                    onChange={(e) => setCUser(e.target.value)}
                    placeholder="孩子用户名"
                  />
                </label>
                <label>
                  孩子称呼
                  <input
                    type="text"
                    maxLength={32}
                    value={cDisp}
                    onChange={(e) => setCDisp(e.target.value)}
                    placeholder="如：小张"
                  />
                </label>
                <label className="span-full">
                  孩子初始密码（至少 8 位）*
                  <input
                    type="password"
                    required
                    minLength={8}
                    maxLength={128}
                    value={cPwd}
                    onChange={(e) => setCPwd(e.target.value)}
                    placeholder="至少 8 个字符"
                  />
                </label>
              </div>
            )}
            <div className="member-form-actions">
              <button type="button" className="text" onClick={() => setCreating(false)}>
                取消
              </button>
              <button className="primary small" disabled={busy}>
                创建家庭账户
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <p className="info">正在加载家庭账户列表…</p>
        ) : !filtered.length ? (
          <p className="info">没有匹配的家庭账户。</p>
        ) : (
          <div className="admin-account-list">
            {filtered.map((acc) => {
              const isOwnAccount = acc.id === session.user?.accountId
              const isAdding = addingAccountId === acc.id
              const isRenaming = renamingAccountId === acc.id
              return (
                <section
                  key={acc.id}
                  className={'admin-account-card' + (acc.disabled ? ' is-disabled' : '')}
                >
                  <div className="admin-account-head">
                    <div className="admin-account-title">
                      {isRenaming ? (
                        <form
                          className="bar inline-rename"
                          onSubmit={(e) => {
                            e.preventDefault()
                            void run(async () => {
                              await api('admin/accounts/' + encodeURIComponent(acc.id), 'PATCH', {
                                name: renameValue,
                              })
                              setRenamingAccountId('')
                              await loadAccounts()
                              if (isOwnAccount) await session.refresh?.()
                              setStatus('家庭账户名称已更新。')
                            })
                          }}
                        >
                          <input
                            aria-label="新家庭名称"
                            value={renameValue}
                            maxLength={40}
                            onChange={(e) => setRenameValue(e.target.value)}
                          />
                          <button className="primary small" disabled={busy || !renameValue.trim()}>
                            保存
                          </button>
                          <button
                            type="button"
                            className="text"
                            onClick={() => setRenamingAccountId('')}
                          >
                            取消
                          </button>
                        </form>
                      ) : (
                        <>
                          <b>{acc.name}</b>
                          <span className="role-chip is-muted">{acc.members.length} 位成员</span>
                          {isOwnAccount && <span className="role-chip is-self">管理员本人家庭</span>}
                          {acc.disabled && <span className="role-chip is-off">已停用</span>}
                        </>
                      )}
                    </div>
                    <div className="admin-account-ops">
                      <button
                        type="button"
                        className="secondary small"
                        disabled={busy}
                        onClick={() => {
                          setAddingAccountId(isAdding ? '' : acc.id)
                          setMRole('child')
                          setMUser('')
                          setMDisp('')
                          setMPwd('')
                        }}
                      >
                        <UserPlus size={13} />
                        {isAdding ? '收起' : '添加成员'}
                      </button>
                      <button
                        type="button"
                        className="secondary small"
                        disabled={busy}
                        onClick={() => {
                          setRenamingAccountId(isRenaming ? '' : acc.id)
                          setRenameValue(acc.name)
                        }}
                      >
                        <PenLine size={13} />
                        改名
                      </button>
                      {!isOwnAccount && (
                        <>
                          <button
                            type="button"
                            className="secondary small"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await api('admin/accounts/' + encodeURIComponent(acc.id), 'PATCH', {
                                  disabled: !acc.disabled,
                                })
                                await loadAccounts()
                                setStatus(
                                  acc.disabled
                                    ? '已重新启用该家庭账户。'
                                    : '已停用该家庭账户并下线全部成员。',
                                )
                              })
                            }
                          >
                            {acc.disabled ? '启用' : '停用'}
                          </button>
                          <button
                            type="button"
                            className="icon danger"
                            aria-label={'删除家庭账户 ' + acc.name}
                            title="删除整个家庭账户及其所有数据"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                if (
                                  !confirm(
                                    `确认永久删除家庭账户「${acc.name}」吗？该家庭下所有成员、试卷、错题和原图都会被彻底删除且无法恢复！`,
                                  )
                                )
                                  return
                                await api('admin/accounts/' + encodeURIComponent(acc.id), 'DELETE')
                                await loadAccounts()
                                setStatus('已删除该家庭账户及其数据。')
                              })
                            }
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isAdding && (
                    <form
                      className="member-form"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void run(async () => {
                          await api(
                            'admin/accounts/' + encodeURIComponent(acc.id) + '/members',
                            'POST',
                            {
                              role: mRole,
                              username: mUser,
                              displayName: mDisp || mUser,
                              password: mPwd,
                            },
                          )
                          setAddingAccountId('')
                          await loadAccounts()
                          setStatus(`已向「${acc.name}」添加成员。`)
                        })
                      }}
                    >
                      <div className="form-grid">
                        <label>
                          角色
                          <select
                            aria-label="新增成员角色"
                            value={mRole}
                            onChange={(e) => setMRole(e.target.value as UserRole)}
                          >
                            <option value="child">孩子</option>
                            <option value="parent">家长</option>
                            <option value="admin">管理员</option>
                          </select>
                        </label>
                        <label>
                          称呼
                          <input
                            type="text"
                            maxLength={32}
                            value={mDisp}
                            onChange={(e) => setMDisp(e.target.value)}
                            placeholder="称呼"
                          />
                        </label>
                        <label>
                          用户名
                          <input
                            type="text"
                            required
                            minLength={2}
                            maxLength={32}
                            value={mUser}
                            onChange={(e) => setMUser(e.target.value)}
                            placeholder="登录用户名"
                          />
                        </label>
                        <label>
                          初始密码
                          <input
                            type="password"
                            required
                            minLength={8}
                            maxLength={128}
                            value={mPwd}
                            onChange={(e) => setMPwd(e.target.value)}
                            placeholder="至少 8 位"
                          />
                        </label>
                      </div>
                      <div className="member-form-actions">
                        <button
                          type="button"
                          className="text"
                          onClick={() => setAddingAccountId('')}
                        >
                          取消
                        </button>
                        <button className="primary small" disabled={busy}>
                          确认添加
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="member-list">
                    {acc.members.map((m) => {
                      const isSelf = m.id === session.user?.id
                      const isEditing = editingMemberId === m.id
                      return (
                        <div className={'member-item' + (m.disabled ? ' is-disabled' : '')} key={m.id}>
                          <div className="member-row">
                            <div className="member-info">
                              <div className="member-title">
                                <b>{m.displayName}</b>
                                <span className={'role-chip is-' + m.role}>{roleLabel(m.role)}</span>
                                {m.isPrimary && <span className="role-chip is-muted">主账号</span>}
                                {isSelf && <span className="role-chip is-self">当前</span>}
                                {m.disabled && <span className="role-chip is-off">已停用</span>}
                              </div>
                              <small>用户名：{m.username}</small>
                            </div>
                            <div className="member-ops">
                              <button
                                type="button"
                                className="secondary small"
                                disabled={busy}
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingMemberId('')
                                  } else {
                                    setEditingMemberId(m.id)
                                    setEditDisp(m.displayName)
                                    setEditRole(m.role)
                                    setEditPwd('')
                                  }
                                }}
                              >
                                <PenLine size={13} />
                                {isEditing ? '收起' : '编辑/改密'}
                              </button>
                              {!isSelf && (
                                <button
                                  type="button"
                                  className="secondary small"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(async () => {
                                      await api('admin/users/' + encodeURIComponent(m.id), 'PATCH', {
                                        disabled: !m.disabled,
                                      })
                                      await loadAccounts()
                                      setStatus(m.disabled ? '已启用该成员。' : '已停用该成员。')
                                    })
                                  }
                                >
                                  {m.disabled ? '启用' : '停用'}
                                </button>
                              )}
                              {!isSelf && !m.isPrimary && (
                                <button
                                  type="button"
                                  className="icon danger"
                                  aria-label={'删除成员 ' + m.displayName}
                                  title="删除该成员"
                                  disabled={busy}
                                  onClick={() =>
                                    void run(async () => {
                                      if (!confirm(`确定删除成员「${m.displayName}（${m.username}）」吗？`))
                                        return
                                      await api('admin/users/' + encodeURIComponent(m.id), 'DELETE')
                                      await loadAccounts()
                                      setStatus('已删除该成员。')
                                    })
                                  }
                                >
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </div>
                          {isEditing && (
                            <form
                              className="inline-edit-box"
                              onSubmit={(e) => {
                                e.preventDefault()
                                void run(async () => {
                                  await api('admin/users/' + encodeURIComponent(m.id), 'PATCH', {
                                    displayName: editDisp,
                                    role: editRole,
                                    ...(editPwd ? { password: editPwd } : {}),
                                  })
                                  setEditingMemberId('')
                                  setEditPwd('')
                                  await loadAccounts()
                                  if (isSelf) await session.refresh?.()
                                  setStatus('用户信息已保存。')
                                })
                              }}
                            >
                              <label>
                                称呼
                                <input
                                  type="text"
                                  required
                                  maxLength={32}
                                  value={editDisp}
                                  onChange={(e) => setEditDisp(e.target.value)}
                                />
                              </label>
                              <label>
                                角色
                                <select
                                  aria-label="修改角色"
                                  value={editRole}
                                  disabled={isSelf}
                                  onChange={(e) => setEditRole(e.target.value as UserRole)}
                                >
                                  <option value="admin">管理员</option>
                                  <option value="parent">家长</option>
                                  {!m.isPrimary && <option value="child">孩子</option>}
                                </select>
                              </label>
                              <label>
                                重置密码（留空不改）
                                <input
                                  type="password"
                                  minLength={8}
                                  maxLength={128}
                                  value={editPwd}
                                  onChange={(e) => setEditPwd(e.target.value)}
                                  placeholder="至少 8 位新密码"
                                />
                              </label>
                              <div className="member-form-actions">
                                <button
                                  type="button"
                                  className="text"
                                  onClick={() => setEditingMemberId('')}
                                >
                                  取消
                                </button>
                                <button className="primary small" disabled={busy}>
                                  保存
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </div>
    </Popup>
  )
}

export function Tutor({
  exam,
  q,
  close,
  save,
  readOnly = false,
}: {
  exam: Exam
  q: Question
  close: () => void
  save: (q: Question) => void
  readOnly?: boolean
}) {
  const session = useAccount()!
  const [question, setQuestion] = useState(q.text || ''),
    [answer, setAnswer] = useState(q.analysis || ''),
    [error, setError] = useState('')
  const [sourceOpen, setSourceOpen] = useState(!q.analysis)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [controller, setController] = useState<AbortController>()
  async function analyze() {
    const abort = new AbortController()
    setController(abort)
    setError('')
    try {
      const result = await api<{ answer: string; truncated: boolean }>(
        'ai/analyze',
        'POST',
        { subject: exam.subject, question },
        abort.signal,
      )
      setAnswer(result.answer)
      setSourceOpen(false)
      if (!readOnly) {
        save({
          ...q,
          text: question,
          answer: question === q.text ? q.answer : undefined,
          analysis: result.answer,
        })
      }
      if (result.truncated) setError('解析达到输出上限，内容可能不完整。')
    } catch (e) {
      if (!abort.signal.aborted) setError(message(e))
    } finally {
      setController(undefined)
    }
  }
  return (
    <Popup
      title="AI 错题解析"
      wide
      close={() => {
        controller?.abort()
        close()
      }}
    >
      <div className="tutor">
        {answer && (
          <div className="answer" role="status">
            {answer}
          </div>
        )}
        <details
          className="tutor-source"
          open={sourceOpen}
          onToggle={(e) => setSourceOpen(e.currentTarget.open)}
        >
          <summary>
            {readOnly ? '查看原题图与题目文字' : answer ? '查看原题图与编辑题干' : '原题图与题目文字'}
          </summary>
          <button
            type="button"
            className="img-zoom-btn"
            title="点击放大查看原题图"
            onClick={() => setPreviewOpen(true)}
          >
            <Crop q={q} pages={exam.pages} clean />
          </button>
          <label>
            题目文字
            <textarea
              value={question}
              maxLength={5000}
              readOnly={readOnly}
              disabled={!!controller}
              placeholder={readOnly ? '暂无题目文字' : '输入或粘贴题干、选项和必要的图示信息…'}
              onChange={(e) => {
                if (readOnly) return
                setQuestion(e.target.value)
                setAnswer('')
              }}
            />
          </label>
        </details>
        <p>
          <ShieldCheck />
          仅发送学科和上方题目文字给已配置的模型（不会上传原题图片）。请核对题目，移除个人信息。解析仅供参考。
        </p>
        {!session.ai?.configured && (
          <p className="info">服务器尚未配置模型密钥。配置后可生成解题思路、知识点和变式练习。</p>
        )}
        <div className="actions end">
          {controller ? (
            <button className="secondary" onClick={() => controller.abort()}>
              停止等待
            </button>
          ) : readOnly ? (
            <button className="secondary" onClick={close}>
              关闭
            </button>
          ) : (
            <button
              className="secondary"
              onClick={() => {
                save({
                  ...q,
                  text: question,
                  answer: question === q.text ? q.answer : undefined,
                  analysis: answer,
                })
                close()
              }}
            >
              保存并关闭
            </button>
          )}
          <button
            className="primary"
            disabled={!session.ai?.configured || !question.trim() || !!controller}
            onClick={analyze}
          >
            {controller ? <LoaderCircle className="spin" /> : <Sparkles />}
            {controller ? '解析中…' : '生成解析'}
          </button>
        </div>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {previewOpen && (
        <ImageLightbox
          crop={{ pages: exam.pages, q, clean: true }}
          title={exam.name + ' · 原题图片'}
          close={() => setPreviewOpen(false)}
        />
      )}
    </Popup>
  )
}
