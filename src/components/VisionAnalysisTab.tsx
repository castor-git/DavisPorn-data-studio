import {BookmarkPlus, CheckSquare, FileUp, Film, Play, Save, ScanText, Trash2} from 'lucide-react';
import {ChangeEvent, useEffect, useState} from 'react';
import {parseKeywordRulesText} from '../../shared/keywordMappings';
import {apiFetch, safeExternalUrl} from '../api';
import {JobState, SavedListItem} from '../types';

type FillMode = 'only_empty' | 'append' | 'overwrite';

interface ScopeFilter {
  externalIds?: string[];
  q?: string;
  status?: string;
  maxRecords?: number;
}

interface VisionAnalysisTabProps {
  selectedExternalIds: string[];
  selectedCount: number;
  buildScopeFilter: (limitOverride?: string) => ScopeFilter | null;
  onJobEnqueued: (job: JobState) => void;
  onMappingsApplied?: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

interface InteractiveOcrItem {
  url: string;
  detected_texts: string[];
  matched_terms: string[];
  suggested_value: string;
  channel_matched_terms: string[];
  suggested_channel: string;
  matched_record: {
    external_id: string;
    title: string;
    studio: string;
    channel: string;
  } | null;
  error?: string;
  mapExternalId: string;
  mapValue: string;
  mapSecondaryValue: string;
  include: boolean;
}

function SideThumb({src, alt}: {src: string; alt: string}) {
  const [failed, setFailed] = useState(false);
  const safeSrc = safeExternalUrl(src);
  if (!safeSrc || failed) {
    return (
      <div className="flex h-24 w-40 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400">
        <Film className="h-5 w-5" />
      </div>
    );
  }
  return (
    <img
      src={safeSrc}
      alt={alt || 'Miniatura'}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-24 w-40 shrink-0 rounded border border-slate-200 bg-slate-100 object-cover"
    />
  );
}

export function VisionAnalysisTab({
  selectedExternalIds,
  selectedCount,
  buildScopeFilter,
  onJobEnqueued,
  onMappingsApplied,
  onNotify,
}: VisionAnalysisTabProps) {
  const [visionSource, setVisionSource] = useState<'records' | 'urls'>('records');

  // Whitelist + target studio/channel columns
  const [whitelistText, setWhitelistText] = useState('');
  const [targetColumn, setTargetColumn] = useState('studio');
  const [autoCreate, setAutoCreate] = useState(true);
  const [flexibleMatch, setFlexibleMatch] = useState(true);

  // Secondary field (e.g., channel alongside studio)
  const [useSecondaryColumn, setUseSecondaryColumn] = useState(true);
  const [secondaryColumn, setSecondaryColumn] = useState('channel');
  const [secondaryWhitelistText, setSecondaryWhitelistText] = useState('');

  // Saved OCR whitelists
  const [savedWhitelists, setSavedWhitelists] = useState<SavedListItem[]>([]);
  const [selectedListId, setSelectedListId] = useState('');
  const [newListName, setNewListName] = useState('');
  const [savingList, setSavingList] = useState(false);

  // URL input + interactive side-by-side results (shared across selected records & URL list)
  const [urlsInputText, setUrlsInputText] = useState('');
  const [analyzingInteractive, setAnalyzingInteractive] = useState(false);
  const [interactiveRows, setInteractiveRows] = useState<InteractiveOcrItem[]>([]);
  const [savingMappings, setSavingMappings] = useState(false);

  // Batch queue options for DB records
  const [fillMode, setFillMode] = useState<FillMode>('only_empty');
  const [maxRecords, setMaxRecords] = useState('50');
  const [enqueuingOcr, setEnqueuingOcr] = useState(false);

  async function refreshSavedWhitelists() {
    try {
      const res = await apiFetch<{lists: SavedListItem[]}>('/api/lists?kind=ocr_whitelist');
      setSavedWhitelists(res.lists || []);
    } catch {
      // ignore initial offline error
    }
  }

  useEffect(() => {
    void refreshSavedWhitelists();
  }, []);

  async function handleSaveWhitelist() {
    const cleanName = newListName.trim();
    if (!cleanName) {
      onNotify('Podaj nazwę whitelisty przed zapisaniem.', 'err');
      return;
    }
    if (!whitelistText.trim()) {
      onNotify('Whitelista jest pusta.', 'err');
      return;
    }
    setSavingList(true);
    try {
      const res = await apiFetch<{lists: SavedListItem[]}>('/api/lists', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'ocr_whitelist',
          name: cleanName,
          target_column: targetColumn.trim().toLowerCase() || 'studio',
          items_text: whitelistText,
        }),
      });
      setSavedWhitelists(res.lists || []);
      const saved = (res.lists || []).find((l) => l.name.toLowerCase() === cleanName.toLowerCase());
      if (saved) setSelectedListId(String(saved.id));
      setNewListName('');
      onNotify(`Zapisano whitelistę "${cleanName}".`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingList(false);
    }
  }

  function handleLoadWhitelist(idStr: string) {
    setSelectedListId(idStr);
    const found = savedWhitelists.find((l) => String(l.id) === idStr);
    if (!found) return;
    setWhitelistText(found.items_text);
    if (found.target_column) setTargetColumn(found.target_column);
    onNotify(`Wczytano whitelistę "${found.name}".`, 'info');
  }

  async function handleDeleteWhitelist() {
    if (!selectedListId) return;
    try {
      await apiFetch(`/api/lists/${selectedListId}`, {method: 'DELETE'});
      setSelectedListId('');
      await refreshSavedWhitelists();
      onNotify('Usunięto zapisaną whitelistę OCR.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function readTextFile(e: ChangeEvent<HTMLInputElement>, setter: (text: string) => void) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onNotify('Plik przekracza limit 2 MB.', 'err');
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      setter(text);
      onNotify(`Wczytano dane z pliku "${file.name}".`, 'ok');
    } catch (err) {
      onNotify(`Nie udało się odczytać pliku: ${(err as Error).message}`, 'err');
    } finally {
      e.target.value = '';
    }
  }

  function parsedWhitelist(): string[] {
    return parseKeywordRulesText(whitelistText);
  }

  function parsedSecondaryWhitelist(): string[] {
    return parseKeywordRulesText(secondaryWhitelistText);
  }

  async function handleAnalyzeInteractive() {
    const candidates = parsedWhitelist();
    const secCandidates = useSecondaryColumn ? parsedSecondaryWhitelist() : [];
    const reusePrimaryForChannel = useSecondaryColumn && secCandidates.length === 0;

    let payload: Record<string, unknown>;
    if (visionSource === 'urls') {
      const urls = urlsInputText
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.startsWith('http://') || s.startsWith('https://'));

      if (!urls.length) {
        onNotify('Wklej lub wgraj z pliku co najmniej jeden adres URL miniatury (http/https).', 'err');
        return;
      }
      payload = {
        urls,
        candidates,
        channelCandidates: secCandidates,
        reusePrimaryForChannel,
        flexibleMatch,
      };
    } else {
      const filter = buildScopeFilter('20');
      if (!filter) return;
      payload = {
        externalIds: selectedExternalIds.length > 0 ? selectedExternalIds.slice(0, 20) : undefined,
        filter,
        candidates,
        channelCandidates: secCandidates,
        reusePrimaryForChannel,
        flexibleMatch,
      };
    }

    setAnalyzingInteractive(true);
    try {
      const res = await apiFetch<{
        analyzed_count: number;
        results: Array<{
          url: string;
          detected_texts: string[];
          matched_terms: string[];
          suggested_value: string;
          channel_matched_terms: string[];
          suggested_channel: string;
          matched_record: {
            external_id: string;
            title: string;
            studio: string;
            channel: string;
          } | null;
          error?: string;
        }>;
      }>('/api/bulk/ocr/analyze-urls', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const mapped: InteractiveOcrItem[] = (res.results || []).map((r) => {
        const primaryVal = r.suggested_value || '';
        const channelVal = r.suggested_channel || '';
        const hasWhitelistHit = r.matched_terms.length > 0 || r.channel_matched_terms.length > 0;
        return {
          ...r,
          mapExternalId: r.matched_record?.external_id || '',
          mapValue: primaryVal,
          mapSecondaryValue: useSecondaryColumn ? channelVal : '',
          include: Boolean(
            r.matched_record?.external_id &&
              !r.error &&
              (hasWhitelistHit || primaryVal || channelVal),
          ),
        };
      });

      setInteractiveRows(mapped);
      const hitCount = mapped.filter(
        (m) => m.matched_terms.length > 0 || m.channel_matched_terms.length > 0,
      ).length;
      onNotify(
        `Przeanalizowano ${mapped.length} miniatur (Vision OCR) · Dopasowań z whitelisty: ${hitCount}.`,
        'ok',
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setAnalyzingInteractive(false);
    }
  }

  function updateInteractiveRow(idx: number, patch: Partial<InteractiveOcrItem>) {
    setInteractiveRows((prev) => prev.map((row, i) => (i === idx ? {...row, ...patch} : row)));
  }

  function toggleAllInteractive(checked: boolean) {
    setInteractiveRows((prev) =>
      prev.map((row) => ({
        ...row,
        include: checked && Boolean(row.mapExternalId.trim() && (row.mapValue.trim() || row.mapSecondaryValue.trim())),
      })),
    );
  }

  async function handleApplyInteractiveMappings() {
    const safeCol = targetColumn.trim().toLowerCase() || 'studio';
    const safeSecCol = useSecondaryColumn ? secondaryColumn.trim().toLowerCase() : '';
    const updates = interactiveRows
      .filter(
        (r) =>
          r.include &&
          r.mapExternalId.trim() &&
          (r.mapValue.trim() || (safeSecCol && r.mapSecondaryValue.trim())),
      )
      .map((r) => ({
        externalId: r.mapExternalId.trim(),
        value: r.mapValue.trim() || undefined,
        secondaryValue: safeSecCol && r.mapSecondaryValue.trim() ? r.mapSecondaryValue.trim() : undefined,
      }));

    if (!updates.length) {
      onNotify('Zaznacz co najmniej jeden wiersz z uzupełnionym ID rekordu oraz wartością do zapisania.', 'err');
      return;
    }

    setSavingMappings(true);
    try {
      const res = await apiFetch<{target_column: string; secondary_column?: string; updated_count: number}>(
        '/api/bulk/ocr/apply-mappings',
        {
          method: 'POST',
          body: JSON.stringify({
            targetColumn: safeCol,
            secondaryColumn: safeSecCol || undefined,
            autoCreateColumn: autoCreate,
            updates,
          }),
        },
      );
      const updatedCols = res.secondary_column
        ? `'${res.target_column}' i '${res.secondary_column}'`
        : `'${res.target_column}'`;
      onNotify(`Zaktualizowano ${updatedCols} w ${res.updated_count} rekordach bazy.`, 'ok');
      onMappingsApplied?.();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingMappings(false);
    }
  }

  async function handleStartDbOcr() {
    const candidates = parsedWhitelist();
    if (!candidates.length) {
      onNotify('Whitelista nazw do OCR jest pusta.', 'err');
      return;
    }
    const rawSecCandidates = parsedSecondaryWhitelist();
    const safeSecondaryCol = useSecondaryColumn ? secondaryColumn.trim().toLowerCase() : '';
    const effectiveSecCandidates =
      useSecondaryColumn && safeSecondaryCol
        ? rawSecCandidates.length > 0
          ? rawSecCandidates
          : candidates
        : [];
    const filter = buildScopeFilter(maxRecords);
    if (!filter) return;
    setEnqueuingOcr(true);
    try {
      const job = await apiFetch<JobState>('/api/bulk/ocr/start', {
        method: 'POST',
        body: JSON.stringify({
          candidates,
          targetColumn: targetColumn.trim().toLowerCase() || 'studio',
          secondaryColumn: safeSecondaryCol || undefined,
          secondaryCandidates: effectiveSecCandidates.length ? effectiveSecCandidates : undefined,
          autoCreateColumn: autoCreate,
          fillMode,
          flexibleMatch,
          filter,
        }),
      });
      onJobEnqueued(job);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setEnqueuingOcr(false);
    }
  }

  const safePrimaryLabel = targetColumn.trim().toLowerCase() || 'studio';
  const safeSecondaryLabel = useSecondaryColumn ? secondaryColumn.trim().toLowerCase() || 'channel' : '';
  const readyToApplyCount = interactiveRows.filter(
    (r) =>
      r.include &&
      r.mapExternalId.trim() &&
      (r.mapValue.trim() || (safeSecondaryLabel && r.mapSecondaryValue.trim())),
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Vision Analysis (Gemini Vision OCR miniatur)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Wykonuje OCR na miniaturach wybranych filmów lub liście URL-i i porównuje wyodrębniony tekst z whitelistą,
            sugerując aktualizacje pól <span className="font-mono">studio</span> i{' '}
            <span className="font-mono">channel</span>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
          <button
            type="button"
            onClick={() => setVisionSource('records')}
            className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              visionSource === 'records' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {selectedCount > 0 ? `Wybrane rekordy (${selectedCount})` : 'Rekordy z bazy'}
          </button>
          <button
            type="button"
            onClick={() => setVisionSource('urls')}
            className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              visionSource === 'urls' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Lista URL-i miniatur
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* LEFT COLUMN: Configuration */}
        <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          {visionSource === 'urls' && (
            <div className="space-y-2 border-b border-slate-200 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">1. Lista URL-i miniatur (maks. 20 naraz)</h3>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0">
                  <FileUp className="h-3.5 w-3.5" />
                  Wgraj .txt / .csv
                  <input
                    type="file"
                    accept=".txt,.csv"
                    onChange={(e) => void readTextFile(e, setUrlsInputText)}
                    className="sr-only"
                  />
                </label>
              </div>
              <textarea
                rows={4}
                value={urlsInputText}
                onChange={(e) => setUrlsInputText(e.target.value)}
                placeholder={'https://example.com/thumb1.jpg\nhttps://example.com/thumb2.jpg'}
                className="w-full rounded-md border border-slate-300 p-2.5 font-mono text-xs text-slate-900"
              />
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {visionSource === 'urls' ? '2. Whitelista (Studio / Kanał)' : '1. Whitelista nazw (Studio / Kanał)'}
              </h3>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0">
                <FileUp className="h-3.5 w-3.5" />
                Wczytaj z pliku (.txt / .csv)
                <input
                  type="file"
                  accept=".txt,.csv"
                  onChange={(e) => void readTextFile(e, setWhitelistText)}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedListId}
                onChange={(e) => handleLoadWhitelist(e.target.value)}
                className="flex-1 min-w-[180px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">— Wczytaj zapisaną whitelistę ({savedWhitelists.length}) —</option>
                {savedWhitelists.map((item) => (
                  <option key={item.id} value={String(item.id)}>
                    {item.name}
                    {item.target_column ? ` → ${item.target_column}` : ''}
                  </option>
                ))}
              </select>
              {selectedListId && (
                <button
                  type="button"
                  onClick={() => void handleDeleteWhitelist()}
                  title="Usuń zapisaną whitelistę"
                  className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Usuń
                </button>
              )}
            </div>

            <p className="text-xs text-slate-500">
              Porównuje odczyt OCR z listą studiów lub znaków wodnych. Obsługuje aliasy:{' '}
              <span className="font-mono">wzorzec =&gt; Nazwa docelowa</span>.
            </p>
            <textarea
              rows={5}
              value={whitelistText}
              onChange={(e) => setWhitelistText(e.target.value)}
              placeholder={'np.\nBrazzers\nbrazzers.com => Brazzers\nRK => Reality Kings\nVixen\nTushy'}
              className="w-full rounded-md border border-slate-300 p-2.5 font-mono text-xs text-slate-900"
            />

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Nazwa do zapisu (np. Główne studia)"
                className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
              <button
                type="button"
                disabled={savingList}
                onClick={() => void handleSaveWhitelist()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                {savingList ? 'Zapisywanie...' : 'Zapisz listę'}
              </button>
            </div>
          </div>

          <div className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="text-sm font-semibold text-slate-900">Pola docelowe (studio / channel) i opcje OCR</h3>

            <div>
              <label className="block text-xs font-medium text-slate-700">Główne pole do aktualizacji</label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  value={targetColumn}
                  onChange={(e) => setTargetColumn(e.target.value)}
                  placeholder="studio"
                  className="flex-1 rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                />
                {(['studio', 'channel', 'tags'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTargetColumn(preset)}
                    className="rounded-md border border-slate-200 px-2.5 py-2 font-mono text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Dual-field studio + channel mapping */}
            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3 space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useSecondaryColumn}
                  onChange={(e) => setUseSecondaryColumn(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                Sugeruj i aktualizuj także drugie pole (domyślnie channel)
              </label>

              {useSecondaryColumn && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={secondaryColumn}
                      onChange={(e) => setSecondaryColumn(e.target.value)}
                      placeholder="channel"
                      className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                    />
                    {(['channel', 'studio', 'tags'] as const).map((preset) => (
                      <button
                        key={`sec-${preset}`}
                        type="button"
                        onClick={() => setSecondaryColumn(preset)}
                        className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        const found = savedWhitelists.find((l) => String(l.id) === e.target.value);
                        if (found) setSecondaryWhitelistText(found.items_text);
                      }}
                      className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800"
                    >
                      <option value="">— Opcjonalna osobna whitelista dla 2. pola —</option>
                      {savedWhitelists.map((item) => (
                        <option key={`sec-list-${item.id}`} value={String(item.id)}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 shrink-0">
                      <FileUp className="h-3 w-3" />
                      Plik
                      <input
                        type="file"
                        accept=".txt,.csv"
                        onChange={(e) => void readTextFile(e, setSecondaryWhitelistText)}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  <textarea
                    rows={2}
                    value={secondaryWhitelistText}
                    onChange={(e) => setSecondaryWhitelistText(e.target.value)}
                    placeholder="Pozostaw puste, aby porównywać z główną whitelistą powyżej, lub wpisz dedykowaną listę kanałów..."
                    className="w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-xs text-slate-900"
                  />
                </div>
              )}
            </div>

            {visionSource === 'records' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Tryb zapisu (kolejka)</label>
                  <select
                    value={fillMode}
                    onChange={(e) => setFillMode(e.target.value as FillMode)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    <option value="only_empty">Tylko gdy pusta</option>
                    <option value="append">Dopisz po przecinku</option>
                    <option value="overwrite">Nadpisz istniejącą</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Maks. rekordów (kolejka)</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={maxRecords}
                    onChange={(e) => setMaxRecords(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2 pt-1 text-xs text-slate-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={flexibleMatch}
                  onChange={(e) => setFlexibleMatch(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                Elastyczne dopasowanie (ignoruj wielkość liter, spacje i domeny .com/.net)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCreate}
                  onChange={(e) => setAutoCreate(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                Utwórz automatycznie kolumnę w schemacie bazy, jeśli nie istnieje
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              disabled={analyzingInteractive}
              onClick={() => void handleAnalyzeInteractive()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-900 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanText className="h-3.5 w-3.5" />
              {analyzingInteractive
                ? 'Analiza Vision OCR...'
                : visionSource === 'urls'
                  ? 'Analizuj URL-e (Vision OCR)'
                  : selectedCount > 0
                    ? `Analizuj miniatury wybranych (${Math.min(selectedCount, 20)})`
                    : 'Analizuj i sugeruj (do 20 miniatur)'}
            </button>

            {visionSource === 'records' && (
              <button
                type="button"
                disabled={enqueuingOcr}
                onClick={() => void handleStartDbOcr()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                {enqueuingOcr ? 'Dodawanie...' : 'Dodaj OCR do kolejki'}
              </button>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Side-by-side OCR Viewer & Studio/Channel Suggestions */}
        <section className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Wyniki OCR obok miniatur i sugerowane aktualizacje ({safePrimaryLabel}
                {safeSecondaryLabel ? ` / ${safeSecondaryLabel}` : ''})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {interactiveRows.length > 0
                  ? `Przeanalizowano: ${interactiveRows.length} · Zaznaczono do zapisu: ${readyToApplyCount}`
                  : 'Uruchom analizę po lewej stronie, aby porównać odczytany tekst z whitelistą i zastosować sugestie.'}
              </p>
            </div>
            {interactiveRows.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleAllInteractive(readyToApplyCount < interactiveRows.length)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  {readyToApplyCount < interactiveRows.length ? 'Zaznacz wszystkie' : 'Odznacz'}
                </button>
                <button
                  type="button"
                  disabled={savingMappings || readyToApplyCount === 0}
                  onClick={() => void handleApplyInteractiveMappings()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingMappings ? 'Zapisywanie...' : `Zastosuj aktualizacje (${readyToApplyCount})`}
                </button>
              </div>
            )}
          </div>

          {interactiveRows.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500 space-y-2">
              <p>
                {visionSource === 'records'
                  ? selectedCount > 0
                    ? `Masz wybranych ${selectedCount} rekordów. Wpisz lub wgraj whitelistę studiów/kanałów i kliknij "Analizuj miniatury wybranych", aby wygenerować sugestie aktualizacji.`
                    : 'Wybierz rekordy z bazy (lub pozostaw zakres ogólny), podaj whitelistę nazw i uruchom analizę Vision OCR.'
                  : 'Wklej lub wgraj listę URL-i miniatur po lewej stronie i kliknij "Analizuj URL-e (Vision OCR)".'}
              </p>
              <p className="text-[11px] text-slate-400">
                Dla dużych zbiorów (do 500 rekordów) użyj przycisku „Dodaj OCR do kolejki”, który generuje raport JSON i punkt przywracania.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {interactiveRows.map((item, idx) => (
                <div key={`${item.url || idx}-${idx}`} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
                  {/* Left: Thumbnail */}
                  <div className="space-y-1.5 shrink-0">
                    <SideThumb src={item.url} alt={item.matched_record?.title || `Miniatura ${idx + 1}`} />
                    <p className="w-40 truncate font-mono text-[10px] text-slate-400" title={item.url}>
                      {item.url || 'brak URL'}
                    </p>
                  </div>

                  {/* Right: OCR Text + Studio/Channel Suggestions */}
                  <div className="min-w-0 flex-1 space-y-2 text-xs">
                    {item.matched_record && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="truncate font-medium text-slate-900" title={item.matched_record.title}>
                          {item.matched_record.title}
                        </p>
                        <span className="font-mono text-[11px] text-slate-500">
                          {item.matched_record.external_id}
                        </span>
                      </div>
                    )}

                    {(item.matched_record?.studio || item.matched_record?.channel) && (
                      <p className="text-[11px] text-slate-500">
                        Obecnie w bazie:{' '}
                        <span className="font-mono text-slate-700">
                          studio={item.matched_record.studio || '—'} · channel={item.matched_record.channel || '—'}
                        </span>
                      </p>
                    )}

                    {item.error ? (
                      <p className="text-red-600">Błąd analizy: {item.error}</p>
                    ) : (
                      <>
                        <div>
                          <span className="font-medium text-slate-700">Wyodrębniony tekst (OCR): </span>
                          <span className="font-mono text-slate-900">
                            {item.detected_texts.length > 0 ? item.detected_texts.join(' | ') : 'brak tekstu'}
                          </span>
                        </div>

                        {(item.matched_terms.length > 0 || item.channel_matched_terms.length > 0) && (
                          <p className="font-medium text-emerald-700">
                            Dopasowano z whitelisty:{' '}
                            {Array.from(new Set([...item.matched_terms, ...item.channel_matched_terms])).join(', ')}
                          </p>
                        )}
                      </>
                    )}

                    {/* Editable Mapping Controls */}
                    <div className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-2 sm:grid-cols-12 sm:items-center">
                      <label className="inline-flex items-center gap-1.5 sm:col-span-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.include}
                          onChange={(e) => updateInteractiveRow(idx, {include: e.target.checked})}
                          className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                        <span className="text-slate-700">Zapisz</span>
                      </label>
                      <div className={useSecondaryColumn ? 'sm:col-span-3' : 'sm:col-span-4'}>
                        <input
                          type="text"
                          value={item.mapExternalId}
                          onChange={(e) => updateInteractiveRow(idx, {mapExternalId: e.target.value})}
                          placeholder="ID rekordu"
                          className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] text-slate-900"
                        />
                      </div>
                      <div className={useSecondaryColumn ? 'sm:col-span-4' : 'sm:col-span-6'}>
                        <input
                          type="text"
                          value={item.mapValue}
                          onChange={(e) => updateInteractiveRow(idx, {mapValue: e.target.value})}
                          placeholder={`Sugestia '${safePrimaryLabel}'`}
                          className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                      {useSecondaryColumn && (
                        <div className="sm:col-span-3">
                          <input
                            type="text"
                            value={item.mapSecondaryValue}
                            onChange={(e) => updateInteractiveRow(idx, {mapSecondaryValue: e.target.value})}
                            placeholder={`Sugestia '${safeSecondaryLabel}'`}
                            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
