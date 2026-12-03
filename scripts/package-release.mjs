import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const project = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const { version } = JSON.parse(await readFile(join(project, 'client', 'package.json'), 'utf8'))
const release = join(project, 'release')
const archiveName = `Desk-Relay-Signaling-${version}.zip`
const installerName = `Desk-Relay-Setup-${version}-x64.exe`
const staging = join(release, 'signaling')
const documents = join(project, 'docs', 'INSTALL.md')

await mkdir(staging, { recursive: true })
await build({
  entryPoints: [join(project, 'server', 'src', 'index.ts')],
  outfile: join(staging, 'signaling.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  legalComments: 'inline'
})

const files = ['signaling.cjs', 'INSTALL.md']
await copyFile(documents, join(staging, 'INSTALL.md'))
for (const name of ['ws', 'zod']) {
  const license = `LICENSE-${name}`
  const manifest = require.resolve(`${name}/package.json`)
  await copyFile(join(dirname(manifest), 'LICENSE'), join(staging, license))
  files.push(license)
}

execFileSync('tar.exe', ['-a', '-c', '-f', join(release, archiveName), '-C', staging, ...files])

const checksums = []
for (const file of [installerName, archiveName]) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(join(release, file))) hash.update(chunk)
  checksums.push(`${hash.digest('hex')}  ${file}`)
}
await writeFile(join(release, 'SHA256SUMS.txt'), `${checksums.join('\n')}\n`)
console.log(`Release assets written to ${release}`)
