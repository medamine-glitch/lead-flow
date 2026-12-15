/** Shared helpers for Node scripts (init-sheet, seed). Reads .dev.vars then process.env. */
import { existsSync, readFileSync } from 'node:fs';
import { SheetsClient } from '../src/server/google/sheets';
import { getAccessToken } from '../src/server/google/auth';
import { MemoryKV } from '../src/server/lib/memoryKv';
import { SheetsStore } from '../src/server/store/SheetsStore';

export function loadVars(): Record<string, string> {
  const out: Record<string, string> = {};
  // LF_VARS_FILE points at a specific config (e.g. deploy/secrets/share.vars used by deploy/START-SHARE).
  const files = process.env.LF_VARS_FILE ? [process.env.LF_VARS_FILE] : ['.dev.vars', '.env'];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    // [ \t]* (not \s*) so an empty value ("KEY=") never swallows the next line.
    const re = /^[ \t]*([A-Z0-9_]+)[ \t]*=[ \t]*("(?:[^"\\]|\\.)*"|'[^']*'|[^\r\n]*)[ \t]*\r?$/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(m[1] in out)) out[m[1]] = v;
    }
  }
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && /^[A-Z0-9_]+$/.test(k)) out[k] = v;
  return out;
}

export function requireVars(vars: Record<string, string>, names: string[]): void {
  const missing = names.filter((n) => !vars[n]);
  if (missing.length) {
    console.error(`Missing: ${missing.join(', ')}. Put them in .dev.vars (see .dev.vars.example) or the environment.`);
    process.exit(1);
  }
}

export function sheetsFromVars(vars: Record<string, string>) {
  requireVars(vars, ['GOOGLE_SHEET_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY']);
  const kv = new MemoryKV() as unknown as KVNamespace;
  const creds = { email: vars.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: vars.GOOGLE_PRIVATE_KEY };
  const client = new SheetsClient({ spreadsheetId: vars.GOOGLE_SHEET_ID, getToken: () => getAccessToken(creds, kv) });
  const store = new SheetsStore({ spreadsheetId: vars.GOOGLE_SHEET_ID, client, kv, ttlMs: 0 });
  return { client, store, kv };
}
