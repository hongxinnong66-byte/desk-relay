import {
  ArrowUpRight, Check, ChevronDown, Copy, Eye, EyeOff, Laptop2, LoaderCircle,
  Minus, Monitor, Pencil, RotateCw, Settings2, X
} from 'lucide-react'
import {
  useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent
} from 'react'
import {
  formatCode, qualities, qualitySchema, qualitySummary, type Quality
} from '../../../../../shared/signaling'
import type { DashboardState, SessionInfo, Settings } from '../../../shared/desktop'
import { RtcSession } from '../rtc/session'
import { IconButton } from './IconButton'

const api = window.desktop
const digits = (value: string, length: number) => value.replace(/\D/g, '').slice(0, length)

export function Dashboard() {
  const [state, setState] = useState<DashboardState | null>(null)
  const [page, setPage] = useState<'control' | 'settings'>('control')
  useEffect(() => {
    let live = true
    let updated = false
    const clear = api.onState((value) => {
      updated = true
      setState(value)
    })
    void api.dashboard().then((value) => { if (live && !updated) setState(value) })
    return () => {
      live = false
      clear()
    }
  }, [])

  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="wordmark"><span className="brand-icon"><Laptop2 size={16} /></span>Desk Relay</div>
        <div className="window-actions">
          <IconButton label="最小化" onClick={() => api.minimize()}><Minus size={17} /></IconButton>
          <IconButton label="关闭" className="window-close" onClick={() => api.close()}><X size={17} /></IconButton>
        </div>
      </header>

      <div className="app-body">
        <nav className="sidebar" aria-label="主导航">
          <button type="button" className={page === 'control' ? 'selected' : ''} aria-current={page === 'control' ? 'page' : undefined} onClick={() => setPage('control')}>
            <Monitor size={17} />远程控制
          </button>
          <button type="button" className={page === 'settings' ? 'selected' : ''} aria-current={page === 'settings' ? 'page' : undefined} onClick={() => setPage('settings')}>
            <Settings2 size={17} />高级设置
          </button>
        </nav>
        <main className="workspace">
          {page === 'control' ? (
            <>
              <div className="page-heading">
                <h1>远程控制</h1>
                <p>通过设备代码和临时安全密码建立连接。</p>
              </div>
              {state && <ConnectionPanel state={state} />}
            </>
          ) : (
            <>
              <div className="page-heading">
                <h1>高级设置</h1>
                <p>设置信令地址和本机的桌面共享选项。</p>
              </div>
              {state && <SettingsPanel state={state} />}
            </>
          )}
          {state?.session && (
            <div className="activity-strip" role="status">
              <span><span className="led online" />
                {state.session.role === 'host' ? '正在被远程控制' : '远程会话进行中'} <b>{formatCode(state.session.peerCode)}</b>
              </span>
            </div>
          )}
          {state?.notice && <p className="notice" role="status">{state.notice}</p>}
        </main>
      </div>

      <footer className="statusbar">
        <span className="flex items-center gap-2" role="status">
          <span className={`led ${state?.registered ? 'online' : 'offline'}`} />
          {state?.registered ? '已就绪，允许远程连接' : '信令服务未连接，重连中...'}
        </span>
        {state && (
          <span className="status-endpoint" title={state.settings.serverUrl}>{new URL(state.settings.serverUrl).host}</span>
        )}
      </footer>
      {state?.session?.role === 'host' && <HostPeer key={state.session.sessionId} info={state.session} />}
    </div>
  )
}

function HostPeer({ info }: { info: SessionInfo }) {
  const [session] = useState(info)
  useEffect(() => {
    let peer: RtcSession | undefined
    try {
      peer = new RtcSession(api, session)
      void peer.start().catch(() => peer?.fail('connection-failed'))
    } catch {
      api.hangUp(session.sessionId, 'connection-failed')
    }
    return () => peer?.dispose()
  }, [session])
  return null
}

function ConnectionPanel({ state }: { state: DashboardState }) {
  const [visible, setVisible] = useState(false)
  const [editing, setEditing] = useState(false)
  const [custom, setCustom] = useState('')
  const [copied, setCopied] = useState(false)
  const [localMessage, setLocalMessage] = useState('')
  const [targetMessage, setTargetMessage] = useState('')
  const [target, setTarget] = useState('')
  const [password, setPassword] = useState('')
  const [history, setHistory] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const passwordInput = useRef<HTMLInputElement>(null)
  const copyTimer = useRef<number>()
  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  async function updatePassword(value?: string) {
    const result = await api.password(value)
    setLocalMessage(result.ok ? '' : result.error)
    if (result.ok) {
      setEditing(false)
      setCustom('')
      setVisible(true)
    }
  }

  function inputTarget(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const left = digits(input.value.slice(0, input.selectionStart ?? input.value.length), 9).length
    const formatted = formatCode(input.value)
    setTarget(formatted)
    setTargetMessage('')
    window.requestAnimationFrame(() => {
      if (document.activeElement !== input || input.value !== formatted) return
      const caret = left > 0 ? left + Math.floor((left - 1) / 3) : 0
      input.setSelectionRange(caret, caret)
    })
  }

  function editTarget(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') setHistory(false)
    const input = event.currentTarget
    const caret = input.selectionStart
    if (caret === null || caret !== input.selectionEnd) return
    if (event.key === 'Backspace' && input.value[caret - 1] === ' ') {
      input.setSelectionRange(caret - 1, caret - 1)
    } else if (event.key === 'Delete' && input.value[caret] === ' ') {
      input.setSelectionRange(caret + 1, caret + 1)
    }
  }

  async function connect(event: FormEvent) {
    event.preventDefault()
    if (submitting || state.connecting) return
    setSubmitting(true)
    setHistory(false)
    setTargetMessage('')
    try {
      const result = await api.connect(digits(target, 9), password)
      if (!result.ok) setTargetMessage(result.error)
      else setPassword('')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="connection-grid">
      <section className="panel local-panel" aria-labelledby="local-title">
        <div className="panel-heading">
          <span className="panel-icon"><Laptop2 size={18} /></span><h2 id="local-title">此设备</h2>
        </div>
        <div className="field">
          <span className="field-label">设备代码</span>
          <div className="credential-row">
            <strong className="device-code" data-testid="local-code">{formatCode(state.code)}</strong>
            <IconButton label={copied ? '已复制' : '复制设备代码'} onClick={() => {
              void api.copyCode().then(() => {
                setCopied(true)
                window.clearTimeout(copyTimer.current)
                copyTimer.current = window.setTimeout(() => setCopied(false), 1500)
              })
            }}>{copied ? <Check size={16} /> : <Copy size={16} />}</IconButton>
          </div>
        </div>
        <div className="field">
          <span className="field-label">临时安全密码</span>
          <div className="credential-row pin-row">
            <span className="password-digits" data-testid="local-password">{visible ? state.password : '••••••'}</span>
            <div className="field-actions">
              <IconButton label={visible ? '隐藏密码' : '显示密码'} onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff size={16} /> : <Eye size={16} />}
              </IconButton>
              <IconButton label="刷新密码" onClick={() => void updatePassword()}><RotateCw size={15} /></IconButton>
              <IconButton label="自定义密码" aria-expanded={editing} onClick={() => {
                setEditing(!editing)
                setLocalMessage('')
              }}><Pencil size={15} /></IconButton>
            </div>
          </div>
        </div>
        {editing && (
          <form className="custom-pin" onSubmit={(event) => {
            event.preventDefault()
            void updatePassword(custom)
          }}>
            <input aria-label="新密码" inputMode="numeric" autoFocus placeholder="输入 6 位新密码" value={custom}
              onChange={(event) => setCustom(digits(event.target.value, 6))} />
            <button className="button-secondary" type="submit" disabled={custom.length !== 6}>保存</button>
          </form>
        )}
        {localMessage && <p className="validation" role="alert">{localMessage}</p>}
      </section>

      <section className="panel target-panel" aria-labelledby="target-title">
        <div className="panel-heading">
          <span className="panel-icon"><ArrowUpRight size={19} /></span><h2 id="target-title">远程控制设备</h2>
        </div>
        <form onSubmit={(event) => void connect(event)} className="target-form">
          <div className="field">
            <label htmlFor="target-code" className="field-label">目标设备代码</label>
            <div className="target-code-wrap" onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setHistory(false)
            }}>
              <div className="input-with-action">
                <input id="target-code" className="code-input" value={target} onChange={inputTarget} onKeyDown={editTarget}
                  inputMode="numeric" autoComplete="off" placeholder="000 000 000" />
                <IconButton label="最近连接" disabled={!state.history.length} aria-expanded={history} onClick={() => setHistory(!history)}>
                  <ChevronDown size={17} />
                </IconButton>
              </div>
              {history && (
                <div className="history-menu">
                  {state.history.map((code) => (
                    <button key={code} type="button" onClick={() => {
                      setTarget(formatCode(code))
                      setHistory(false)
                      setTargetMessage('')
                      passwordInput.current?.focus()
                    }}>{formatCode(code)}</button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="field">
            <label htmlFor="target-password" className="field-label">连接密码</label>
            <input ref={passwordInput} id="target-password" value={password} placeholder="输入对方的 6 位密码" type="password"
              autoComplete="off" inputMode="numeric" onChange={(event) => {
                setPassword(digits(event.target.value, 6))
                setTargetMessage('')
              }} />
          </div>
          {targetMessage && <p className="validation" role="alert">{targetMessage}</p>}
          <button type="submit" className="button-primary connect-button"
            disabled={!state.registered || state.connecting || submitting || Boolean(state.session) || target.length !== 11 || password.length !== 6}>
            {state.connecting || submitting ? <><LoaderCircle className="animate-spin" size={16} />正在连接</> : <>连接<ArrowUpRight size={16} /></>}
          </button>
        </form>
      </section>
    </div>
  )
}

function SettingsPanel({ state }: { state: DashboardState }) {
  const [draft, setDraft] = useState<Settings>(state.settings)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [saving, setSaving] = useState(false)

  function update(patch: Partial<Settings>) {
    setDraft({ ...draft, ...patch })
    setMessage(null)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      const result = await api.settings(draft)
      setMessage({ text: result.ok ? '设置已保存。' : result.error, ok: result.ok })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="panel settings-panel" onSubmit={(event) => void save(event)}>
      <div className="field">
        <label htmlFor="server-url" className="field-label">信令服务器</label>
        <input id="server-url" value={draft.serverUrl} spellCheck={false} autoComplete="off"
          placeholder="ws://192.168.1.10:8080" onChange={(event) => update({ serverUrl: event.target.value })} required />
      </div>
      <div className="settings-grid">
        <div className="field">
          <label htmlFor="display" className="field-label">被控显示器</label>
          <select id="display" value={draft.displayId ?? ''} onChange={(event) => update({ displayId: event.target.value || null })}>
            <option value="">自动选择主显示器</option>
            {draft.displayId && !state.displays.some((display) => display.id === draft.displayId) &&
              <option value={draft.displayId} disabled>原显示器已断开</option>}
            {state.displays.map((display) => (
              <option key={display.id} value={display.id}>
                {display.label} · {display.width} × {display.height}{display.primary ? ' · 主显示器' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="default-quality" className="field-label">默认画质</label>
          <select id="default-quality" value={draft.defaultQuality}
            onChange={(event) => update({ defaultQuality: qualitySchema.parse(event.target.value) })}>
            {(Object.keys(qualities) as Quality[]).map((key) => (
              <option key={key} value={key}>{qualities[key].label} · {qualitySummary[key]}</option>
            ))}
          </select>
        </div>
      </div>
      <p className="settings-hint">显示器和默认画质应用于下一次接入本机的会话。</p>
      <div className="settings-footer">
        {message && <p className={message.ok ? 'saved' : 'validation'} role="status">{message.text}</p>}
        <button type="submit" className="button-primary" disabled={saving}>保存设置</button>
      </div>
    </form>
  )
}
