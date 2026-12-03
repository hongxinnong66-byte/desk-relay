import type { Position } from '../../../../../shared/control'

export const scaleModes = {
  contain: '自适应窗口',
  actual: '原始比例 1:1',
  fill: '拉伸铺满'
} as const
export type ScaleMode = keyof typeof scaleModes
export type Rect = { left: number; top: number; width: number; height: number }

export function imageRect(rect: Rect, width: number, height: number, mode: ScaleMode): Rect {
  if (mode !== 'contain' || width <= 0 || height <= 0) return rect
  const scale = Math.min(rect.width / width, rect.height / height)
  const fittedWidth = width * scale
  const fittedHeight = height * scale
  return {
    left: rect.left + (rect.width - fittedWidth) / 2,
    top: rect.top + (rect.height - fittedHeight) / 2,
    width: fittedWidth,
    height: fittedHeight
  }
}

export function normalizePoint(rect: Rect, point: Position, clamp: boolean): Position | null {
  if (rect.width <= 0 || rect.height <= 0) return null
  const x = (point.x - rect.left) / rect.width
  const y = (point.y - rect.top) / rect.height
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null
  return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) }
}
