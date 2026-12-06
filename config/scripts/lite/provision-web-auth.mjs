#!/usr/bin/env node
// One-time provisioning for orca-lite shared web auth.
// The browser generates the device key, registers it through the normal Orca pairing flow,
// then this script exports that one active identity to the server. Every later browser reuses it.

import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { chromium } from 'playwright-core'

const USAGE = `Usage: pnpm lite:provision -- --pairing-url <url> [options]

Options:
  --pairing-url <url>  orca://pair?code=... or a web-client URL carrying #pairing=...
  --web-url <url>      Web client URL to open (default http://127.0.0.1:6768/web-index.html)
  --endpoint <ws-url>  Rewrite the offer endpoint (default derived from --web-url)
  --out <file>         State file (default ~/.orca/web-auth.json)
  --chrome <path>      Chrome executable (default CHROME_PATH or system Chrome)
  --help               Show this text.
`

function argValue(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? null : process.argv[index + 1]
}

function pairingCodeFrom(input) {
  const trimmed = input.trim()
  if (trimmed.startsWith('orca://pair')) {
    return new URL(trimmed).searchParams.get('code')
  }
  try {
    const url = new URL(trimmed)
    const hash = new URLSearchParams(url.hash.slice(1))
    const pairing = hash.get('pairing')
    if (pairing) {
      return pairingCodeFrom(pairing)
    }
  } catch {
    return trimmed
  }
  return trimmed
}

function findChrome(explicit) {
  if (explicit) {
    return explicit
  }
  if (process.env.CHROME_PATH) {
    return process.env.CHROME_PATH
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find(
    (path) => existsSync(path)
  )
}

const help = process.argv.includes('--help') || process.argv.includes('-h')
if (help) {
  console.log(USAGE)
  process.exit(0)
}
const pairingInput = argValue('--pairing-url')
if (!pairingInput) {
  console.error(USAGE)
  process.exit(2)
}
const webUrl = new URL(argValue('--web-url') ?? 'http://127.0.0.1:6768/web-index.html')
const endpointArg = argValue('--endpoint')
const outPath = resolve(
  argValue('--out') ?? join(process.env.ORCA_USER_DATA ?? join(homedir(), '.orca'), 'web-auth.json')
)
const chromePath = findChrome(argValue('--chrome'))
if (!chromePath) {
  console.error('[orca-lite] Chrome not found; pass --chrome or set CHROME_PATH.')
  process.exit(1)
}
const code = pairingCodeFrom(pairingInput)
if (!code) {
  console.error('[orca-lite] no pairing code in --pairing-url.')
  process.exit(1)
}
const offer = JSON.parse(Buffer.from(code, 'base64url').toString('utf8'))
offer.endpoint = endpointArg ?? `${webUrl.protocol === 'https:' ? 'wss:' : 'ws:'}//${webUrl.host}`
const rewrittenCode = Buffer.from(JSON.stringify(offer), 'utf8').toString('base64url')
const pairingUrl = `orca://pair?code=${rewrittenCode}`
const provisionUrl = new URL(webUrl)
provisionUrl.hash = new URLSearchParams({ pairing: pairingUrl }).toString()

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'
  ]
})
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  await context.addInitScript(() => {
    const subtle = globalThis.crypto?.subtle
    if (!subtle?.generateKey) {
      return
    }
    const original = subtle.generateKey.bind(subtle)
    subtle.generateKey = (algorithm, extractable, usages) =>
      algorithm?.name === 'Ed25519'
        ? original(algorithm, true, usages)
        : original(algorithm, extractable, usages)
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => console.warn('[orca-lite] page error:', error.message))
  await page.goto(provisionUrl.href, { waitUntil: 'domcontentloaded' })

  let exported = null
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await page.waitForTimeout(500)
    exported = await page.evaluate(async () => {
      const raw = localStorage.getItem('orca.web.runtimeEnvironment.v1')
      if (!raw) {
        return null
      }
      const environment = JSON.parse(raw)
      const endpoint = environment.endpoints?.[0]
      if (!environment.id || !endpoint?.publicKeyB64) {
        return null
      }
      const tokenOnly = { v: 1, environment }
      if (!globalThis.crypto?.subtle) {
        // Plain-http origins never hold a device key; endpoints[0].deviceToken is the credential.
        return tokenOnly
      }
      const dbResult = Promise.withResolvers()
      const request = indexedDB.open('orca-web-device-keys', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('keys', { keyPath: 'id' })
      request.onsuccess = () => dbResult.resolve(request.result)
      request.onerror = () => dbResult.reject(request.error)
      const db = await dbResult.promise
      const id = `${endpoint.publicKeyB64}|${environment.id}`
      const recordResult = Promise.withResolvers()
      const tx = db.transaction('keys', 'readonly')
      const recordRequest = tx.objectStore('keys').get(id)
      recordRequest.onsuccess = () => recordResult.resolve(recordRequest.result)
      recordRequest.onerror = () => recordResult.reject(recordRequest.error)
      const record = await recordResult.promise
      if (record?.state !== 'active' || !record.deviceId) {
        return window.isSecureContext ? null : tokenOnly
      }
      if (!record.privateKey.extractable) {
        throw new Error('private key is not extractable')
      }
      const pkcs8 = await crypto.subtle.exportKey('pkcs8', record.privateKey)
      const bytes = new Uint8Array(pkcs8)
      let base64 = ''
      for (const byte of bytes) {
        base64 += String.fromCharCode(byte)
      }
      return {
        ...tokenOnly,
        publicKeyB64: record.publicKeyB64,
        deviceId: record.deviceId,
        pkcs8B64: btoa(base64)
      }
    })
    if (exported) {
      break
    }
  }
  if (!exported) {
    throw new Error('pairing did not activate a web device before the deadline')
  }
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, `${JSON.stringify(exported, null, 2)}\n`, { mode: 0o600 })
  chmodSync(outPath, 0o600)
  const device = exported.deviceId ? `device ${exported.deviceId}, ` : 'token-only, '
  console.log(
    `[orca-lite] shared web auth written to ${outPath} (${device}env ${exported.environment.id})`
  )
  // Secure-origin pairing swaps the token for a key sentinel; plain-http origins cannot authenticate with it.
  if (exported.environment.endpoints[0].deviceToken?.startsWith('migrated:')) {
    console.warn(
      '[orca-lite] key-only state: plain-http origins (LAN/tailnet IP) cannot authenticate; provision over the origin those browsers use'
    )
  }
} finally {
  await browser.close()
}
