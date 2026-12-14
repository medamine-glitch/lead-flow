/**
 * npm run init-sheet
 * Creates every tab with its header row (idempotent: adds only what is missing), freezes and bolds
 * the header, then seeds stages, outcomes, default settings and the first admin user.
 *
 * Admin user: set ADMIN_EMAIL, ADMIN_PASSWORD (and optionally ADMIN_NAME) in .dev.vars or the env.
 */
import { DEFAULT_OUTCOMES, DEFAULT_SETTINGS, DEFAULT_STAGES } from '../src/shared/types';
import { TAB_NAMES, colLetter, columnsOf } from '../src/shared/tabs';
import { newId } from '../src/shared/ids';
import { cellData } from '../src/server/google/sheets';
import { DEFAULT_PBKDF2_ITERATIONS, hashPassword } from '../src/server/lib/crypto';
import { Batch } from '../src/server/store/Store';
import { loadVars, sheetsFromVars } from './lib';

const vars = loadVars();
const { client, store } = sheetsFromVars(vars);

console.log('Reading spreadsheet metadata…');
const meta = await client.metadata();
const existing = new Map(meta.sheets.map((s) => [s.properties.title, s.properties.sheetId]));

const add = TAB_NAMES.filter((t) => !existing.has(t));
if (add.length) {
  console.log(`Creating tabs: ${add.join(', ')}`);
  await client.batchUpdate(
    add.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1, columnCount: Math.max(26, columnsOf(title).length + 4) } } } })),
  );
}
const meta2 = await client.metadata();
const ids = new Map(meta2.sheets.map((s) => [s.properties.title, s.properties.sheetId]));

const headerRows = await client.batchGet(TAB_NAMES.map((t) => `'${t}'!A1:${colLetter(60)}1`));
// Safety: never mix LeadFlow columns into a tab that already holds someone else's data with the same name.
const foreign = TAB_NAMES.filter((t, i) => {
  const current = (headerRows[i]?.values?.[0] ?? []).map(String).filter(Boolean);
  return current.length > 0 && current.some((c) => !columnsOf(t).includes(c));
});
if (foreign.length) {
  console.error(`These tabs already exist with columns LeadFlow does not know: ${foreign.join(', ')}.`);
  console.error('Rename those tabs (or use a new, empty spreadsheet for the CRM) and run again. Nothing was changed.');
  process.exit(1);
}
const requests: unknown[] = [];
TAB_NAMES.forEach((t, i) => {
  const current = (headerRows[i]?.values?.[0] ?? []).map(String);
  const missing = columnsOf(t).filter((c) => !current.includes(c));
  const sheetId = ids.get(t)!;
  if (missing.length) {
    console.log(`  ${t}: adding columns ${missing.join(', ')}`);
    requests.push({
      updateCells: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: current.length, endColumnIndex: current.length + missing.length },
        rows: [{ values: missing.map((m) => cellData(m)) }],
        fields: 'userEnteredValue',
      },
    });
  }
  requests.push({
    repeatCell: {
      range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
      cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.9, green: 0.97, blue: 0.94 } } },
      fields: 'userEnteredFormat(textFormat,backgroundColor)',
    },
  });
  requests.push({ updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } });
});
// remove the default "Sheet1" only when it is completely empty (it may hold the owner's own data)
for (const name of ['Sheet1', 'Feuille 1']) {
  const id = ids.get(name);
  if (id === undefined) continue;
  const cells = await client.get(`'${name}'!A1:Z50`);
  if (cells.every((row) => row.every((v) => v === '' || v === null || v === undefined))) requests.push({ deleteSheet: { sheetId: id } });
  else console.log(`Keeping '${name}': it contains data (LeadFlow does not use it).`);
}
await client.batchUpdate(requests);
console.log('Headers OK');

const data = await store.listMany(['stages', 'outcomes', 'settings', 'users'] as const, { fresh: true });
const b = new Batch(store);
const now = new Date().toISOString();
if (data.stages.length === 0) for (const s of DEFAULT_STAGES) b.append('stages', s);
if (data.outcomes.length === 0) for (const o of DEFAULT_OUTCOMES) b.append('outcomes', o);
const haveSettings = new Set(data.settings.map((s) => s.key));
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  if (!haveSettings.has(key)) b.append('settings', { key, value: key === 'timezone' && vars.APP_TIMEZONE ? vars.APP_TIMEZONE : value, updated_at: now });
}
if (data.users.length === 0) {
  if (vars.ADMIN_EMAIL && vars.ADMIN_PASSWORD) {
    if (vars.ADMIN_PASSWORD.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters');
    b.append('users', {
      id: newId('u_'),
      email: vars.ADMIN_EMAIL.toLowerCase(),
      name: vars.ADMIN_NAME || 'Admin',
      role: 'admin',
      password_hash: await hashPassword(vars.ADMIN_PASSWORD, Number(vars.PBKDF2_ITERATIONS) || DEFAULT_PBKDF2_ITERATIONS),
      active: true,
      session_version: 1,
      locale: 'en',
      created_at: now,
      updated_at: now,
    });
    console.log(`Admin user created: ${vars.ADMIN_EMAIL}`);
  } else {
    console.warn('No users yet: set ADMIN_EMAIL and ADMIN_PASSWORD and run again to create the first admin.');
  }
}
const seeded = b.size;
if (seeded) {
  await b.commit();
  console.log(`Seeded ${seeded} base rows.`);
}
console.log('Done. Share the sheet ONLY with the service account and the owner.');
