import { z } from 'zod'

export const codeSchema = z.string().regex(/^\d{9}$/)
export const passwordSchema = z.string().regex(/^\d{6}$/)
export const qualitySchema = z.enum(['smooth', 'hd', 'native'])
export type Quality = z.infer<typeof qualitySchema>

export const qualities = {
  smooth: { label: '流畅', width: 1280, height: 720, fps: 30, bitrate: 1_500_000 },
  hd: { label: '高清', width: 1920, height: 1080, fps: 30, bitrate: 4_000_000 },
  native: { label: '超清原画', width: null, height: null, fps: 60, bitrate: 8_000_000 }
} satisfies Record<Quality, {
  label: string
  width: number | null
  height: number | null
  fps: number
  bitrate: number
}>

export const qualitySummary: Record<Quality, string> = {
  smooth: '720p · 30 FPS · 1.5 Mbps',
  hd: '1080p · 30 FPS · 4 Mbps',
  native: '原生分辨率 · 60 FPS · 8 Mbps'
}

export const endReasonSchema = z.enum([
  'user', 'peer-offline', 'signaling-lost', 'connection-failed',
  'capture-failed', 'display-removed', 'timeout'
])
export type EndReason = z.infer<typeof endReasonSchema>

const requestId = z.uuid()
const sessionId = z.uuid()
const offer = z.object({ type: z.literal('offer'), sdp: z.string().min(1).max(96_000) })
const answer = offer.extend({ type: z.literal('answer') })
const candidate = z.object({
  candidate: z.string().min(1).max(4096),
  sdpMid: z.string().max(64).nullish(),
  sdpMLineIndex: z.number().int().min(0).max(64).nullish(),
  usernameFragment: z.string().max(256).nullish()
}).refine((value) => value.sdpMid != null || value.sdpMLineIndex != null)

export const signalSchema = z.discriminatedUnion('type', [
  offer, answer, z.object({ type: z.literal('ice'), candidate })
])
export type Signal = z.infer<typeof signalSchema>

const signalMessage = z.object({ type: z.literal('signal'), sessionId, signal: signalSchema })
const sessionMessage = z.object({
  type: z.literal('session'),
  sessionId,
  peerCode: codeSchema,
  quality: qualitySchema
})

export const connectErrorSchema = z.enum([
  'offline', 'bad-password', 'busy', 'rate-limited', 'self', 'not-registered', 'server-error'
])
export type ConnectError = z.infer<typeof connectErrorSchema>

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('register'),
    requestId,
    code: codeSchema,
    token: z.string().regex(/^[a-f0-9]{64}$/),
    password: passwordSchema,
    quality: qualitySchema
  }),
  z.object({ type: z.literal('connect'), requestId, target: codeSchema, password: passwordSchema }),
  signalMessage,
  z.object({ type: z.literal('end'), sessionId, reason: endReasonSchema })
])
export type ClientMessage = z.infer<typeof clientMessageSchema>

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('registered'), requestId }),
  z.object({
    type: z.literal('registration-error'),
    requestId,
    code: z.enum(['code-in-use', 'server-error'])
  }),
  z.object({ type: z.literal('connect-error'), requestId, code: connectErrorSchema }),
  sessionMessage.extend({ role: z.enum(['controller', 'host']), requestId: requestId.optional() }),
  signalMessage,
  z.object({ type: z.literal('ended'), sessionId, reason: endReasonSchema })
])
export type ServerMessage = z.infer<typeof serverMessageSchema>
export type SessionMessage = Extract<ServerMessage, { type: 'session' }>

export function readJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function formatCode(code: string): string {
  return code.replace(/\D/g, '').slice(0, 9).match(/.{1,3}/g)?.join(' ') ?? ''
}
