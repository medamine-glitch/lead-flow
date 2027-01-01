import { sendMessageSchema } from '../../shared/schemas';
import { json, router } from '../hono';
import { HttpError, notFound } from '../lib/http';
import { fetchMedia, listTemplates, verifyMetaSignature, whatsappConfigured } from '../lib/whatsappApi';
import { accessFilter } from '../services/leads';
import { AUDIO_MAX_BYTES, chatInbox, enqueueWebhook, markChatRead, processWebhookPayload, sendMessage, sendVoice } from '../services/whatsapp';

/** Meta webhook (public, signature-verified). */
export const webhookRoutes = router();

webhookRoutes.get('/whatsapp', (c) => {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge') ?? '';
  if (mode === 'subscribe' && c.env.WHATSAPP_VERIFY_TOKEN && token === c.env.WHATSAPP_VERIFY_TOKEN) return c.text(challenge);
  return c.text('forbidden', 403);
});

webhookRoutes.post('/whatsapp', async (c) => {
  const raw = await c.req.text();
  const ok = await verifyMetaSignature(c.env.WHATSAPP_APP_SECRET ?? '', raw, c.req.header('x-hub-signature-256'));
  // remember the last call from Meta (shown by Settings > Test WhatsApp)
  c.var.app.waitUntil(c.env.KV.put('wa:last_hook', JSON.stringify({ at: new Date().toISOString(), signature: ok, size: raw.length }), { expirationTtl: 30 * 86400 }).catch(() => {}));
  if (!ok) return c.text('invalid signature', 401);
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return c.text('bad json', 400);
  }
  const app = c.var.app;
  // Respond 200 immediately; process after the response. If processing fails, keep the raw payload
  // in the KV webhook queue (cron replays it): webhook data is never lost.
  app.waitUntil(
    processWebhookPayload(app, payload).catch(async (e) => {
      console.error('webhook processing failed, queued', (e as Error).message);
      await enqueueWebhook(c.env.KV, raw);
    }),
  );
  return c.text('ok');
});

/** Chat endpoints (session). */
export const chatRoutes = router();

chatRoutes.get('/', async (c) => c.json({ chats: await chatInbox(c.var.app, c.var.user), configured: whatsappConfigured(c.env) }));

chatRoutes.get('/templates', async (c) => {
  try {
    return c.json({ templates: await listTemplates(c.env) });
  } catch (e) {
    return c.json({ templates: [], error: (e as Error).message });
  }
});

chatRoutes.get('/media/:id', async (c) => {
  const id = c.req.param('id');
  const app = c.var.app;
  const msgs = await app.store.list('messages');
  const msg = msgs.find((m) => (m.media_ref as { id?: string } | null)?.id === id);
  if (!msg) throw notFound('media not found');
  const lead = await app.store.get('leads', msg.lead_code);
  if (!lead || !(await accessFilter(app, c.var.user))(lead)) throw new HttpError(403, 'forbidden');
  if (!whatsappConfigured(c.env)) throw new HttpError(503, 'whatsapp not configured');
  return fetchMedia(c.env, id);
});

chatRoutes.get('/:code', async (c) => {
  const code = c.req.param('code');
  const app = c.var.app;
  const lead = await app.store.get('leads', code);
  if (!lead) throw notFound();
  if (!(await accessFilter(app, c.var.user))(lead)) throw new HttpError(403, 'not your lead');
  const msgs = (await app.store.list('messages')).filter((m) => m.lead_code === code).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  return c.json({ messages: msgs, last_inbound_at: lead.last_inbound_at, configured: whatsappConfigured(c.env) });
});

chatRoutes.post('/:code/send', async (c) => {
  const input = await json(c, sendMessageSchema);
  const msg = await sendMessage(c.var.app, c.var.user, c.req.param('code'), input);
  return c.json({ message: msg }, 201);
});

/** Voice message: the raw recording as the body, its type in content-type (audio/webm, audio/ogg, audio/mp4). */
chatRoutes.post('/:code/audio', async (c) => {
  if (Number(c.req.header('content-length') ?? 0) > AUDIO_MAX_BYTES) throw new HttpError(413, 'recording too large (16 MB max)');
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const msg = await sendVoice(c.var.app, c.var.user, c.req.param('code'), bytes, c.req.header('content-type') ?? '');
  return c.json({ message: msg }, 201);
});

chatRoutes.post('/:code/read', async (c) => {
  await markChatRead(c.var.app, c.var.user, c.req.param('code'));
  return c.json({ ok: true });
});
