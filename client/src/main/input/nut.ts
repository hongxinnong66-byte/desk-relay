import type { Key } from '@nut-tree-fork/nut-js'
import type { InputBackend } from './backend'

type NutKey = keyof typeof Key
const names: Record<string, NutKey> = {
  Enter: 'Return', NumpadEnter: 'Enter', ContextMenu: 'Menu',
  MetaLeft: 'LeftSuper', MetaRight: 'RightSuper',
  ControlLeft: 'LeftControl', ControlRight: 'RightControl',
  ShiftLeft: 'LeftShift', ShiftRight: 'RightShift', AltLeft: 'LeftAlt', AltRight: 'RightAlt',
  Backquote: 'Grave', BracketLeft: 'LeftBracket', BracketRight: 'RightBracket',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  PrintScreen: 'Print', NumpadAdd: 'Add', NumpadSubtract: 'Subtract', NumpadMultiply: 'Multiply',
  NumpadDivide: 'Divide', NumpadEqual: 'NumPadEqual', NumpadDecimal: 'Decimal',
  AudioVolumeMute: 'AudioMute', AudioVolumeDown: 'AudioVolDown', AudioVolumeUp: 'AudioVolUp',
  MediaPlayPause: 'AudioPlay', MediaTrackPrevious: 'AudioPrev', MediaTrackNext: 'AudioNext',
  MediaStop: 'AudioStop'
}

export async function createNutBackend(): Promise<InputBackend> {
  const { mouse, keyboard, Key, Button, Point } = require('@nut-tree-fork/nut-js') as typeof import('@nut-tree-fork/nut-js')
  mouse.config.autoDelayMs = 0
  keyboard.config.autoDelayMs = 0
  await mouse.getPosition()
  const buttons = [Button.LEFT, Button.MIDDLE, Button.RIGHT] as const
  let horizontal = 0
  let vertical = 0

  function keyName(code: string): NutKey {
    const name = names[code] ?? code.replace(/^Key([A-Z])$/, '$1')
      .replace(/^Digit([0-9])$/, 'Num$1').replace(/^Numpad([0-9])$/, 'NumPad$1')
    if (name === 'LeftSuper' || name === 'RightSuper') {
      const side = name === 'LeftSuper' ? 'Left' : 'Right'
      if (process.platform === 'darwin') return `${side}Cmd`
      if (process.platform === 'win32') return `${side}Win`
    }
    return name as NutKey
  }

  return {
    supports: (code) => typeof Key[keyName(code)] === 'number',
    async move(x, y) {
      await mouse.setPosition(new Point(x, y))
    },
    async button(button, down) {
      if (down) await mouse.pressButton(buttons[button])
      else await mouse.releaseButton(buttons[button])
    },
    async wheel(dx, dy) {
      horizontal += dx
      vertical += dy
      const x = Math.trunc(horizontal / 120)
      const y = Math.trunc(vertical / 120)
      horizontal -= x * 120
      vertical -= y * 120
      if (y > 0) await mouse.scrollDown(y)
      if (y < 0) await mouse.scrollUp(-y)
      if (x > 0) await mouse.scrollRight(x)
      if (x < 0) await mouse.scrollLeft(-x)
    },
    async key(code, down) {
      if (down) await keyboard.pressKey(Key[keyName(code)])
      else await keyboard.releaseKey(Key[keyName(code)])
    }
  }
}
