import type { MouseButton } from '../../../../shared/control'
import type { InputBackend } from './backend'

const virtualKeys: Record<string, number> = {
  Backspace: 0x08, Tab: 0x09, Enter: 0x0d, NumpadEnter: 0x0d,
  Pause: 0x13, CapsLock: 0x14, Escape: 0x1b, Space: 0x20,
  PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
  PrintScreen: 0x2c, Insert: 0x2d, Delete: 0x2e,
  MetaLeft: 0x5b, MetaRight: 0x5c, ContextMenu: 0x5d,
  NumpadMultiply: 0x6a, NumpadAdd: 0x6b, NumpadSubtract: 0x6d,
  NumpadComma: 0x6c, NumpadDecimal: 0x6e, NumpadDivide: 0x6f,
  NumLock: 0x90, ScrollLock: 0x91, NumpadEqual: 0x92,
  ShiftLeft: 0xa0, ShiftRight: 0xa1, ControlLeft: 0xa2, ControlRight: 0xa3,
  AltLeft: 0xa4, AltRight: 0xa5,
  BrowserBack: 0xa6, BrowserForward: 0xa7, BrowserRefresh: 0xa8,
  BrowserStop: 0xa9, BrowserSearch: 0xaa, BrowserFavorites: 0xab, BrowserHome: 0xac,
  AudioVolumeMute: 0xad, AudioVolumeDown: 0xae, AudioVolumeUp: 0xaf,
  MediaTrackNext: 0xb0, MediaTrackPrevious: 0xb1, MediaStop: 0xb2, MediaPlayPause: 0xb3,
  Semicolon: 0xba, Equal: 0xbb, Comma: 0xbc, Minus: 0xbd, Period: 0xbe, Slash: 0xbf,
  Backquote: 0xc0, BracketLeft: 0xdb, Backslash: 0xdc, BracketRight: 0xdd,
  Quote: 0xde, IntlBackslash: 0xe2
}
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') virtualKeys[`Key${letter}`] = letter.charCodeAt(0)
for (let i = 0; i < 10; i += 1) {
  virtualKeys[`Digit${i}`] = 0x30 + i
  virtualKeys[`Numpad${i}`] = 0x60 + i
}
for (let i = 1; i <= 24; i += 1) virtualKeys[`F${i}`] = 0x6f + i

const buttonFlags: Record<MouseButton, [number, number]> = {
  0: [0x0002, 0x0004],
  1: [0x0020, 0x0040],
  2: [0x0008, 0x0010]
}

export function createWindowsBackend(): InputBackend {
  const koffi = require('koffi') as typeof import('koffi')
  const user32 = koffi.load('user32.dll')
  const mouse = koffi.struct({
    dx: 'int32_t', dy: 'int32_t', mouseData: 'uint32_t',
    dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t'
  })
  const keyboard = koffi.struct({
    wVk: 'uint16_t', wScan: 'uint16_t', dwFlags: 'uint32_t',
    time: 'uint32_t', dwExtraInfo: 'uintptr_t'
  })
  const input = koffi.struct({
    type: 'uint32_t', data: koffi.union({ mouse, keyboard })
  })
  const size = koffi.sizeof(input)
  const sendInput = user32.func('__stdcall', 'SendInput', 'uint32_t', ['uint32_t', koffi.pointer(input), 'int'])
  // Electron supplies a physical pixel target. Keep Win32 from virtualizing it again.
  const setCursor = user32.func('int __stdcall SetPhysicalCursorPos(int x, int y)')
  const scanCode = user32.func('uint32_t __stdcall MapVirtualKeyW(uint32_t code, uint32_t kind)')

  function mouseEvent(flags: number, value = 0): void {
    const count = sendInput(1, [{
      type: 0, data: { mouse: { dx: 0, dy: 0, mouseData: value >>> 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } }
    }], size)
    if (count !== 1) throw new Error('SendInput did not accept the mouse event')
  }

  return {
    supports: (code) => Object.hasOwn(virtualKeys, code),
    move(x, y) {
      if (!setCursor(x, y)) throw new Error('SetPhysicalCursorPos failed')
    },
    button(button, down) {
      mouseEvent(buttonFlags[button][down ? 0 : 1])
    },
    wheel(dx, dy) {
      if (dy) mouseEvent(0x0800, -Math.round(dy))
      if (dx) mouseEvent(0x1000, Math.round(dx))
    },
    key(code, down) {
      const vk = virtualKeys[code]
      const scan = scanCode(vk, 4) as number
      const useScan = scan !== 0 && (scan >> 8) !== 0xe1 && code !== 'Pause'
      const extended = (scan >> 8) === 0xe0 || code === 'NumpadEnter'
      const flags = (down ? 0 : 0x0002) | (useScan ? 0x0008 : 0) | (extended ? 0x0001 : 0)
      const count = sendInput(1, [{
        type: 1, data: { keyboard: {
          wVk: useScan ? 0 : vk, wScan: useScan ? scan & 0xff : 0,
          dwFlags: flags, time: 0, dwExtraInfo: 0
        } }
      }], size)
      if (count !== 1) throw new Error('SendInput did not accept the keyboard event')
    }
  }
}
