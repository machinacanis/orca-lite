/**
 * Shared browser auth for orca-lite: the server holds one Orca web device identity and
 * injects it before the normal web client boots, so every browser reuses the same device.
 */
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const LITE_WEB_AUTH_STATE_PATH = '/web-auth/state.json'
export const LITE_WEB_AUTH_BOOTSTRAP_PATH = '/web-auth/bootstrap.js'

const endpointSchema = lazyZodSchema(() =>
  z
    .object({
      publicKeyB64: z.string()
    })
    .passthrough()
)

const environmentSchema = lazyZodSchema(() =>
  z
    .object({
      id: z.string(),
      createdAt: z.number().optional(),
      pairingRevision: z.number().optional(),
      endpoints: z.array(endpointSchema).min(1)
    })
    .passthrough()
)

const stateSchema = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    environment: environmentSchema,
    // Absent on plain-http origins, where the client signs in with endpoints[0].deviceToken.
    publicKeyB64: z.string().optional(),
    deviceId: z.string().optional(),
    pkcs8B64: z.string().optional()
  })
)

export type LiteWebAuthEnvironment = z.infer<typeof environmentSchema>
export type LiteWebAuthState = z.infer<typeof stateSchema>

/** Refuse a damaged shared identity before it can replace a browser's existing pairing. */
export function parseLiteWebAuthState(value: unknown): LiteWebAuthState | null {
  const result = stateSchema.safeParse(value)
  return result.success ? result.data : null
}

/** Runs before the Orca web module; on any failure the normal pairing UI still loads. */
export const LITE_WEB_AUTH_BOOTSTRAP_JS = `
try {
  const response = await fetch('${LITE_WEB_AUTH_STATE_PATH}', { cache: 'no-store' });
  if (!response.ok) throw new Error('web-auth-state-unavailable');
  const state = await response.json();
  const environment = state.environment;
  const endpoint = environment?.endpoints?.[0];
  if (!environment?.id || !endpoint?.publicKeyB64) {
    throw new Error('web-auth-state-invalid');
  }
  // The page's own origin is the reachable endpoint: LAN, tailnet and tunnel addresses share one state.
  const pageEndpoint = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  const stored = {
    ...environment,
    endpoints: environment.endpoints.map((entry, index) =>
      index === 0 ? { ...entry, endpoint: pageEndpoint } : entry
    )
  };
  localStorage.setItem('orca.web.runtimeEnvironment.v1', JSON.stringify(stored));
  localStorage.setItem('orca.web.e2eeV2Hosts.v1', JSON.stringify([endpoint.publicKeyB64]));
  // Plain-http origins have no crypto.subtle and sign in with endpoints[0].deviceToken instead.
  if (state.publicKeyB64 && state.deviceId && state.pkcs8B64 && globalThis.crypto?.subtle) {
    try {
      const id = endpoint.publicKeyB64 + '|' + environment.id;
      const pkcs8 = Uint8Array.from(atob(state.pkcs8B64), (char) => char.charCodeAt(0));
      const privateKey = await crypto.subtle.importKey(
        'pkcs8',
        pkcs8,
        { name: 'Ed25519' },
        false,
        ['sign']
      );
      const dbResult = Promise.withResolvers();
      const request = indexedDB.open('orca-web-device-keys', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('keys', { keyPath: 'id' });
      request.onsuccess = () => dbResult.resolve(request.result);
      request.onerror = () => dbResult.reject(request.error);
      const db = await dbResult.promise;
      const txResult = Promise.withResolvers();
      const transaction = db.transaction('keys', 'readwrite');
      transaction.objectStore('keys').put({
        id,
        privateKey,
        publicKeyB64: state.publicKeyB64,
        state: 'active',
        deviceId: state.deviceId,
        pairingRevision: environment.pairingRevision ?? environment.createdAt
      });
      transaction.oncomplete = () => txResult.resolve();
      transaction.onerror = () => txResult.reject(transaction.error);
      transaction.onabort = () => txResult.reject(transaction.error);
      await txResult.promise;
    } catch (error) {
      console.warn('[orca-lite] shared device key not installed', error);
    }
  }
} catch (error) {
  console.warn('[orca-lite] shared web auth unavailable; falling back to pairing', error);
}
`

/**
 * Replace the web client's module entry with a bootstrap import followed by the original entry.
 * Returning null keeps a non-standard web build untouched instead of guessing at its startup.
 */
export function injectLiteWebAuth(html: string): string | null {
  const match = /<script\s+type="module"[^>]*src="([^"]+)"[^>]*><\/script>/i.exec(html)
  if (!match) {
    return null
  }
  const source = match[1]
  // The entry URL is discovered in the served HTML, so its specifier is only known at runtime.
  const replacement = [
    '<script type="module">',
    `await import('${LITE_WEB_AUTH_BOOTSTRAP_PATH}');`,
    `await import(${JSON.stringify(source)});`,
    '</script>'
  ].join('\n')
  return html.replace(match[0], replacement)
}
