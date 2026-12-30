export const WINDOW_MS = 24 * 3_600_000;

/** WhatsApp customer-service window: free-form messages allowed for 24 h after the customer's last message. */
export function windowOpen(lastInboundAt: string | null | undefined, now = Date.now()): boolean {
  if (!lastInboundAt) return false;
  const t = new Date(lastInboundAt).getTime();
  return Number.isFinite(t) && now - t < WINDOW_MS;
}

export function windowClosesAt(lastInboundAt: string): string | null {
  if (!lastInboundAt) return null;
  return new Date(new Date(lastInboundAt).getTime() + WINDOW_MS).toISOString();
}

const ORDER: Record<string, number> = { pending: 0, sent: 1, delivered: 2, read: 3 };

/** Delivery receipts can arrive out of order: only move forward (failed always wins). */
export function nextStatus(current: string, incoming: string): string {
  if (incoming === 'failed') return 'failed';
  if (current === 'failed') return current;
  return (ORDER[incoming] ?? -1) > (ORDER[current] ?? -1) ? incoming : current;
}

export interface MediaRef {
  id: string;
  /** our own public photo (automatic welcome), shown directly */
  link?: string;
  mime_type?: string;
  filename?: string;
  caption?: string;
}
