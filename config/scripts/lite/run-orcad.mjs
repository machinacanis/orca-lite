#!/usr/bin/env node
// Starts the headless orcad server with the built browser client.
// lite:build ships the browser client and its mobile-web bundle; the desktop shell stays upstream parity.

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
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

const authIndex = args.indexOf('--web-auth-file')
const webAuthFile =
  authIndex !== -1 && args[authIndex + 1]
    ? args[authIndex + 1]
    : (process.env.ORCA_LITE_WEB_AUTH_FILE ??
      join(process.env.ORCA_USER_DATA ?? join(homedir(), '.orca'), 'web-auth.json'))
const env = { ...process.env, ORCA_LITE_WEB_AUTH_FILE: webAuthFile }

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

const child = spawn(program, programArgs, { stdio: 'inherit', env })
const forward = (signal) => {
  if (!child.killed) {
    child.kill(signal)
  }
}
process.on('SIGINT', () => forward('SIGINT'))
process.on('SIGTERM', () => forward('SIGTERM'))
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
  } else {
    process.exit(code ?? 1)
  }
})
