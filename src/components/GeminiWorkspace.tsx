import {
  AudioLines,
  CheckCircle2,
  FileSearch,
  Globe,
  Image as ImageIcon,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {apiFetch, getAuthToken, safeExternalUrl} from '../api';
import {AiWorkspaceHistoryItem} from '../types';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';
import {CreativeMediaStudio} from './CreativeMediaStudio';

interface GeminiWorkspaceProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type SubTab = 'docs' | 'semantic' | 'research' | 'media' | 'audio' | 'decide';

type DecisionQuestionDraft =
  | {id: string; key: string; type: 'noul'; instructions: string; trueDesc: string; falseDesc: string}
  | {id: string; key: string; type: 'choice'; instructions: string; choicesText: string}
  | {id: string; key: string; type: 'score'; instructions: string; scaleText: string};

function float32ToPcm16Base64(float32: Float32Array): string {
  const buf = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function GeminiWorkspace({onNotify}: GeminiWorkspaceProps) {
  const [subTab, setSubTab] = useState<SubTab>('docs');
  const [historyItems, setHistoryItems] = useState<AiWorkspaceHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // 1. Document analysis
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docQuestion, setDocQuestion] = useState('');
  const [docLoading, setDocLoading] = useState(false);
  const [docResult, setDocResult] = useState<{
    summary: string;
    keyPoints: string[];
    extractedData: Array<{field: string; value: string}>;
    answer: string;
  } | null>(null);

  const extractedDataCols = useMemo<SmartColumnDef<{field: string; value: string}>[]>(
    () => [
      {key: 'field', label: 'Pole', defaultWidth: 190},
      {key: 'value', label: 'Wartość', defaultWidth: 320},
    ],
    [],
  );

  const extractedDataTable = useSmartTable({
    tableId: 'gemini_doc_extracted_data',
    columns: extractedDataCols,
    rows: docResult?.extractedData ?? [],
  });

  // 2. Semantic match
  const [semQuery, setSemQuery] = useState('');
  const [semSource, setSemSource] = useState<'videos' | 'custom'>('videos');
  const [semCustomCandidates, setSemCustomCandidates] = useState('');
  const [semMediaFile, setSemMediaFile] = useState<File | null>(null);
  const [semLoading, setSemLoading] = useState(false);
  const [semMatches, setSemMatches] = useState<
    Array<{id: string; title: string; text: string; url?: string | null; similarity: number}>
  >([]);

  // 3. Research & Search Grounding
  const [researchMode, setResearchMode] = useState<'search' | 'deep'>('search');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResult, setSearchResult] = useState<{
    text: string;
    sources: Array<{title: string; uri: string}>;
  } | null>(null);

  const [deepPrompt, setDeepPrompt] = useState('');
  const [deepCollab, setDeepCollab] = useState(false);
  const [deepInteractionId, setDeepInteractionId] = useState<string | null>(null);
  const [deepStatus, setDeepStatus] = useState<string>('');
  const [deepProgress, setDeepProgress] = useState<Array<{type: string; text: string}>>([]);
  const [deepOutput, setDeepOutput] = useState('');
  const deepPollRef = useRef<number | null>(null);

  // 5. Audio Transcribe & Live
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioPrompt, setAudioPrompt] = useState('');
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioTranscript, setAudioTranscript] = useState('');

  const [liveActive, setLiveActive] = useState(false);
  const [liveConnecting, setLiveConnecting] = useState(false);
  const [liveInterim, setLiveInterim] = useState('');
  const [liveFinal, setLiveFinal] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);

  // 6. Decisions API
  const [decInput, setDecInput] = useState('');
  const [decSamples, setDecSamples] = useState<Array<{external_id: string; title: string; categories?: string; keywords?: string}>>([]);
  const [decQuestions, setDecQuestions] = useState<DecisionQuestionDraft[]>([
    {
      id: 'q1',
      key: 'high_quality_metadata',
      type: 'noul',
      instructions: 'Oceń, czy opis i tagi materiału są kompletne i spójne tematycznie.',
      trueDesc: 'Opis jest konkretny, zawiera słowa kluczowe i jasną tematykę.',
      falseDesc: 'Opis jest bardzo ubogi, przypadkowy lub niekompletny.',
    },
    {
      id: 'q2',
      key: 'priority_tier',
      type: 'choice',
      instructions: 'Zaklasyfikuj priorytet indeksacji tego rekordu w katalogu.',
      choicesText: 'wysoki: Pełne metadane i wyraźne dopasowanie kategorii\nstandardowy: Poprawne podstawowe pola\nniski: Wymaga ręcznego uzupełnienia',
    },
    {
      id: 'q3',
      key: 'relevance_score',
      type: 'score',
      instructions: 'Oceń ogólną czytelność i wartość informacyjną tekstu w skali od 1 do 5.',
      scaleText: '1, 2, 3, 4, 5',
    },
  ]);
  const [decLoading, setDecLoading] = useState(false);
  const [decAnswers, setDecAnswers] = useState<Record<string, unknown> | null>(null);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await apiFetch<{items: AiWorkspaceHistoryItem[]}>('/api/ai/history');
      setHistoryItems(res.items || []);
    } catch {
      // ignore initial history load error
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
    return () => {
      if (deepPollRef.current !== null) window.clearInterval(deepPollRef.current);
      stopLiveRecording();
    };
  }, [loadHistory]);

  function stopLiveRecording() {
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) track.stop();
      mediaStreamRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({type: 'stop'}));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setLiveActive(false);
    setLiveConnecting(false);
  }

  // --- Handlers ---
  async function handleAnalyzeDoc(e: FormEvent) {
    e.preventDefault();
    if (!docFile) {
      onNotify('Wybierz plik dokumentu (.pdf, .docx, .xlsx, .pptx, .txt, .csv).', 'err');
      return;
    }
    setDocLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', docFile);
      fd.append('question', docQuestion);
      const res = await apiFetch<{
        result: {
          summary: string;
          keyPoints: string[];
          extractedData: Array<{field: string; value: string}>;
          answer: string;
        };
      }>('/api/ai/analyze-doc', {method: 'POST', body: fd});
      setDocResult(res.result);
      onNotify('Analiza dokumentu zakończona.', 'ok');
      void loadHistory();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDocLoading(false);
    }
  }

  async function handleSemanticSearch(e: FormEvent) {
    e.preventDefault();
    setSemLoading(true);
    try {
      const fd = new FormData();
      fd.append('query', semQuery);
      fd.append('source', semSource);
      if (semSource === 'custom') fd.append('candidates', semCustomCandidates);
      if (semMediaFile) fd.append('media', semMediaFile);
      const res = await apiFetch<{
        matches: Array<{id: string; title: string; text: string; url?: string | null; similarity: number}>;
      }>('/api/ai/semantic-match', {method: 'POST', body: fd});
      setSemMatches(res.matches || []);
      onNotify(`Znaleziono ${res.matches?.length || 0} dopasowań semantycznych.`, 'ok');
      void loadHistory();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSemLoading(false);
    }
  }

  async function handleSearchGrounding(e: FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearchLoading(true);
    try {
      const res = await apiFetch<{text: string; sources: Array<{title: string; uri: string}>}>(
        '/api/ai/search-grounding',
        {method: 'POST', body: JSON.stringify({query: searchQuery})},
      );
      setSearchResult(res);
      void loadHistory();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSearchLoading(false);
    }
  }

  async function handleStartDeepResearch(e: FormEvent) {
    e.preventDefault();
    if (!deepPrompt.trim()) return;
    if (deepPollRef.current !== null) window.clearInterval(deepPollRef.current);
    setDeepStatus('in_progress');
    setDeepProgress([]);
    setDeepOutput('');
    try {
      const started = await apiFetch<{id: string; status: string}>('/api/ai/research/start', {
        method: 'POST',
        body: JSON.stringify({
          input: deepPrompt,
          collaborativePlanning: deepCollab,
          previousInteractionId: deepInteractionId,
        }),
      });
      setDeepInteractionId(started.id);
      setDeepStatus(started.status);

      deepPollRef.current = window.setInterval(async () => {
        try {
          const st = await apiFetch<{
            id: string;
            status: string;
            output: string;
            progress: Array<{type: string; text: string}>;
            error?: unknown;
          }>(`/api/ai/research/${encodeURIComponent(started.id)}`);
          setDeepStatus(st.status);
          setDeepProgress(st.progress || []);
          if (st.output) setDeepOutput(st.output);
          if (st.status !== 'in_progress' && st.status !== 'requires_action') {
            if (deepPollRef.current !== null) {
              window.clearInterval(deepPollRef.current);
              deepPollRef.current = null;
            }
            if (st.status === 'completed') {
              onNotify('Raport Deep Research został ukończony.', 'ok');
              void loadHistory();
            } else if (st.status === 'failed') {
              onNotify('Zadanie Deep Research zakończyło się błędem.', 'err');
            }
          }
        } catch {
          // transient poll
        }
      }, 3000);
    } catch (err) {
      setDeepStatus('');
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleTranscribeFile(e: FormEvent) {
    e.preventDefault();
    if (!audioFile) {
      onNotify('Wybierz plik audio do transkrypcji.', 'err');
      return;
    }
    setAudioLoading(true);
    try {
      const fd = new FormData();
      fd.append('audio', audioFile);
      fd.append('prompt', audioPrompt);
      const res = await apiFetch<{transcript: string}>('/api/ai/transcribe', {method: 'POST', body: fd});
      setAudioTranscript(res.transcript || '');
      onNotify('Transkrypcja pliku audio zakończona.', 'ok');
      void loadHistory();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setAudioLoading(false);
    }
  }

  async function handleStartLiveMic() {
    if (liveActive || liveConnecting) {
      stopLiveRecording();
      return;
    }
    setLiveConnecting(true);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Brak aktywnej sesji logowania.');

      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      mediaStreamRef.current = stream;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/transcribe-live`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({type: 'auth', token}));
      };

      ws.onmessage = async (event) => {
        const msg = JSON.parse(String(event.data)) as {type: string; text?: string; message?: string};
        if (msg.type === 'ready') {
          setLiveConnecting(false);
          setLiveActive(true);
          const ctx = new AudioContext({sampleRate: 16000});
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const processor = ctx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;
          processor.onaudioprocess = (ev) => {
            if (ws.readyState === WebSocket.OPEN) {
              const floatData = ev.inputBuffer.getChannelData(0);
              const b64 = float32ToPcm16Base64(floatData);
              ws.send(JSON.stringify({type: 'audio', data: b64}));
            }
          };
          source.connect(processor);
          processor.connect(ctx.destination);
        } else if (msg.type === 'interim' && msg.text) {
          setLiveInterim(msg.text);
        } else if (msg.type === 'final' && msg.text) {
          setLiveInterim('');
          setLiveFinal((prev) => (prev ? `${prev} ${msg.text}` : msg.text!));
        } else if (msg.type === 'error') {
          onNotify(msg.message || 'Błąd transkrypcji na żywo.', 'err');
          stopLiveRecording();
        } else if (msg.type === 'closed') {
          stopLiveRecording();
        }
      };

      ws.onerror = () => {
        onNotify('Błąd połączenia WebSocket dla transkrypcji na żywo.', 'err');
        stopLiveRecording();
      };
    } catch (err) {
      onNotify((err as Error).message, 'err');
      stopLiveRecording();
    }
  }

  async function handleLoadDbSamples() {
    try {
      const res = await apiFetch<{
        rows: Array<{external_id: string; title: string; categories?: string; keywords?: string}>;
      }>('/api/videos?per_page=8');
      setDecSamples(res.rows || []);
      if (!res.rows?.length) {
        onNotify('Twoja baza nie zawiera jeszcze rekordów wideo.', 'info');
      }
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleRunDecisions(e: FormEvent) {
    e.preventDefault();
    if (!decInput.trim()) {
      onNotify('Wpisz lub wczytaj treść do oceny.', 'err');
      return;
    }
    const questionsPayload: Record<string, unknown> = {};
    for (const q of decQuestions) {
      const k = q.key.trim();
      if (!k) continue;
      if (q.type === 'noul') {
        questionsPayload[k] = {
          type: 'noul',
          instructions: q.instructions,
          ...(q.trueDesc || q.falseDesc
            ? {criteria: {true_description: q.trueDesc, false_description: q.falseDesc}}
            : {}),
        };
      } else if (q.type === 'choice') {
        const criteria: Record<string, string> = {};
        for (const line of q.choicesText.split(/\r?\n/)) {
          const idx = line.indexOf(':');
          if (idx > 0) {
            const label = line.slice(0, idx).trim();
            const desc = line.slice(idx + 1).trim();
            if (label) criteria[label] = desc || label;
          } else if (line.trim()) {
            criteria[line.trim()] = line.trim();
          }
        }
        questionsPayload[k] = {type: 'choice', instructions: q.instructions, criteria};
      } else {
        const criteria = q.scaleText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        questionsPayload[k] = {type: 'score', instructions: q.instructions, criteria};
      }
    }

    setDecLoading(true);
    try {
      const res = await apiFetch<{answers: Record<string, unknown>}>('/api/ai/decide', {
        method: 'POST',
        body: JSON.stringify({inputText: decInput, questions: questionsPayload}),
      });
      setDecAnswers(res.answers || {});
      onNotify('Ocena decyzyjna została zakończona.', 'ok');
      void loadHistory();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDecLoading(false);
    }
  }

  const tabs: Array<{key: SubTab; label: string; icon: typeof FileSearch}> = [
    {key: 'docs', label: 'Dokumenty', icon: FileSearch},
    {key: 'semantic', label: 'Wyszukiwanie semantyczne', icon: Search},
    {key: 'research', label: 'Search & Deep Research', icon: Globe},
    {key: 'media', label: 'Obraz, Wideo, Flick & Banana', icon: ImageIcon},
    {key: 'audio', label: 'Audio i Live', icon: AudioLines},
    {key: 'decide', label: 'Ocena i Decyzje', icon: Scale},
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Studio analizy i multimediów Gemini</h1>
          <p className="mt-1 text-sm text-slate-500">
            Analizuj dokumenty, wyszukuj semantycznie w bazie, generuj raporty Deep Research, media oraz oceny decyzyjne.
          </p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-slate-200 bg-white p-1.5">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:bg-blue-50/70 hover:text-blue-700'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. Analyze Docs & Files */}
      {subTab === 'docs' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleAnalyzeDoc} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Analiza dokumentów (PDF, DOCX, XLSX, PPTX)</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700">Plik dokumentu (maks. 20 MB)</label>
              <input
                type="file"
                accept=".pdf,.docx,.xlsx,.pptx,.txt,.csv"
                onChange={(e: ChangeEvent<HTMLInputElement>) => setDocFile(e.target.files?.[0] || null)}
                className="mt-1.5 block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-800 hover:file:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Pytanie do dokumentu (opcjonalne)</label>
              <textarea
                rows={4}
                value={docQuestion}
                onChange={(e) => setDocQuestion(e.target.value)}
                placeholder="Np. Wyciągnij wszystkie metryki, terminy i podsumuj wnioski..."
                className="mt-1.5 w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={docLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {docLoading ? 'Analizowanie dokumentu...' : 'Analizuj dokument'}
            </button>
          </form>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900">Wynik analizy</h2>
            {!docResult ? (
              <p className="mt-4 text-xs text-slate-500">
                Prześlij dokument po lewej stronie, aby uzyskać podsumowanie, kluczowe punkty i wyodrębnione pola.
              </p>
            ) : (
              <div className="mt-4 space-y-5 text-xs">
                <div>
                  <p className="font-semibold text-slate-700">Odpowiedź</p>
                  <p className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-900">{docResult.answer}</p>
                </div>
                <div className="border-t border-slate-100 pt-4">
                  <p className="font-semibold text-slate-700">Podsumowanie</p>
                  <p className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-800">{docResult.summary}</p>
                </div>
                {docResult.keyPoints?.length > 0 && (
                  <div className="border-t border-slate-100 pt-4">
                    <p className="font-semibold text-slate-700">Kluczowe punkty</p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-800">
                      {docResult.keyPoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {docResult.extractedData?.length > 0 && (
                  <div className="border-t border-slate-100 pt-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="font-semibold text-slate-700">Wyodrębnione dane</p>
                      <SmartTableColumnsButton table={extractedDataTable} compact />
                    </div>
                    <div className="overflow-x-auto rounded border border-slate-200">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                            <SmartTableTh table={extractedDataTable} colKey="field" />
                            <SmartTableTh table={extractedDataTable} colKey="value" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {extractedDataTable.sortedRows.map((row, i) => (
                            <tr key={`${row.field}-${i}`}>
                              {extractedDataTable.isColumnVisible('field') && (
                                <td className="px-3 py-2 font-mono text-slate-700">{row.field}</td>
                              )}
                              {extractedDataTable.isColumnVisible('value') && (
                                <td className="px-3 py-2 text-slate-900">{row.value}</td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 2. Semantic & Multimodal Match */}
      {subTab === 'semantic' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleSemanticSearch} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Wyszukiwanie i dopasowanie wektorowe</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700">Zapytanie tekstowe</label>
              <input
                type="text"
                value={semQuery}
                onChange={(e) => setSemQuery(e.target.value)}
                placeholder="Opisz szukaną tematykę, styl lub kontekst..."
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Opcjonalny plik referencyjny (obraz / audio)</label>
              <input
                type="file"
                accept="image/*,audio/*"
                onChange={(e) => setSemMediaFile(e.target.files?.[0] || null)}
                className="mt-1.5 block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Zbiór przeszukiwany</label>
              <select
                value={semSource}
                onChange={(e) => setSemSource(e.target.value as 'videos' | 'custom')}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="videos">Moje zaimportowane rekordy wideo (do 40 najnowszych)</option>
                <option value="custom">Własna lista pozycji (linia po linii lub JSON)</option>
              </select>
            </div>
            {semSource === 'custom' && (
              <div>
                <label className="block text-xs font-medium text-slate-700">Lista pozycji do porównania</label>
                <textarea
                  rows={5}
                  value={semCustomCandidates}
                  onChange={(e) => setSemCustomCandidates(e.target.value)}
                  placeholder="Każda linia jako osobna pozycja do dopasowania..."
                  className="mt-1.5 w-full rounded-md border border-slate-300 p-2.5 font-mono text-xs text-slate-900"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={semLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {semLoading ? 'Porównywanie wektorów...' : 'Znajdź najlepsze dopasowania'}
            </button>
          </form>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900">Ranking podobieństwa cosinusowego</h2>
            {semMatches.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                Wpisz zapytanie (lub załącz obraz/audio), aby uszeregować rekordy według znaczenia semantycznego.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-200">
                {semMatches.map((m, idx) => {
                  const href = safeExternalUrl(m.url);
                  return (
                    <div key={`${m.id}-${idx}`} className="flex items-start justify-between gap-4 py-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {idx + 1}. {m.title}
                        </p>
                        <p className="mt-1 text-slate-600 break-words">{m.text}</p>
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-block text-slate-700 underline decoration-slate-300 hover:text-slate-900"
                          >
                            Otwórz źródło
                          </a>
                        )}
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <span className="text-sm font-semibold text-slate-900">{(m.similarity * 100).toFixed(1)}%</span>
                        <p className="text-[11px] text-slate-500">podobieństwo</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 3. Google Search & Deep Research */}
      {subTab === 'research' && (
        <div className="space-y-6">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit">
            <button
              type="button"
              onClick={() => setResearchMode('search')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
                researchMode === 'search' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Szybkie wyszukiwanie Google
            </button>
            <button
              type="button"
              onClick={() => setResearchMode('deep')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
                researchMode === 'deep' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Deep Research (wieloetapowy raport)
            </button>
          </div>

          {researchMode === 'search' ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form onSubmit={handleSearchGrounding} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
                <h2 className="text-sm font-semibold text-slate-900">Odpowiedź wsparta wyszukiwarką Google</h2>
                <textarea
                  rows={4}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Zadaj pytanie wymagające aktualnych danych z sieci..."
                  className="w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={searchLoading}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Globe className="h-3.5 w-3.5" />
                  {searchLoading ? 'Wyszukiwanie w Google...' : 'Sprawdź z Google Search'}
                </button>
              </form>

              <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
                <h2 className="text-sm font-semibold text-slate-900">Odpowiedź i zweryfikowane źródła</h2>
                {!searchResult ? (
                  <p className="mt-4 text-xs text-slate-500">Wpisz zapytanie, aby pobrać aktualną odpowiedź wraz z linkami do źródeł.</p>
                ) : (
                  <div className="mt-4 space-y-4 text-xs">
                    <div className="whitespace-pre-wrap leading-relaxed text-slate-900">{searchResult.text}</div>
                    {searchResult.sources.length > 0 && (
                      <div className="border-t border-slate-200 pt-3">
                        <p className="mb-2 font-semibold text-slate-700">Źródła ({searchResult.sources.length}):</p>
                        <ul className="space-y-1">
                          {searchResult.sources.map((src, i) => {
                            const href = safeExternalUrl(src.uri);
                            return href ? (
                              <li key={i}>
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-slate-700 underline decoration-slate-300 hover:text-slate-900"
                                >
                                  {src.title || href}
                                </a>
                              </li>
                            ) : null;
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form onSubmit={handleStartDeepResearch} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
                <h2 className="text-sm font-semibold text-slate-900">Agent Deep Research</h2>
                <textarea
                  rows={5}
                  value={deepPrompt}
                  onChange={(e) => setDeepPrompt(e.target.value)}
                  placeholder="Opisz złożony temat badawczy do wieloetapowej analizy sieciowej..."
                  className="w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deepCollab}
                    onChange={(e) => setDeepCollab(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  Tryb planowania badawczego (najpierw przedstaw plan)
                </label>
                {deepInteractionId && (
                  <p className="font-mono text-[11px] text-slate-500">
                    Kontynuacja sesji badawczej: {deepInteractionId.slice(0, 18)}...{' '}
                    <button
                      type="button"
                      onClick={() => setDeepInteractionId(null)}
                      className="underline text-slate-700 ml-1"
                    >
                      Nowy wątek
                    </button>
                  </p>
                )}
                <button
                  type="submit"
                  disabled={deepStatus === 'in_progress'}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${deepStatus === 'in_progress' ? 'animate-spin' : ''}`} />
                  {deepStatus === 'in_progress' ? 'Badanie w toku...' : 'Uruchom Deep Research'}
                </button>
              </form>

              <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">Postęp i raport końcowy</h2>
                  {deepStatus && <span className="font-mono text-xs text-slate-600">{deepStatus}</span>}
                </div>
                {deepProgress.length > 0 && (
                  <div className="mt-3 max-h-44 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-[11px] text-slate-700">
                    {deepProgress.map((p, idx) => (
                      <p key={idx}>
                        <strong className="font-mono text-slate-900">[{p.type}]</strong> {p.text}
                      </p>
                    ))}
                  </div>
                )}
                {deepOutput ? (
                  <div className="mt-4 max-h-[540px] overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-slate-900">
                    {deepOutput}
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-slate-500">
                    Uruchom badanie po lewej stronie. Agent przeszuka źródła w sieci i opracuje pełny raport.
                  </p>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      {/* 4. Create & Edit Images, Video, Flick & Banana */}
      {subTab === 'media' && (
        <CreativeMediaStudio onHistoryRefresh={() => void loadHistory()} onNotify={onNotify} />
      )}

      {/* 5. Audio Transcribe & Live */}
      {subTab === 'audio' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
            <h2 className="text-sm font-semibold text-slate-900">Transkrypcja pliku audio</h2>
            <form onSubmit={handleTranscribeFile} className="space-y-3">
              <input
                type="file"
                accept="audio/*"
                onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs"
              />
              <input
                type="text"
                value={audioPrompt}
                onChange={(e) => setAudioPrompt(e.target.value)}
                placeholder="Opcjonalne wskazówki (np. podział na mówców, język polski)"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={audioLoading}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <AudioLines className="h-3.5 w-3.5" />
                {audioLoading ? 'Transkrybowanie...' : 'Transkrybuj nagranie'}
              </button>
            </form>
            {audioTranscript && (
              <div className="border-t border-slate-200 pt-3">
                <p className="mb-1 text-xs font-semibold text-slate-700">Wynik transkrypcji:</p>
                <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 bg-slate-50 p-3 font-sans text-xs text-slate-900">
                  {audioTranscript}
                </pre>
              </div>
            )}
          </section>

          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Transkrypcja z mikrofonu na żywo (16 kHz PCM)</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={liveConnecting}
                  onClick={() => void handleStartLiveMic()}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 ${
                    liveActive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {liveActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  {liveConnecting ? 'Łączenie...' : liveActive ? 'Zatrzymaj mikrofon' : 'Rozpocznij nagrywanie'}
                </button>
                {(liveFinal || liveInterim) && (
                  <button
                    type="button"
                    onClick={() => {
                      setLiveFinal('');
                      setLiveInterim('');
                    }}
                    className="rounded-md border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    Wyczyść
                  </button>
                )}
              </div>
            </div>
            <div className="min-h-[180px] rounded-md border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-900">
              {liveFinal || liveInterim ? (
                <>
                  <span>{liveFinal}</span>
                  {liveInterim && <span className="ml-1 italic text-slate-500">{liveInterim}</span>}
                </>
              ) : (
                <span className="text-slate-500">
                  Kliknij „Rozpocznij nagrywanie”, aby przesyłać mowę z mikrofonu w czasie rzeczywistym.
                </span>
              )}
            </div>
          </section>
        </div>
      )}

      {/* 6. Sort, Score & Decide */}
      {subTab === 'decide' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleRunDecisions} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Skalibrowana ocena, klasyfikacja i punktacja</h2>
              <button
                type="button"
                onClick={() => void handleLoadDbSamples()}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Wczytaj rekord z bazy
              </button>
            </div>

            {decSamples.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {decSamples.map((s) => (
                  <button
                    key={s.external_id}
                    type="button"
                    onClick={() =>
                      setDecInput(
                        `ID: ${s.external_id}\nTytuł: ${s.title}\nKategorie: ${s.categories || '—'}\nSłowa kluczowe: ${s.keywords || '—'}`,
                      )
                    }
                    className="max-w-[220px] truncate rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-800 hover:border-slate-900"
                  >
                    {s.title || s.external_id}
                  </button>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700">Tekst lub metadane rekordu do oceny</label>
              <textarea
                rows={4}
                value={decInput}
                onChange={(e) => setDecInput(e.target.value)}
                placeholder="Wklej opis, metadane wideo lub wybierz rekord z bazy powyżej..."
                className="mt-1.5 w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800">Kryteria i pytania decyzyjne</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDecQuestions((prev) => [
                        ...prev,
                        {
                          id: String(Date.now()),
                          key: `kryterium_${prev.length + 1}`,
                          type: 'noul',
                          instructions: 'Oceń spełnienie warunku.',
                          trueDesc: 'Warunek spełniony.',
                          falseDesc: 'Warunek niespełniony.',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    Tak/Nie
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDecQuestions((prev) => [
                        ...prev,
                        {
                          id: String(Date.now()),
                          key: `ocena_${prev.length + 1}`,
                          type: 'score',
                          instructions: 'Oceń w skali 1–5.',
                          scaleText: '1, 2, 3, 4, 5',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    Skala
                  </button>
                </div>
              </div>

              {decQuestions.map((q, idx) => (
                <div key={q.id} className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-1 items-center gap-2">
                      <input
                        type="text"
                        value={q.key}
                        onChange={(e) =>
                          setDecQuestions((prev) => prev.map((it, i) => (i === idx ? {...it, key: e.target.value} : it)))
                        }
                        className="w-44 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                      />
                      <span className="font-mono text-[11px] text-slate-500 uppercase">{q.type}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDecQuestions((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={q.instructions}
                    onChange={(e) =>
                      setDecQuestions((prev) =>
                        prev.map((it, i) => (i === idx ? {...it, instructions: e.target.value} : it)),
                      )
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  {q.type === 'choice' && (
                    <textarea
                      rows={3}
                      value={q.choicesText}
                      onChange={(e) =>
                        setDecQuestions((prev) =>
                          prev.map((it, i) => (i === idx && it.type === 'choice' ? {...it, choicesText: e.target.value} : it)),
                        )
                      }
                      className="w-full rounded border border-slate-300 bg-white p-2 font-mono text-[11px]"
                    />
                  )}
                  {q.type === 'score' && (
                    <input
                      type="text"
                      value={q.scaleText}
                      onChange={(e) =>
                        setDecQuestions((prev) =>
                          prev.map((it, i) => (i === idx && it.type === 'score' ? {...it, scaleText: e.target.value} : it)),
                        )
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px]"
                    />
                  )}
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={decLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {decLoading ? 'Ocenianie...' : 'Uruchom ocenę decyzyjną'}
            </button>
          </form>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Wynik decyzji</h2>
            {!decAnswers ? (
              <p className="mt-4 text-xs text-slate-500">
                Uzupełnij tekst i uruchom ocenę, aby otrzymać skalibrowane odpowiedzi, klasyfikację i uzasadnienie.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {Object.entries(decAnswers).map(([k, val]) => {
                  const obj = val as {answer?: unknown; reasoning?: string; confidence?: number; score?: number};
                  return (
                    <div key={k} className="rounded-md border border-slate-200 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-700">{k}</span>
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {String(obj?.answer ?? JSON.stringify(val))}
                        </span>
                      </div>
                      {obj?.reasoning && <p className="mt-1.5 text-slate-600 leading-relaxed">{obj.reasoning}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Saved History in PostgreSQL */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Ostatnie zapisane analizy ({historyItems.length})</h2>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <RefreshCw className={`h-3 w-3 ${loadingHistory ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>
        {historyItems.length === 0 ? (
          <p className="p-5 text-xs text-slate-500">Brak zapisanych analiz AI w Twojej przestrzeni roboczej.</p>
        ) : (
          <div className="divide-y divide-slate-200">
            {historyItems.slice(0, 8).map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{item.title}</p>
                  <p className="mt-0.5 truncate text-slate-500">{item.prompt}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                  <span>{item.kind}</span>
                  <span>{item.created_at ? item.created_at.replace('T', ' ').slice(0, 19) : ''}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
