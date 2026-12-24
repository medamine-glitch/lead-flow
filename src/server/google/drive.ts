/**
 * Who edited a spreadsheet: Google Drive version history (revisions.list). Needs the drive.readonly scope, the
 * Google Drive API enabled in the service account's Cloud project, and the file shared with the service account
 * as Editor. Google groups quick edits by the same person into one revision, so this tells who edited the file
 * during a time window, not who typed each cell.
 */
export interface Editor {
  name: string;
  email: string;
  /** true when the edit was made by the app itself (its service account), e.g. an approved order */
  app?: boolean;
}

interface Revision {
  modifiedTime: string;
  lastModifyingUser?: { displayName?: string; emailAddress?: string; me?: boolean };
}

/** Distinct people whose revisions were saved between `since` and `until` (ISO), most recent first. */
export async function editorsBetween(getToken: () => Promise<string>, fileId: string, since: string, until: string, fetchFn: typeof fetch = fetch): Promise<Editor[]> {
  const revisions: Revision[] = [];
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ pageSize: '1000', fields: 'nextPageToken,revisions(modifiedTime,lastModifyingUser(displayName,emailAddress,me))' });
    if (pageToken) q.set('pageToken', pageToken);
    const res = await fetchFn(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/revisions?${q}`, {
      headers: { authorization: `Bearer ${await getToken()}` },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(res.status === 403 && /drive api|has not been used|disabled/i.test(body) ? 'Google Drive API is not enabled for the service account project' : `Drive revisions error ${res.status}`);
    }
    const data = (await res.json()) as { revisions?: Revision[]; nextPageToken?: string };
    revisions.push(...(data.revisions ?? []));
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  const seen = new Map<string, Editor>();
  for (const r of revisions.filter((r) => r.modifiedTime > since && r.modifiedTime <= until).sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1))) {
    const u = r.lastModifyingUser ?? {};
    const email = u.emailAddress ?? '';
    const key = email || u.displayName || '?';
    if (!seen.has(key)) seen.set(key, { name: u.displayName || email || 'Inconnu (lien de partage ?)', email, ...(u.me ? { app: true } : {}) });
  }
  return [...seen.values()];
}
