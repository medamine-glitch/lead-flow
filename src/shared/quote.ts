/** Quote (devis) totals and number formatting, shared by the PDF builder and the tests. */
export interface QuoteLine {
  desc: string; // first line bold, next lines are details
  qty: number;
  unit: string;
  price: number; // HT
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function quoteTotals(lines: QuoteLine[], mode: 'HT' | 'TTC', tvaRate: number) {
  const ht = r2(lines.reduce((a, l) => a + r2(l.qty * l.price), 0));
  const tva = mode === 'TTC' ? r2((ht * tvaRate) / 100) : 0;
  return { ht, tva, ttc: r2(ht + tva), toPay: r2(ht + tva) };
}

/** 13748 -> "13 748,00" with plain spaces (PDF standard fonts have no narrow no-break space). */
export function amount(v: number, decimals = 2): string {
  const [i, d] = Math.abs(v).toFixed(decimals).split('.');
  const s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${v < 0 ? '-' : ''}${s}${d ? `,${d}` : ''}`;
}
