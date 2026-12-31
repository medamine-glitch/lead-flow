/** Tables from imported files: CSV parsing and column matching (no browser APIs: shared with tests). */
export type Table = string[][];

/** CSV with "," or ";" (Excel in French uses ";"), quoted cells and line breaks inside quotes. */
export function parseCsv(text: string): Table {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : first.includes('\t') && !first.includes(',') ? '\t' : ',';
  const rows: Table = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return clean(rows);
}

export function clean(rows: Table): Table {
  const out = rows.map((r) => r.map((c) => String(c ?? '').trim()));
  while (out.length && out[out.length - 1].every((c) => !c)) out.pop();
  return out;
}

// ---------------------------------------------------------------- column matching

export const RESELLER_FIELDS = [
  { key: 'name', label: 'Nom', re: /^(nom|name|prenom)\b|full ?name|nom complet|contact name|responsable|gerant|proprietaire/ },
  { key: 'company', label: 'Société', re: /societe|entreprise|^company$|^company name|raison|magasin|boutique|showroom|enseigne/ },
  { key: 'category', label: 'Catégorie (revendeur / poseur)', re: /categor|client type|type de client|revendeur ou poseur/ },
  { key: 'phone', label: 'Téléphone', re: /^tel|phone|gsm|mobile|numero|whatsapp/ },
  { key: 'phone2', label: 'Téléphone 2', re: /mobile ?2|tel(ephone)? ?2|phone ?2|landline|fixe|fax/ },
  { key: 'email', label: 'Email', re: /mail/ },
  { key: 'city', label: 'Ville', re: /ville|city/ },
  { key: 'address', label: 'Adresse', re: /adresse|address/ },
  { key: 'ice', label: 'ICE', re: /^ice\b|^rc\b|identifiant/ },
  { key: 'status', label: 'Statut', re: /statut|status|etat/ },
  { key: 'price_plinthe', label: 'Prix plinthe', re: /plinthe|bande/ },
  { key: 'price_angle', label: 'Prix angle', re: /angle|coin/ },
  { key: 'price_tile', label: 'Prix dalle', re: /prix|price|tarif/ },
  { key: 'note', label: 'Note', re: /^notes?\b|remarque|comment|observ/ },
] as const;
export type ResellerField = (typeof RESELLER_FIELDS)[number]['key'];

const normHeader = (h: string) => h.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Best guess of which field each column holds ('' = keep as extra info). */
export function guessMapping(header: string[]): (ResellerField | '')[] {
  const taken = new Set<string>();
  return header.map((h) => {
    const n = normHeader(h);
    const f = RESELLER_FIELDS.find((x) => !taken.has(x.key) && x.re.test(n));
    if (!f) return '';
    taken.add(f.key);
    return f.key;
  });
}

/**
 * Row holding the column names: the one with the most filled cells among the first rows
 * (skips a title row or a row of group titles like "WHO THEY ARE" / "CONTACT DETAILS" above the real headers).
 */
export function guessHeaderRow(t: Table): number {
  // the first row that is nearly as full as the fullest of the first rows: a title or group-title row above has
  // far fewer cells, and a data row below may have a few more (the header can have blank cells)
  const counts = t.slice(0, 15).map((r) => r.filter((c) => c).length);
  const max = Math.max(0, ...counts);
  const i = counts.findIndex((n) => n >= 2 && n >= max * 0.75);
  return (i < 0 ? 0 : i) + 1;
}

/** "Installer", "poseur", "artisan" -> poseur; anything else -> revendeur. */
export function categoryOf(v: string): 'revendeur' | 'poseur' | 'client' | 'bureau_etude' | 'promoteur' | 'architecte' {
  const t = v.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/^\s*(client|customer|particulier)s?\b/i.test(t)) return 'client';
  if (/architect/i.test(t)) return 'architecte';
  if (/bureau|etude|\bBET\b|engineering|ingenierie/i.test(t)) return 'bureau_etude';
  if (/promot|developer|immobili/i.test(t)) return 'promoteur';
  return /install|poseur|pose\b|artisan|applicat|carreleur|fitter/i.test(t) ? 'poseur' : 'revendeur';
}

/** Several emails in one cell ("a@x.ma / b@y.com"): keep the first valid one, return the others too. */
export function splitEmails(v: string): string[] {
  return v.split(/[\s/;,|]+/).map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

/** Rows of a table turned into import rows: matched columns become fields, the others extra info (by column name). */
export function rowsFromTable(table: Table, headerRow: number, mapping: (ResellerField | '')[], keepExtra = true): Record<string, unknown>[] {
  const header = table[headerRow - 1] ?? [];
  return table
    .slice(headerRow)
    .filter((r) => r.some((c) => c))
    .map((r) => {
      const o: Record<string, unknown> = { extra: {} as Record<string, string> };
      header.forEach((h, i) => {
        const f = mapping[i];
        const v = String(r[i] ?? '').trim();
        if (f) o[f] = o[f] ? `${o[f]} ${v}`.trim() : v;
        else if (keepExtra && v && h) (o.extra as Record<string, string>)[h.slice(0, 80)] = v.slice(0, 500);
      });
      return o;
    });
}
