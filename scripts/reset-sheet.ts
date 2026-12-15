/**
 * npm run reset-sheet -- --yes
 * DANGER: deletes every data row (keeps the header row) of every LeadFlow tab in the configured Google
 * Sheet. Other tabs are not touched. Used by deploy/RESET-LOCAL-DATA (which asks for confirmation first).
 * Run `npm run init-sheet` afterwards to restore stages, outcomes and default settings.
 */
import { TAB_NAMES } from '../src/shared/tabs';
import { loadVars, sheetsFromVars } from './lib';

if (!process.argv.includes('--yes')) {
  console.error('Refusing to run without --yes (this deletes all CRM rows in the Google Sheet).');
  process.exit(1);
}
const { client } = sheetsFromVars(loadVars());
const meta = await client.metadata();
const crmTabs = new Set<string>(TAB_NAMES);
const requests: unknown[] = [];
for (const s of meta.sheets) {
  const rows = s.properties.gridProperties?.rowCount ?? 0;
  if (!crmTabs.has(s.properties.title) || rows <= 1) continue;
  // Sheets refuses to delete every non-frozen row: blank row 2, then delete rows 3..n.
  requests.push({ updateCells: { range: { sheetId: s.properties.sheetId, startRowIndex: 1, endRowIndex: 2 }, fields: 'userEnteredValue' } });
  if (rows > 2) requests.push({ deleteDimension: { range: { sheetId: s.properties.sheetId, dimension: 'ROWS', startIndex: 2, endIndex: rows } } });
  console.log(`  clearing ${s.properties.title} (${rows - 1} rows)`);
}
if (requests.length) await client.batchUpdate(requests);
console.log(requests.length ? 'CRM tabs cleared (headers kept).' : 'Nothing to clear.');
