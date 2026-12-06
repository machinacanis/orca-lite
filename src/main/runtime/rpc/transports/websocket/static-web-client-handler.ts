import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import { basename, extname, isAbsolute, posix, relative, resolve } from 'node:path'
import type { WebSocketSourceGuard } from './source-admission/ws-network-source-guard'
import { readBundledWebClientFiles } from '../../../../../shared/web-client/bundled-web-client-manifest'
import { ORCA_LAYOUT_OWNER_IS_MAIN } from '../../../../../shared/workspace-layout/layout-owner-switch'
import { LAYOUT_OWNER_META_NAME } from '../../../../../shared/workspace-layout/layout-owner-startup'
import {
  LITE_WEB_AUTH_BOOTSTRAP_JS,
  LITE_WEB_AUTH_BOOTSTRAP_PATH,
  LITE_WEB_AUTH_STATE_PATH,
  injectLiteWebAuth,
  parseLiteWebAuthState,
  type LiteWebAuthState
} from '../../../../../shared/web-client/lite-web-auth'

const STATIC_WEB_ALLOWED_PATHS = new Set(['/web-index.html'])
const STATIC_WEB_ALLOWED_PREFIXES = ['/assets/', '/cmaps/', '/standard_fonts/', '/wasm/']
const STATIC_WEB_CONTENT_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2']
])

/** A server without a web client still answers plain HTTP, so callers fail fast instead of hanging. */
export const answerWithoutWebClient: RequestListener = (_request, response) => {
  writeHttpStatus(response, 404)
}

export function createStaticWebClientHandler(
  staticRoot: string,
  sourceGuard?: WebSocketSourceGuard
): RequestListener {
  const liteWebAuthFile = process.env.ORCA_LITE_WEB_AUTH_FILE
  const resolvedRoot = resolve(staticRoot)
  let files: ReadonlySet<string> | undefined
  try {
    files = readBundledWebClientFiles(resolvedRoot)
  } catch (error) {
    // Damaged web installs must not disable the runtime server.
    console.warn(`[ws-transport] browser client disabled: ${String(error)}`)
    return answerWithoutWebClient
  }
  if (basename(resolvedRoot) === 'renderer' && !files) {
    return answerWithoutWebClient
  }
  return (request, response) => {
    void handleStaticRequest(resolvedRoot, files, liteWebAuthFile, sourceGuard, request, response)
  }
}

async function handleStaticRequest(
  staticRoot: string,
  files: ReadonlySet<string> | undefined,
  liteWebAuthFile: string | undefined,
  sourceGuard: WebSocketSourceGuard | undefined,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  if (response.destroyed) {
    return
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD')
    writeHttpStatus(response, 405)
    return
  }

  const pathname = parseStaticPathname(request.url)
  if (!pathname) {
    writeHttpStatus(response, 400)
    return
  }
  if (pathname === LITE_WEB_AUTH_STATE_PATH) {
    // The state file carries the device credential; apply the same source policy as the WebSocket.
    if (sourceGuard && !sourceGuard.admit(request.socket.remoteAddress)) {
      writeHttpStatus(response, 404)
      return
    }
    await sendLiteWebAuthState(liteWebAuthFile, request, response)
    return
  }
  if (pathname === LITE_WEB_AUTH_BOOTSTRAP_PATH) {
    sendText(response, request, 'text/javascript; charset=utf-8', LITE_WEB_AUTH_BOOTSTRAP_JS)
    return
  }
  if (!isAllowedStaticWebPath(pathname) || (files && !files.has(pathname.slice(1)))) {
    writeHttpStatus(response, 404)
    return
  }

  const absolutePath = resolve(staticRoot, pathname.slice(1))
  const relativePath = relative(staticRoot, absolutePath)
  if (relativePath === '' || relativePath.startsWith('..') || isAbsolute(relativePath)) {
    writeHttpStatus(response, 404)
    return
  }

  let fileStat
  try {
    fileStat = await stat(absolutePath)
  } catch {
    writeHttpStatus(response, 404)
    return
  }
  if (response.destroyed) {
    return
  }
  if (!fileStat.isFile()) {
    writeHttpStatus(response, 404)
    return
  }

  if (pathname === '/web-index.html') {
    await sendWebIndex(absolutePath, liteWebAuthFile, request, response)
    return
  }

  response.statusCode = 200
  response.setHeader(
    'Content-Type',
    STATIC_WEB_CONTENT_TYPES.get(extname(absolutePath)) ?? 'application/octet-stream'
  )
  response.setHeader('Content-Length', fileStat.size)
  response.setHeader(
    'Cache-Control',
    pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  )
  if (request.method === 'HEAD') {
    response.end()
    return
  }

  const stream = createReadStream(absolutePath)
  const stopReading = (): void => {
    stream.destroy()
  }
  response.once('close', stopReading)
  response.once('error', stopReading)
  stream.once('close', () => {
    response.off('close', stopReading)
    response.off('error', stopReading)
  })
  stream.on('error', () => {
    if (response.destroyed) {
      return
    }
    if (!response.headersSent) {
      response.setHeader('Content-Length', 0)
      response.setHeader('Cache-Control', 'no-store')
      writeHttpStatus(response, 500)
      return
    }
    response.destroy()
  })
  stream.pipe(response)
}

async function sendWebIndex(
  absolutePath: string,
  liteWebAuthFile: string | undefined,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  let html: string
  try {
    html = await readFile(absolutePath, 'utf8')
  } catch {
    writeHttpStatus(response, 500)
    return
  }
  if (liteWebAuthFile && (await readLiteWebAuthState(liteWebAuthFile))) {
    html = injectLiteWebAuth(html) ?? html
  }
  if (ORCA_LAYOUT_OWNER_IS_MAIN) {
    // The browser client draws with its serving host's layout path; it has no other way to learn it before its modules run.
    const meta = `<meta name="${LAYOUT_OWNER_META_NAME}" content="main" />`
    html = html.includes('<head>') ? html.replace('<head>', `<head>${meta}`) : meta + html
  }
  sendText(response, request, 'text/html; charset=utf-8', html)
}

async function sendLiteWebAuthState(
  liteWebAuthFile: string | undefined,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  if (!liteWebAuthFile) {
    writeHttpStatus(response, 404)
    return
  }
  const state = await readLiteWebAuthState(liteWebAuthFile)
  if (!state) {
    writeHttpStatus(response, 404)
    return
  }
  sendText(response, request, 'application/json; charset=utf-8', JSON.stringify(state), true)
}

async function readLiteWebAuthState(liteWebAuthFile: string): Promise<LiteWebAuthState | null> {
  try {
    return parseLiteWebAuthState(JSON.parse(await readFile(liteWebAuthFile, 'utf8')) as unknown)
  } catch {
    return null
  }
}

function sendText(
  response: ServerResponse,
  request: IncomingMessage,
  contentType: string,
  text: string,
  noStore = false
): void {
  if (response.destroyed) {
    return
  }
  const body = Buffer.from(text)
  response.statusCode = 200
  response.setHeader('Content-Type', contentType)
  response.setHeader('Content-Length', body.byteLength)
  response.setHeader('Cache-Control', noStore ? 'no-store' : 'no-cache')
  response.end(request.method === 'HEAD' ? undefined : body)
}

function parseStaticPathname(rawUrl: string | undefined): string | null {
  if (!rawUrl) {
    return '/web-index.html'
  }
  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://127.0.0.1').pathname)
  } catch {
    return null
  }
  if (pathname === '/' || pathname === '/index.html') {
    return '/web-index.html'
  }
  if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').includes('..')) {
    return null
  }
  if (posix.normalize(pathname) !== pathname) {
    return null
  }
  return mapProxyPrefixedStaticPathname(pathname)
}

function mapProxyPrefixedStaticPathname(pathname: string): string {
  if (pathname === '/web-index.html' || pathname.endsWith('/web-index.html')) {
    return '/web-index.html'
  }
  const prefixIndex = STATIC_WEB_ALLOWED_PREFIXES.reduce(
    (deepest, prefix) => Math.max(deepest, pathname.indexOf(prefix)),
    -1
  )
  if (prefixIndex !== -1) {
    // Proxies may forward an external prefix; serve only the bundled assets subtree after it.
    return pathname.slice(prefixIndex)
  }
  return pathname
}

function isAllowedStaticWebPath(pathname: string): boolean {
  return (
    STATIC_WEB_ALLOWED_PATHS.has(pathname) ||
    STATIC_WEB_ALLOWED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  )
}

function writeHttpStatus(response: ServerResponse, statusCode: number): void {
  if (response.destroyed) {
    return
  }
  response.statusCode = statusCode
  response.end()
}
