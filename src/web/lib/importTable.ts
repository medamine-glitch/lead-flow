/**
 * Read a table (first sheet) from an .xlsx or .csv file in the browser, without a library:
 * .xlsx is a zip of XML files; it is unzipped with the browser's DecompressionStream.
 */
import { clean, parseCsv, type Table } from '@shared/importTable';

export { guessMapping, parseCsv, RESELLER_FIELDS, type ResellerField, type Table } from '@shared/importTable';

export async function readTableFile(file: File): Promise<Table> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return readXlsx(await file.arrayBuffer());
  if (name.endsWith('.xls')) throw new Error('Ancien format .xls : enregistrez le fichier en .xlsx ou .csv.');
  return parseCsv(await file.text());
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

export async function readXlsx(buf: ArrayBuffer): Promise<Table> {
  const files = await unzip(buf);
  const read = async (path: string) => (files.has(path) ? files.get(path)!() : '');
  // first sheet of the workbook
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = await read('xl/workbook.xml');
  const rels = await read('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const first = tags(xml(wb), 'sheet')[0];
    const rid = first?.getAttribute('r:id') ?? first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = tags(xml(rels), 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const shared = tags(xml(await read('xl/sharedStrings.xml') || '<sst/>'), 'si').map((si) => tags(si, 't').map((t) => t.textContent ?? '').join(''));
  const sheet = await read(sheetPath);
  if (!sheet) throw new Error('Feuille introuvable dans le fichier.');
  const rows: Table = [];
  for (const r of tags(xml(sheet), 'row')) {
    const idx = Number(r.getAttribute('r') || rows.length + 1) - 1;
    const out: string[] = [];
    for (const c of tags(r, 'c')) {
      const type = c.getAttribute('t');
      const v = tags(c, 'v')[0]?.textContent ?? '';
      const val = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? tags(c, 't').map((t) => t.textContent ?? '').join('') : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
      out[colIndex(c.getAttribute('r') ?? '')] = val;
    }
    rows[idx] = Array.from(out, (x) => x ?? '');
  }
  return clean(Array.from(rows, (r) => r ?? []));
}

