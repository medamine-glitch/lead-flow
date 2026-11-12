import { newId } from '../../shared/ids';
import type { PublicUser, UserRow } from '../../shared/types';
import type { AppCtx } from '../context';
import { DEFAULT_PBKDF2_ITERATIONS, hashPassword } from '../lib/crypto';
import { HttpError, notFound } from '../lib/http';
import { Batch } from '../store/Store';

export function toPublicUser(u: UserRow): PublicUser {
  return { id: u.id, email: u.email, name: u.name, role: (u.role as PublicUser['role']) || 'agent', locale: u.locale || 'en' };
}

export function iterations(ctx: AppCtx): number {
  return Number(ctx.env.PBKDF2_ITERATIONS) || DEFAULT_PBKDF2_ITERATIONS;
}

export async function listUsers(ctx: AppCtx): Promise<PublicUser[]> {
  const rows = await ctx.store.list('users');
  return rows.filter((u) => u.active).map(toPublicUser);
}

export async function listAllUsers(ctx: AppCtx) {
  const rows = await ctx.store.list('users');
  return rows.map((u) => ({ ...toPublicUser(u), active: u.active, phone: u.phone, created_at: u.created_at }));
}

export async function createUser(
  ctx: AppCtx,
  input: { email: string; name: string; role: 'admin' | 'agent'; password: string; phone?: string },
): Promise<PublicUser> {
  const existing = await ctx.store.find('users', (u) => u.email.toLowerCase() === input.email.toLowerCase());
  if (existing) throw new HttpError(409, 'email already used');
  const now = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const row = b.append('users', {
    id: newId('u_'),
    email: input.email.toLowerCase(),
    name: input.name,
    role: input.role,
    password_hash: await hashPassword(input.password, iterations(ctx)),
    active: true,
    session_version: 1,
    phone: input.phone ?? '',
    locale: 'en',
    created_at: now,
    updated_at: now,
  });
  await b.commit();
  return toPublicUser(row);
}

export async function updateUser(
  ctx: AppCtx,
  id: string,
  patch: Partial<{ name: string; role: 'admin' | 'agent'; active: boolean; password: string; phone: string; locale: string }>,
): Promise<PublicUser> {
  const u = await ctx.store.get('users', id);
  if (!u) throw notFound('user not found');
  const p: Partial<UserRow> = { updated_at: ctx.now().toISOString() };
  if (patch.name !== undefined) p.name = patch.name;
  if (patch.role !== undefined) p.role = patch.role;
  if (patch.phone !== undefined) p.phone = patch.phone;
  if (patch.locale !== undefined) p.locale = patch.locale;
  if (patch.active !== undefined) {
    p.active = patch.active;
    if (!patch.active) p.session_version = u.session_version + 1; // revoke sessions
  }
  if (patch.password) {
    p.password_hash = await hashPassword(patch.password, iterations(ctx));
    p.session_version = (p.session_version ?? u.session_version) + 1;
  }
  if ((patch.role === 'agent' || patch.active === false) && u.role === 'admin') {
    const admins = (await ctx.store.list('users')).filter((x) => x.role === 'admin' && x.active && x.id !== id);
    if (admins.length === 0) throw new HttpError(409, 'cannot remove the last admin');
  }
  const b = new Batch(ctx.store);
  b.update('users', id, p);
  await b.commit();
  return toPublicUser({ ...u, ...p });
}
