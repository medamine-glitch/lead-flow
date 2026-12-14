/**
 * npm run create-admin -- --email you@example.com [--name "Your Name"] [--reset-password]
 *
 * Creates an admin user in the configured Google Sheet if that email does not exist yet, with a random
 * temporary password printed ONCE on this console. With --reset-password, gives an existing user a new
 * temporary password (and signs them out everywhere). Reads config like the other scripts
 * (LF_VARS_FILE, else .dev.vars / .env). Change the password after the first login (Team page).
 */
import { DEFAULT_PBKDF2_ITERATIONS, hashPassword } from '../src/server/lib/crypto';
import { newId } from '../src/shared/ids';
import { Batch } from '../src/server/store/Store';
import { loadVars, sheetsFromVars } from './lib';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function tempPassword(): string {
  // 14 chars from an unambiguous alphabet (no 0/O, 1/l/I)
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

const email = (arg('email') ?? '').trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage: npm run create-admin -- --email you@example.com [--name "Name"] [--reset-password]');
  process.exit(1);
}
const reset = process.argv.includes('--reset-password');
const vars = loadVars();
const iterations = Number(vars.PBKDF2_ITERATIONS) || DEFAULT_PBKDF2_ITERATIONS;
const { store } = sheetsFromVars(vars);

const users = await store.list('users', { fresh: true });
const existing = users.find((u) => u.email.toLowerCase() === email);
const now = new Date().toISOString();
const b = new Batch(store);
const password = tempPassword();

if (existing && !reset) {
  console.log(`Admin account OK: ${email} already exists (password unchanged).`);
  process.exit(0);
}
if (existing) {
  b.update('users', existing.id, {
    password_hash: await hashPassword(password, iterations),
    session_version: existing.session_version + 1,
    active: true,
    updated_at: now,
  });
} else {
  b.append('users', {
    id: newId('u_'),
    email,
    name: arg('name') || 'Admin',
    role: 'admin',
    password_hash: await hashPassword(password, iterations),
    active: true,
    session_version: 1,
    locale: 'en',
    created_at: now,
    updated_at: now,
  });
}
const res = await b.commit();
if (res.queued) {
  console.error('Could not write to the Google Sheet (network or permission problem). Nothing was changed.');
  process.exit(1);
}
console.log('');
console.log(existing ? `Password reset for ${email}` : `Admin account created: ${email}`);
console.log(`TEMPORARY PASSWORD: ${password}`);
console.log('Write it down now: it is not stored anywhere in clear text. Change it after logging in (Team page).');
console.log('');
