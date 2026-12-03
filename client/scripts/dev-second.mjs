import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/electron-vite.js', import.meta.resolve('electron-vite')))
const profile = fileURLToPath(new URL('../../.dev-second-profile', import.meta.url))
const child = spawn(process.execPath, [
  cli, 'dev', '--',
  `--user-data-dir=${profile}`, '--start-view-only'
], { stdio: 'inherit', env: { ...process.env, DESK_RELAY_DEV_PORT: '5174' } })

child.once('error', (error) => { console.error(error.message); process.exitCode = 1 })
child.once('exit', (code) => { process.exitCode = code ?? 0 })
