/**
 * Public API key for the website snippet. It is public by nature (it ships in the page), so it only
 * filters out random bots and lets the owner rotate it. Derived, never stored:
 *   key = "lf_pk_" + base64url(HMAC(PUBLIC_API_KEY_SALT, "v<version>"))[0..24]
 * Rotating = incrementing settings.public_api_key_version (Settings > Website snippet).
 */
import { b64urlEncode, hmacSha256, timingSafeEqual } from './crypto';

export async function publicApiKey(salt: string, version: number): Promise<string> {
  return 'lf_pk_' + b64urlEncode(await hmacSha256(salt, `v${version}`)).slice(0, 24);
}

export async function checkPublicApiKey(salt: string, version: number, provided: string | undefined | null): Promise<boolean> {
  if (!provided) return false;
  return timingSafeEqual(await publicApiKey(salt, version), provided);
}
