/**
 * Google service-account OAuth (JWT bearer grant) using WebCrypto RS256: no Node-only libs.
 * The access token is cached in isolate memory AND in KV (~55 min) so the RSA signature (the most
 * CPU-expensive operation we do) runs at most about once an hour for the whole app.
 */
import { b64Decode, b64urlEncode } from '../lib/crypto';

/** Sheets read/write + Drive read-only (version history of the orders sheet: who edited it). */
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const KV_KEY = 'google:token:v2'; // v2: token with the Drive scope
const TTL_SECONDS = 55 * 60;

export interface GoogleCreds {
  email: string;
  privateKey: string;
}

let mem: { token: string; exp: number } | null = null;
let keyCache: { pem: string; key: Promise<CryptoKey> } | null = null;

export function resetTokenCache(): void {
  mem = null;
}

function importKey(pem: string): Promise<CryptoKey> {
  if (keyCache?.pem === pem) return keyCache.key;
  const clean = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const der = b64Decode(clean);
  const key = crypto.subtle.importKey('pkcs8', der as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  keyCache = { pem, key };
  return key;
}

export async function signJwt(creds: GoogleCreds, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const enc = new TextEncoder();
  const header = b64urlEncode(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = b64urlEncode(enc.encode(JSON.stringify({ iss: creds.email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })));
  const input = `${header}.${claims}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await importKey(creds.privateKey), enc.encode(input));
  return `${input}.${b64urlEncode(sig)}`;
}

export async function getAccessToken(creds: GoogleCreds, kv: KVNamespace, fetchFn: typeof fetch = fetch): Promise<string> {
  const nowMs = Date.now();
  if (mem && mem.exp > nowMs + 60_000) return mem.token;
  const cached = await kv.get(KV_KEY, 'json').catch(() => null) as { token: string; exp: number } | null;
  if (cached && cached.exp > nowMs + 60_000) {
    mem = cached;
    return cached.token;
  }
  const assertion = await signJwt(creds);
  // Google's token endpoint fails now and then (5xx / network): retry a few times before giving up
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    }).catch(() => undefined);
    if (res?.ok || (res && res.status < 500 && res.status !== 429)) break;
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
  }
  if (!res?.ok) throw new Error(`google token error ${res?.status ?? 'network'}`);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  const exp = nowMs + Math.min(data.expires_in, TTL_SECONDS) * 1000;
  mem = { token: data.access_token, exp };
  await kv.put(KV_KEY, JSON.stringify(mem), { expirationTtl: TTL_SECONDS }).catch(() => {});
  return data.access_token;
}
