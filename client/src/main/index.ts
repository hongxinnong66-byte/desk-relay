import { app, BrowserWindow, clipboard, ipcMain, Menu, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inputSchema, type InputCapability } from '../../../shared/control'
import {
  codeSchema, endReasonSchema, passwordSchema, signalSchema,
  type ConnectError, type EndReason, type ServerMessage, type SessionMessage, type Signal
} from '../../../shared/signaling'
import { ipc, type ActionResult, type CaptureFailure, type DashboardState, type SessionInfo } from '../shared/desktop'
import { displayOptions, installCaptureHandler, selectDisplay, type CaptureTarget } from './capture'
import { InputExecutor } from './input'
import { parseServerUrl, ProfileStore, randomPassword, readIceServers, settingsSchema } from './settings'
import { SignalingClient } from './signaling'

type View = 'dashboard' | 'session' | 'status'
type MainEvent = IpcMainEvent | IpcMainInvokeEvent
type ActiveSession = {
  info: SessionInfo
  rtc: BrowserWindow
  status: BrowserWindow | null
  capture: CaptureTarget | null
  attached: boolean
  connected: boolean
  buffered: Signal[]
  cleanup: () => void
}

const connectionErrors: Record<ConnectError, string> = {
  offline: '目标设备未在线，请核对设备代码。',
  'bad-password': '连接密码错误，请向对方确认当前密码。',
  busy: '设备已有会话，请等待该会话结束。',
  'rate-limited': '连接尝试过于频繁，请稍后再试。',
  self: '请输入另一台设备的代码。',
  'not-registered': '信令服务正在重新登记此设备。',
  'server-error': '信令服务处理失败，请重试。'
}

const sessionMessages: Record<EndReason, string | null> = {
  user: '远程会话已结束。',
  'peer-offline': '对方设备已离线。',
  'signaling-lost': '信令连接已中断，远程会话已结束。',
  'connection-failed': 'WebRTC 连接中断。请检查网络或配置 TURN。',
  'capture-failed': '无法采集所选桌面。请检查被控端的显示器和屏幕录制权限。',
  'display-removed': '被控端选定的显示器已断开。',
  timeout: '远程会话连接超时，请重试。'
}

const captureMessages: Record<CaptureFailure, string> = {
  'no-source': '系统未提供可共享的屏幕。请确认虚拟机或远程桌面的交互会话仍有可用显示器。',
  'unmatched-display': '系统无法匹配所选显示器。远程桌面或虚拟机可先使用单显示器模式，再重新选择显示器。',
  'source-enumeration': '系统无法枚举屏幕。请在被控电脑的桌面或虚拟机控制台中打开 Desk Relay。',
  permission: '屏幕录制请求被拒绝。请在被控电脑上检查系统录屏授权和共享选择。',
  'screen-read': '系统无法读取屏幕画面。请检查交互桌面和虚拟显示器是否仍可用。',
  'inactive-desktop': '屏幕采集请求需要活动桌面。请在被控电脑上解锁并打开 Desk Relay。',
  'track-ended': '系统已停止屏幕采集。请检查远程桌面会话或虚拟显示器是否断开。',
  'capture-start': '采集启动失败。请查看本机的屏幕采集状态和被控显示器。'
}

const success: ActionResult = { ok: true }
const fail = (error: string): ActionResult => ({ ok: false, error })
const statusWidth = 412
const statusHeight = 54
const startViewOnly = app.commandLine.hasSwitch('start-view-only')

const requestedProfile = app.commandLine.getSwitchValue('user-data-dir')
if (requestedProfile) {
  const path = resolve(requestedProfile)
  mkdirSync(path, { recursive: true })
  app.setPath('userData', path)
}

function createWindow(view: View, options: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const window = new BrowserWindow({
    frame: false,
    show: false,
    autoHideMenuBar: true,
    ...options,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.once('ready-to-show', () => {
    if (view === 'status') window.showInactive()
    else window.show()
  })

  const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
  const url = devUrl ? new URL(devUrl) : null
  if (url) url.hash = view
  const loaded = url ? window.loadURL(url.href) : window.loadFile(join(__dirname, '../renderer/index.html'), { hash: view })
  void loaded.catch(() => { if (!window.isDestroyed()) window.close() })
  return window
}

class DesktopApplication {
  private readonly store = new ProfileStore(join(app.getPath('userData'), 'settings.json'))
  private readonly iceServers = readIceServers()
  private password = randomPassword()
  private registered = false
  private pending?: { id: string; timer: ReturnType<typeof setTimeout> }
  private notice: string | null = null
  private main: BrowserWindow | null = null
  private active: ActiveSession | null = null
  private quitting = false
  private readonly input = new InputExecutor((id, overflow) => {
    const active = this.active
    if (active?.info.sessionId !== id) return
    if (overflow) {
      this.finish('connection-failed', true)
    } else {
      this.notice = '系统拒绝了远程输入。请检查被控端的应用和系统权限。'
      if (!active.rtc.isDestroyed()) active.rtc.webContents.send(ipc.inputBlocked, id)
      this.publish()
    }
  })
  private readonly signaling = new SignalingClient({
    registration: () => ({
      code: this.store.data.code,
      token: this.store.data.token,
      quality: this.store.data.settings.defaultQuality,
      password: this.password
    }),
    state: (registered) => {
      this.registered = registered
      if (registered && this.notice === sessionMessages['signaling-lost']) this.notice = null
      this.publish()
    },
    message: (message) => this.receive(message),
    lost: () => {
      if (this.pending) this.notice = sessionMessages['signaling-lost']
      this.clearPending()
      this.finish('signaling-lost', false)
      this.publish()
    }
  })

  start(): void {
    Menu.setApplicationMenu(null)
    this.installIpc()
    installCaptureHandler(() => {
      const capture = this.active?.capture
      return capture && !capture.window.isDestroyed() ? capture : null
    })
    this.openDashboard()
    const onDisplaysChanged = () => {
      const capture = this.active?.capture
      if (capture && !screen.getAllDisplays().some((display) => display.id === capture.displayId)) {
        this.finish('display-removed', true)
      } else if (this.active?.status) {
        this.positionStatus(this.active.status, capture?.displayId)
      }
      this.publish()
    }
    screen.on('display-added', onDisplaysChanged)
    screen.on('display-removed', onDisplaysChanged)
    screen.on('display-metrics-changed', onDisplaysChanged)
    this.signaling.start(this.store.data.settings.serverUrl)
  }

  openDashboard(): void {
    if (this.main && !this.main.isDestroyed()) {
      if (this.main.isMinimized()) this.main.restore()
      this.main.show()
      this.main.focus()
      return
    }
    this.main = createWindow('dashboard', {
      title: 'Desk Relay',
      width: 900, height: 600, minWidth: 800, minHeight: 540,
      backgroundColor: '#F6F8FC'
    })
    this.main.once('closed', () => {
      this.main = null
      app.quit()
    })
  }

  async quit(): Promise<void> {
    if (this.quitting) return
    this.quitting = true
    this.clearPending()
    this.finish('user', true)
    // Send the hang-up before terminating the signaling transport.
    await this.input.drained()
    this.signaling.stop()
  }

  private snapshot(): DashboardState {
    return {
      code: this.store.data.code,
      password: this.password,
      registered: this.registered,
      connecting: this.pending !== undefined,
      settings: this.store.data.settings,
      displays: displayOptions(),
      history: this.store.data.history,
      session: this.active?.info ?? null,
      notice: this.notice
    }
  }

  private publish(): void {
    if (this.main && !this.main.isDestroyed()) this.main.webContents.send(ipc.state, this.snapshot())
  }

  private clearPending(): void {
    if (this.pending) clearTimeout(this.pending.timer)
    this.pending = undefined
  }

  private receive(message: ServerMessage): void {
    switch (message.type) {
      case 'registered':
        break
      case 'registration-error':
        if (message.code === 'code-in-use') {
          try {
            this.store.replaceCode()
            this.signaling.register()
          } catch {
            this.notice = '设备代码冲突，且无法写入本地配置。'
            this.publish()
          }
        }
        break
      case 'connect-error':
        if (message.requestId !== this.pending?.id) return
        this.clearPending()
        this.notice = connectionErrors[message.code]
        this.publish()
        break
      case 'session':
        this.openSession(message)
        break
      case 'ended':
        if (this.active?.info.sessionId === message.sessionId) this.finish(message.reason, false)
        break
      case 'signal': {
        const active = this.active
        if (active?.info.sessionId !== message.sessionId) return
        if (active.attached) active.rtc.webContents.send(ipc.receiveSignal, message)
        else if (active.buffered.length < 128) active.buffered.push(message.signal)
        else this.finish('connection-failed', true)
        break
      }
    }
  }

  private openSession(message: SessionMessage): void {
    if (this.quitting || this.active || !this.main || this.main.isDestroyed() ||
        (message.role === 'controller' && message.requestId !== this.pending?.id)) {
      this.signaling.send({ type: 'end', sessionId: message.sessionId, reason: 'user' })
      return
    }
    this.clearPending()
    this.notice = null
    const info: SessionInfo = {
      sessionId: message.sessionId, peerCode: message.peerCode, role: message.role,
      quality: message.quality, iceServers: this.iceServers, startViewOnly
    }
    const rtc = info.role === 'host' ? this.main : createWindow('session', {
      title: 'Desk Relay · 远程会话',
      width: 1120, height: 730, minWidth: 650, minHeight: 400,
      backgroundColor: '#000000'
    })
    const display = info.role === 'host' ? selectDisplay(this.store.data.settings.displayId) : null
    const capture: CaptureTarget | null = display && { window: rtc, displayId: display.id, state: 'idle' }
    const active: ActiveSession = {
      info, rtc, capture, status: null, attached: false, connected: false, buffered: [],
      cleanup: () => {}
    }
    this.active = active

    const onFailure = () => { if (this.active === active) this.finish('connection-failed', true) }
    const onClosed = () => { if (this.active === active) this.finish('user', true) }
    const onReload = () => { if (active.attached) onFailure() }
    rtc.webContents.on('did-start-loading', onReload)
    rtc.webContents.once('render-process-gone', onFailure)
    rtc.once('closed', onClosed)
    active.cleanup = () => {
      rtc.removeListener('closed', onClosed)
      if (rtc.isDestroyed()) return
      rtc.webContents.removeListener('did-start-loading', onReload)
      rtc.webContents.removeListener('render-process-gone', onFailure)
    }

    if (display) {
      const status = createWindow('status', {
        title: 'Desk Relay · 正在被远程控制',
        width: statusWidth, height: statusHeight, backgroundColor: '#102039',
        resizable: false, skipTaskbar: true, alwaysOnTop: true,
        maximizable: false, minimizable: false, fullscreenable: false
      })
      active.status = status
      status.setAlwaysOnTop(true, 'floating')
      this.positionStatus(status, display.id)
      status.once('closed', () => { if (this.active === active) this.finish('user', true) })
      status.webContents.once('render-process-gone', onFailure)
    } else {
      const fullscreen = (value: boolean) => {
        if (!rtc.isDestroyed()) rtc.webContents.send(ipc.fullscreenChanged, value)
      }
      rtc.on('enter-full-screen', () => fullscreen(true))
      rtc.on('leave-full-screen', () => fullscreen(false))
    }
    this.publish()
  }

  private positionStatus(window: BrowserWindow, displayId?: number): void {
    if (window.isDestroyed()) return
    const { workArea } = selectDisplay(displayId === undefined ? null : String(displayId))
    window.setPosition(
      workArea.x + Math.max(0, workArea.width - statusWidth - 18),
      workArea.y + Math.max(0, workArea.height - statusHeight - 18)
    )
  }

  private finish(reason: EndReason, notify: boolean, detail?: CaptureFailure): void {
    const active = this.active
    if (!active) return
    this.active = null
    this.input.stop(active.info.sessionId)
    active.cleanup()
    if (notify) this.signaling.send({ type: 'end', sessionId: active.info.sessionId, reason })
    if (active.status && !active.status.isDestroyed()) active.status.close()
    if (active.info.role === 'controller' && !active.rtc.isDestroyed()) active.rtc.close()
    const captureFailure = active.capture && reason === 'capture-failed'
      ? active.capture.failure ?? detail : undefined
    this.notice = captureFailure ? captureMessages[captureFailure] : sessionMessages[reason]
    this.publish()
  }

  private isFrom(event: MainEvent, window: BrowserWindow | null): boolean {
    return window !== null && !window.isDestroyed() && event.sender === window.webContents &&
      event.senderFrame === event.sender.mainFrame
  }

  private ownsRtc(event: MainEvent, sessionId: unknown): ActiveSession | null {
    const active = this.active
    return active && active.info.sessionId === sessionId && this.isFrom(event, active.rtc) ? active : null
  }

  private installIpc(): void {
    ipcMain.handle(ipc.dashboard, (event) => {
      if (!this.isFrom(event, this.main)) throw new Error('Invalid dashboard sender')
      return this.snapshot()
    })
    ipcMain.handle(ipc.session, (event) => {
      const active = this.active
      if (!active || (!this.isFrom(event, active.rtc) && !this.isFrom(event, active.status))) return null
      return active.info
    })
    ipcMain.handle(ipc.copyCode, (event) => {
      if (this.isFrom(event, this.main)) clipboard.writeText(this.store.data.code)
    })
    ipcMain.handle(ipc.connect, (event, target: unknown, password: unknown): ActionResult => {
      if (!this.isFrom(event, this.main)) return fail('连接请求无效。')
      const code = codeSchema.safeParse(target)
      const passwordResult = passwordSchema.safeParse(password)
      if (!code.success || !passwordResult.success) return fail('请输入 9 位设备代码和 6 位密码。')
      if (code.data === this.store.data.code) return fail(connectionErrors.self)
      if (!this.registered) return fail('请等待信令服务连接。')
      if (this.active || this.pending) return fail('已有远程会话或连接请求。')
      const id = randomUUID()
      if (!this.signaling.send({ type: 'connect', requestId: id, target: code.data, password: passwordResult.data })) {
        return fail('信令服务未连接。')
      }
      this.notice = null
      this.pending = { id, timer: setTimeout(() => {
        this.clearPending()
        this.notice = sessionMessages.timeout
        this.publish()
      }, 12_000) }
      this.publish()
      return success
    })
    ipcMain.handle(ipc.password, (event, value: unknown): ActionResult => {
      if (!this.isFrom(event, this.main)) return fail('密码更新请求无效。')
      if (value === undefined) {
        this.password = randomPassword(this.password)
      } else {
        const result = passwordSchema.safeParse(value)
        if (!result.success) return fail('密码必须是 6 位数字。')
        this.password = result.data
      }
      this.notice = null
      this.signaling.register()
      this.publish()
      return success
    })
    ipcMain.handle(ipc.settings, (event, value: unknown): ActionResult => {
      if (!this.isFrom(event, this.main)) return fail('设置请求无效。')
      const result = settingsSchema.safeParse(value)
      const serverUrl = result.success ? parseServerUrl(result.data.serverUrl) : null
      if (!result.success || !serverUrl) return fail('请输入有效的 ws:// 或 wss:// 信令服务器地址。')
      const previous = this.store.data.settings
      const next = { ...result.data, serverUrl }
      if (next.displayId && !displayOptions().some((display) => display.id === next.displayId)) {
        return fail('所选显示器已断开，请重新选择。')
      }
      try {
        this.store.setSettings(next)
      } catch {
        return fail('本地配置写入失败。')
      }
      this.notice = null
      if (parseServerUrl(previous.serverUrl) !== serverUrl) {
        this.clearPending()
        this.finish('signaling-lost', true)
        this.signaling.start(serverUrl)
      } else if (previous.defaultQuality !== next.defaultQuality) {
        this.signaling.register()
      }
      this.publish()
      return success
    })
    ipcMain.handle(ipc.attach, (event, id: unknown): ActionResult => {
      const active = this.ownsRtc(event, id)
      if (!active || active.attached) return fail('远程会话已失效。')
      active.attached = true
      for (const signal of active.buffered) {
        active.rtc.webContents.send(ipc.receiveSignal, { sessionId: active.info.sessionId, signal })
      }
      active.buffered = []
      return success
    })
    ipcMain.handle(ipc.capability, async (event, id: unknown): Promise<InputCapability> => {
      const active = this.ownsRtc(event, id)
      if (!active?.capture || active.capture.state !== 'granted') return { available: false, platform: 'other' }
      return this.input.prepare(active.info.sessionId, active.capture.displayId, () => this.active === active)
    })
    ipcMain.on(ipc.sendSignal, (event, id: unknown, value: unknown) => {
      const active = this.ownsRtc(event, id)
      const result = signalSchema.safeParse(value)
      if (active && result.success) {
        this.signaling.send({ type: 'signal', sessionId: active.info.sessionId, signal: result.data })
      }
    })
    ipcMain.on(ipc.connected, (event, id: unknown) => {
      const active = this.ownsRtc(event, id)
      if (!active || active.connected) return
      active.connected = true
      if (active.info.role === 'controller') {
        try {
          this.store.remember(active.info.peerCode)
        } catch {
          this.notice = '无法保存最近连接记录。'
        }
        this.publish()
      }
    })
    ipcMain.on(ipc.input, (event, id: unknown, value: unknown) => {
      const active = this.ownsRtc(event, id)
      if (!active?.capture || active.capture.state !== 'granted') return
      const result = inputSchema.safeParse(value)
      if (result.success) this.input.accept(active.info.sessionId, result.data)
    })
    ipcMain.on(ipc.hangUp, (event, id: unknown, value: unknown, detail: unknown) => {
      const active = this.active
      if (!active || active.info.sessionId !== id ||
          (!this.isFrom(event, active.rtc) && !this.isFrom(event, active.status))) return
      const reason = endReasonSchema.safeParse(value)
      const failure = typeof detail === 'string' && Object.hasOwn(captureMessages, detail)
        ? detail as CaptureFailure : undefined
      this.finish(reason.success ? reason.data : 'user', true, failure)
    })
    ipcMain.on(ipc.fullscreen, (event, value: unknown) => {
      const active = this.active
      if (active?.info.role === 'controller' && this.isFrom(event, active.rtc) && typeof value === 'boolean') {
        active.rtc.setFullScreen(value)
      }
    })
    ipcMain.on(ipc.minimize, (event) => {
      if (this.isFrom(event, this.main)) this.main?.minimize()
      else if (this.active?.info.role === 'controller' && this.isFrom(event, this.active.rtc)) this.active.rtc.minimize()
    })
    ipcMain.on(ipc.close, (event) => {
      if (this.isFrom(event, this.main)) app.quit()
    })
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  void app.whenReady().then(() => {
    const desktop = new DesktopApplication()
    desktop.start()
    app.on('second-instance', () => desktop.openDashboard())
    app.on('activate', () => desktop.openDashboard())
    let done = false
    let quitting = false
    app.on('before-quit', (event) => {
      if (done) return
      event.preventDefault()
      if (quitting) return
      quitting = true
      void desktop.quit().finally(() => {
        done = true
        app.quit()
      })
    })
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Application failed to initialize')
    app.quit()
  })
}
