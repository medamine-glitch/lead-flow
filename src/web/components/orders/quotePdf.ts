/**
 * Quote (devis) PDF, same layout as the paper template: logo + company bar, quote number / date / total box,
 * a coloured table (Description · Quantité · Unité · Prix HT · Montant HT), totals (HT, TVA, TTC) and the legal
 * footer. Built in the browser with jsPDF (loaded only when a quote is generated).
 */
import { amount, quoteTotals, type QuoteLine } from '@shared/quote';
import type { QuoteSettings } from '@shared/types';

export { amount, quoteTotals, type QuoteLine };

export interface QuoteDoc {
  number: string;
  date: string; // YYYY-MM-DD
  client: { name: string; phone: string; city: string; address: string };
  lines: QuoteLine[];
  mode: 'HT' | 'TTC';
  tvaRate: number;
  note: string;
  company: QuoteSettings;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const qtyText = (v: number) => (Number.isInteger(v) ? amount(v, 0) : amount(v, 2));
const frDate = (d: string) => d.split('-').reverse().join('/');

function rgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex) ?? ['', 'e3001b'];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Keeps only characters the PDF standard fonts can print (WinAnsi). */
const clean = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7e\xa0-\xff\n€]/g, '');

/** The company logo shipped with the app, as a data URL ('' if it can't be loaded, e.g. in tests). */
async function defaultLogo(): Promise<string> {
  if (typeof window === 'undefined' || typeof FileReader === 'undefined') return '';
  try {
    const blob = await (await fetch('/devis-logo.jpg')).blob();
    return await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => resolve('');
      r.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

export async function buildQuotePdf(q: QuoteDoc): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const c = q.company;
  const color = rgb(c.color);
  const L = 18;
  const R = 192;
  const t = quoteTotals(q.lines, q.mode, q.tvaRate);
  const text = (s: string, x: number, y: number, opt?: Parameters<typeof doc.text>[3]) => doc.text(clean(s), x, y, opt);

  // Header: logo, company bar, client
  let y = 14;
  const logo = c.logo || (await defaultLogo());
  if (logo) {
    try {
      const p = doc.getImageProperties(logo);
      const h = Math.min(30, (52 * p.height) / p.width);
      doc.addImage(logo, p.fileType, L, y, (h * p.width) / p.height, h);
      y += h + 4;
    } catch {
      y += 2;
    }
  }
  y = Math.max(y, 30);
  if (c.company) {
    doc.setFillColor(...color);
    doc.rect(L, y, 80, 8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    text(c.company.toUpperCase(), L + 40, y + 5.7, { align: 'center' });
  }
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(10);
  if (c.city) {
    doc.setFont('helvetica', 'bold');
    text(c.city.toUpperCase(), L, y + 14);
  }
  let cy = y + (c.city ? 24 : 16);
  doc.setFont('helvetica', 'bold');
  text('Client', L, cy);
  doc.setFont('helvetica', 'normal');
  for (const s of [q.client.name, q.client.phone, q.client.address, q.client.city.toUpperCase()].filter(Boolean)) {
    cy += 5;
    text(s, L, cy);
  }

  // Number / date / total box (right)
  const bx = 112;
  let by = Math.max(y - 4, 30);
  doc.setFontSize(10.5);
  text('Numéro de Devis', bx, by);
  text(q.number, R, by, { align: 'right' });
  by += 6;
  text('Date de Devis', bx, by);
  text(frDate(q.date), R, by, { align: 'right' });
  by += 3;
  doc.setFillColor(...color);
  doc.rect(bx, by, R - bx, 7.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  text(`Total à payer ${q.mode}`, bx + 2, by + 5.2);
  text(`${amount(t.toPay)} MAD`, R - 2, by + 5.2, { align: 'right' });
  doc.setTextColor(0, 0, 0);

  // Table
  const cols = [L, 104, 128, 146, 168, R]; // Description | Quantité | Unité | Prix HT | Montant HT
  let ty = Math.max(cy, by + 7.5) + 12;
  doc.setFillColor(...color);
  doc.rect(L, ty, R - L, 10, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10.5);
  text('Description', L + 2, ty + 6.5);
  text('Quantité', (cols[1] + cols[2]) / 2, ty + 6.5, { align: 'center' });
  text('Unité', (cols[2] + cols[3]) / 2, ty + 6.5, { align: 'center' });
  text('Prix HT', (cols[3] + cols[4]) / 2, ty + 6.5, { align: 'center' });
  text('Montant HT', (cols[4] + cols[5]) / 2, ty + 6.5, { align: 'center' });
  doc.setTextColor(0, 0, 0);
  const top = ty + 10;
  ty = top + 7;
  doc.setFontSize(10);
  for (const l of q.lines) {
    const parts = clean(l.desc).split('\n').filter((s) => s.trim());
    const wrapped = parts.flatMap((s, i) => (doc.splitTextToSize(s, cols[1] - L - 4) as string[]).map((w) => ({ w, bold: i === 0 })));
    doc.setFont('helvetica', 'normal');
    text(qtyText(l.qty), (cols[1] + cols[2]) / 2, ty, { align: 'center' });
    text(l.unit, (cols[2] + cols[3]) / 2, ty, { align: 'center' });
    text(amount(l.price), (cols[3] + cols[4]) / 2, ty, { align: 'center' });
    text(amount(r2(l.qty * l.price)), cols[5] - 3, ty, { align: 'right' });
    for (const p of wrapped) {
      doc.setFont('helvetica', p.bold ? 'bold' : 'normal');
      doc.text(p.w, L + 2, ty);
      ty += 4.8;
    }
    ty += 4;
  }
  const bottom = Math.max(ty, top + 40);
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  doc.rect(L, top, R - L, bottom - top);
  for (const x of cols.slice(1, -1)) doc.line(x, top, x, bottom);

  // Totals
  let sy = bottom + 10;
  const tx = 112;
  const row = (label: string, value: string, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    text(label, tx, sy);
    text(value, R, sy, { align: 'right' });
    sy += 7;
  };
  doc.setFontSize(11);
  row('Total Net HT', `${amount(t.ht)} MAD`, true);
  if (q.mode === 'TTC') {
    row(`TVA ${amount(q.tvaRate, Number.isInteger(q.tvaRate) ? 0 : 2)} %`, `${amount(t.tva)} MAD`);
    row('Total TTC', `${amount(t.ttc)} MAD`, true);
  }
  doc.setFillColor(...color);
  doc.rect(tx - 2, sy - 5, R - tx + 2, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  text('Total à Payer', tx, sy + 0.6);
  text(`${amount(t.toPay)} MAD`, R - 2, sy + 0.6, { align: 'right' });
  doc.setTextColor(0, 0, 0);
  sy += 12;

  // Note (left, under the table)
  const note = [q.note, c.footer_note].filter(Boolean).join('\n');
  if (note) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const lines = doc.splitTextToSize(clean(note), tx - L - 8) as string[];
    doc.text(lines, L, bottom + 10);
  }

  // Footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  let fy = 270;
  for (const s of [c.address, c.legal, c.phones].filter(Boolean)) {
    const w = doc.splitTextToSize(clean(s), R - L) as string[];
    for (const line of w) {
      doc.text(line, 105, fy, { align: 'center' });
      fy += 4.2;
    }
  }
  return doc.output('blob');
}

/** Sends the PDF to WhatsApp & co. through the phone's share sheet, or downloads it on a computer. */
export async function shareOrDownload(blob: Blob, name: string): Promise<'shared' | 'downloaded'> {
  const file = new File([blob], name, { type: 'application/pdf' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try {
      await nav.share({ files: [file], title: name });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'shared';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
