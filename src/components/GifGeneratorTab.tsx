import {Download, FileUp, Film, Play, RefreshCw, Sparkles} from 'lucide-react';
import {ChangeEvent, useState} from 'react';
import {apiFetch, formatBytes} from '../api';
import {JobState, SchemaColumn} from '../types';

interface GifGeneratorTabProps {
  columns: SchemaColumn[];
  selectedExternalIds: string[];
  buildScopeFilter: (limitOverride?: string) => {
    externalIds?: string[];
    q?: string;
    status?: string;
    maxRecords?: number;
  } | null;
  onJobEnqueued: (job: JobState) => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

interface ProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  codec: string;
  hasAudio: boolean;
  resolvedUrl?: string;
}

interface GifPreviewResult {
  gifDataUrl: string;
  filename: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  sourceDurationSec: number;
  sizeBytes: number;
}

export function GifGeneratorTab({
  columns,
  selectedExternalIds,
  buildScopeFilter,
  onJobEnqueued,
  onNotify,
}: GifGeneratorTabProps) {
  const [sourceMode, setSourceMode] = useState<'records' | 'file' | 'urls'>('records');
  const [videoColumn, setVideoColumn] = useState('preview_url');
  const [previewRecordId, setPreviewRecordId] = useState('');
  const [urlsText, setUrlsText] = useState('');
  const [videoFile, setVideoFile] = useState<File | null>(null);

  // GIF Generator controls
  const [startSec, setStartSec] = useState('0');
  const [durationSec, setDurationSec] = useState('4');
  const [segmentsCount, setSegmentsCount] = useState('1');
  const [fps, setFps] = useState('12');
  const [width, setWidth] = useState('480');
  const [speed, setSpeed] = useState('1');
  const [boomerang, setBoomerang] = useState(false);
  const [captionText, setCaptionText] = useState('');
  const [captionPos, setCaptionPos] = useState<'bottom' | 'top'>('bottom');
  const [watermarkText, setWatermarkText] = useState('');
  const [watermarkPos, setWatermarkPos] = useState<'bottom_right' | 'bottom_left' | 'top_right' | 'top_left'>('bottom_right');
  const [watermarkOpacity, setWatermarkOpacity] = useState('0.75');

  // Batch output options
  const [maxRecords, setMaxRecords] = useState('25');
  const [saveToColumn, setSaveToColumn] = useState('');

  // Probe & Preview state
  const [probing, setProbing] = useState(false);
  const [probeInfo, setProbeInfo] = useState<ProbeInfo | null>(null);
  const [rendering, setRendering] = useState(false);
  const [previewResult, setPreviewResult] = useState<GifPreviewResult | null>(null);
  const [enqueuing, setEnqueuing] = useState(false);

  const videoCandidateColumns = Array.from(
    new Set(['preview_url', 'video_url', 'mp4_url', ...columns.map((c) => c.col_name)]),
  );

  function buildGifOptions() {
    return {
      startSec: Math.max(0, Number(startSec) || 0),
      durationSec: Math.max(0.5, Math.min(15, Number(durationSec) || 4)),
      segmentsCount: Math.max(1, Math.min(6, Number(segmentsCount) || 1)),
      fps: Math.max(6, Math.min(24, Number(fps) || 12)),
      width: Math.max(160, Math.min(800, Number(width) || 480)),
      speed: Math.max(0.5, Math.min(2.5, Number(speed) || 1)),
      boomerang,
      captionText: captionText.trim(),
      captionPos,
      watermarkText: watermarkText.trim(),
      watermarkPos,
      watermarkOpacity: Math.max(0.2, Math.min(1, Number(watermarkOpacity) || 0.75)),
    };
  }

  async function handleReadUrlListFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setUrlsText(text);
      onNotify(`Wczytano listę URL z pliku "${file.name}".`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      e.target.value = '';
    }
  }

  function resolveSinglePreviewSource(): {url?: string; externalId?: string} | null {
    if (sourceMode === 'urls') {
      const firstUrl = urlsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((s) => /^https?:\/\//i.test(s));
      if (!firstUrl) {
        onNotify('Wklej co najmniej jeden bezpośredni adres URL pliku wideo (.mp4 / .webm).', 'err');
        return null;
      }
      return {url: firstUrl};
    }
    const targetExtId = previewRecordId.trim() || selectedExternalIds[0] || '';
    if (!targetExtId) {
      onNotify('Wybierz rekord w Eksploratorze/Pickerze albo wpisz ID rekordu do podglądu.', 'err');
      return null;
    }
    return {externalId: targetExtId};
  }

  async function handleProbeVideo() {
    setProbing(true);
    try {
      let info: ProbeInfo;
      if (sourceMode === 'file') {
        if (!videoFile) {
          onNotify('Wybierz plik wideo (.mp4, .webm, .mov).', 'err');
          return;
        }
        const fd = new FormData();
        fd.append('video', videoFile);
        info = await apiFetch<ProbeInfo>('/api/gifs/probe', {method: 'POST', body: fd});
      } else {
        const src = resolveSinglePreviewSource();
        if (!src) return;
        info = await apiFetch<ProbeInfo>('/api/gifs/probe', {
          method: 'POST',
          body: JSON.stringify({
            ...src,
            videoColumn,
          }),
        });
      }
      setProbeInfo(info);
      onNotify(
        `Wykryto wideo: ${info.width}×${info.height}, ${info.durationSec}s (${info.codec}).`,
        'ok',
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setProbing(false);
    }
  }

  async function handleRenderSinglePreview() {
    setRendering(true);
    try {
      const options = buildGifOptions();
      let res: GifPreviewResult;
      if (sourceMode === 'file') {
        if (!videoFile) {
          onNotify('Wybierz plik wideo (.mp4, .webm, .mov).', 'err');
          return;
        }
        const fd = new FormData();
        fd.append('video', videoFile);
        fd.append('options', JSON.stringify(options));
        res = await apiFetch<GifPreviewResult>('/api/gifs/preview', {method: 'POST', body: fd});
      } else {
        const src = resolveSinglePreviewSource();
        if (!src) return;
        res = await apiFetch<GifPreviewResult>('/api/gifs/preview', {
          method: 'POST',
          body: JSON.stringify({
            ...src,
            videoColumn,
            options,
          }),
        });
      }
      setPreviewResult(res);
      if (res.sourceDurationSec > 0 && !probeInfo) {
        setProbeInfo({
          durationSec: res.sourceDurationSec,
          width: res.width,
          height: res.height,
          codec: 'video',
          hasAudio: false,
        });
      }
      onNotify(`Wygenerowano GIF (${res.width}×${res.height}, ${formatBytes(res.sizeBytes)}).`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setRendering(false);
    }
  }

  async function handleStartBatchGifs() {
    if (sourceMode === 'file') {
      onNotify('Tryb pliku lokalnego służy do pojedynczego podglądu i eksportu GIF. Do generowania masowego użyj rekordów z bazy lub listy URL.', 'info');
      return;
    }

    const urlsList = urlsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const filter =
      sourceMode === 'records'
        ? buildScopeFilter(maxRecords)
        : {maxRecords: Math.max(1, Math.min(60, Number(maxRecords) || 30))};

    if (!filter) return;

    if (sourceMode === 'urls' && urlsList.length === 0) {
      onNotify('Wklej co najmniej jeden adres URL wideo do masowej konwersji.', 'err');
      return;
    }

    setEnqueuing(true);
    try {
      const job = await apiFetch<JobState>('/api/gifs/batch/start', {
        method: 'POST',
        body: JSON.stringify({
          source: sourceMode === 'urls' ? 'urls' : 'records',
          videoColumn,
          urlsList,
          saveToColumn: saveToColumn.trim().toLowerCase() || undefined,
          options: buildGifOptions(),
          filter,
        }),
      });
      onJobEnqueued(job);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setEnqueuing(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
      {/* Left Configuration Column */}
      <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">1. Źródło materiałów wideo</h2>
          <div className="mt-3 flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSourceMode('records')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                sourceMode === 'records' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Rekordy z bazy
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('file')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                sourceMode === 'file' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Plik wideo (.mp4)
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('urls')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                sourceMode === 'urls' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Lista adresów URL
            </button>
          </div>

          {sourceMode === 'records' && (
            <div className="mt-3 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium text-slate-700">Kolumna z bezpośrednim MP4 / WebM</label>
                  <select
                    value={videoColumn}
                    onChange={(e) => setVideoColumn(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900"
                  >
                    {videoCandidateColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700">ID rekordu do podglądu (opcjonalnie)</label>
                  <input
                    type="text"
                    value={previewRecordId}
                    onChange={(e) => setPreviewRecordId(e.target.value)}
                    placeholder={selectedExternalIds[0] || 'np. 12345 lub zostaw pierwszy zaznaczony'}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Wskazówka: feedy KVS / XVideos zawierają krótkie MP4 w kolumnie <span className="font-mono">preview_url</span>.
              </p>
            </div>
          )}

          {sourceMode === 'file' && (
            <div className="mt-3 space-y-2 text-xs">
              <label className="block font-medium text-slate-700">Prześlij wideo (.mp4, .webm, .mov, maks. 65 MB)</label>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v,.mkv"
                onChange={(e) => {
                  setVideoFile(e.target.files?.[0] || null);
                  setProbeInfo(null);
                  setPreviewResult(null);
                }}
                className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium"
              />
            </div>
          )}

          {sourceMode === 'urls' && (
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Bezpośrednie linki do plików wideo (1 URL w linii)</span>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0">
                  <FileUp className="h-3.5 w-3.5" />
                  Wczytaj .txt
                  <input type="file" accept=".txt,.csv" onChange={(e) => void handleReadUrlListFile(e)} className="sr-only" />
                </label>
              </div>
              <textarea
                rows={4}
                value={urlsText}
                onChange={(e) => setUrlsText(e.target.value)}
                placeholder={'https://cdn.example.com/preview_01.mp4\nhttps://cdn.example.com/preview_02.webm'}
                className="w-full rounded-md border border-slate-300 p-2.5 font-mono text-xs text-slate-900"
              />
            </div>
          )}
        </div>

        {/* Section 2: Clip Timeline & GIF Options */}
        <div className="space-y-4 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">2. Oś czasu i parametry GIF</h2>
            <button
              type="button"
              disabled={probing}
              onClick={() => void handleProbeVideo()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${probing ? 'animate-spin' : ''}`} />
              Sprawdź długość wideo
            </button>
          </div>

          {probeInfo && (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-700 tabular-nums">
              Źródło: {probeInfo.width}×{probeInfo.height} · {probeInfo.durationSec}s · kodek {probeInfo.codec}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700">Start wycinka (sek)</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={startSec}
                onChange={(e) => setStartSec(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700">Czas trwania (0.5–15s)</label>
              <input
                type="number"
                min={0.5}
                max={15}
                step="0.5"
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700">Sklejka scen (Highlight)</label>
              <select
                value={segmentsCount}
                onChange={(e) => setSegmentsCount(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
              >
                <option value="1">1 ciągły fragment</option>
                <option value="2">Sklejka 2 scen</option>
                <option value="3">Sklejka 3 scen</option>
                <option value="4">Sklejka 4 scen</option>
                <option value="5">Sklejka 5 scen</option>
                <option value="6">Sklejka 6 scen</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700">Klatkaż (FPS)</label>
              <select
                value={fps}
                onChange={(e) => setFps(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
              >
                <option value="8">8 fps (lekki)</option>
                <option value="10">10 fps</option>
                <option value="12">12 fps (standard)</option>
                <option value="15">15 fps (płynny)</option>
                <option value="20">20 fps (wysoka płynność)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700">Szerokość GIF</label>
              <select
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
              >
                <option value="320">320 px (mini)</option>
                <option value="480">480 px (standard)</option>
                <option value="640">640 px (HD)</option>
                <option value="720">720 px (duży)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700">Prędkość</label>
              <select
                value={speed}
                onChange={(e) => setSpeed(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
              >
                <option value="0.75">0.75x (zwolnione)</option>
                <option value="1">1.0x (normalna)</option>
                <option value="1.25">1.25x</option>
                <option value="1.5">1.5x</option>
                <option value="2">2.0x (przyspieszone)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs items-end">
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700">Napis na GIF (opcjonalnie)</label>
              <input
                type="text"
                maxLength={60}
                value={captionText}
                onChange={(e) => setCaptionText(e.target.value)}
                placeholder="np. 4K Highlight"
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700">Pozycja napisu</label>
              <select
                value={captionPos}
                onChange={(e) => setCaptionPos(e.target.value as 'bottom' | 'top')}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
              >
                <option value="bottom">Dół kadru</option>
                <option value="top">Góra kadru</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-6 text-xs items-end">
            <div className="sm:col-span-3">
              <label className="block font-medium text-slate-700">Znak wodny / Watermark (opcjonalnie)</label>
              <input
                type="text"
                maxLength={60}
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder="np. twojadomena.pl"
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs text-slate-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700">Narożnik znaku wodnego</label>
              <select
                value={watermarkPos}
                onChange={(e) =>
                  setWatermarkPos(e.target.value as 'bottom_right' | 'bottom_left' | 'top_right' | 'top_left')
                }
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
              >
                <option value="bottom_right">Prawy dolny</option>
                <option value="bottom_left">Lewy dolny</option>
                <option value="top_right">Prawy górny</option>
                <option value="top_left">Lewy górny</option>
              </select>
            </div>
            <div className="sm:col-span-1">
              <label className="block font-medium text-slate-700">Krycie</label>
              <select
                value={watermarkOpacity}
                onChange={(e) => setWatermarkOpacity(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-xs"
              >
                <option value="0.4">40%</option>
                <option value="0.6">60%</option>
                <option value="0.75">75%</option>
                <option value="0.9">90%</option>
                <option value="1">100%</option>
              </select>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={boomerang}
              onChange={(e) => setBoomerang(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300"
            />
            Efekt Boomerang (płynna pętla przód–tył)
          </label>
        </div>

        {/* Section 3: Batch options & Actions */}
        {sourceMode !== 'file' && (
          <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2 text-xs">
            <div>
              <label className="block font-medium text-slate-700">Maks. liczba filmów w paczce ZIP (do 60)</label>
              <input
                type="number"
                min={1}
                max={60}
                value={maxRecords}
                onChange={(e) => setMaxRecords(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            {sourceMode === 'records' && (
              <div>
                <label className="block font-medium text-slate-700">Zapisz nazwę GIF w kolumnie (opcjonalnie)</label>
                <input
                  type="text"
                  value={saveToColumn}
                  onChange={(e) => setSaveToColumn(e.target.value)}
                  placeholder="np. gif_file"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs"
                />
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={rendering}
            onClick={() => void handleRenderSinglePreview()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-white px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Film className="h-3.5 w-3.5" />
            {rendering ? 'Renderowanie GIF...' : 'Wygeneruj podgląd 1 GIF-a'}
          </button>

          {sourceMode !== 'file' && (
            <button
              type="button"
              disabled={enqueuing}
              onClick={() => void handleStartBatchGifs()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {enqueuing ? 'Dodawanie do kolejki...' : 'Masowe generowanie GIF-ów (ZIP)'}
            </button>
          )}
        </div>
      </section>

      {/* Right Live Preview Column */}
      <section className="flex flex-col rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Podgląd wygenerowanego GIF-a</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Dwuprzebiegowa paleta barw Lanczos + obsługa pętli Boomerang oraz sklejki wielu scen.
            </p>
          </div>
          {previewResult && (
            <a
              href={previewResult.gifDataUrl}
              download={previewResult.filename}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Pobierz GIF
            </a>
          )}
        </div>

        {!previewResult ? (
          <div className="flex flex-1 flex-col items-center justify-center py-16 text-center text-xs text-slate-500">
            <Sparkles className="mb-3 h-7 w-7 text-slate-300" />
            <p className="max-w-md leading-relaxed">
              Wybierz plik MP4, wpisz bezpośredni URL filmu lub zaznacz rekord z bazy, ustaw zakres czasu i kliknij{' '}
              <strong className="text-slate-700">Wygeneruj podgląd 1 GIF-a</strong>. Dla setek nagrań uruchom{' '}
              <strong className="text-slate-700">Masowe generowanie GIF-ów (ZIP)</strong> w kolejce.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950 flex items-center justify-center">
              <img
                src={previewResult.gifDataUrl}
                alt="Wygenerowany GIF"
                className="max-h-[420px] w-auto object-contain"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs tabular-nums">
              <div>
                <p className="text-[11px] text-slate-500">Rozmiar</p>
                <p className="font-mono font-semibold text-slate-900">
                  {previewResult.width}×{previewResult.height}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Płynność</p>
                <p className="font-mono font-semibold text-slate-900">{previewResult.fps} fps</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Czas trwania</p>
                <p className="font-mono font-semibold text-slate-900">{previewResult.durationSec} s</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Waga pliku</p>
                <p className="font-mono font-semibold text-slate-900">{formatBytes(previewResult.sizeBytes)}</p>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
