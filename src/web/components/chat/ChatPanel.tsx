import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, CheckCheck, Clock, FileText, Mic, Paperclip, Send, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Message } from '@shared/types';
import { windowClosesAt, windowOpen, type MediaRef } from '@shared/whatsapp';
import { Button } from '@/components/ui/button';
import { Select, Textarea } from '@/components/ui/input';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { api, ApiError } from '@/lib/api';
import { dateOnly, relative, timeOnly } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { MessageCircle } from 'lucide-react';
import { clock, useVoiceRecorder, VOICE_MAX_SECONDS, type VoiceError } from './useVoiceRecorder';

interface ChatData {
  messages: Message[];
  last_inbound_at: string;
  configured: boolean;
}
interface Template {
  name: string;
  language: string;
  body: string;
  params: number;
}

export function useChat(code: string, enabled = true) {
  return useQuery({
    queryKey: ['chat', code],
    queryFn: () => api<ChatData>(`/chats/${code}`),
    refetchInterval: 15_000,
    enabled,
  });
}

export function ChatPanel({ code, className }: { code: string; className?: string }) {
  const { t } = useI18n();
  const boot = useBoot();
  const qc = useQueryClient();
  const { data, isLoading } = useChat(code);
  const [text, setText] = useState('');
  const [showQuick, setShowQuick] = useState(false);
  const [template, setTemplate] = useState<Template | null>(null);
  const [params, setParams] = useState<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const open = windowOpen(data?.last_inbound_at);

  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api<{ templates: Template[] }>('/chats/templates'), staleTime: 10 * 60_000, enabled: !!data && !open });

  // mark as read when the chat is shown
  const unreadIn = useMemo(() => data?.messages.some((m) => m.direction === 'in'), [data]);
  useEffect(() => {
    if (!unreadIn) return;
    api(`/chats/${code}/read`, { method: 'POST' })
      .then(() => qc.invalidateQueries({ queryKey: ['chats'] }))
      .catch(() => {});
  }, [code, unreadIn, qc]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [data?.messages.length]);

  const send = useMutation({
    mutationFn: (body: unknown) => api<{ message: Message }>(`/chats/${code}/send`, { body }),
    onMutate: async (body: any) => {
      const optimistic: Message = {
        wa_message_id: `tmp_${Date.now()}`,
        lead_code: code,
        direction: 'out',
        type: body.kind,
        body: body.kind === 'text' ? body.body : `📄 Template: ${body.name}`,
        media_ref: null,
        status: 'pending',
        sent_by: boot.user.id,
        error: '',
        created_at: new Date().toISOString(),
      };
      qc.setQueryData<ChatData>(['chat', code], (old) => (old ? { ...old, messages: [...old.messages, optimistic] } : old));
      setText('');
      setTemplate(null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Send failed'),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['chat', code] });
      qc.invalidateQueries({ queryKey: ['chats'] });
    },
  });

  const voice = useMutation({
    mutationFn: (blob: Blob) => api<{ message: Message }>(`/chats/${code}/audio`, { body: blob }),
    onMutate: async (blob: Blob) => {
      // shown (and playable) right away, from the phone's own copy, while it uploads
      const optimistic: Message = {
        wa_message_id: `tmp_${Date.now()}`,
        lead_code: code,
        direction: 'out',
        type: 'audio',
        body: '',
        media_ref: { id: '', link: URL.createObjectURL(blob) },
        status: 'pending',
        sent_by: boot.user.id,
        error: '',
        created_at: new Date().toISOString(),
      };
      qc.setQueryData<ChatData>(['chat', code], (old) => (old ? { ...old, messages: [...old.messages, optimistic] } : old));
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Send failed'),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['chat', code] });
      qc.invalidateQueries({ queryKey: ['chats'] });
    },
  });
  const rec = useVoiceRecorder({
    onRecorded: (blob, { auto }) => {
      if (auto) toast.info(t('chat.voiceMax'));
      voice.mutate(blob);
    },
    onError: (e: VoiceError) =>
      toast.error(t(e === 'denied' ? 'chat.micDenied' : e === 'unsupported' ? 'chat.micUnsupported' : e === 'short' ? 'chat.tooShort' : 'chat.micUnsupported')),
  });

  const submit = () => {
    if (open && text.trim()) send.mutate({ kind: 'text', body: text.trim() });
    else if (!open && template) send.mutate({ kind: 'template', name: template.name, language: template.language, params: params.slice(0, template.params) });
  };

  if (isLoading || !data) return <Skeleton className={cn('h-80 w-full', className)} />;

  let lastDay = '';
  return (
    <div className={cn('flex min-h-[420px] flex-col overflow-hidden rounded-2xl border bg-[#efeae2] dark:bg-[#0b141a]', className)}>
      {!data.configured && <div className="bg-amber-100 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{t('chat.notConfigured')}</div>}
      <div className="flex-1 space-y-1 overflow-y-auto p-3 scrollbar-thin">
        {data.messages.length === 0 && <EmptyState icon={MessageCircle} title={t('chat.empty')} />}
        {data.messages.map((m) => {
          const day = dateOnly(m.created_at);
          const sep = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.wa_message_id}>
              {sep && <div className="my-2 text-center"><span className="rounded-lg bg-card/80 px-2 py-0.5 text-[11px] text-muted-foreground shadow-sm">{day}</span></div>}
              <Bubble m={m} sender={m.direction === 'out' ? (m.sent_by === 'auto' ? 'Auto' : boot.userName(m.sent_by)) : ''} />
            </div>
          );
        })}
        <div ref={bottom} />
      </div>

      <div className="border-t bg-card p-2">
        {open ? (
          <>
            {showQuick && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {boot.settings.quick_replies.map((q) => (
                  <button key={q} onClick={() => { setText(q); setShowQuick(false); }} className="rounded-full border bg-muted px-3 py-1 text-start text-xs hover:bg-accent">
                    {q.length > 60 ? q.slice(0, 60) + '…' : q}
                  </button>
                ))}
              </div>
            )}
            {rec.state !== 'idle' ? (
              <div className="flex items-center gap-2" role="status">
                <Button size="icon" variant="ghost" onClick={rec.cancel} aria-label={t('chat.cancelRec')} title={t('chat.cancelRec')}>
                  <Trash2 />
                </Button>
                <div className="flex h-10 flex-1 items-center gap-2 rounded-xl border bg-muted px-3 text-sm">
                  <span className={cn('size-2.5 rounded-full bg-red-500', rec.state === 'recording' && 'animate-pulse')} />
                  <span className="font-medium tabular-nums">{clock(rec.seconds)}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {t('chat.recording')} · max {clock(VOICE_MAX_SECONDS)}
                  </span>
                </div>
                <Button size="icon" onClick={rec.send} disabled={rec.state !== 'recording'} aria-label={t('chat.sendVoice')} title={t('chat.sendVoice')}>
                  <Send />
                </Button>
              </div>
            ) : (
            <div className="flex items-end gap-2">
              <Button size="icon" variant="ghost" onClick={() => setShowQuick((s) => !s)} aria-label={t('chat.quickReplies')} title={t('chat.quickReplies')}>
                <Sparkles />
              </Button>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder={t('chat.placeholder')}
                rows={1}
                className="max-h-32 min-h-10 resize-none"
                aria-label={t('chat.placeholder')}
              />
              {text.trim() ? (
                <Button size="icon" onClick={submit} disabled={send.isPending} aria-label={t('chat.send')}>
                  <Send />
                </Button>
              ) : (
                <Button size="icon" onClick={rec.start} aria-label={t('chat.voice')} title={t('chat.voice')}>
                  <Mic />
                </Button>
              )}
            </div>
            )}
            <p className="mt-1 px-1 text-[10px] text-muted-foreground">
              {t('chat.windowOpen')} · closes {relative(windowClosesAt(data.last_inbound_at))}
            </p>
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2 rounded-xl bg-amber-50 p-2.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="status">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-semibold">{t('chat.windowClosed')}</p>
                <p>{t('chat.windowClosedHint')}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Select
                value={template ? `${template.name}|${template.language}` : ''}
                onChange={(e) => {
                  const tpl = templates.data?.templates.find((x) => `${x.name}|${x.language}` === e.target.value) ?? null;
                  setTemplate(tpl);
                  setParams(Array(tpl?.params ?? 0).fill(''));
                }}
                aria-label={t('chat.template')}
              >
                <option value="">{templates.isLoading ? '…' : `${t('chat.template')}…`}</option>
                {templates.data?.templates.map((x) => (
                  <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>
                    {x.name} ({x.language})
                  </option>
                ))}
              </Select>
              <Button onClick={submit} disabled={!template || send.isPending}>
                <Send /> {t('chat.send')}
              </Button>
            </div>
            {template && (
              <div className="rounded-xl border bg-muted/50 p-2 text-xs">
                <p className="whitespace-pre-wrap text-muted-foreground">{template.body}</p>
                {params.map((p, i) => (
                  <input
                    key={i}
                    value={p}
                    onChange={(e) => setParams((arr) => arr.map((v, j) => (j === i ? e.target.value : v)))}
                    placeholder={`{{${i + 1}}}`}
                    className="mt-1 w-full rounded-lg border bg-card px-2 py-1"
                  />
                ))}
              </div>
            )}
            {templates.data && templates.data.templates.length === 0 && <p className="text-xs text-muted-foreground">No approved templates found. Create one in Meta WhatsApp Manager.</p>}
          </div>
        )}
      </div>
    </div>
  );
}

function Ticks({ status }: { status: string }) {
  if (status === 'pending') return <Clock className="size-3" />;
  if (status === 'failed') return <X className="size-3 text-destructive" />;
  if (status === 'read') return <CheckCheck className="size-3.5 text-sky-500" />;
  if (status === 'delivered') return <CheckCheck className="size-3.5" />;
  return <Check className="size-3.5" />;
}

function Bubble({ m, sender }: { m: Message; sender: string }) {
  const out = m.direction === 'out';
  const media = m.media_ref as MediaRef | null;
  return (
    <div className={cn('flex', out ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-3 py-1.5 text-sm shadow-sm',
          out ? 'rounded-ee-md bg-[#d9fdd3] text-slate-900 dark:bg-[#005c4b] dark:text-slate-50' : 'rounded-es-md bg-card',
          m.status === 'failed' && 'ring-1 ring-destructive',
        )}
      >
        {media?.link &&
          (m.type === 'audio' ? (
            <audio controls preload="metadata" src={media.link} className="mb-1 h-10 max-w-full" />
          ) : (
            <img src={media.link} alt="photo" className="mb-1 max-h-64 rounded-xl" loading="lazy" />
          ))}
        {media?.id && <MediaView type={m.type} media={media} />}
        {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
        <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] opacity-60">
          {sender && <span>{sender} ·</span>}
          {timeOnly(m.created_at)}
          {out && <Ticks status={m.status} />}
        </div>
        {m.error && <p className="text-[11px] text-destructive">{m.error}</p>}
      </div>
    </div>
  );
}

function MediaView({ type, media }: { type: string; media: MediaRef }) {
  const src = `/api/chats/media/${encodeURIComponent(media.id)}`;
  const [show, setShow] = useState(false);
  if (type === 'image' || type === 'sticker') {
    return show ? (
      <img src={src} alt={media.caption ?? 'image'} className="mb-1 max-h-64 rounded-xl" loading="lazy" />
    ) : (
      <button onClick={() => setShow(true)} className="mb-1 flex items-center gap-1 rounded-lg bg-black/5 px-2 py-1 text-xs">
        <Paperclip className="size-3" /> Load image
      </button>
    );
  }
  if (type === 'audio' || type === 'voice') return <audio controls preload="none" src={src} className="mb-1 h-10 max-w-full" />;
  if (type === 'video') return <video controls preload="none" src={src} className="mb-1 max-h-64 rounded-xl" />;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="mb-1 flex items-center gap-1.5 rounded-lg bg-black/5 px-2 py-1.5 text-xs underline-offset-2 hover:underline">
      <FileText className="size-4" /> {media.filename || 'document'}
    </a>
  );
}
