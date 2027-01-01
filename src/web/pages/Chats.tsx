import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, MessageCircle, Phone } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatPhone } from '@shared/phone';
import { windowOpen } from '@shared/whatsapp';
import { ChatPanel } from '@/components/chat/ChatPanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar, EmptyState, Skeleton } from '@/components/ui/misc';
import { useOpenLead } from '@/hooks/useLeads';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface ChatRow {
  code: string;
  full_name: string;
  phone_e164: string;
  unread: number;
  last_inbound_at: string;
  last: { body: string; direction: string; type: string; created_at: string };
}

export default function Chats() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const selected = params.get('c') ?? '';
  const openLead = useOpenLead();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread' | 'awaiting'>('all');
  const { data, isLoading } = useQuery({ queryKey: ['chats'], queryFn: () => api<{ chats: ChatRow[] }>('/chats'), refetchInterval: 30_000 });

  const rows = useMemo(() => {
    let r = data?.chats ?? [];
    if (filter === 'unread') r = r.filter((c) => c.unread > 0);
    if (filter === 'awaiting') r = r.filter((c) => c.last.direction === 'in');
    const s = q.trim().toLowerCase();
    if (s) r = r.filter((c) => c.full_name.toLowerCase().includes(s) || c.phone_e164.includes(s.replace(/\D/g, '') || '@'));
    return r;
  }, [data, filter, q]);
  const current = data?.chats.find((c) => c.code === selected);
  const select = (code: string) => {
    const p = new URLSearchParams(params);
    if (code) p.set('c', code);
    else p.delete('c');
    setParams(p);
  };

  return (
    <div className="grid h-[calc(100dvh-9.5rem)] grid-cols-1 gap-3 lg:h-[calc(100dvh-6rem)] lg:grid-cols-[340px_1fr]">
      <section className={cn('flex min-h-0 min-w-0 flex-col gap-2', selected && 'hidden lg:flex')}>
        <h1 className="text-xl font-semibold">{t('chat.inbox')}</h1>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('common.search')} aria-label="Search chats" />
        <div className="flex gap-1">
          {(['all', 'unread', 'awaiting'] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={cn('rounded-full px-3 py-1 text-xs', filter === f ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
              {f === 'all' ? t('common.all') : f === 'unread' ? 'Unread' : 'Awaiting reply'}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto rounded-2xl border bg-card scrollbar-thin">
          {isLoading && <Skeleton className="m-2 h-16" />}
          {!isLoading && rows.length === 0 && <div className="p-4"><EmptyState icon={MessageCircle} title={t('chat.empty')} /></div>}
          {rows.map((c) => (
            <button key={c.code} onClick={() => select(c.code)} className={cn('flex w-full items-center gap-3 border-b p-3 text-start last:border-0 hover:bg-muted/60', c.code === selected && 'bg-accent')}>
              <Avatar name={c.full_name || c.phone_e164} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className={cn('truncate text-sm', c.unread ? 'font-semibold' : 'font-medium')}>{c.full_name || formatPhone(c.phone_e164)}</span>
                  <span className="ms-auto shrink-0 text-[11px] text-muted-foreground">{relative(c.last.created_at)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="truncate text-xs text-muted-foreground">
                    {c.last.direction === 'out' && '↪ '}
                    {c.last.body || (c.last.type === 'audio' || c.last.type === 'voice' ? '🎤 Vocal' : `[${c.last.type}]`)}
                  </span>
                  {c.unread > 0 && <span className="ms-auto rounded-full bg-[#25D366] px-1.5 text-[10px] font-semibold text-white">{c.unread}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className={cn('flex min-h-0 min-w-0 flex-col gap-2', !selected && 'hidden lg:flex')}>
        {current ? (
          <>
            <header className="flex items-center gap-2">
              <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => select('')} aria-label="Back">
                <ArrowLeft />
              </Button>
              <Avatar name={current.full_name || current.phone_e164} />
              <div className="min-w-0">
                <p className="truncate font-medium">{current.full_name || formatPhone(current.phone_e164)}</p>
                <p className="text-xs text-muted-foreground">
                  {formatPhone(current.phone_e164)} · {windowOpen(current.last_inbound_at) ? t('chat.windowOpen') : t('chat.windowClosed')}
                </p>
              </div>
              <div className="ms-auto flex gap-1">
                <Button variant="outline" size="icon" asChild>
                  <a href={`tel:${current.phone_e164}`} aria-label={t('lead.call')}>
                    <Phone />
                  </a>
                </Button>
                <Button variant="outline" size="sm" onClick={() => openLead(current.code)}>
                  <ExternalLink /> Lead
                </Button>
              </div>
            </header>
            <ChatPanel code={current.code} className="min-h-0 flex-1" />
          </>
        ) : (
          <div className="hidden h-full items-center justify-center lg:flex">
            <EmptyState icon={MessageCircle} title="Select a conversation" />
          </div>
        )}
      </section>
    </div>
  );
}
