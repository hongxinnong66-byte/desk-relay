import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import {
  readJson, serverMessageSchema, type ClientMessage, type ServerMessage
} from '../../../shared/signaling'

type Registration = Omit<Extract<ClientMessage, { type: 'register' }>, 'type' | 'requestId'>
type Callbacks = {
  registration: () => Registration
  state: (ready: boolean) => void
  message: (message: ServerMessage) => void
  lost: () => void
}

export class SignalingClient {
  private socket?: WebSocket
  private url?: string
  private retry?: ReturnType<typeof setTimeout>
  private watchdog?: ReturnType<typeof setTimeout>
  private registrationTimer?: ReturnType<typeof setTimeout>
  private registrationId?: string
  private failures = 0

  constructor(private readonly callbacks: Callbacks) {}

  start(url: string): void {
    this.stop()
    this.url = url
    this.failures = 0
    this.open(url)
  }

  stop(): void {
    this.url = undefined
    clearTimeout(this.retry)
    clearTimeout(this.watchdog)
    clearTimeout(this.registrationTimer)
    this.registrationId = undefined
    const socket = this.socket
    this.socket = undefined
    socket?.terminate()
    this.callbacks.state(false)
  }

  register(): void {
    const socket = this.socket
    if (socket?.readyState !== WebSocket.OPEN) return
    this.callbacks.state(false)
    const requestId = randomUUID()
    this.registrationId = requestId
    this.send({ type: 'register', requestId, ...this.callbacks.registration() })
    clearTimeout(this.registrationTimer)
    this.registrationTimer = setTimeout(() => socket.terminate(), 10_000)
  }

  send(message: ClientMessage): boolean {
    const socket = this.socket
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(message), (error) => {
      if (error) socket.terminate()
    })
    return true
  }

  private open(url: string): void {
    const socket = new WebSocket(url, { handshakeTimeout: 8_000, maxPayload: 128 * 1024 })
    this.socket = socket
    const watch = () => {
      if (this.socket !== socket) return
      clearTimeout(this.watchdog)
      this.watchdog = setTimeout(() => socket.terminate(), 38_000)
    }

    socket.on('open', () => {
      if (this.socket !== socket) return
      watch()
      this.register()
    })
    socket.on('ping', watch)
    socket.on('message', (body, binary) => {
      if (binary || this.socket !== socket) return
      const result = serverMessageSchema.safeParse(readJson(body.toString()))
      if (!result.success) return
      const message = result.data
      if (message.type === 'registered' || message.type === 'registration-error') {
        if (message.requestId !== this.registrationId) return
        clearTimeout(this.registrationTimer)
        if (message.type === 'registered') {
          this.failures = 0
          this.callbacks.state(true)
        } else if (message.code === 'server-error') {
          socket.terminate()
        }
      }
      this.callbacks.message(message)
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      if (this.socket !== socket) return
      this.socket = undefined
      clearTimeout(this.watchdog)
      clearTimeout(this.registrationTimer)
      this.callbacks.state(false)
      this.callbacks.lost()
      if (this.url !== url) return
      const delay = Math.min(8_000, 500 * 2 ** this.failures) + Math.random() * 250
      this.failures += 1
      this.retry = setTimeout(() => this.open(url), delay)
    })
  }
}
