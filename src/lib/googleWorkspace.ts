export class WorkspaceAuthExpiredError extends Error {
  constructor(message = 'Sesja Google Workspace wygasła. Połącz się ponownie.') {
    super(message);
    this.name = 'WorkspaceAuthExpiredError';
  }
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
}

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  sheets: Array<{sheetId: number; title: string; rowCount?: number; columnCount?: number}>;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  snippet: string;
  bodyText: string;
  labelIds: string[];
}

export interface PickedDriveDoc {
  id: string;
  name: string;
  mimeType: string;
  url?: string;
}

interface GoogleGapiWindow extends Window {
  gapi?: {
    load: (api: string, opts: {callback: () => void; onerror?: () => void} | (() => void)) => void;
  };
  google?: {
    picker?: {
      ViewId: {DOCS: string; SPREADSHEETS: string};
      Action: {PICKED: string; CANCEL: string};
      PickerBuilder: new () => {
        addView: (view: unknown) => unknown;
        setOAuthToken: (token: string) => unknown;
        setCallback: (cb: (data: {action: string; docs?: PickedDriveDoc[]}) => void) => unknown;
        setOrigin: (origin: string) => unknown;
        setTitle: (title: string) => unknown;
        build: () => {setVisible: (visible: boolean) => void};
      };
      DocsView: new (viewId?: string) => {
        setMimeTypes: (mimes: string) => unknown;
        setIncludeFolders: (inc: boolean) => unknown;
      };
    };
  };
}

async function googleFetch(url: string, accessToken: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (res.status === 401) {
    throw new WorkspaceAuthExpiredError();
  }
  if (!res.ok) {
    let message = `Błąd Google API (${res.status})`;
    try {
      const data = (await res.json()) as {error?: {message?: string}};
      if (data?.error?.message) message = data.error.message;
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Google Picker (client-side only, NO developer key)
// ---------------------------------------------------------------------------

let pickerLoadPromise: Promise<void> | null = null;

function ensureGooglePickerLoaded(): Promise<void> {
  const win = window as GoogleGapiWindow;
  if (win.google?.picker) return Promise.resolve();
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      const gapi = (window as GoogleGapiWindow).gapi;
      if (!gapi) {
        reject(new Error('Nie udało się załadować biblioteki Google API.'));
        return;
      }
      gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Nie udało się załadować modułu Google Picker.')),
      });
    };

    if (win.gapi) {
      loadPickerModule();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-google-apis="true"]');
    if (existing) {
      existing.addEventListener('load', loadPickerModule, {once: true});
      existing.addEventListener('error', () => reject(new Error('Błąd ładowania skryptu Google Picker.')), {once: true});
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.dataset.googleApis = 'true';
    script.onload = loadPickerModule;
    script.onerror = () => reject(new Error('Błąd sieci podczas ładowania skryptu Google Picker.'));
    document.head.appendChild(script);
  }).catch((err) => {
    pickerLoadPromise = null;
    throw err;
  });

  return pickerLoadPromise;
}

export async function openGooglePicker(
  accessToken: string,
  mode: 'all' | 'spreadsheets' = 'all',
): Promise<PickedDriveDoc | null> {
  await ensureGooglePickerLoaded();
  const win = window as GoogleGapiWindow;
  const pickerApi = win.google?.picker;
  if (!pickerApi) {
    throw new Error('Google Picker nie jest jeszcze dostępny.');
  }

  const origins = window.location.ancestorOrigins;
  const pickerOrigin =
    origins && origins.length > 0 ? origins[origins.length - 1] : window.location.origin;

  return new Promise<PickedDriveDoc | null>((resolve) => {
    const builder = new pickerApi.PickerBuilder() as {
      addView: (v: unknown) => typeof builder;
      setOAuthToken: (t: string) => typeof builder;
      setCallback: (cb: (data: {action: string; docs?: PickedDriveDoc[]}) => void) => typeof builder;
      setOrigin: (o: string) => typeof builder;
      setTitle: (t: string) => typeof builder;
      build: () => {setVisible: (v: boolean) => void};
    };

    const view =
      mode === 'spreadsheets'
        ? new pickerApi.DocsView(pickerApi.ViewId.SPREADSHEETS)
        : pickerApi.ViewId.DOCS;

    const picker = builder
      .addView(view)
      .setOAuthToken(accessToken)
      .setOrigin(pickerOrigin)
      .setTitle(mode === 'spreadsheets' ? 'Wybierz arkusz Google Sheets' : 'Wybierz plik z Google Drive')
      .setCallback((data) => {
        if (data.action === pickerApi.Action.PICKED && data.docs && data.docs.length > 0) {
          resolve(data.docs[0]);
        } else if (data.action === pickerApi.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();

    picker.setVisible(true);
  });
}

// ---------------------------------------------------------------------------
// Google Drive API
// ---------------------------------------------------------------------------

export async function listDriveFiles(
  accessToken: string,
  opts: {query?: string; filterType?: 'all' | 'spreadsheets' | 'text'; pageSize?: number} = {},
): Promise<DriveFileItem[]> {
  const clauses = ['trashed = false'];
  if (opts.filterType === 'spreadsheets') {
    clauses.push("mimeType = 'application/vnd.google-apps.spreadsheet'");
  } else if (opts.filterType === 'text') {
    clauses.push("(mimeType = 'text/csv' or mimeType = 'text/plain' or mimeType = 'application/json' or mimeType = 'application/vnd.google-apps.document')");
  }
  if (opts.query?.trim()) {
    const escaped = opts.query.trim().replace(/'/g, "\\'");
    clauses.push(`name contains '${escaped}'`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    pageSize: String(opts.pageSize || 25),
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
  });

  const res = await googleFetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, accessToken);
  const data = (await res.json()) as {files?: DriveFileItem[]};
  return data.files || [];
}

export async function readDriveFileText(
  accessToken: string,
  fileId: string,
  mimeType: string,
): Promise<string> {
  let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text%2Fcsv`;
  } else if (mimeType === 'application/vnd.google-apps.document') {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text%2Fplain`;
  }
  const res = await googleFetch(url, accessToken);
  return res.text();
}

export async function uploadCsvToDrive(
  accessToken: string,
  filename: string,
  csvContent: string,
): Promise<DriveFileItem> {
  const boundary = `-------eporner_studio_${Date.now()}`;
  const metadata = JSON.stringify({
    name: filename,
    mimeType: 'text/csv',
  });
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: text/csv; charset=UTF-8\r\n\r\n` +
    `${csvContent}\r\n` +
    `--${boundary}--`;

  const res = await googleFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,webViewLink',
    accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  return (await res.json()) as DriveFileItem;
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  await googleFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, accessToken, {
    method: 'DELETE',
  });
}

// ---------------------------------------------------------------------------
// Google Sheets API
// ---------------------------------------------------------------------------

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string,
): Promise<SpreadsheetMeta> {
  const params = new URLSearchParams({
    fields: 'spreadsheetId,properties.title,sheets.properties(sheetId,title,gridProperties)',
  });
  const res = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?${params.toString()}`,
    accessToken,
  );
  const data = (await res.json()) as {
    spreadsheetId: string;
    properties?: {title?: string};
    sheets?: Array<{properties?: {sheetId?: number; title?: string; gridProperties?: {rowCount?: number; columnCount?: number}}}>;
  };
  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || 'Arkusz Google',
    sheets: (data.sheets || []).map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title || 'Arkusz',
      rowCount: s.properties?.gridProperties?.rowCount,
      columnCount: s.properties?.gridProperties?.columnCount,
    })),
  };
}

function escapeSheetTab(sheetTitle: string): string {
  return `'${sheetTitle.replace(/'/g, "''")}'`;
}

export async function readSpreadsheetRange(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  cellRange = 'A1:Z150',
): Promise<string[][]> {
  const fullRange = `${escapeSheetTab(sheetTitle)}!${cellRange}`;
  const res = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}`,
    accessToken,
  );
  const data = (await res.json()) as {values?: string[][]};
  return data.values || [];
}

export async function createSpreadsheetWithRows(
  accessToken: string,
  title: string,
  tabName: string,
  values: (string | number)[][],
): Promise<{spreadsheetId: string; spreadsheetUrl: string; updatedRows: number}> {
  const safeTab = tabName.trim() || 'Dane';
  const createRes = await googleFetch('https://sheets.googleapis.com/v4/spreadsheets', accessToken, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      properties: {title},
      sheets: [{properties: {title: safeTab}}],
    }),
  });
  const created = (await createRes.json()) as {
    spreadsheetId: string;
    spreadsheetUrl: string;
    sheets?: Array<{properties?: {title?: string}}>;
  };
  const actualTab = created.sheets?.[0]?.properties?.title || safeTab;
  const updatedRows = await writeSpreadsheetRows(accessToken, created.spreadsheetId, actualTab, values, 'overwrite');
  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl: created.spreadsheetUrl,
    updatedRows,
  };
}

export async function writeSpreadsheetRows(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  values: (string | number)[][],
  mode: 'overwrite' | 'append',
): Promise<number> {
  const fullRange = `${escapeSheetTab(sheetTitle)}!A1`;
  if (mode === 'append') {
    const res = await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      accessToken,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({values}),
      },
    );
    const data = (await res.json()) as {updates?: {updatedRows?: number}};
    return data.updates?.updatedRows ?? values.length;
  }

  // Clear existing values first before writing cleanly
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTab(sheetTitle)}!A1:ZZ`)}:clear`,
    accessToken,
    {method: 'POST'},
  );
  const res = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({values}),
    },
  );
  const data = (await res.json()) as {updatedRows?: number};
  return data.updatedRows ?? values.length;
}

// ---------------------------------------------------------------------------
// Gmail API
// ---------------------------------------------------------------------------

function decodeBase64UrlUtf8(raw: string): string {
  if (!raw) return '';
  const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '==='.slice((b64.length + 3) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractPlainTextFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const p = payload as {
    mimeType?: string;
    body?: {data?: string};
    parts?: unknown[];
  };
  if (p.mimeType === 'text/plain' && p.body?.data) {
    return decodeBase64UrlUtf8(p.body.data);
  }
  if (Array.isArray(p.parts)) {
    for (const part of p.parts) {
      const found = extractPlainTextFromPayload(part);
      if (found) return found;
    }
  }
  if (p.body?.data) {
    const raw = decodeBase64UrlUtf8(p.body.data);
    return p.mimeType === 'text/html' ? raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : raw;
  }
  return '';
}

export async function listGmailMessages(
  accessToken: string,
  opts: {query?: string; maxResults?: number} = {},
): Promise<GmailMessageSummary[]> {
  const params = new URLSearchParams({
    maxResults: String(opts.maxResults || 12),
  });
  if (opts.query?.trim()) {
    params.set('q', opts.query.trim());
  }

  const listRes = await googleFetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    accessToken,
  );
  const listData = (await listRes.json()) as {messages?: Array<{id: string; threadId: string}>};
  const refs = listData.messages || [];
  if (!refs.length) return [];

  const details = await Promise.all(
    refs.map(async (ref) => {
      const msgRes = await googleFetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=full`,
        accessToken,
      );
      const msg = (await msgRes.json()) as {
        id: string;
        threadId: string;
        snippet?: string;
        labelIds?: string[];
        payload?: {
          headers?: Array<{name: string; value: string}>;
          mimeType?: string;
          body?: {data?: string};
          parts?: unknown[];
        };
      };
      const headers = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      return {
        id: msg.id,
        threadId: msg.threadId,
        subject: getHeader('Subject') || '(Bez tematu)',
        from: getHeader('From'),
        to: getHeader('To'),
        date: getHeader('Date'),
        snippet: msg.snippet || '',
        bodyText: extractPlainTextFromPayload(msg.payload) || msg.snippet || '',
        labelIds: msg.labelIds || [],
      } satisfies GmailMessageSummary;
    }),
  );

  return details;
}

export async function sendGmailMessage(
  accessToken: string,
  opts: {to: string; subject: string; bodyText: string},
): Promise<{id: string; threadId?: string}> {
  const to = opts.to.trim();
  const subject = opts.subject.trim();
  if (!to || !subject) {
    throw new Error('Podaj adresata oraz temat wiadomości.');
  }

  // Encode UTF-8 subject cleanly per RFC 2047
  const subjectBytes = new TextEncoder().encode(subject);
  let subjBin = '';
  for (let i = 0; i < subjectBytes.length; i += 1) {
    subjBin += String.fromCharCode(subjectBytes[i]);
  }
  const encodedSubject = `=?UTF-8?B?${btoa(subjBin)}?=`;

  const rawMime = [
    `To: ${to}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    opts.bodyText,
  ].join('\r\n');

  const raw = encodeBase64UrlUtf8(rawMime);
  const res = await googleFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', accessToken, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({raw}),
  });
  return (await res.json()) as {id: string; threadId?: string};
}
