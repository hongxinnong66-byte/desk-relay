import { desktopCapturer, screen, session, type BrowserWindow, type Display } from 'electron'
import type { CaptureFailure, DisplayOption } from '../shared/desktop'

export type CaptureTarget = {
  window: BrowserWindow
  displayId: number
  state: 'idle' | 'requesting' | 'granted'
  failure?: CaptureFailure
}

export const isWayland = process.platform === 'linux' &&
  (process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY))

export function displayOptions(): DisplayOption[] {
  const primary = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((display, index) => ({
    id: String(display.id),
    label: display.label || `显示器 ${index + 1}`,
    width: Math.round(display.bounds.width * display.scaleFactor),
    height: Math.round(display.bounds.height * display.scaleFactor),
    primary: display.id === primary
  }))
}

export function selectDisplay(id: string | null): Display {
  return screen.getAllDisplays().find((display) => String(display.id) === id) ?? screen.getPrimaryDisplay()
}

export function installCaptureHandler(current: () => CaptureTarget | null): void {
  const electronSession = session.defaultSession
  electronSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const target = current()
    callback(permission === 'display-capture' && details.isMainFrame !== false &&
      target !== null && target.window.webContents === contents)
  })
  electronSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
    const target = current()
    return permission === 'display-capture' && details.isMainFrame !== false &&
      target !== null && target.window.webContents === contents
  })
  electronSession.setDisplayMediaRequestHandler((request, respond) => {
    const target = current()
    const frame = target?.window.webContents.mainFrame
    if (!target || target.state !== 'idle' || !request.videoRequested || request.audioRequested ||
        !request.frame || !frame || request.frame.processId !== frame.processId ||
        request.frame.routingId !== frame.routingId) {
      respond(null)
      return
    }
    target.state = 'requesting'
    target.failure = undefined
    void desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        if (current() !== target) {
          respond(null)
          return
        }
        const singleSource = sources.length === 1 ? sources[0] : undefined
        const source = sources.find((item) => item.display_id === String(target.displayId)) ??
          // Virtual displays can report an absent or different ID for the sole screen.
          (singleSource && (isWayland || screen.getAllDisplays().length === 1)
            ? singleSource : undefined)
        if (source) {
          target.state = 'granted'
          respond({ video: source })
        } else {
          target.failure = sources.length === 0 ? 'no-source' : 'unmatched-display'
          target.state = 'idle'
          respond(null)
        }
      }, () => {
        target.failure = 'source-enumeration'
        target.state = 'idle'
        respond(null)
      })
  })
}
