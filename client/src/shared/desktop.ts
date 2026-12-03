import type { InputCapability, InputCommand } from '../../../shared/control'
import type { EndReason, Quality, SessionMessage, Signal } from '../../../shared/signaling'

export type Settings = {
  serverUrl: string
  displayId: string | null
  defaultQuality: Quality
}

export type DisplayOption = {
  id: string
  label: string
  width: number
  height: number
  primary: boolean
}

export type IceServer = { urls: string | string[]; username?: string; credential?: string }
export type SessionInfo = Omit<SessionMessage, 'type' | 'requestId'> & {
  iceServers: IceServer[]
  startViewOnly: boolean
}

export type DashboardState = {
  code: string
  password: string
  registered: boolean
  connecting: boolean
  settings: Settings
  displays: DisplayOption[]
  history: string[]
  session: SessionInfo | null
  notice: string | null
}

export type ActionResult = { ok: true } | { ok: false; error: string }
export type SignalEvent = { sessionId: string; signal: Signal }
export type CaptureFailure = 'no-source' | 'unmatched-display' | 'source-enumeration' |
  'permission' | 'screen-read' | 'inactive-desktop' | 'track-ended' | 'capture-start'

export const ipc = {
  dashboard: 'desk:dashboard',
  state: 'desk:state',
  connect: 'desk:connect',
  password: 'desk:password',
  settings: 'desk:settings',
  copyCode: 'desk:copy-code',
  minimize: 'desk:minimize',
  close: 'desk:close',
  session: 'desk:session',
  attach: 'desk:attach',
  sendSignal: 'desk:send-signal',
  receiveSignal: 'desk:receive-signal',
  hangUp: 'desk:hang-up',
  connected: 'desk:connected',
  capability: 'desk:input-capability',
  input: 'desk:input',
  inputBlocked: 'desk:input-blocked',
  fullscreen: 'desk:fullscreen',
  fullscreenChanged: 'desk:fullscreen-changed'
} as const

export interface DesktopApi {
  dashboard(): Promise<DashboardState>
  onState(listener: (state: DashboardState) => void): () => void
  connect(target: string, password: string): Promise<ActionResult>
  password(value?: string): Promise<ActionResult>
  settings(value: Settings): Promise<ActionResult>
  copyCode(): Promise<void>
  minimize(): void
  close(): void
  session(): Promise<SessionInfo | null>
  attach(sessionId: string): Promise<ActionResult>
  sendSignal(sessionId: string, signal: Signal): void
  onSignal(listener: (event: SignalEvent) => void): () => void
  hangUp(sessionId: string, reason?: EndReason, captureFailure?: CaptureFailure): void
  connected(sessionId: string): void
  capability(sessionId: string): Promise<InputCapability>
  input(sessionId: string, command: InputCommand): void
  onInputBlocked(listener: (sessionId: string) => void): () => void
  fullscreen(value: boolean): void
  onFullscreen(listener: (value: boolean) => void): () => void
}
