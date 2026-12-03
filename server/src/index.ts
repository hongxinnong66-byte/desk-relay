import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { WebSocket, WebSocketServer } from 'ws'
import {
  clientMessageSchema, readJson,
  type ClientMessage, type ConnectError, type EndReason, type Quality, type ServerMessage
} from '../../shared/signaling.js'

type Device = {
  code: string
  token: string
  salt: Buffer
  hash: Buffer
  quality: Quality
}

type Peer = {
  socket: WebSocket
  ip: string
  alive: boolean
  closed: boolean
  device?: Device
  session?: Session
}

type Session = {
  id: string
  controller: Peer
  host: Peer
  offer: boolean
  answer: boolean
  timer: ReturnType<typeof setTimeout>
}

const hashPassword = promisify(scrypt)
const devices = new Map<string, Peer>()
const peers = new Set<Peer>()
const attempts = new Map<string, { count: number; expires: number }>()
const windowMs = 60_000

const server = createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/healthz') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('ok\n')
    return
  }
  response.writeHead(404).end()
})
const wss = new WebSocketServer({ server, maxPayload: 128 * 1024, perMessageDeflate: false })

function send(peer: Peer, message: ServerMessage): void {
  if (!peer.closed && peer.socket.readyState === WebSocket.OPEN) {
    peer.socket.send(JSON.stringify(message))
  }
}

function takeAttempt(key: string, limit: number): boolean {
  const now = Date.now()
  let bucket = attempts.get(key)
  if (!bucket || bucket.expires <= now) {
    bucket = { count: 0, expires: now + windowMs }
    attempts.set(key, bucket)
  }
  if (bucket.count >= limit) return false
  bucket.count += 1
  return true
}

function end(session: Session, reason: EndReason): void {
  clearTimeout(session.timer)
  for (const peer of [session.controller, session.host]) {
    if (peer.session !== session) continue
    peer.session = undefined
    send(peer, { type: 'ended', sessionId: session.id, reason })
  }
}

function detach(peer: Peer): void {
  if (peer.closed) return
  peer.closed = true
  peers.delete(peer)
  const code = peer.device?.code
  if (code && devices.get(code) === peer) devices.delete(code)
  if (peer.session) end(peer.session, 'peer-offline')
}

async function register(peer: Peer, message: Extract<ClientMessage, { type: 'register' }>) {
  const conflict = () => send(peer, {
    type: 'registration-error', requestId: message.requestId, code: 'code-in-use'
  })
  if (peer.device && (peer.device.code !== message.code || peer.device.token !== message.token)) {
    conflict()
    return
  }

  const salt = randomBytes(16)
  const hash = await hashPassword(message.password, salt, 32) as Buffer
  if (peer.closed) return
  const previous = devices.get(message.code)
  if (previous && previous !== peer) {
    if (previous.device?.token !== message.token) {
      conflict()
      return
    }
    detach(previous)
    previous.socket.close(4001, 'Replaced by the same device')
  }
  peer.device = { code: message.code, token: message.token, salt, hash, quality: message.quality }
  devices.set(message.code, peer)
  send(peer, { type: 'registered', requestId: message.requestId })
}

async function connect(peer: Peer, message: Extract<ClientMessage, { type: 'connect' }>) {
  const reject = (code: ConnectError) => send(peer, {
    type: 'connect-error', requestId: message.requestId, code
  })
  if (!peer.device) return reject('not-registered')
  if (peer.device.code === message.target) return reject('self')
  if (peer.session) return reject('busy')
  if (!takeAttempt(`ip:${peer.ip}`, 40)) return reject('rate-limited')

  const host = devices.get(message.target)
  const target = host?.device
  if (!host || !target || host.closed || host.socket.readyState !== WebSocket.OPEN) {
    return reject('offline')
  }
  if (!takeAttempt(`device:${message.target}`, 12)) return reject('rate-limited')
  const hash = await hashPassword(message.password, target.salt, target.hash.length) as Buffer
  if (peer.closed || peer.socket.readyState !== WebSocket.OPEN) return
  if (host.closed || devices.get(message.target) !== host || host.socket.readyState !== WebSocket.OPEN) {
    return reject('offline')
  }
  if (host.device !== target || !timingSafeEqual(hash, target.hash)) return reject('bad-password')
  if (peer.session || host.session) return reject('busy')

  const session: Session = {
    id: randomUUID(),
    controller: peer,
    host,
    offer: false,
    answer: false,
    timer: setTimeout(() => end(session, 'timeout'), 45_000)
  }
  peer.session = session
  host.session = session
  const details = { type: 'session' as const, sessionId: session.id, quality: target.quality }
  send(host, { ...details, role: 'host', peerCode: peer.device.code })
  send(peer, { ...details, role: 'controller', peerCode: target.code, requestId: message.requestId })
}

async function handle(peer: Peer, message: ClientMessage): Promise<void> {
  if (peer.closed) return
  if (message.type === 'register') return register(peer, message)
  if (message.type === 'connect') return connect(peer, message)

  const session = peer.session
  if (!session || session.id !== message.sessionId) return
  if (message.type === 'end') {
    end(session, message.reason)
    return
  }

  const isController = session.controller === peer
  if (message.signal.type === 'offer') {
    if (!isController || session.offer) return
    session.offer = true
  }
  if (message.signal.type === 'answer') {
    if (isController || !session.offer || session.answer) return
    session.answer = true
    clearTimeout(session.timer)
  }
  send(isController ? session.host : session.controller, message)
}

wss.on('connection', (socket, request) => {
  const peer: Peer = { socket, ip: request.socket.remoteAddress ?? 'unknown', alive: true, closed: false }
  peers.add(peer)
  let queue = Promise.resolve()
  let pending = 0
  socket.on('pong', () => { peer.alive = true })
  socket.on('message', (body, binary) => {
    if (peer.closed || binary) return
    const parsed = clientMessageSchema.safeParse(readJson(body.toString()))
    if (!parsed.success) return
    if (pending >= 128) {
      detach(peer)
      socket.close(1008, 'Too many pending messages')
      return
    }
    const message = parsed.data
    pending += 1
    queue = queue.then(() => handle(peer, message)).catch(() => {
      if (message.type === 'register') {
        send(peer, { type: 'registration-error', requestId: message.requestId, code: 'server-error' })
      }
      if (message.type === 'connect') {
        send(peer, { type: 'connect-error', requestId: message.requestId, code: 'server-error' })
      }
    }).finally(() => { pending -= 1 })
  })
  socket.on('error', () => { detach(peer); socket.terminate() })
  socket.on('close', () => detach(peer))
})

const heartbeat = setInterval(() => {
  for (const peer of peers) {
    if (!peer.alive) {
      detach(peer)
      peer.socket.terminate()
    } else if (peer.socket.readyState === WebSocket.OPEN) {
      peer.alive = false
      peer.socket.ping()
    }
  }
  for (const [key, bucket] of attempts) {
    if (bucket.expires <= Date.now()) attempts.delete(key)
  }
}, 15_000)
heartbeat.unref()

const port = Number(process.env.PORT ?? 8080)
const host = process.env.HOST ?? '0.0.0.0'
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1–65535')
server.listen(port, host, () => console.log(`Signaling listening on ${host}:${port}`))
server.on('error', (error) => { console.error(error.message); process.exitCode = 1 })

function shutdown() {
  clearInterval(heartbeat)
  for (const peer of peers) peer.socket.terminate()
  wss.close()
  server.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
