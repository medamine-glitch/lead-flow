/**
 * In-memory fake of the parts of the Google Sheets v4 REST API we use. Counts requests and can
 * inject failures, so tests can assert the exact Sheets request budget.
 */
type Cell = string | number | boolean;

export class FakeSheets {
  tabs = new Map<string, { id: number; values: Cell[][] }>();
  requests = { reads: 0, writes: 0, token: 0 };
  /** status codes to return for the next N data requests */
  failNext: number[] = [];
  log: string[] = [];

  addTab(name: string, headers: string[], rows: Cell[][] = []) {
    this.tabs.set(name, { id: this.tabs.size + 100, values: [headers, ...rows] });
  }

  private tabById(id: number) {
    for (const [name, t] of this.tabs) if (t.id === id) return { name, t };
    throw new Error('no sheet ' + id);
  }

  private parseRange(r: string) {
    const m = /^'?([^'!]+)'?!([A-Z]+)(\d+):([A-Z]+)(\d*)$/.exec(decodeURIComponent(r));
    if (!m) throw new Error('bad range ' + r);
    const col = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return { tab: m[1], c0: col(m[2]), r0: Number(m[3]) - 1, c1: col(m[4]), r1: m[5] ? Number(m[5]) - 1 : Infinity };
  }

  private slice(range: string): Cell[][] {
    const { tab, c0, r0, c1, r1 } = this.parseRange(range);
    const t = this.tabs.get(tab);
    if (!t) throw new Error('no tab ' + tab);
    const out: Cell[][] = [];
    for (let i = r0; i < Math.min(t.values.length, r1 + 1); i++) {
      const row = (t.values[i] ?? []).slice(c0, c1 + 1);
      while (row.length && (row[row.length - 1] === '' || row[row.length - 1] === undefined)) row.pop();
      out.push(row);
    }
    while (out.length && out[out.length - 1].length === 0) out.pop();
    return out;
  }

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : (input as Request).url);
    if (url.hostname === 'oauth2.googleapis.com') {
      this.requests.token++;
      return Response.json({ access_token: 'tok', expires_in: 3600 });
    }
    const isWrite = (init?.method ?? 'GET') === 'POST';
    if (isWrite) this.requests.writes++;
    else this.requests.reads++;
    const fail = this.failNext.shift();
    if (fail) return new Response('{"error":"injected"}', { status: fail });

    const path = url.pathname;
    if (path.endsWith(':batchUpdate')) {
      const body = JSON.parse(String(init!.body)) as { requests: Record<string, any>[] };
      for (const r of body.requests) {
        if (r.appendCells) {
          const { t } = this.tabById(r.appendCells.sheetId);
          for (const row of r.appendCells.rows) t.values.push(row.values.map(fromCell));
        } else if (r.updateCells) {
          const g = r.updateCells.range;
          const { t } = this.tabById(g.sheetId);
          r.updateCells.rows.forEach((row: any, ri: number) => {
            const rIdx = g.startRowIndex + ri;
            while (t.values.length <= rIdx) t.values.push([]);
            row.values.forEach((cell: any, ci: number) => {
              const target = t.values[rIdx];
              while (target.length <= g.startColumnIndex + ci) target.push('');
              target[g.startColumnIndex + ci] = fromCell(cell);
            });
          });
        }
      }
      this.log.push(`batchUpdate:${body.requests.length}`);
      return Response.json({});
    }
    if (path.endsWith('values:batchGet')) {
      const ranges = url.searchParams.getAll('ranges');
      this.log.push(`batchGet:${ranges.length}`);
      return Response.json({ valueRanges: ranges.map((r) => ({ range: r, values: this.slice(r) })) });
    }
    if (path.includes('/values/')) {
      const range = decodeURIComponent(path.split('/values/')[1]);
      this.log.push(`get:${range}`);
      return Response.json({ values: this.slice(range) });
    }
    // metadata
    this.log.push('metadata');
    return Response.json({ sheets: [...this.tabs.entries()].map(([title, t]) => ({ properties: { sheetId: t.id, title } })) });
  };
}

function fromCell(c: { userEnteredValue?: { stringValue?: string; numberValue?: number; boolValue?: boolean } }): Cell {
  const v = c.userEnteredValue;
  if (!v) return '';
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.numberValue !== undefined) return v.numberValue;
  if (v.boolValue !== undefined) return v.boolValue;
  return '';
}

/** Minimal Cache API fake (caches.default). */
export class FakeCache {
  map = new Map<string, string>();
  deletes = 0;
  async match(url: string) {
    const v = this.map.get(url);
    return v ? new Response(v) : undefined;
  }
  async put(url: string, res: Response) {
    this.map.set(url, await res.text());
  }
  async delete(url: string) {
    this.deletes++;
    return this.map.delete(url);
  }
}
