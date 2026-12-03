import type { MouseButton } from '../../../../shared/control'

export interface InputBackend {
  supports(code: string): boolean
  move(x: number, y: number): void | Promise<void>
  button(button: MouseButton, down: boolean): void | Promise<void>
  wheel(dx: number, dy: number): void | Promise<void>
  key(code: string, down: boolean): void | Promise<void>
}
