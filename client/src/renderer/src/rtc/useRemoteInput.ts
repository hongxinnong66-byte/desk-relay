import { useEffect, type RefObject } from 'react'
import type { InputCommand, MouseButton, Position } from '../../../../../shared/control'
import { imageRect, normalizePoint, type ScaleMode } from './coordinates'

const buttonMask: Record<MouseButton, number> = { 0: 1, 1: 4, 2: 2 }
const isButton = (value: number): value is MouseButton => value === 0 || value === 1 || value === 2
const validKey = /^[a-zA-Z0-9]{1,32}$/
type MouseLocation = Pick<MouseEvent, 'clientX' | 'clientY'>

export function useRemoteInput(
  surfaceRef: RefObject<HTMLDivElement>,
  videoRef: RefObject<HTMLVideoElement>,
  mode: ScaleMode,
  enabled: boolean,
  send: (command: InputCommand) => boolean
) {
  useEffect(() => {
    const surface = surfaceRef.current
    const video = videoRef.current
    if (!enabled || !surface || !video) return

    const keys = new Set<string>()
    const buttons = new Set<MouseButton>()
    let lastMoveTime = -Infinity
    let lastPosition: Position | null = null
    let pending: Position | null = null
    let timer: number | undefined

    function locate(event: MouseLocation, clamp = false): Position | null {
      if (!video?.videoWidth || !surface) return null
      const point = { x: event.clientX, y: event.clientY }
      const bounds = surface.getBoundingClientRect()
      const visible = { left: bounds.left, top: bounds.top, width: surface.clientWidth, height: surface.clientHeight }
      if (!clamp && !normalizePoint(visible, point, false)) return null
      return normalizePoint(imageRect(video.getBoundingClientRect(), video.videoWidth, video.videoHeight, mode), point, clamp)
    }

    function clearMove() {
      window.clearTimeout(timer)
      timer = undefined
      pending = null
    }

    function flushMove() {
      const next = pending
      clearMove()
      if (!next) return
      lastMoveTime = performance.now()
      send({ type: 'move', ...next })
    }

    function release() {
      clearMove()
      keys.clear()
      buttons.clear()
      send({ type: 'release' })
    }

    function onMove(event: MouseEvent) {
      if (!document.hasFocus()) return
      for (const button of buttons) {
        // A mouse-up can occur outside the desktop window during a drag.
        if (!(event.buttons & buttonMask[button])) {
          releaseButton(button, event)
        }
      }
      if (!buttons.size && (!event.target || !surface?.contains(event.target as Node))) return
      const point = locate(event, buttons.size > 0)
      if (!point) {
        clearMove()
        return
      }
      lastPosition = pending = point
      const remaining = 16 - (performance.now() - lastMoveTime)
      if (remaining <= 0) flushMove()
      else timer ??= window.setTimeout(flushMove, remaining)
    }

    function onDown(event: MouseEvent) {
      if (!document.hasFocus() || !isButton(event.button)) return
      const point = locate(event)
      if (!point) return
      event.preventDefault()
      surface?.focus({ preventScroll: true })
      clearMove()
      lastPosition = point
      // Chromium delivers both down/up pairs for a double click.
      if (send({ type: 'button', button: event.button, down: true, ...point })) buttons.add(event.button)
    }

    function onUp(event: MouseEvent) {
      if (isButton(event.button)) releaseButton(event.button, event)
    }

    function releaseButton(button: MouseButton, event: MouseLocation) {
      if (!buttons.delete(button)) return
      const point = locate(event, true) ?? lastPosition
      clearMove()
      if (point) send({ type: 'button', button, down: false, ...point })
      else release()
    }

    function onWheel(event: WheelEvent) {
      if (!document.hasFocus()) return
      const point = locate(event)
      if (!point) return
      event.preventDefault()
      clearMove()
      const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 120 : 1
      const delta = (value: number) => Math.max(-2400, Math.min(2400, value * units))
      send({ type: 'wheel', dx: delta(event.deltaX), dy: delta(event.deltaY), ...point })
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || !document.hasFocus() || document.activeElement !== surface || !validKey.test(event.code)) return
      event.preventDefault()
      if (send({ type: 'key', code: event.code, down: true })) keys.add(event.code)
    }

    function onKeyUp(event: KeyboardEvent) {
      if (!keys.delete(event.code)) return
      event.preventDefault()
      send({ type: 'key', code: event.code, down: false })
    }

    const onVisibility = () => { if (document.hidden) release() }
    const onFocusOut = (event: FocusEvent) => {
      if (!surface?.contains(event.relatedTarget as Node | null)) release()
    }

    surface.addEventListener('mousedown', onDown)
    surface.addEventListener('wheel', onWheel, { passive: false })
    surface.addEventListener('focusout', onFocusOut)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      release()
      surface.removeEventListener('mousedown', onDown)
      surface.removeEventListener('wheel', onWheel)
      surface.removeEventListener('focusout', onFocusOut)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [surfaceRef, videoRef, mode, enabled, send])
}
