import { randomBytes, randomInt } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { codeSchema, qualitySchema } from '../../../shared/signaling'
import type { IceServer, Settings } from '../shared/desktop'

const defaultUrl = 'ws://127.0.0.1:8080'

export function parseServerUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (!['ws:', 'wss:'].includes(url.protocol) || !url.hostname ||
        url.username || url.password || url.hash) return null
    return url.toString()
  } catch {
    return null
  }
}

export const settingsSchema = z.object({
  serverUrl: z.string().max(2048),
  displayId: z.string().regex(/^-?\d+$/).nullable(),
  defaultQuality: qualitySchema
})

const profileSchema = z.object({
  code: codeSchema,
  token: z.string().regex(/^[a-f0-9]{64}$/),
  settings: settingsSchema,
  history: z.array(codeSchema).max(10)
})
type Profile = z.infer<typeof profileSchema>

function randomCode(): string {
  return String(randomInt(100_000_000, 1_000_000_000))
}

export function randomPassword(previous?: string): string {
  const next = String(randomInt(1_000_000)).padStart(6, '0')
  return next === previous ? randomPassword(previous) : next
}

export class ProfileStore {
  data: Profile

  constructor(private readonly path: string) {
    try {
      this.data = profileSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
      this.data.settings.serverUrl = parseServerUrl(this.data.settings.serverUrl) ?? defaultUrl
    } catch {
      this.data = {
        code: randomCode(),
        token: randomBytes(32).toString('hex'),
        settings: { serverUrl: parseServerUrl(process.env.SIGNAL_URL ?? '') ?? defaultUrl, displayId: null, defaultQuality: 'hd' },
        history: []
      }
      this.save(this.data)
    }
  }

  save(data: Profile): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 })
    renameSync(temporary, this.path)
    this.data = data
  }

  setSettings(settings: Settings): void {
    this.save({ ...this.data, settings })
  }

  remember(code: string): void {
    this.save({
      ...this.data,
      history: [code, ...this.data.history.filter((item) => item !== code)].slice(0, 10)
    })
  }

  replaceCode(): void {
    this.save({ ...this.data, code: randomCode() })
  }
}

function urls(value?: string): string[] {
  return value?.split(',').map((url) => url.trim()).filter(Boolean) ?? []
}

export function readIceServers(): IceServer[] {
  const stun = urls(process.env.STUN_URLS ?? 'stun:stun.l.google.com:19302')
    .filter((url) => /^stuns?:/i.test(url))
  const turn = urls(process.env.TURN_URLS).filter((url) => /^turns?:/i.test(url))
  const servers: IceServer[] = stun.length ? [{ urls: stun }] : []
  if (turn.length && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    servers.push({ urls: turn, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL })
  }
  return servers
}
