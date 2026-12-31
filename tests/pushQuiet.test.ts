import { describe, expect, it, vi } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { seedBase, DEMO_USERS } from '../src/server/demo';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { processWebhookPayload } from '../src/server/services/whatsapp';
import { testEnv } from './helpers';

const sent: string[] = [];
vi.mock('../src/server/lib/webpush', () => ({
  sendPush: async (sub: { endpoint: string }) => {
    sent.push(sub.endpoint);
    return 'ok';
  },
}));
const { sendPushes } = await import('../src/server/services/push');

async function setup(iso: string) {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date(iso), DEMO_USERS);
  for (const u of ['u_admin', 'u_sara']) b.append('push_subs', { id: `s_${u}`, user_id: u, endpoint: `https://push.test/${u}`, p256dh: 'x', auth: 'y', active: true, created_at: iso });
  await b.commit();
  const env = { ...testEnv(), VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' };
  const ctx: AppCtx = { env, store, now: () => new Date(iso), waitUntil: () => {} } as AppCtx;
  return { ctx, store };
}

describe('client WhatsApp messages notify the admins', () => {
  it('admins get every message, the assignee too, no double for an admin assignee', async () => {
    const { ctx, store } = await setup('2025-01-15T10:00:00Z');
    const msg = (id: string, text: string) => ({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '212612345678', profile: { name: 'Karim' } }], messages: [{ id, from: '212612345678', timestamp: String(1736935200 + id.length), type: 'text', text: { body: text } }] } }] }] });
    await processWebhookPayload(ctx, msg('w1', 'Bonjour'));
    await processWebhookPayload(ctx, msg('w22', 'Prix ?'));
    const lead = (await store.list('leads'))[0];
    const n = await store.list('notifications');
    const adminMsgs = n.filter((x) => x.user_id === 'u_admin' && x.kind === 'message');
    expect(adminMsgs.map((x) => x.body)).toEqual(['Bonjour', 'Prix ?']);
    expect(lead.assigned_to).not.toBe('u_admin');
    expect(n.filter((x) => x.user_id === lead.assigned_to).length).toBe(2); // new lead + next message
    expect(n.filter((x) => x.user_id === 'u_admin').length).toBe(2);
  });

  it('during quiet hours only urgent pushes (admin message alerts) go out', async () => {
    const { ctx } = await setup('2025-01-15T22:30:00Z'); // 23:30 in Casablanca
    sent.length = 0;
    const r = await sendPushes(ctx, [
      { user_id: 'u_sara', title: 'Rappel', body: '', url: '/today' },
      { user_id: 'u_admin', title: '💬 Karim', body: 'Bonjour', url: '/today', urgent: true },
    ]);
    expect(sent).toEqual(['https://push.test/u_admin']);
    expect(r).toEqual({ sent: 1, skipped: 1 });
  });

  it('outside quiet hours everything goes out', async () => {
    const { ctx } = await setup('2025-01-15T10:00:00Z');
    sent.length = 0;
    const r = await sendPushes(ctx, [{ user_id: 'u_sara', title: 'Rappel', body: '', url: '/today' }]);
    expect(sent).toEqual(['https://push.test/u_sara']);
    expect(r).toEqual({ sent: 1, skipped: 0 });
  });
});
