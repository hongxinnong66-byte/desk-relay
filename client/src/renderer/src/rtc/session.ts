import {
  hostUpdateSchema, parseHostCommand,
  type HostUpdate, type InputCapability, type InputCommand
} from '../../../../../shared/control'
import { readJson, type EndReason, type Quality, type Signal } from '../../../../../shared/signaling'
import type { CaptureFailure, DesktopApi, SessionInfo } from '../../../shared/desktop'
import { CaptureQuality } from './quality'
import { StatsReader, type ConnectionStats } from './stats'

export type SessionPhase = 'connecting' | 'connected' | 'reconnecting'

type Callbacks = {
  stream?: (stream: MediaStream) => void
  phase?: (phase: SessionPhase) => void
  capability?: (capability: InputCapability) => void
  quality?: (quality: Quality, applied: boolean) => void
  stats?: (stats: ConnectionStats) => void
}

export class RtcSession {
  private readonly peer: RTCPeerConnection
  private readonly statsReader: StatsReader
  private channel?: RTCDataChannel
  private localStream?: MediaStream
  private receivedTrack = false
  private localDescriptionSent = false
  private remoteIce: RTCIceCandidateInit[] = []
  private localIce: RTCIceCandidate[] = []
  private signalWork = Promise.resolve()
  private qualityWork = Promise.resolve()
  private quality: Quality
  private captureQuality?: CaptureQuality
  private sender?: RTCRtpSender
  private statsTimer?: number
  private connectTimer?: number
  private disconnectTimer?: number
  private offSignal?: () => void
  private offInputBlocked?: () => void
  private inputCapability?: InputCapability
  private ended = false
  private announced = false

  constructor(
    private readonly api: DesktopApi,
    private readonly info: SessionInfo,
    private readonly callbacks: Callbacks = {}
  ) {
    this.peer = new RTCPeerConnection({ iceServers: info.iceServers, iceTransportPolicy: 'all' })
    this.statsReader = new StatsReader(this.peer)
    this.quality = info.quality
  }

  async start(): Promise<void> {
    this.installPeerEvents()
    this.connectTimer = window.setTimeout(() => this.fail('timeout'), 35_000)
    if (this.info.role === 'controller') {
      this.peer.addTransceiver('video', { direction: 'recvonly' })
      this.bindChannel(this.peer.createDataChannel('control', { ordered: true }))
    } else {
      this.offInputBlocked = this.api.onInputBlocked((id) => {
        if (id !== this.info.sessionId || !this.inputCapability) return
        this.inputCapability = { ...this.inputCapability, available: false, detail: '被控端的系统拒绝了键鼠输入。' }
        this.send({ type: 'capability', input: this.inputCapability })
      })
    }

    this.offSignal = this.api.onSignal((event) => {
      if (event.sessionId !== this.info.sessionId) return
      this.signalWork = this.signalWork.then(() => this.receiveSignal(event.signal)).catch(() => {
        this.fail('connection-failed')
      })
    })
    const attached = await this.api.attach(this.info.sessionId)
    if (this.ended) return
    if (!attached.ok) {
      this.fail('connection-failed')
      return
    }
    if (this.info.role === 'controller') {
      await this.postDescription(await this.peer.createOffer())
      this.statsTimer = window.setInterval(() => {
        if (this.peer.connectionState !== 'connected') return
        void this.statsReader.read().then((stats) => { if (!this.ended) this.callbacks.stats?.(stats) }, () => {})
      }, 1000)
    }
  }

  sendInput(command: InputCommand): boolean {
    if (this.info.role !== 'controller') return false
    const channel = this.channel
    if (channel?.readyState !== 'open') return false
    // Coordinates are replaceable, while button, key and release events stay ordered.
    if ((command.type === 'move' || command.type === 'wheel') && channel.bufferedAmount > 16_384) return false
    if (channel.bufferedAmount > 262_144) {
      this.fail('connection-failed')
      return false
    }
    return this.send(command)
  }

  requestQuality(quality: Quality): boolean {
    return this.info.role === 'controller' && this.send({ type: 'quality', quality })
  }

  dispose(): void {
    if (this.ended) return
    this.ended = true
    this.offSignal?.()
    this.offInputBlocked?.()
    window.clearInterval(this.statsTimer)
    window.clearTimeout(this.connectTimer)
    window.clearTimeout(this.disconnectTimer)
    this.channel?.close()
    this.peer.close()
    for (const track of this.localStream?.getTracks() ?? []) track.stop()
  }

  fail(reason: EndReason, detail?: CaptureFailure): void {
    if (this.ended) return
    this.dispose()
    this.api.hangUp(this.info.sessionId, reason, detail)
  }

  private installPeerEvents(): void {
    this.peer.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || this.ended) return
      if (this.localDescriptionSent) this.postCandidate(candidate)
      else this.localIce.push(candidate)
    }
    this.peer.ondatachannel = ({ channel }) => {
      if (this.info.role === 'host' && channel.label === 'control' && !this.channel) this.bindChannel(channel)
      else channel.close()
    }
    this.peer.ontrack = ({ track, streams }) => {
      if (this.info.role !== 'controller' || track.kind !== 'video') return
      this.receivedTrack = true
      this.callbacks.stream?.(streams[0] ?? new MediaStream([track]))
      this.markConnected()
    }
    this.peer.onconnectionstatechange = () => {
      if (this.ended) return
      const state = this.peer.connectionState
      if (state === 'connected') {
        window.clearTimeout(this.disconnectTimer)
        this.disconnectTimer = undefined
        this.markConnected()
      }
      if (state === 'disconnected') {
        if (this.info.role === 'host') this.api.input(this.info.sessionId, { type: 'release' })
        this.callbacks.phase?.('reconnecting')
        this.disconnectTimer ??= window.setTimeout(() => this.fail('connection-failed'), 9_000)
      }
      if (state === 'failed' || state === 'closed') this.fail('connection-failed')
    }
  }

  private bindChannel(channel: RTCDataChannel): void {
    this.channel = channel
    channel.onopen = () => {
      if (this.ended) return
      this.markConnected()
      if (this.info.role === 'host') {
        void this.api.capability(this.info.sessionId).then((input) => {
          this.inputCapability = input
          this.send({ type: 'capability', input })
        }, () => this.fail('connection-failed'))
      }
    }
    channel.onclose = () => this.fail('connection-failed')
    channel.onerror = () => this.fail('connection-failed')
    channel.onmessage = ({ data }) => {
      if (this.ended || typeof data !== 'string' || data.length > 4096) return
      const message = readJson(data)
      if (this.info.role === 'host') {
        const command = parseHostCommand(message)
        if (!command) return
        if (command.type === 'quality') {
          this.qualityWork = this.qualityWork.then(() => this.changeQuality(command.quality))
        } else if (this.inputCapability?.available) {
          this.api.input(this.info.sessionId, command)
        }
      } else {
        const update = hostUpdateSchema.safeParse(message)
        if (!update.success) return
        if (update.data.type === 'capability') this.callbacks.capability?.(update.data.input)
        if (update.data.type === 'quality') this.callbacks.quality?.(update.data.quality, update.data.applied)
      }
    }
  }

  private markConnected(): void {
    if (this.peer.connectionState !== 'connected' || this.channel?.readyState !== 'open' ||
        (this.info.role === 'controller' && !this.receivedTrack)) return
    window.clearTimeout(this.connectTimer)
    this.callbacks.phase?.('connected')
    if (!this.announced) {
      this.announced = true
      this.api.connected(this.info.sessionId)
    }
  }

  private send(message: InputCommand | HostUpdate | { type: 'quality'; quality: Quality }): boolean {
    if (this.ended || this.channel?.readyState !== 'open') return false
    try {
      this.channel.send(JSON.stringify(message))
      return true
    } catch {
      this.fail('connection-failed')
      return false
    }
  }

  private postCandidate(candidate: RTCIceCandidate): void {
    this.api.sendSignal(this.info.sessionId, {
      type: 'ice',
      candidate: {
        candidate: candidate.candidate, sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex, usernameFragment: candidate.usernameFragment
      }
    })
  }

  private async postDescription(description: RTCSessionDescriptionInit): Promise<void> {
    if (this.ended) return
    await this.peer.setLocalDescription(description)
    const local = this.peer.localDescription
    if (this.ended || !local || (local.type !== 'offer' && local.type !== 'answer')) return
    this.api.sendSignal(this.info.sessionId, { type: local.type, sdp: local.sdp })
    this.localDescriptionSent = true
    for (const candidate of this.localIce) this.postCandidate(candidate)
    this.localIce = []
  }

  private async receiveSignal(signal: Signal): Promise<void> {
    if (this.ended) return
    if (signal.type === 'ice') {
      if (this.peer.remoteDescription) await this.peer.addIceCandidate(signal.candidate)
      else if (this.remoteIce.length < 128) this.remoteIce.push(signal.candidate)
      return
    }

    await this.peer.setRemoteDescription(signal)
    for (const candidate of this.remoteIce) await this.peer.addIceCandidate(candidate)
    this.remoteIce = []
    if (this.info.role !== 'host' || signal.type !== 'offer' || this.ended) return

    let track: MediaStreamTrack
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: false, video: { displaySurface: 'monitor', frameRate: { ideal: 60 } }
      })
      if (this.ended) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      this.localStream = stream
      track = stream.getVideoTracks()[0]
      if (!track || track.readyState !== 'live') {
        this.fail('capture-failed', 'track-ended')
        return
      }
      track.contentHint = 'detail'
      track.addEventListener('ended', () => this.fail('capture-failed', 'track-ended'), { once: true })
      this.captureQuality = new CaptureQuality(track)
    } catch (error) {
      console.warn('Desktop capture failed', error instanceof Error ? error.message : '')
      const name = error instanceof Error ? error.name : ''
      const detail: CaptureFailure = name === 'NotAllowedError' ? 'permission'
        : name === 'NotReadableError' ? 'screen-read'
          : name === 'InvalidStateError' ? 'inactive-desktop' : 'capture-start'
      this.fail('capture-failed', detail)
      return
    }
    await this.captureQuality.constrain(this.quality).catch(() => {
      console.warn('Capture backend declined the requested track constraints')
    })
    if (this.ended || !this.localStream) return
    this.sender = this.peer.addTrack(track, this.localStream)
    await this.postDescription(await this.peer.createAnswer())
    if (!this.ended) {
      await this.captureQuality.tune(this.sender, this.quality).catch(() => {
        console.warn('Video sender could not apply the startup quality preset')
      })
    }
  }

  private async changeQuality(quality: Quality): Promise<void> {
    if (this.ended || !this.captureQuality || !this.sender) return
    try {
      await this.captureQuality.constrain(quality)
      if (this.ended) return
      await this.captureQuality.tune(this.sender, quality)
      this.quality = quality
      this.send({ type: 'quality', quality, applied: true })
    } catch {
      if (this.ended) return
      try {
        await this.captureQuality.constrain(this.quality)
        await this.captureQuality.tune(this.sender, this.quality)
      } catch {
        // Preserve the session if a backend rejects both constraint sets.
      }
      this.send({ type: 'quality', quality: this.quality, applied: false })
    }
  }
}
