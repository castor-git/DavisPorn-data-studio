import {
  BookmarkPlus,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  Mail,
  RefreshCw,
  Search,
  Send,
  Table,
  Trash2,
  Upload,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useState} from 'react';
import {apiFetch, formatBytes, getAuthToken, safeExternalUrl} from '../api';
import {useAuth} from '../lib/authContext';
import {
  createSpreadsheetWithRows,
  deleteDriveFile,
  type DriveFileItem,
  getSpreadsheetMetadata,
  type GmailMessageSummary,
  listDriveFiles,
  listGmailMessages,
  openGooglePicker,
  readDriveFileText,
  readSpreadsheetRange,
  sendGmailMessage,
  type SpreadsheetMeta,
  uploadCsvToDrive,
  WorkspaceAuthExpiredError,
  writeSpreadsheetRows,
} from '../lib/googleWorkspace';
import {type VideoStats} from '../types';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';
import {GoogleSignInButton} from './GoogleSignInButton';

interface GoogleWorkspaceHubProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type WorkspaceTab = 'drive' | 'sheets' | 'gmail';

interface PendingConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

export function GoogleWorkspaceHub({onNotify}: GoogleWorkspaceHubProps) {
  const {user, workspaceToken, connectWorkspace, clearWorkspaceToken} = useAuth();
  const [subTab, setSubTab] = useState<WorkspaceTab>('drive');
  const [connecting, setConnecting] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Drive & Picker State
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFilter, setDriveFilter] = useState<'all' | 'spreadsheets' | 'text'>('all');
  const [selectedDriveFile, setSelectedDriveFile] = useState<DriveFileItem | null>(null);
  const [drivePreviewText, setDrivePreviewText] = useState('');
  const [drivePreviewLoading, setDrivePreviewLoading] = useState(false);
  const [driveUploadName, setDriveUploadName] = useState(
    `davis_feed_importer_${new Date().toISOString().slice(0, 10)}.csv`,
  );
  const [importListName, setImportListName] = useState('');
  const [importListKind, setImportListKind] = useState<'enrich_dict' | 'ocr_whitelist'>('ocr_whitelist');

  // Google Sheets State
  const [sheetMeta, setSheetMeta] = useState<SpreadsheetMeta | null>(null);
  const [selectedTabTitle, setSelectedTabTitle] = useState('');
  const [sheetRows, setSheetRows] = useState<string[][]>([]);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [sheetRange, setSheetRange] = useState('A1:Z100');
  const [newSheetTitle, setNewSheetTitle] = useState(
    `Davis Porn Feed Importer — ${new Date().toISOString().slice(0, 10)}`,
  );
  const [sheetExportLimit, setSheetExportLimit] = useState('100');
  const [sheetImportColIdx, setSheetImportColIdx] = useState(0);
  const [sheetListName, setSheetListName] = useState('');
  const [sheetListKind, setSheetListKind] = useState<'enrich_dict' | 'ocr_whitelist'>('enrich_dict');

  // Gmail State
  const [gmailQuery, setGmailQuery] = useState('');
  const [gmailMessages, setGmailMessages] = useState<GmailMessageSummary[]>([]);
  const [gmailLoading, setGmailLoading] = useState(false);
  const [selectedMessage, setSelectedMessage] = useState<GmailMessageSummary | null>(null);
  const [emailTo, setEmailTo] = useState(user?.email || '');
  const [emailSubject, setEmailSubject] = useState('Raport Davis Porn Feed Importer');
  const [emailBody, setEmailBody] = useState('');

  const handleWorkspaceError = useCallback(
    (err: unknown) => {
      if (err instanceof WorkspaceAuthExpiredError) {
        clearWorkspaceToken();
        onNotify('Token Google Workspace wygasł. Połącz konto ponownie.', 'info');
        return;
      }
      onNotify((err as Error).message || 'Błąd komunikacji z Google Workspace.', 'err');
    },
    [clearWorkspaceToken, onNotify],
  );

  async function handleConnect() {
    setConnecting(true);
    try {
      await connectWorkspace();
      onNotify('Połączono z Google Workspace (Drive, Picker, Sheets, Gmail).', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setConnecting(false);
    }
  }

  async function executeConfirmation() {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      await pendingConfirm.onConfirm();
      setPendingConfirm(null);
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setConfirmBusy(false);
    }
  }

  // -------------------------------------------------------------------------
  // Drive & Picker Actions
  // -------------------------------------------------------------------------

  const loadDriveFiles = useCallback(
    async (qText = driveQuery, fType = driveFilter) => {
      if (!workspaceToken) return;
      setDriveLoading(true);
      try {
        const files = await listDriveFiles(workspaceToken, {query: qText, filterType: fType, pageSize: 25});
        setDriveFiles(files);
      } catch (err) {
        handleWorkspaceError(err);
      } finally {
        setDriveLoading(false);
      }
    },
    [workspaceToken, driveQuery, driveFilter, handleWorkspaceError],
  );

  useEffect(() => {
    if (workspaceToken && subTab === 'drive' && driveFiles.length === 0) {
      void loadDriveFiles('', 'all');
    }
  }, [workspaceToken, subTab, driveFiles.length, loadDriveFiles]);

  async function handleInspectDriveFile(file: DriveFileItem) {
    if (!workspaceToken) return;
    setSelectedDriveFile(file);
    setDrivePreviewText('');
    setImportListName(file.name.replace(/\.[^.]+$/, ''));
    setDrivePreviewLoading(true);
    try {
      const text = await readDriveFileText(workspaceToken, file.id, file.mimeType);
      setDrivePreviewText(text.slice(0, 20000));
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setDrivePreviewLoading(false);
    }
  }

  async function handleOpenPickerForDrive() {
    if (!workspaceToken) return;
    try {
      const picked = await openGooglePicker(workspaceToken, 'all');
      if (!picked) return;
      const item: DriveFileItem = {
        id: picked.id,
        name: picked.name,
        mimeType: picked.mimeType,
        webViewLink: picked.url,
      };
      if (picked.mimeType === 'application/vnd.google-apps.spreadsheet') {
        setSubTab('sheets');
        await loadSpreadsheetById(picked.id);
      } else {
        await handleInspectDriveFile(item);
      }
      onNotify(`Wybrano przez Google Picker: "${picked.name}".`, 'ok');
    } catch (err) {
      handleWorkspaceError(err);
    }
  }

  async function handleSaveDriveTextAsList() {
    const cleanName = importListName.trim();
    if (!cleanName || !drivePreviewText.trim()) {
      onNotify('Wybierz plik tekstowy/CSV i podaj nazwę listy.', 'err');
      return;
    }
    try {
      await apiFetch('/api/lists', {
        method: 'POST',
        body: JSON.stringify({
          kind: importListKind,
          name: cleanName,
          target_column: importListKind === 'ocr_whitelist' ? 'studio' : 'pornstars',
          items_text: drivePreviewText,
        }),
      });
      onNotify(`Zapisano zawartość z Drive jako listę "${cleanName}" w Akcjach Masowych.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  function requestUploadDbCsvToDrive() {
    if (!workspaceToken) return;
    const filename = driveUploadName.trim() || `davis_feed_importer_${Date.now()}.csv`;
    setPendingConfirm({
      title: 'Zapisać eksport CSV na Google Drive?',
      description: `Aplikacja wyeksportuje bieżące rekordy z bazy danych i utworzy nowy plik "${filename}" na Twoim Dysku Google.`,
      confirmLabel: 'Zapisz na Drive',
      onConfirm: async () => {
        const appToken = await getAuthToken();
        const res = await fetch('/api/export?format=csv', {
          headers: appToken ? {Authorization: `Bearer ${appToken}`} : {},
        });
        if (!res.ok) throw new Error(`Nie udało się pobrać eksportu CSV (${res.status}).`);
        const csvText = await res.text();
        const uploaded = await uploadCsvToDrive(workspaceToken, filename, csvText);
        onNotify(`Zapisano plik "${uploaded.name}" na Google Drive.`, 'ok');
        await loadDriveFiles();
      },
    });
  }

  function requestDeleteDriveFile(file: DriveFileItem) {
    if (!workspaceToken) return;
    setPendingConfirm({
      title: 'Usunąć plik z Google Drive?',
      description: `Plik "${file.name}" (ID: ${file.id}) zostanie trwale usunięty z Twojego Dysku Google. Tej operacji nie można cofnąć.`,
      confirmLabel: 'Usuń plik',
      danger: true,
      onConfirm: async () => {
        await deleteDriveFile(workspaceToken, file.id);
        if (selectedDriveFile?.id === file.id) {
          setSelectedDriveFile(null);
          setDrivePreviewText('');
        }
        onNotify(`Usunięto plik "${file.name}" z Google Drive.`, 'ok');
        await loadDriveFiles();
      },
    });
  }

  // -------------------------------------------------------------------------
  // Google Sheets Actions
  // -------------------------------------------------------------------------

  async function loadSpreadsheetById(spreadsheetId: string, rangeOverride?: string) {
    if (!workspaceToken) return;
    setSheetsLoading(true);
    try {
      const meta = await getSpreadsheetMetadata(workspaceToken, spreadsheetId);
      setSheetMeta(meta);
      const firstTab = meta.sheets[0]?.title || '';
      setSelectedTabTitle(firstTab);
      if (firstTab) {
        const vals = await readSpreadsheetRange(
          workspaceToken,
          spreadsheetId,
          firstTab,
          rangeOverride || sheetRange,
        );
        setSheetRows(vals);
      } else {
        setSheetRows([]);
      }
      onNotify(`Wczytano arkusz "${meta.title}" (${meta.sheets.length} zakładek).`, 'ok');
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setSheetsLoading(false);
    }
  }

  async function handlePickSpreadsheet() {
    if (!workspaceToken) return;
    try {
      const picked = await openGooglePicker(workspaceToken, 'spreadsheets');
      if (!picked) return;
      await loadSpreadsheetById(picked.id);
    } catch (err) {
      handleWorkspaceError(err);
    }
  }

  async function handleSelectSheetTab(tabTitle: string) {
    if (!workspaceToken || !sheetMeta) return;
    setSelectedTabTitle(tabTitle);
    setSheetsLoading(true);
    try {
      const vals = await readSpreadsheetRange(workspaceToken, sheetMeta.spreadsheetId, tabTitle, sheetRange);
      setSheetRows(vals);
    } catch (err) {
      handleWorkspaceError(err);
    } finally {
      setSheetsLoading(false);
    }
  }

  async function fetchDbMatrixForSheets(limitNum: number): Promise<(string | number)[][]> {
    const res = await apiFetch<{rows: Array<Record<string, unknown>>}>(
      `/api/videos?page=1&per_page=${Math.min(Math.max(limitNum, 1), 200)}&sort=updated_at&dir=desc`,
    );
    const records = res.rows || [];
    const headers = ['external_id', 'title', 'url', 'categories', 'pornstars', 'studio', 'channel', 'views', 'rate', 'api_status'];
    const matrix: (string | number)[][] = [headers];
    for (const r of records) {
      matrix.push(
        headers.map((col) => {
          const val = r[col];
          if (val === null || val === undefined) return '';
          if (typeof val === 'number') return val;
          return String(val);
        }),
      );
    }
    return matrix;
  }

  function requestCreateNewSheetFromDb() {
    if (!workspaceToken) return;
    const title = newSheetTitle.trim() || `Davis Porn Feed Importer ${new Date().toISOString().slice(0, 10)}`;
    const limitNum = Number(sheetExportLimit) || 100;
    setPendingConfirm({
      title: 'Utworzyć nowy arkusz Google Sheets z danymi z bazy?',
      description: `Powstanie nowy arkusz "${title}" zawierający do ${limitNum} najnowszych rekordów z bazy danych Davis Porn Feed Importer.`,
      confirmLabel: 'Utwórz arkusz',
      onConfirm: async () => {
        const matrix = await fetchDbMatrixForSheets(limitNum);
        const created = await createSpreadsheetWithRows(workspaceToken, title, 'Rekordy', matrix);
        await loadSpreadsheetById(created.spreadsheetId);
        onNotify(`Utworzono arkusz "${title}" (${created.updatedRows} wierszy).`, 'ok');
      },
    });
  }

  function requestWriteToCurrentSheet(mode: 'overwrite' | 'append') {
    if (!workspaceToken || !sheetMeta || !selectedTabTitle) return;
    const limitNum = Number(sheetExportLimit) || 100;
    setPendingConfirm({
      title:
        mode === 'overwrite'
          ? `Nadpisać zakładkę "${selectedTabTitle}"?`
          : `Dopisać wiersze do zakładki "${selectedTabTitle}"?`,
      description:
        mode === 'overwrite'
          ? `Istniejąca zawartość zakładki "${selectedTabTitle}" w arkuszu "${sheetMeta.title}" zostanie wyczyszczona i zastąpiona danymi z bazy (do ${limitNum} rekordów).`
          : `Do końca zakładki "${selectedTabTitle}" w arkuszu "${sheetMeta.title}" zostanie dopisanych do ${limitNum} rekordów z bazy.`,
      confirmLabel: mode === 'overwrite' ? 'Nadpisz dane' : 'Dopisz wiersze',
      danger: mode === 'overwrite',
      onConfirm: async () => {
        const matrix = await fetchDbMatrixForSheets(limitNum);
        const payload = mode === 'append' ? matrix.slice(1) : matrix;
        const written = await writeSpreadsheetRows(
          workspaceToken,
          sheetMeta.spreadsheetId,
          selectedTabTitle,
          payload,
          mode,
        );
        await handleSelectSheetTab(selectedTabTitle);
        onNotify(`Zapisano ${written} wierszy do zakładki "${selectedTabTitle}".`, 'ok');
      },
    });
  }

  const sheetColumnHeaders = useMemo(() => sheetRows[0] || [], [sheetRows]);
  const sheetDataRows = useMemo(() => sheetRows.slice(1), [sheetRows]);
  const sheetCols = useMemo<SmartColumnDef<string[]>[]>(
    () =>
      sheetColumnHeaders.map((cell, i) => ({
        key: `col_${i}`,
        label: cell || `Kolumna ${i + 1}`,
        defaultWidth: 155,
        sortValue: (row) => row[i] ?? '',
      })),
    [sheetColumnHeaders],
  );
  const sheetTable = useSmartTable({
    tableId: 'gworkspace_sheets_preview',
    columns: sheetCols,
    rows: sheetDataRows,
  });

  async function handleSaveSheetColumnAsList() {
    const cleanName = sheetListName.trim();
    if (!cleanName) {
      onNotify('Podaj nazwę listy przed zapisaniem.', 'err');
      return;
    }
    const items = sheetRows
      .slice(1)
      .map((row) => String(row[sheetImportColIdx] || '').trim())
      .filter(Boolean);
    if (!items.length) {
      onNotify('Wybrana kolumna arkusza nie zawiera żadnych niepustych wartości.', 'err');
      return;
    }
    try {
      await apiFetch('/api/lists', {
        method: 'POST',
        body: JSON.stringify({
          kind: sheetListKind,
          name: cleanName,
          target_column: sheetListKind === 'ocr_whitelist' ? 'studio' : 'pornstars',
          items_text: items.join('\n'),
        }),
      });
      setSheetListName('');
      onNotify(`Zapisano ${items.length} wartości z arkusza jako listę "${cleanName}".`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  // -------------------------------------------------------------------------
  // Gmail Actions
  // -------------------------------------------------------------------------

  const loadGmail = useCallback(
    async (qText = gmailQuery) => {
      if (!workspaceToken) return;
      setGmailLoading(true);
      try {
        const msgs = await listGmailMessages(workspaceToken, {query: qText, maxResults: 12});
        setGmailMessages(msgs);
        if (msgs.length > 0 && !selectedMessage) {
          setSelectedMessage(msgs[0]);
        }
      } catch (err) {
        handleWorkspaceError(err);
      } finally {
        setGmailLoading(false);
      }
    },
    [workspaceToken, gmailQuery, selectedMessage, handleWorkspaceError],
  );

  useEffect(() => {
    if (workspaceToken && subTab === 'gmail' && gmailMessages.length === 0) {
      void loadGmail('');
    }
  }, [workspaceToken, subTab, gmailMessages.length, loadGmail]);

  async function handleInsertStatsReport() {
    try {
      const stats = await apiFetch<VideoStats>('/api/stats');
      const lines = [
        `Raport bazy Davis Porn Feed Importer (${new Date().toLocaleString('pl-PL')}):`,
        `- Rekordy ogółem: ${stats.total_count.toLocaleString('pl-PL')}`,
        `- Aktywne: ${stats.active_count.toLocaleString('pl-PL')}`,
        `- Offline: ${(stats.offline_count || 0).toLocaleString('pl-PL')}`,
        `- Usunięte: ${stats.removed_count.toLocaleString('pl-PL')}`,
        `- Wideo HD: ${stats.hd_count.toLocaleString('pl-PL')}`,
      ];
      setEmailBody((prev) => (prev.trim() ? `${prev.trim()}\n\n${lines.join('\n')}` : lines.join('\n')));
      onNotify('Wstawiono aktualne statystyki bazy do treści wiadomości.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleSaveMessageUrlsAsList() {
    if (!selectedMessage) return;
    const lines = selectedMessage.bodyText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (!lines.length) {
      onNotify('Treść wiadomości nie zawiera fraz do zapisania.', 'err');
      return;
    }
    const listTitle = `Gmail: ${selectedMessage.subject.slice(0, 40)}`;
    try {
      await apiFetch('/api/lists', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'ocr_whitelist',
          name: listTitle,
          target_column: 'studio',
          items_text: lines.join('\n'),
        }),
      });
      onNotify(`Zapisano linie wiadomości jako whitelistę "${listTitle}".`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  function requestSendEmail() {
    if (!workspaceToken) return;
    if (!emailTo.trim() || !emailSubject.trim()) {
      onNotify('Wpisz adresata oraz temat wiadomości e-mail.', 'err');
      return;
    }
    setPendingConfirm({
      title: 'Wysłać wiadomość e-mail przez Gmail?',
      description: `Wiadomość zostanie wysłana z Twojego konta Gmail do "${emailTo.trim()}" z tematem "${emailSubject.trim()}".`,
      confirmLabel: 'Wyślij wiadomość',
      onConfirm: async () => {
        await sendGmailMessage(workspaceToken, {
          to: emailTo,
          subject: emailSubject,
          bodyText: emailBody,
        });
        onNotify(`Wysłano wiadomość do ${emailTo.trim()}.`, 'ok');
        await loadGmail();
      },
    });
  }

  // -------------------------------------------------------------------------
  // Render Gate if Workspace OAuth Token is Missing
  // -------------------------------------------------------------------------

  if (!workspaceToken) {
    return (
      <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-8">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Google Workspace (Drive, Picker, Sheets, Gmail)</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Połącz swoje konto Google, aby zezwolić aplikacji na przeglądanie plików za pomocą Google Picker, zapisywanie i
          odczyt danych w Google Drive oraz Google Sheets, a także odbieranie i wysyłanie raportów przez Gmail.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <GoogleSignInButton
            label="Połącz Google Workspace"
            loading={connecting}
            onClick={() => void handleConnect()}
          />
          <span className="text-xs text-slate-500">
            Dostęp wygasa automatycznie po zamknięciu karty i wymaga Twojej zgody przy każdym działaniu zapisującym lub usuwającym dane.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Sub-nav */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Google Workspace</h1>
          <p className="mt-1 text-sm text-slate-500">
            Wymiana plików z Google Drive i Google Picker, eksport/import Google Sheets oraz raporty e-mail przez Gmail.
          </p>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 text-xs no-scrollbar">
            <button
              type="button"
              onClick={() => setSubTab('drive')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'drive' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              Drive i Picker
            </button>
            <button
              type="button"
              onClick={() => setSubTab('sheets')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'sheets' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Google Sheets
            </button>
            <button
              type="button"
              onClick={() => setSubTab('gmail')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'gmail' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              Gmail
            </button>
          </div>
        </div>
      </div>

      {/* TAB 1: GOOGLE DRIVE & PICKER */}
      {subTab === 'drive' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Pliki na Google Drive</h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleOpenPickerForDrive()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Otwórz Google Picker
                </button>
                <button
                  type="button"
                  disabled={driveLoading}
                  onClick={() => void loadDriveFiles()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${driveLoading ? 'animate-spin' : ''}`} />
                  Odśwież
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={driveQuery}
                onChange={(e) => setDriveQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadDriveFiles(driveQuery, driveFilter);
                }}
                placeholder="Szukaj po nazwie pliku..."
                className="flex-1 min-w-[180px] rounded-md border border-slate-300 px-3 py-1.5 text-slate-900"
              />
              <select
                value={driveFilter}
                onChange={(e) => {
                  const next = e.target.value as 'all' | 'spreadsheets' | 'text';
                  setDriveFilter(next);
                  void loadDriveFiles(driveQuery, next);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                <option value="all">Wszystkie typy</option>
                <option value="spreadsheets">Arkusze Google</option>
                <option value="text">CSV / TXT / Dokumenty</option>
              </select>
              <button
                type="button"
                onClick={() => void loadDriveFiles(driveQuery, driveFilter)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" />
                Szukaj
              </button>
            </div>

            <div className="max-h-80 divide-y divide-slate-200 overflow-y-auto rounded-md border border-slate-200">
              {driveFiles.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  {driveLoading ? 'Wczytywanie plików...' : 'Brak plików pasujących do filtra.'}
                </p>
              ) : (
                driveFiles.map((file) => {
                  const safeLink = safeExternalUrl(file.webViewLink);
                  return (
                    <div
                      key={file.id}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${
                        selectedDriveFile?.id === file.id ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
                            setSubTab('sheets');
                            void loadSpreadsheetById(file.id);
                          } else {
                            void handleInspectDriveFile(file);
                          }
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p className="truncate font-medium text-slate-900">{file.name}</p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 tabular-nums">
                          {file.mimeType.replace('application/vnd.google-apps.', 'google/')}
                          {file.size ? ` · ${formatBytes(Number(file.size))}` : ''}
                        </p>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {safeLink && (
                          <a
                            href={safeLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Otwórz w Google Drive"
                            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => requestDeleteDriveFile(file)}
                          title="Usuń plik z Google Drive"
                          className="rounded p-1.5 text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Export DB CSV directly to Drive */}
            <div className="border-t border-slate-200 pt-4">
              <h3 className="text-xs font-semibold text-slate-900">Zapisz bieżącą bazę CSV na Google Drive</h3>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={driveUploadName}
                  onChange={(e) => setDriveUploadName(e.target.value)}
                  className="flex-1 min-w-0 rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900"
                />
                <button
                  type="button"
                  onClick={requestUploadDbCsvToDrive}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Wyślij CSV na Drive
                </button>
              </div>
            </div>
          </section>

          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {selectedDriveFile ? `Podgląd: ${selectedDriveFile.name}` : 'Podgląd pliku i import do Akcji Masowych'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Kliknij plik po lewej stronie lub wybierz go w Google Picker, aby wczytać treść jako zapisany słownik albo whitelistę OCR.
              </p>
            </div>

            {drivePreviewLoading ? (
              <p className="py-12 text-center text-xs text-slate-500">Pobieranie zawartości pliku...</p>
            ) : !selectedDriveFile ? (
              <p className="py-12 text-center text-xs text-slate-500">
                Nie wybrano pliku z Google Drive.
              </p>
            ) : (
              <>
                <textarea
                  rows={11}
                  value={drivePreviewText}
                  onChange={(e) => setDrivePreviewText(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-900"
                />

                <div className="grid grid-cols-1 gap-2 border-t border-slate-200 pt-3 sm:grid-cols-12">
                  <input
                    type="text"
                    value={importListName}
                    onChange={(e) => setImportListName(e.target.value)}
                    placeholder="Nazwa listy w studiu"
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 sm:col-span-5"
                  />
                  <select
                    value={importListKind}
                    onChange={(e) => setImportListKind(e.target.value as 'enrich_dict' | 'ocr_whitelist')}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 sm:col-span-4"
                  >
                    <option value="ocr_whitelist">Whitelista OCR</option>
                    <option value="enrich_dict">Słownik Auto-fill</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleSaveDriveTextAsList()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 sm:col-span-3 cursor-pointer"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    Zapisz listę
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: GOOGLE SHEETS */}
      {subTab === 'sheets' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-4">
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">1. Otwórz arkusz Google Sheets</h2>
              <button
                type="button"
                onClick={() => void handlePickSpreadsheet()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Wybierz arkusz przez Google Picker
              </button>

              {sheetMeta && (
                <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
                  <p className="font-semibold text-slate-900">{sheetMeta.title}</p>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">Zakładka arkusza</label>
                    <select
                      value={selectedTabTitle}
                      onChange={(e) => void handleSelectSheetTab(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      {sheetMeta.sheets.map((s) => (
                        <option key={s.sheetId} value={s.title}>
                          {s.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={sheetRange}
                      onChange={(e) => setSheetRange(e.target.value)}
                      placeholder="A1:Z100"
                      className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSelectSheetTab(selectedTabTitle)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
                    >
                      Wczytaj
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4">
              <h2 className="text-sm font-semibold text-slate-900">2. Eksportuj rekordy z bazy do Sheets</h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  placeholder="Tytuł nowego arkusza"
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 sm:col-span-2"
                />
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={sheetExportLimit}
                  onChange={(e) => setSheetExportLimit(e.target.value)}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={requestCreateNewSheetFromDb}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  <Table className="h-3.5 w-3.5" />
                  Utwórz nowy arkusz z bazy
                </button>

                {sheetMeta && selectedTabTitle && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => requestWriteToCurrentSheet('append')}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      Dopisz do zakładki
                    </button>
                    <button
                      type="button"
                      onClick={() => requestWriteToCurrentSheet('overwrite')}
                      className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      Nadpisz zakładkę
                    </button>
                  </div>
                )}
              </div>
            </div>

            {sheetRows.length > 1 && (
              <div className="space-y-2.5 border-t border-slate-200 pt-4">
                <h2 className="text-sm font-semibold text-slate-900">3. Zapisz kolumnę jako słownik</h2>
                <select
                  value={sheetImportColIdx}
                  onChange={(e) => setSheetImportColIdx(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  {sheetColumnHeaders.map((hdr, idx) => (
                    <option key={`${hdr}-${idx}`} value={idx}>
                      Kolumna {idx + 1}: {hdr || `(bez nagłówka)`}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={sheetListName}
                    onChange={(e) => setSheetListName(e.target.value)}
                    placeholder="Nazwa zapisanej listy"
                    className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <select
                    value={sheetListKind}
                    onChange={(e) => setSheetListKind(e.target.value as 'enrich_dict' | 'ocr_whitelist')}
                    className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    <option value="enrich_dict">Słownik</option>
                    <option value="ocr_whitelist">OCR</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveSheetColumnAsList()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  Importuj kolumnę do Akcji Masowych
                </button>
              </div>
            )}
          </section>

          <section className="rounded-lg border border-slate-200 bg-white lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {sheetMeta ? `${sheetMeta.title} — ${selectedTabTitle}` : 'Podgląd danych z Google Sheets'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {sheetRows.length > 0
                    ? `Wczytano ${sheetRows.length} wierszy (zakres ${sheetRange}).`
                    : 'Wybierz arkusz przez Google Picker lub utwórz nowy arkusz z rekordami bazy.'}
                </p>
              </div>
              {sheetCols.length > 0 && <SmartTableColumnsButton table={sheetTable} compact />}
            </div>

            {sheetsLoading ? (
              <p className="p-12 text-center text-xs text-slate-500">Wczytywanie komórek arkusza...</p>
            ) : sheetRows.length === 0 ? (
              <p className="p-12 text-center text-xs text-slate-500">Brak danych do wyświetlenia.</p>
            ) : (
              <div className="max-h-[540px] overflow-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50">
                    <tr className="border-b border-slate-200 text-slate-700">
                      {sheetCols.map((col) => (
                        <SmartTableTh key={col.key} table={sheetTable} colKey={col.key} />
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sheetTable.sortedRows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50/70">
                        {sheetCols.map((col, cIdx) => {
                          if (!sheetTable.isColumnVisible(col.key)) return null;
                          return (
                            <td key={col.key} className="max-w-[240px] truncate px-3.5 py-2 text-slate-700" title={row[cIdx] || ''}>
                              {row[cIdx] || '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: GMAIL */}
      {subTab === 'gmail' && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Skrzynka Gmail</h2>
              <button
                type="button"
                disabled={gmailLoading}
                onClick={() => void loadGmail()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${gmailLoading ? 'animate-spin' : ''}`} />
                Odśwież
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <input
                type="text"
                value={gmailQuery}
                onChange={(e) => setGmailQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadGmail(gmailQuery);
                }}
                placeholder="Szukaj w Gmail (np. from:..., subject:feed)..."
                className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-slate-900"
              />
              <button
                type="button"
                onClick={() => void loadGmail(gmailQuery)}
                className="rounded-md bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                Szukaj
              </button>
            </div>

            <div className="max-h-96 divide-y divide-slate-200 overflow-y-auto rounded-md border border-slate-200">
              {gmailMessages.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  {gmailLoading ? 'Pobieranie wiadomości...' : 'Brak wiadomości spełniających kryteria.'}
                </p>
              ) : (
                gmailMessages.map((msg) => (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => setSelectedMessage(msg)}
                    className={`block w-full px-3.5 py-2.5 text-left text-xs cursor-pointer ${
                      selectedMessage?.id === msg.id ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <p className="truncate font-semibold text-slate-900">{msg.subject}</p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">{msg.from}</p>
                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">{msg.snippet}</p>
                  </button>
                ))
              )}
            </div>
          </section>

          <section className="space-y-6 lg:col-span-7">
            {/* Message Viewer */}
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-slate-900">
                    {selectedMessage ? selectedMessage.subject : 'Podgląd wiadomości'}
                  </h2>
                  {selectedMessage && (
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      Od: {selectedMessage.from} · {selectedMessage.date}
                    </p>
                  )}
                </div>
                {selectedMessage && (
                  <button
                    type="button"
                    onClick={() => void handleSaveMessageUrlsAsList()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 shrink-0 cursor-pointer"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    Zapisz treść jako listę
                  </button>
                )}
              </div>

              <div className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                {selectedMessage ? selectedMessage.bodyText : 'Wybierz wiadomość ze skrzynki po lewej stronie.'}
              </div>
            </div>

            {/* Composer */}
            <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Wyślij raport lub powiadomienie przez Gmail</h2>
                <button
                  type="button"
                  onClick={() => void handleInsertStatsReport()}
                  className="rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  Wstaw statystyki bazy
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <label className="block font-medium text-slate-700">Odbiorca (Do)</label>
                  <input
                    type="email"
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                    placeholder="odbiorca@example.com"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Temat</label>
                  <input
                    type="text"
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Treść wiadomości</label>
                <textarea
                  rows={5}
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  placeholder="Wpisz treść wiadomości lub wstaw podsumowanie statystyk bazy..."
                  className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={requestSendEmail}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Wyślij przez Gmail
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Mandatory Confirmation Dialog for Mutating / Destructive Operations */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => !confirmBusy && setPendingConfirm(null)}
        >
          <div
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-slate-900">{pendingConfirm.title}</h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">{pendingConfirm.description}</p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setPendingConfirm(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => void executeConfirmation()}
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer ${
                  pendingConfirm.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {confirmBusy ? 'Wykonywanie...' : pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
