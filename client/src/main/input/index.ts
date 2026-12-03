import { screen, systemPreferences } from 'electron'
import type { InputCapability, InputCommand, MouseButton, Position, Shortcut } from '../../../../shared/control'
import { isWayland } from '../capture'
import type { InputBackend } from './backend'
import { createNutBackend } from './nut'
import { createWindowsBackend } from './windows'

type HeldInput = {
  id: string
  displayId: number
  backend: InputBackend
  enabled: boolean
  closed: boolean
  keys: Set<string>
  buttons: Set<MouseButton>
}

const shortcuts: Record<Shortcut, string[]> = {
  win: ['MetaLeft'],
  'alt-tab': ['AltLeft', 'Tab'],
  'task-manager': ['ControlLeft', 'ShiftLeft', 'Escape'],
  'show-desktop': ['MetaLeft', 'KeyD']
}

const platform: InputCapability['platform'] =
  process.platform === 'win32' || process.platform === 'darwin' || process.platform === 'linux'
    ? process.platform : 'other'

function cursorPoint(displayId: number, position: Position): Position | null {
  const display = screen.getAllDisplays().find((item) => item.id === displayId)
  if (!display) return null
  const bounds = process.platform === 'win32'
    ? screen.dipToScreenRect(null, display.bounds)
    : display.bounds
  const point = {
    x: bounds.x + Math.round(position.x * (bounds.width - 1)),
    y: bounds.y + Math.round(position.y * (bounds.height - 1))
  }
  // Quartz uses points, Win32 and X11 inject in physical screen coordinates.
  return process.platform === 'linux' ? screen.dipToScreenPoint(point) : point
}

export class InputExecutor {
  private active?: HeldInput
  private tail = Promise.resolve()
  private pending = 0

  constructor(private readonly onError: (id: string, overflow: boolean) => void) {}

  async prepare(id: string, displayId: number, isCurrent: () => boolean): Promise<InputCapability> {
    if (this.active?.id === id) return { available: true, platform }
    if (isWayland || platform === 'other') {
      return { available: false, platform, detail: '此桌面环境仅支持观看。Linux 的键鼠控制需要 X11。' }
    }
    if (platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false)) {
      return { available: false, platform, detail: '被控端需要授予 macOS 辅助功能权限。' }
    }
    let backend: InputBackend
    try {
      if (platform === 'win32') {
        try {
          backend = createWindowsBackend()
        } catch {
          backend = await createNutBackend()
        }
      } else {
        backend = await createNutBackend()
      }
    } catch {
      return { available: false, platform, detail: '被控端的键鼠驱动无法加载。' }
    }
    if (!isCurrent()) return { available: false, platform }
    this.active = { id, displayId, backend, enabled: false, closed: false, keys: new Set(), buttons: new Set() }
    return { available: true, platform }
  }

  accept(id: string, command: InputCommand): void {
    const active = this.active
    if (!active || active.id !== id) return
    if (this.pending >= 192) {
      this.onError(id, true)
      return
    }
    this.pending += 1
    this.tail = this.tail.then(async () => {
      if (!active.closed) await this.apply(active, command)
    }).catch(async () => {
      active.enabled = false
      await this.release(active)
      if (!active.closed) this.onError(id, false)
    }).finally(() => {
      this.pending -= 1
    })
  }

  stop(id: string): void {
    const active = this.active
    if (!active || active.id !== id) return
    active.closed = true
    this.active = undefined
    this.tail = this.tail.then(() => this.release(active))
  }

  drained(): Promise<void> {
    return this.tail
  }

  private async apply(active: HeldInput, command: InputCommand): Promise<void> {
    const { backend } = active
    if (command.type === 'mode' || command.type === 'release') {
      await this.release(active)
      if (command.type === 'mode') active.enabled = command.enabled
      return
    }
    if (!active.enabled) return

    if (command.type === 'key') {
      await this.key(active, command.code, command.down)
      return
    }
    if (command.type === 'shortcut') {
      const keys = shortcuts[command.name].filter((code) => !active.keys.has(code))
      try {
        for (const code of keys) {
          if (active.closed) break
          await this.key(active, code, true)
        }
      } finally {
        for (const code of keys.reverse()) await this.key(active, code, false)
      }
      return
    }

    const point = cursorPoint(active.displayId, command)
    if (!point) return
    await backend.move(point.x, point.y)
    if (active.closed) return
    if (command.type === 'button') {
      if (active.buttons.has(command.button) === command.down) return
      await backend.button(command.button, command.down)
      if (command.down) active.buttons.add(command.button)
      else active.buttons.delete(command.button)
    }
    if (command.type === 'wheel') await backend.wheel(command.dx, command.dy)
  }

  private async key(active: HeldInput, code: string, down: boolean) {
    if (!active.backend.supports(code) || (!down && !active.keys.has(code))) return
    await active.backend.key(code, down)
    if (down) active.keys.add(code)
    else active.keys.delete(code)
  }

  private async release(active: HeldInput): Promise<void> {
    for (const button of active.buttons) {
      try {
        await active.backend.button(button, false)
        active.buttons.delete(button)
      } catch (error) {
        console.warn('Could not release remote mouse button', button, error instanceof Error ? error.message : '')
      }
    }
    for (const code of Array.from(active.keys).reverse()) {
      try {
        await this.key(active, code, false)
      } catch (error) {
        console.warn('Could not release remote key', code, error instanceof Error ? error.message : '')
      }
    }
  }
}
