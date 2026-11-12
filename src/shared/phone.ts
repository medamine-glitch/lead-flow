/**
 * Phone normalisation to E.164. Default country: Morocco (+212).
 * Handles: 06xxxxxxxx, 07xxxxxxxx, 05xxxxxxxx, +212..., 00212..., 212... (WhatsApp format),
 * "+212 06..." (trunk zero kept by mistake), spaces / dots / dashes / parentheses.
 */
export function normalizePhone(raw: string | null | undefined, defaultCountryCode = '212'): string | null {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s) return null;
  // Convert Arabic-Indic and Eastern Arabic digits to ASCII
  s = s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  const hasPlus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (!digits) return null;

  if (hasPlus) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0')) {
    // national format with trunk prefix
    digits = defaultCountryCode + digits.slice(1);
  } else if (digits.startsWith(defaultCountryCode) && digits.length > defaultCountryCode.length + 7) {
    // "212612345678" as sent by WhatsApp
  } else if (defaultCountryCode === '212' && /^[5-7]\d{8}$/.test(digits)) {
    digits = '212' + digits;
  }

  // "+212 0612345678": drop the trunk zero after the country code
  if (digits.startsWith(defaultCountryCode + '0')) {
    digits = defaultCountryCode + digits.slice(defaultCountryCode.length + 1);
  }

  if (digits.length < 8 || digits.length > 15) return null;
  if (digits.startsWith('212') && !/^212[5-8]\d{8}$/.test(digits)) return null;
  return '+' + digits;
}

/** Digits only, no plus (format used by wa.me and the WhatsApp Cloud API). */
export function waId(e164: string): string {
  return e164.replace(/\D/g, '');
}

export function formatPhone(e164: string): string {
  if (!e164) return '';
  const m = /^\+212(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(e164);
  if (m) return `+212 ${m[1]}${m[2]} ${m[3]} ${m[4]} ${m[5]}`;
  return e164;
}
