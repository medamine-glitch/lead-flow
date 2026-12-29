/**
 * Thin Google Sheets API v4 REST client (fetch only).
 * Every method = exactly ONE API request (what the quota counts). Retries use truncated exponential
 * backoff with jitter on 429/5xx and honour Retry-After. The `counter` lets the request-budget
 * simulation and tests count real requests.
 */
export type Cell = string | number | boolean;

export interface SheetsClientOptions {
  spreadsheetId: string;
  getToken: () => Promise<string>;
  fetchFn?: typeof fetch;
  /** max retries inside a single call before giving up (the caller may then queue the write) */
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class SheetsHttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500 || this.status === 0;
  }
}

export const sheetsCounter = { reads: 0, writes: 0 };

const API = 'https://sheets.googleapis.com/v4/spreadsheets';

export class SheetsClient {
  private fetchFn: typeof fetch;
  private retries: number;
  private base: number;
  private max: number;
  private sleep: (ms: number) => Promise<void>;

  constructor(private opts: SheetsClientOptions) {
    this.fetchFn = opts.fetchFn ?? ((...a) => fetch(...a));
    this.retries = opts.retries ?? 3;
    this.base = opts.baseDelayMs ?? 500;
    this.max = opts.maxDelayMs ?? 4000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private async call<T>(kind: 'read' | 'write', url: string, init: RequestInit = {}): Promise<T> {
    let attempt = 0;
    for (;;) {
      sheetsCounter[kind === 'read' ? 'reads' : 'writes']++;
      let res: Response | null = null;
      let err: SheetsHttpError;
      try {
        const token = await this.opts.getToken();
        res = await this.fetchFn(url, {
          ...init,
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
        });
        if (res.ok) return (await res.json()) as T;
        const body = await res.text().catch(() => '');
        err = new SheetsHttpError(res.status, `sheets ${res.status}: ${body.slice(0, 200)}`);
      } catch (e) {
        err = e instanceof SheetsHttpError ? e : new SheetsHttpError(0, `network: ${(e as Error).message}`);
      }
      if (!err.retryable || attempt >= this.retries) throw err;
      const retryAfter = Number(res?.headers.get('retry-after'));
      const backoff = Math.min(this.max, this.base * 2 ** attempt);
      const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, this.max) : backoff / 2 + Math.random() * (backoff / 2);
      attempt++;
      await this.sleep(delay);
    }
  }

  /** values:batchGet: several tabs in ONE read request. */
  async batchGet(ranges: string[]): Promise<{ range: string; values?: Cell[][] }[]> {
    const qs = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' });
    for (const r of ranges) qs.append('ranges', r);
    const data = await this.call<{ valueRanges: { range: string; values?: Cell[][] }[] }>('read', `${API}/${this.opts.spreadsheetId}/values:batchGet?${qs}`);
    return data.valueRanges ?? [];
  }

  async get(range: string): Promise<Cell[][]> {
    const qs = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' });
    const data = await this.call<{ values?: Cell[][] }>('read', `${API}/${this.opts.spreadsheetId}/values/${encodeURIComponent(range)}?${qs}`);
    return data.values ?? [];
  }

  async metadata(): Promise<{ sheets: { properties: { sheetId: number; title: string; gridProperties?: { rowCount: number; columnCount: number } } }[] }> {
    return this.call('read', `${API}/${this.opts.spreadsheetId}?fields=sheets.properties`);
  }

  /** Background colour of each row's first cells in the range (null = none), e.g. to find black separator rows. */
  async rowBackgrounds(range: string): Promise<({ r: number; g: number; b: number } | null)[][]> {
    type Col = { red?: number; green?: number; blue?: number };
    const qs = new URLSearchParams({ ranges: range, includeGridData: 'true', fields: 'sheets(data(rowData(values(effectiveFormat(backgroundColor)))))' });
    const data = await this.call<{ sheets?: { data?: { rowData?: { values?: { effectiveFormat?: { backgroundColor?: Col } }[] }[] }[] }[] }>('read', `${API}/${this.opts.spreadsheetId}?${qs}`);
    const rows = data.sheets?.[0]?.data?.[0]?.rowData ?? [];
    return rows.map((r) => (r.values ?? []).map((v) => {
      const c = v.effectiveFormat?.backgroundColor;
      return c ? { r: c.red ?? 0, g: c.green ?? 0, b: c.blue ?? 0 } : null;
    }));
  }

  /** spreadsheets:batchUpdate: all appends/updates across tabs in ONE atomic write request. */
  async batchUpdate(requests: unknown[]): Promise<unknown> {
    return this.call('write', `${API}/${this.opts.spreadsheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });
  }
}

/** CellData for RAW user-entered values: strings are never interpreted as formulas. */
export function cellData(v: Cell | '' | null | undefined): Record<string, unknown> {
  if (v === '' || v === null || v === undefined) return {};
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
  return { userEnteredValue: { stringValue: v } };
}
