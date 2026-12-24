/**
 * Read the tables (every tab) of an .xlsx or .csv file in the browser, without a library:
 * .xlsx is a zip of XML files; it is unzipped with the browser's DecompressionStream.
 */
import { clean, parseCsv, type Table } from '@shared/importTable';

export { guessHeaderRow, guessMapping, parseCsv, RESELLER_FIELDS, type ResellerField, type Table } from '@shared/importTable';

export interface Sheet {
  name: string;
  rows: Table;
}

/** Every visible tab of an .xlsx, or the single table of a .csv. */
export async function readTableFile(file: File): Promise<Sheet[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return readXlsx(await file.arrayBuffer());
  if (name.endsWith('.xls')) throw new Error('Ancien format .xls : enregistrez le fichier en .xlsx ou .csv.');
  return [{ name: file.name, rows: parseCsv(await file.text()) }];
}

// ---------------------------------------------------------------- xlsx

async function unzip(buf: ArrayBuffer): Promise<Map<string, () => Promise<string>>> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Fichier .xlsx illisible.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const files = new Map<string, () => Promise<string>>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    files.set(name, async () => {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = new Uint8Array(buf, start, size);
      if (method === 0) return dec.decode(data);
      if (method !== 8) throw new Error('Compression .xlsx non supportée.');
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(stream).text();
    });
  }
  return files;
}

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const tags = (el: Document | Element, name: string) => Array.from(el.getElementsByTagName(name));

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const files = await unzip(buf);
  const read = async (path: string) => (files.has(path) ? files.get(path)!() : '');
  const wb = await read('xl/workbook.xml');
  const rels = await read('xl/_rels/workbook.xml.rels');
  const relEls = rels ? tags(xml(rels), 'Relationship') : [];
  const list: { name: string; path: string }[] = [];
  for (const el of wb ? tags(xml(wb), 'sheet') : []) {
    if (el.getAttribute('state') === 'hidden' || el.getAttribute('state') === 'veryHidden') continue;
    const rid = el.getAttribute('r:id') ?? el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = relEls.find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
    if (target) list.push({ name: el.getAttribute('name') ?? '', path: target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}` });
  }
  if (!list.length) list.push({ name: 'Feuille 1', path: 'xl/worksheets/sheet1.xml' });
  // shared texts; skip phonetic hints (<rPh>) of rich text
  const shared = tags(xml((await read('xl/sharedStrings.xml')) || '<sst/>'), 'si').map((si) =>
    tags(si, 't').filter((t) => t.parentElement?.tagName !== 'rPh').map((t) => t.textContent ?? '').join(''),
  );
  const out: Sheet[] = [];
  for (const { name, path } of list) {
    const sheet = await read(path);
    if (!sheet) continue;
    const rows: Table = [];
    for (const r of tags(xml(sheet), 'row')) {
      const idx = Number(r.getAttribute('r') || rows.length + 1) - 1;
      const cells: string[] = [];
      for (const c of tags(r, 'c')) {
        const type = c.getAttribute('t');
        const v = tags(c, 'v')[0]?.textContent ?? '';
        const val = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? tags(c, 't').map((t) => t.textContent ?? '').join('') : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
        cells[colIndex(c.getAttribute('r') ?? '')] = val;
      }
      rows[idx] = Array.from(cells, (x) => x ?? '');
    }
    out.push({ name, rows: clean(Array.from(rows, (r) => r ?? [])) });
  }
  if (!out.length) throw new Error('Feuille introuvable dans le fichier.');
  return out;
}

/** The tab most likely to hold the contacts: the one with the most filled rows. */
export function bestSheet(sheets: Sheet[]): number {
  let best = 0;
  sheets.forEach((s, i) => {
    const n = (x: Sheet) => x.rows.filter((r) => r.filter((c) => c).length >= 3).length;
    if (n(s) > n(sheets[best])) best = i;
  });
  return best;
}
