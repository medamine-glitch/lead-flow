import { useQuery } from '@tanstack/react-query';
import { ArrowRight, FilePen, FilePlus2, FileX2, History, Search, UserRound, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { useOpenLead } from '@/hooks/useLeads';
import { api } from '@/lib/api';
import { dateOnly, dateTime, timeOnly } from '@/lib/format';
import { cn } from '@/lib/utils';

interface Change {
  id: string;
  kind: 'added' | 'edited' | 'removed';
  line: number;
  row_key: string;
  lead_code: string;
  label: string;
  changes: { col: string; old: string; new: string }[] | null;
  editors: { name: string; email: string; app?: boolean }[];
  since: string;
  detected_at: string;
}

const KIND: Record<Change['kind'], { label: string; icon: LucideIcon; tone: string }> = {
  edited: { label: 'Modifiée', icon: FilePen, tone: 'bg-amber-500/15 text-amber-700' },
  removed: { label: 'Supprimée', icon: FileX2, tone: 'bg-red-500/15 text-red-600' },
  added: { label: 'Ajoutée', icon: FilePlus2, tone: 'bg-green-600/15 text-green-700' },
};

/** Admin: every change found in the orders sheet (Feuille 1), what changed cell by cell and who edited it. */
export function SheetHistory() {
  const openLead = useOpenLead();
  const [kind, setKind] = useState<'all' | Change['kind']>('all');
  const [q, setQ] = useState('');
  const { data, isLoading, error } = useQuery({
    queryKey: ['sheet-history'],
    queryFn: () => api<{ changes: Change[]; total: number }>('/team/sheet-history?limit=1000'),
    refetchInterval: 60_000,
  });
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.changes ?? []).filter(
      (c) =>
        (kind === 'all' || c.kind === kind) &&
        (!needle ||
          `${c.label} ${c.line} ${c.editors.map((e) => `${e.name} ${e.email}`).join(' ')} ${(c.changes ?? []).map((x) => `${x.col} ${x.old} ${x.new}`).join(' ')}`.toLowerCase().includes(needle)),
    );
  }, [data, kind, q]);
  const groups: { day: string; items: Change[] }[] = [];
  for (const c of list) {
    const d = dateOnly(c.detected_at);
    const g = groups[groups.length - 1];
    if (g?.day === d) g.items.push(c);
    else groups.push({ day: d, items: [c] });
  }
  const count = (k: Change['kind']) => (data?.changes ?? []).filter((c) => c.kind === k).length;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Chaque changement de la feuille des commandes, repéré par la synchronisation (toutes les 5 minutes) : la ligne, chaque cellule avant → après, et qui a modifié la feuille à ce moment-là (historique des versions Google).
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', `Tout (${data?.changes.length ?? 0})`],
            ['edited', `Modifiées (${count('edited')})`],
            ['removed', `Supprimées (${count('removed')})`],
            ['added', `Ajoutées (${count('added')})`],
          ] as const
        ).map(([k, label]) => (
          <button key={k} onClick={() => setKind(k)} className={cn('rounded-full border px-3 py-1 text-sm', kind === k ? 'border-transparent bg-primary text-primary-foreground' : 'bg-card')}>
            {label}
          </button>
        ))}
        <div className="relative ms-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, colonne, personne…" className="ps-9" aria-label="Rechercher" />
        </div>
      </div>

      {isLoading && <Skeleton className="h-48" />}
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {data && list.length === 0 && (
        <EmptyState icon={History} title="Aucun changement" hint="Les changements apparaissent ici dès que quelqu’un modifie la feuille des commandes (repérés au plus tard 5 minutes après)." />
      )}

      {groups.map((g) => (
        <section key={g.day} className="flex flex-col gap-2">
          <h3 className="sticky top-14 z-10 -mx-1 bg-background/95 px-1 py-1 text-xs font-semibold text-muted-foreground backdrop-blur">{g.day}</h3>
          {g.items.map((c) => (
            <ChangeCard key={c.id} c={c} onOpen={() => c.lead_code && openLead(c.lead_code)} />
          ))}
        </section>
      ))}
    </div>
  );
}

function ChangeCard({ c, onOpen }: { c: Change; onOpen: () => void }) {
  const k = KIND[c.kind];
  const Icon = k.icon;
  const humans = c.editors.filter((e) => !e.app);
  const app = c.editors.some((e) => e.app);
  const rows = c.changes ?? [];
  const shown = c.kind === 'edited' ? rows : rows.slice(0, 12);
  return (
    <Card className={cn('overflow-hidden', c.kind === 'removed' && 'border-red-500/40', c.kind === 'edited' && 'border-amber-500/40')}>
      <button onClick={onOpen} className="flex w-full flex-wrap items-center gap-2 px-3 py-2.5 text-start hover:bg-muted/50">
        <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', k.tone)}>
          <Icon className="size-3.5" /> {k.label}
        </span>
        <span className="text-sm font-medium">{c.line ? `Ligne ${c.line}` : 'Ligne ?'}</span>
        {c.label && <span className="truncate text-sm">· {c.label}</span>}
        <span className="ms-auto text-xs text-muted-foreground" title={c.since ? `Repéré ${dateTime(c.detected_at)} (modifié après ${dateTime(c.since)})` : `Repéré ${dateTime(c.detected_at)}`}>
          {c.since ? `${timeOnly(c.since)}–${timeOnly(c.detected_at)}` : timeOnly(c.detected_at)}
        </span>
      </button>
      <div className="flex flex-wrap items-center gap-1.5 border-t bg-muted/30 px-3 py-1.5 text-xs">
        <UserRound className="size-3.5 text-muted-foreground" />
        {humans.map((e) => (
          <span key={e.email || e.name} className="rounded-full bg-card px-2 py-0.5 font-medium" title={e.email}>
            {e.name}
            {e.email && e.email !== e.name && <span className="ms-1 font-normal text-muted-foreground">{e.email}</span>}
          </span>
        ))}
        {app && <span className="rounded-full bg-card px-2 py-0.5 text-muted-foreground">LeadFlow (commande validée)</span>}
        {c.editors.length === 0 && <span className="text-muted-foreground">{c.changes === null ? 'Changement fait avant l’activation de l’historique : auteur et heure inconnus' : 'Auteur inconnu (historique Google non disponible)'}</span>}
        {humans.length > 1 && <span className="text-muted-foreground">· plusieurs personnes ont modifié la feuille dans ces minutes</span>}
      </div>
      {c.changes === null ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">Anciennes valeurs pas encore enregistrées (changement fait juste avant l’activation de l’historique).</p>
      ) : (
        shown.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <tbody className="divide-y">
                {shown.map((x) => (
                  <tr key={x.col}>
                    <td className="w-40 px-3 py-1.5 align-top text-xs font-medium text-muted-foreground">{x.col}</td>
                    {c.kind === 'edited' ? (
                      <td className="px-3 py-1.5">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className={cn('rounded px-1.5', x.old ? 'bg-red-500/10 text-red-700 line-through decoration-red-400' : 'text-muted-foreground')}>{x.old || 'vide'}</span>
                          <ArrowRight className="size-3.5 text-muted-foreground" />
                          <span className={cn('rounded px-1.5', x.new ? 'bg-green-600/10 font-medium text-green-800' : 'text-muted-foreground')}>{x.new || 'vide'}</span>
                        </span>
                      </td>
                    ) : (
                      <td className={cn('px-3 py-1.5', c.kind === 'removed' && 'text-red-700 line-through decoration-red-300')}>{x.old || x.new}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > shown.length && <p className="px-3 py-1.5 text-xs text-muted-foreground">+{rows.length - shown.length} autres colonnes</p>}
          </div>
        )
      )}
    </Card>
  );
}
