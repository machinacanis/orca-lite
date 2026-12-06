#!/usr/bin/env node
// Starts the headless orcad server with the built browser client.
// Desktop and mobile client builds are intentionally absent from this fork.

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import process from 'node:process'

const root = resolve(import.meta.dirname, '../../..')
const outDir = join(root, 'out')
const webRoot = join(outDir, 'web')
const serverBinary = join(outDir, 'orcad', process.platform === 'win32' ? 'orcad.exe' : 'orcad')
const serverJavaScript = join(outDir, 'orcad', 'orcad.js')

if (!existsSync(join(webRoot, 'web-index.html'))) {
  console.error(`[orca-lite] web client not found at ${webRoot}; run \`pnpm lite:build\` first.`)
  process.exit(1)
}

const userArgs = process.argv.slice(2)
const hasWebRoot = userArgs.includes('--web-client-root')
const args = hasWebRoot ? userArgs : ['--web-client-root', webRoot, ...userArgs]

let program
let programArgs
if (existsSync(serverBinary)) {
  program = serverBinary
  programArgs = args
} else if (existsSync(serverJavaScript)) {
  program = process.execPath
  programArgs = [serverJavaScript, ...args]
} else {
  console.error(
    `[orca-lite] server not found at ${serverBinary} or ${serverJavaScript}; run \`pnpm lite:build\` first.`
  )
  process.exit(1)
}

const child = spawn(program, programArgs, { stdio: 'inherit', env: process.env })
const forward = (signal) => {
  if (!child.killed) child.kill(signal)
}
process.on('SIGINT', () => forward('SIGINT'))
process.on('SIGTERM', () => forward('SIGTERM'))
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 1)
})
