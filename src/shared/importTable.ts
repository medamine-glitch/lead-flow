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
  { key: 'name', label: 'Nom', re: /^(nom|name)\b|contact|responsable|gerant|proprietaire/ },
  { key: 'company', label: 'Société', re: /societe|entreprise|company|raison|magasin|boutique|showroom|enseigne/ },
  { key: 'phone', label: 'Téléphone', re: /tel|phone|gsm|mobile|numero|whatsapp/ },
  { key: 'email', label: 'Email', re: /mail/ },
  { key: 'city', label: 'Ville', re: /ville|city/ },
  { key: 'address', label: 'Adresse', re: /adresse|address/ },
  { key: 'ice', label: 'ICE', re: /^ice\b|^rc\b|identifiant/ },
  { key: 'status', label: 'Statut', re: /statut|status|etat/ },
  { key: 'price_plinthe', label: 'Prix plinthe', re: /plinthe|bande/ },
  { key: 'price_angle', label: 'Prix angle', re: /angle|coin/ },
  { key: 'price_tile', label: 'Prix dalle', re: /prix|price|tarif/ },
  { key: 'note', label: 'Note', re: /note|remarque|comment|observ|info/ },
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
