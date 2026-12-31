import { newId } from '../../shared/ids';
import type { Batch } from '../store/Store';

export interface PushJob {
  user_id: string;
  title: string;
  body: string;
  url: string;
  tag?: string;
  /** sent even during quiet hours (client WhatsApp messages to the admins) */
  urgent?: boolean;
}

/**
 * In-app notification (row in `notifications`) + optional web push, collected in the same batch.
 * Push jobs are returned so the caller can send them after the write (ctx.waitUntil).
 */
export function notify(
  b: Batch,
  pushes: PushJob[],
  n: { user_id: string; kind: string; title: string; body: string; lead_code?: string; now: string; push?: boolean; urgent?: boolean },
): void {
  if (!n.user_id) return;
  b.append('notifications', {
    id: newId('n_'),
    user_id: n.user_id,
    kind: n.kind,
    title: n.title,
    body: n.body,
    lead_code: n.lead_code ?? '',
    read: false,
    created_at: n.now,
  });
  if (n.push !== false) {
    pushes.push({
      user_id: n.user_id,
      title: n.title,
      body: n.body,
      url: n.lead_code ? `/today?lead=${n.lead_code}` : '/today',
      tag: n.lead_code ? `lead-${n.lead_code}` : n.kind,
      ...(n.urgent ? { urgent: true } : {}),
    });
  }
}
