import { LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { InputCapability, InputCommand, Shortcut } from '../../../../../shared/control'
import type { Quality } from '../../../../../shared/signaling'
import type { SessionInfo } from '../../../shared/desktop'
import type { ScaleMode } from '../rtc/coordinates'
import { RtcSession, type SessionPhase } from '../rtc/session'
import { emptyStats } from '../rtc/stats'
import { useRemoteInput } from '../rtc/useRemoteInput'
import { SessionToolbar } from './SessionToolbar'

const api = window.desktop

export function SessionRoute() {
  const [session, setSession] = useState<SessionInfo | null>(null)
  useEffect(() => { void api.session().then(setSession) }, [])
  return session && <SessionWindow info={session} />
}

function usePixelRatio(): number {
  const [ratio, setRatio] = useState(window.devicePixelRatio)
  useEffect(() => {
    let media: MediaQueryList
    function watch() {
      media?.removeEventListener('change', watch)
      setRatio(window.devicePixelRatio)
      media = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      media.addEventListener('change', watch)
    }
    watch()
    return () => media.removeEventListener('change', watch)
  }, [])
  return ratio
}

export function SessionWindow({ info }: { info: SessionInfo }) {
  const peer = useRef<RtcSession>()
  const surface = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [phase, setPhase] = useState<SessionPhase>('connecting')
  const [playing, setPlaying] = useState(false)
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const [stats, setStats] = useState(emptyStats)
  const [input, setInput] = useState<InputCapability | null>(null)
  const [wantsControl, setWantsControl] = useState(!info.startViewOnly)
  const [quality, setQuality] = useState(info.quality)
  const [waitingQuality, setWaitingQuality] = useState(false)
  const [message, setMessage] = useState('')
  const [scale, setScale] = useState<ScaleMode>('contain')
  const [fullscreen, setFullscreen] = useState(false)
  const qualityTimer = useRef<number>()
  const pixelRatio = usePixelRatio()

  useEffect(() => {
    let session: RtcSession
    try {
      session = new RtcSession(api, info, {
        stream: setStream,
        phase: setPhase,
        capability: setInput,
        quality: (quality, applied) => {
          window.clearTimeout(qualityTimer.current)
          setWaitingQuality(false)
          setQuality(quality)
          setMessage(applied ? '' : '被控端未能应用该画质。')
        },
        stats: setStats
      })
      peer.current = session
      void session.start().catch(() => session.fail('connection-failed'))
    } catch {
      api.hangUp(info.sessionId, 'connection-failed')
      return
    }
    return () => {
      window.clearTimeout(qualityTimer.current)
      session.dispose()
      peer.current = undefined
    }
  }, [info])

  useEffect(() => {
    if (!video.current || !stream) return
    const element = video.current
    element.srcObject = stream
    void element.play().catch(() => {})
    return () => { element.srcObject = null }
  }, [stream])

  useEffect(() => api.onFullscreen(setFullscreen), [])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.code !== 'Escape' || !fullscreen) return
      event.preventDefault()
      event.stopPropagation()
      peer.current?.sendInput({ type: 'release' })
      api.fullscreen(false)
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [fullscreen])

  const focusImage = () => surface.current?.focus({ preventScroll: true })
  const ready = playing && phase === 'connected'
  const controlling = ready && wantsControl && Boolean(input?.available)
  useEffect(() => {
    if (ready) surface.current?.focus({ preventScroll: true })
  }, [ready])
  useEffect(() => {
    peer.current?.sendInput({ type: 'mode', enabled: controlling })
  }, [controlling, phase])

  const sendInput = useCallback((command: InputCommand) => peer.current?.sendInput(command) ?? false, [])
  useRemoteInput(surface, video, scale, controlling, sendInput)

  function syncSize() {
    if (!video.current) return
    setFrame({ width: video.current.videoWidth, height: video.current.videoHeight })
  }

  function changeQuality(next: Quality) {
    focusImage()
    if (next === quality || waitingQuality) return
    if (!peer.current?.requestQuality(next)) {
      setMessage('画质切换请求未送达。')
      return
    }
    setMessage('')
    setWaitingQuality(true)
    qualityTimer.current = window.setTimeout(() => {
      setWaitingQuality(false)
      setMessage('画质切换等待超时。')
    }, 7000)
  }

  function shortcut(name: Shortcut) {
    focusImage()
    if (controlling) sendInput({ type: 'shortcut', name })
  }

  const actualSize = scale === 'actual' && frame.width > 0
    ? { width: frame.width / pixelRatio, height: frame.height / pixelRatio } : undefined

  return (
    <main className="session-window">
      <div ref={surface} tabIndex={0} className={`viewer viewer-${scale}`}
        aria-label={controlling ? '远程控制画面' : '远程观看画面'}
        onContextMenu={(event) => event.preventDefault()}>
        <div className="video-stage">
          <video ref={video} muted autoPlay playsInline tabIndex={-1} draggable={false} style={actualSize}
            onLoadedMetadata={syncSize} onResize={syncSize} onPlaying={() => { syncSize(); setPlaying(true) }} />
        </div>
      </div>

      {!ready && (
        <div className="session-loading" role="status">
          <LoaderCircle size={20} className="animate-spin" />
          {phase === 'reconnecting' ? '正在恢复连接…' : '正在建立视频连接…'}
        </div>
      )}
      {ready && (message || input?.detail) && <div className="session-notice" role="status">{message || input?.detail}</div>}
      <SessionToolbar
        code={info.peerCode}
        stats={{ ...stats, width: stats.width ?? frame.width, height: stats.height ?? frame.height }}
        quality={quality}
        waitingQuality={waitingQuality}
        scale={scale}
        fullscreen={fullscreen}
        controlling={controlling}
        ready={ready}
        input={input}
        onQuality={changeQuality}
        onScale={(next) => { setScale(next); focusImage() }}
        onFullscreen={() => { api.fullscreen(!fullscreen); focusImage() }}
        onControl={() => { setWantsControl(!wantsControl); focusImage() }}
        onShortcut={shortcut}
        onDisconnect={() => api.hangUp(info.sessionId)}
      />
    </main>
  )
}
