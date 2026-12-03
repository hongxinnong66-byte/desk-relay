import { z } from 'zod'
import { qualitySchema } from './signaling.js'

const ratio = z.number().min(0).max(1)
const position = { x: ratio, y: ratio }
export const shortcutSchema = z.enum(['win', 'alt-tab', 'task-manager', 'show-desktop'])
export type Shortcut = z.infer<typeof shortcutSchema>
export const platformSchema = z.enum(['win32', 'darwin', 'linux', 'other'])

export const inputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mode'), enabled: z.boolean() }),
  z.object({ type: z.literal('move'), ...position }),
  z.object({
    type: z.literal('button'), ...position,
    button: z.union([z.literal(0), z.literal(1), z.literal(2)]), down: z.boolean()
  }),
  z.object({
    type: z.literal('wheel'), ...position,
    dx: z.number().min(-2400).max(2400), dy: z.number().min(-2400).max(2400)
  }),
  z.object({ type: z.literal('key'), code: z.string().regex(/^[a-zA-Z0-9]{1,32}$/), down: z.boolean() }),
  z.object({ type: z.literal('shortcut'), name: shortcutSchema }),
  z.object({ type: z.literal('release') })
])
export type InputCommand = z.infer<typeof inputSchema>
export type MouseButton = Extract<InputCommand, { type: 'button' }>['button']
export type Position = { x: number; y: number }

const qualityRequest = z.object({ type: z.literal('quality'), quality: qualitySchema })
export function parseHostCommand(message: unknown) {
  const quality = qualityRequest.safeParse(message)
  if (quality.success) return quality.data
  const input = inputSchema.safeParse(message)
  return input.success ? input.data : null
}

export const capabilitySchema = z.object({
  available: z.boolean(),
  platform: platformSchema,
  detail: z.string().max(200).optional()
})
export type InputCapability = z.infer<typeof capabilitySchema>

export const hostUpdateSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('capability'), input: capabilitySchema }),
  z.object({ type: z.literal('quality'), quality: qualitySchema, applied: z.boolean() })
])
export type HostUpdate = z.infer<typeof hostUpdateSchema>
