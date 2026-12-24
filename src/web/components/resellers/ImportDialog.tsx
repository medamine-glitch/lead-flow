import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Link2, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Spinner } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { rowsFromTable } from '@shared/importTable';
import { bestSheet, guessHeaderRow, guessMapping, readTableFile, RESELLER_FIELDS, type ResellerField, type Sheet, type Table } from '@/lib/importTable';

interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
  skipped: { line: number; reason: string }[];
}

/** Import resellers from an .xlsx / .csv file or a Google Sheet: match the columns, preview, import (matched by phone). */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [googleTabs, setGoogleTabs] = useState<string[]>([]);
  const table: Table | null = sheets?.[sheetIdx]?.rows ?? null;
  const [source, setSource] = useState('');
  const [headerRow, setHeaderRow] = useState(1);
  const [mapping, setMapping] = useState<(ResellerField | '')[]>([]);
  const [keepExtra, setKeepExtra] = useState(true);
  const [url, setUrl] = useState('');
  const [autoSync, setAutoSync] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const header = table?.[headerRow - 1] ?? [];
  const body = useMemo(() => (table ?? []).slice(headerRow).filter((r) => r.some((c) => c)), [table, headerRow]);

  const pick = (t: Table) => {
    const h = guessHeaderRow(t);
    setHeaderRow(h);
    setMapping(guessMapping(t[h - 1] ?? []));
  };
  const load = (list: Sheet[], label: string, idx = bestSheet(list)) => {
    if (!list.some((s) => s.rows.length)) return toast.error('Le fichier est vide');
    setSheets(list);
    setSheetIdx(idx);
    setSource(label);
    pick(list[idx].rows);
    setResult(null);
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      setGoogleTabs([]);
      load(await readTableFile(f), f.name);
    } catch (e) {
      toast.error((e as Error).message || 'Fichier illisible');
    } finally {
      setBusy(false);
    }
  };

  const onSheet = async (tab?: string) => {
    setBusy(true);
    try {
      const r = await api<{ tab: string; tabs: string[]; rows: Table }>('/resellers/import/sheet', { body: { url, tab } });
      setGoogleTabs(r.tabs);
      load([{ name: r.tab, rows: r.rows }], 'Google Sheet', 0);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Impossible de lire la feuille');
    } finally {
      setBusy(false);
    }
  };

  const rows = useMemo(() => (table ? rowsFromTable(table, headerRow, mapping, keepExtra) : []), [table, headerRow, mapping, keepExtra]);
  const hasPhone = mapping.includes('phone');
  const hasName = mapping.includes('name') || mapping.includes('company');

  const fromGoogle = googleTabs.length > 0;
  const doImport = useMutation({
    mutationFn: async (): Promise<ImportResult> => {
      if (!(fromGoogle && autoSync)) return api<ImportResult>('/resellers/import', { body: { rows } });
      // keep this Google Sheet in sync: save the link, tab and columns; the first run applies every row
      const byName: Record<string, string> = {};
      header.forEach((h, i) => { if (h) byName[h] = mapping[i] ?? ''; });
      const r = await api<{ last: { created: number; updated: number; changed: number; skipped: number; error?: string } | null }>('/resellers/sync', {
        method: 'PUT',
        body: { enabled: true, url, tab: sheets![0].name, mapping: byName, keep_extra: keepExtra },
      });
      if (r.last?.error) throw new ApiError(400, r.last.error);
      qc.invalidateQueries({ queryKey: ['reseller-sync'] });
      const l = r.last ?? { created: 0, updated: 0, changed: 0, skipped: 0 };
      return { created: l.created, updated: l.updated, unchanged: Math.max(l.changed - l.created - l.updated, 0), skipped: [] };
    },
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ['resellers'] });
      toast.success(`${r.created} ajoutés · ${r.updated} mis à jour`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Import échoué'),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Importer des revendeurs</DialogTitle>
          <DialogDescription>Fichier Excel (.xlsx) ou CSV, ou un lien Google Sheet. Les revendeurs déjà présents (même téléphone) sont mis à jour, pas dupliqués.</DialogDescription>
        </DialogHeader>

        {!table && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center text-sm hover:bg-muted/60">
              <FileSpreadsheet className="size-8 text-muted-foreground" />
              <span className="font-medium">Choisir un fichier</span>
              <span className="text-xs text-muted-foreground">.xlsx ou .csv</span>
              <input type="file" accept=".xlsx,.xlsm,.csv,.txt,.xls" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
            <div className="flex flex-col gap-2 rounded-2xl border p-4">
              <Label htmlFor="imp-url" className="flex items-center gap-1.5"><Link2 className="size-4" /> Lien Google Sheet</Label>
              <Input id="imp-url" placeholder="https://docs.google.com/spreadsheets/d/…" value={url} onChange={(e) => setUrl(e.target.value)} />
              <p className="text-[11px] text-muted-foreground">Partagez d'abord la feuille (Lecteur) avec le compte Google de LeadFlow, comme vos autres feuilles. L'onglet ouvert dans le lien est lu.</p>
              <Button type="button" variant="secondary" disabled={url.length < 20 || busy} onClick={() => onSheet()}>Lire la feuille</Button>
            </div>
            {busy && <div className="col-span-full flex justify-center"><Spinner /></div>}
          </div>
        )}

        {table && !result && (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-muted-foreground">{source} · {body.length} lignes</span>
              {(sheets!.length > 1 || googleTabs.length > 1) && (
                <label className="flex items-center gap-2 text-xs">
                  Onglet
                  <Select
                    className="h-8 w-auto text-xs"
                    value={googleTabs.length ? sheets![0].name : String(sheetIdx)}
                    onChange={(e) => {
                      if (googleTabs.length) return void onSheet(e.target.value);
                      const i = Number(e.target.value);
                      setSheetIdx(i);
                      pick(sheets![i].rows);
                    }}
                    aria-label="Onglet"
                  >
                    {googleTabs.length
                      ? googleTabs.map((t) => <option key={t} value={t}>{t}</option>)
                      : sheets!.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
                  </Select>
                </label>
              )}
              <label className="ms-auto flex items-center gap-2 text-xs">
                Ligne des titres
                <Input className="h-8 w-16" inputMode="numeric" value={headerRow} onChange={(e) => {
                  const n = Math.min(Math.max(Number(e.target.value.replace(/\D/g, '')) || 1, 1), table.length);
                  setHeaderRow(n);
                  setMapping(guessMapping(table[n - 1] ?? []));
                }} />
              </label>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSheets(null)}>Changer de fichier</Button>
            </div>

            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full min-w-max text-xs">
                <thead className="bg-muted/60">
                  <tr>
                    {header.map((h, i) => (
                      <th key={i} className="p-2 text-start align-top font-medium">
                        <div className="mb-1 max-w-40 truncate" title={h}>{h || `Colonne ${i + 1}`}</div>
                        <Select className="h-8 text-xs" value={mapping[i] ?? ''} onChange={(e) => setMapping((m) => {
                          const next = [...m];
                          const v = e.target.value as ResellerField | '';
                          if (v) next.forEach((x, j) => { if (x === v) next[j] = ''; });
                          next[i] = v;
                          return next;
                        })} aria-label={`Champ pour ${h}`}>
                          <option value="">{keepExtra ? '— garder comme info' : '— ignorer'}</option>
                          {RESELLER_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                        </Select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {body.slice(0, 5).map((r, j) => (
                    <tr key={j} className="border-t">
                      {header.map((_, i) => <td key={i} className="max-w-48 truncate p-2">{r[i]}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" className="size-4" checked={keepExtra} onChange={(e) => setKeepExtra(e.target.checked)} />
              Garder les autres colonnes comme informations sur la fiche du revendeur
            </label>
            {fromGoogle && (
              <label className="flex items-start gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs">
                <input type="checkbox" className="mt-0.5 size-4" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} />
                <span>
                  <b>Synchroniser automatiquement</b> : toutes les 5 minutes, les lignes ajoutées ou modifiées dans cette feuille sont mises à jour dans l'app.
                  Les lignes qui ne changent pas dans la feuille ne touchent pas à ce que vous modifiez dans l'app. Supprimer une ligne de la feuille ne supprime rien dans l'app.
                </span>
              </label>
            )}
            {!hasPhone && <p className="text-xs text-destructive">Choisissez la colonne « Téléphone » : elle sert à éviter les doublons.</p>}
            {hasPhone && !hasName && <p className="text-xs text-destructive">Choisissez la colonne « Nom » ou « Société ».</p>}
            <Button type="button" disabled={!hasPhone || !hasName || !body.length || doImport.isPending} onClick={() => doImport.mutate()}>
              <Upload /> {fromGoogle && autoSync ? `Importer et synchroniser (${body.length} lignes)` : `Importer ${body.length} revendeurs`}
            </Button>
          </div>
        )}

        {result && (
          <div className="flex flex-col gap-3 text-sm">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-muted/60 p-3"><div className="text-2xl font-semibold">{result.created}</div><div className="text-xs text-muted-foreground">ajoutés</div></div>
              <div className="rounded-xl bg-muted/60 p-3"><div className="text-2xl font-semibold">{result.updated}</div><div className="text-xs text-muted-foreground">mis à jour</div></div>
              <div className="rounded-xl bg-muted/60 p-3"><div className="text-2xl font-semibold">{result.unchanged}</div><div className="text-xs text-muted-foreground">déjà à jour</div></div>
            </div>
            {result.skipped.length > 0 && (
              <div className="rounded-xl border p-3">
                <p className="mb-1 text-xs font-medium">{result.skipped.length} lignes ignorées</p>
                <ul className="max-h-40 overflow-y-auto text-xs text-muted-foreground">
                  {result.skipped.map((s) => <li key={s.line}>Ligne {s.line + headerRow - 1} : {s.reason}</li>)}
                </ul>
              </div>
            )}
            <Button type="button" onClick={onClose}>Terminer</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
