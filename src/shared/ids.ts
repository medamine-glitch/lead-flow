// Unambiguous alphabet (no 0/O, 1/I/L) so codes can be read over the phone.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function randomCode(len = 5): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

/** Time-sortable id: base36 timestamp + random suffix. */
export function newId(prefix = ''): string {
  return prefix + Date.now().toString(36) + randomCode(4).toLowerCase();
}

/** Extract "[#CODE]" (or "#CODE") from a WhatsApp message body. */
export function extractClickCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /\[#\s*([A-Z2-9]{4,8})\s*\]/i.exec(text) ?? /(?:^|\s)#([A-Z2-9]{4,8})(?:\s|$)/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}
