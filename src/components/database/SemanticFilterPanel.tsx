import {AlertCircle, Check, Layers, RefreshCw, Sparkles, Tag, Wand2, X} from 'lucide-react';
import {FormEvent, useMemo, useState} from 'react';
import {apiFetch} from '../../api';
import type {
  SemanticFilterInterpretResultDto,
  SemanticTagGenerateResponseDto,
} from '../../types';
import {
  type ExplorerFacetOption,
  parseTagList,
  serializeTagList,
  toggleTagInList,
} from '../../utils/explorerViewUtils';

export interface SemanticFilterPanelProps {
  semanticTagsValue: string;
  semanticTagsMode: 'all' | 'any';
  onlyWithSemanticTags: boolean;
  availableSemanticTags: ExplorerFacetOption[];
  semanticTaggedCount: number;
  totalVideosCount: number;
  selectedExternalIds: string[];
  lastInterpretation: SemanticFilterInterpretResultDto | null;
  onChangeSemanticTags: (serialized: string) => void;
  onChangeSemanticTagsMode: (mode: 'all' | 'any') => void;
  onChangeOnlyWithSemanticTags: (only: boolean) => void;
  onApplyInterpretation: (result: SemanticFilterInterpretResultDto) => void;
  onApplyQualitySuggestion: (tier: '4k' | '1080' | '720' | 'sd') => void;
  onApplyDurationSuggestion: (preset: 'under_5m' | '5_15m' | '15_30m' | 'over_30m') => void;
  onTagsGenerated: (res: SemanticTagGenerateResponseDto) => Promise<void> | void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

const EXAMPLE_PROMPTS = [
  'Długie materiały 4K amatorskie',
  'Sceny VR i POV z wysoką dynamiką',
  'Produkcje studyjne w Full HD',
];

const DURATION_LABELS: Record<string, string> = {
  under_5m: 'Poniżej 5 min',
  '5_15m': '5–15 min',
  '15_30m': '15–30 min',
  over_30m: 'Powyżej 30 min',
};

export function SemanticFilterPanel({
  semanticTagsValue,
  semanticTagsMode,
  onlyWithSemanticTags,
  availableSemanticTags,
  semanticTaggedCount,
  totalVideosCount,
  selectedExternalIds,
  lastInterpretation,
  onChangeSemanticTags,
  onChangeSemanticTagsMode,
  onChangeOnlyWithSemanticTags,
  onApplyInterpretation,
  onApplyQualitySuggestion,
  onApplyDurationSuggestion,
  onTagsGenerated,
  onNotify,
}: SemanticFilterPanelProps) {
  const [promptInput, setPromptInput] = useState(lastInterpretation?.query || '');
  const [interpreting, setInterpreting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastGenSummary, setLastGenSummary] = useState<SemanticTagGenerateResponseDto | null>(null);

  const activeSemanticTags = useMemo(
    () => parseTagList(semanticTagsValue),
    [semanticTagsValue],
  );
  const activeSemanticSet = useMemo(
    () => new Set(activeSemanticTags.map((t) => t.toLowerCase())),
    [activeSemanticTags],
  );

  const coveragePct =
    totalVideosCount > 0 ? Math.min(100, Math.round((semanticTaggedCount / totalVideosCount) * 100)) : 0;

  async function runSemanticInterpret(rawPrompt: string) {
    const query = rawPrompt.trim();
    if (!query) {
      setErrorMsg('Wpisz opis szukanych treści przed uruchomieniem analizy Gemini.');
      return;
    }
    setInterpreting(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<SemanticFilterInterpretResultDto>('/api/videos/semantic-filter', {
        method: 'POST',
        body: JSON.stringify({query}),
      });
      onApplyInterpretation(res);
      if (res.semantic_tags.length === 0) {
        onNotify('Gemini przeanalizowało zapytanie, ale nie dopasowało konkretnych tagów semantycznych.', 'info');
      } else {
        onNotify(
          `Dopasowano ${res.semantic_tags.length} tagi semantyczne (${res.model_used}).`,
          'ok',
        );
      }
    } catch (err) {
      const msg = (err as Error).message || 'Nie udało się zinterpretować zapytania semantycznego.';
      setErrorMsg(msg);
      onNotify(msg, 'err');
    } finally {
      setInterpreting(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void runSemanticInterpret(promptInput);
  }

  async function handleGenerateBatch() {
    setGenerating(true);
    setErrorMsg(null);
    try {
      const payload =
        selectedExternalIds.length > 0
          ? {external_ids: selectedExternalIds.slice(0, 25), only_missing: false}
          : {limit: 15, only_missing: true};

      const res = await apiFetch<SemanticTagGenerateResponseDto>('/api/videos/semantic-tags/generate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLastGenSummary(res);
      await onTagsGenerated(res);
      if (res.processed_count === 0) {
        onNotify('Wszystkie dostępne filmy mają już wygenerowane tagi semantyczne Gemini.', 'info');
      } else {
        onNotify(
          `Wygenerowano tagi semantyczne dla ${res.updated_count} z ${res.processed_count} filmów (${res.model_used}).`,
          'ok',
        );
      }
    } catch (err) {
      const msg = (err as Error).message || 'Nie udało się wygenerować tagów semantycznych Gemini.';
      setErrorMsg(msg);
      onNotify(msg, 'err');
    } finally {
      setGenerating(false);
    }
  }

  function handleToggleTag(tag: string) {
    const {tags} = toggleTagInList(semanticTagsValue, tag);
    onChangeSemanticTags(serializeTagList(tags));
  }

  const displayedTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const opt of availableSemanticTags) {
      const k = opt.value.trim();
      if (k) map.set(k.toLowerCase(), opt.count);
    }
    const merged: Array<{value: string; count: number}> = [];
    const seen = new Set<string>();
    for (const opt of availableSemanticTags) {
      const lower = opt.value.trim().toLowerCase();
      if (!lower || seen.has(lower)) continue;
      seen.add(lower);
      merged.push(opt);
    }
    for (const active of activeSemanticTags) {
      const lower = active.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        merged.unshift({value: active, count: map.get(lower) ?? 0});
      }
    }
    return merged.slice(0, 24);
  }, [availableSemanticTags, activeSemanticTags]);

  return (
    <section
      aria-label="Inteligentne filtrowanie semantyczne Gemini"
      className="space-y-3 rounded-lg border border-blue-200/80 bg-slate-50/75 p-3.5"
    >
      {/* Header + Coverage Metrics */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="h-4 w-4 text-blue-600 shrink-0" />
          <span className="text-xs font-semibold text-slate-900">
            Inteligentne filtrowanie semantyczne (Gemini)
          </span>
          <span className="text-[11px] text-slate-500 tabular-nums">
            <span aria-hidden="true">·</span> Otagowano:{' '}
            <strong className="font-mono text-slate-800">
              {semanticTaggedCount.toLocaleString('pl-PL')}
            </strong>
            {totalVideosCount > 0 && (
              <>
                {' '}
                / {totalVideosCount.toLocaleString('pl-PL')} ({coveragePct}%)
              </>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={onlyWithSemanticTags}
              onChange={(e) => onChangeOnlyWithSemanticTags(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            Tylko z tagami Gemini
          </label>

          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateBatch()}
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-blue-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {generating ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Wand2 className="h-3.5 w-3.5" />
            )}
            {generating
              ? 'Generowanie tagów Gemini...'
              : selectedExternalIds.length > 0
                ? `Generuj tagi dla zaznaczonych (${Math.min(25, selectedExternalIds.length)})`
                : 'Generuj tagi semantyczne (do 15 nowych)'}
          </button>
        </div>
      </div>

      {/* Natural-language search prompt */}
      <form onSubmit={handleFormSubmit} className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1 min-w-0">
            <Sparkles className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-blue-500" />
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Opisz czego szukasz językiem naturalnym (np. długie filmy 4K amatorskie w plenerze)..."
              aria-label="Zapytanie semantyczne do Gemini"
              className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-hidden"
            />
          </div>
          <button
            type="submit"
            disabled={interpreting || !promptInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {interpreting ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-blue-300" />
            )}
            {interpreting ? 'Analizowanie...' : 'Filtruj semantycznie (Gemini)'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-500">Przykłady:</span>
          {EXAMPLE_PROMPTS.map((ex) => (
            <button
              key={ex}
              type="button"
              disabled={interpreting}
              onClick={() => {
                setPromptInput(ex);
                void runSemanticInterpret(ex);
              }}
              className="rounded border border-slate-200 bg-white px-2 py-0.5 text-slate-600 hover:border-blue-300 hover:text-blue-700 disabled:opacity-50 cursor-pointer"
            >
              {ex}
            </button>
          ))}
        </div>
      </form>

      {/* Inline error feedback */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Zamknij komunikat błędu"
            className="text-rose-500 hover:text-rose-700 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Batch generation confirmation */}
      {lastGenSummary && lastGenSummary.processed_count > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900">
          <div className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            <span>
              Wygenerowano tagi dla{' '}
              <strong className="font-mono">{lastGenSummary.updated_count}</strong> z{' '}
              <strong className="font-mono">{lastGenSummary.processed_count}</strong> filmów
              <span aria-hidden="true"> · </span>
              model <span className="font-mono">{lastGenSummary.model_used}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setLastGenSummary(null)}
            aria-label="Zamknij podsumowanie generowania"
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Gemini Interpretation Card */}
      {lastInterpretation && (
        <div className="rounded-md border border-blue-200 bg-white p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">
              Interpretacja Gemini ({lastInterpretation.model_used})
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              Tryb dopasowania: {lastInterpretation.match_mode === 'all' ? 'AND (wszystkie)' : 'OR (dowolny)'}
            </span>
          </div>
          <p className="mt-1 text-slate-600">{lastInterpretation.reasoning}</p>
          {(lastInterpretation.semantic_tags.length > 0 ||
            lastInterpretation.suggested_quality_tier ||
            lastInterpretation.suggested_duration_preset) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
              {lastInterpretation.semantic_tags.map((tag) => {
                const active = activeSemanticSet.has(tag.toLowerCase());
                return (
                  <button
                    key={`interp-${tag}`}
                    type="button"
                    onClick={() => handleToggleTag(tag)}
                    className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300'
                    }`}
                  >
                    {active ? <Check className="h-3 w-3" /> : <Tag className="h-3 w-3" />}
                    {tag}
                  </button>
                );
              })}

              {lastInterpretation.suggested_quality_tier && (
                <button
                  type="button"
                  onClick={() => onApplyQualitySuggestion(lastInterpretation.suggested_quality_tier!)}
                  className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                >
                  Zastosuj jakość: {lastInterpretation.suggested_quality_tier.toUpperCase()}
                </button>
              )}

              {lastInterpretation.suggested_duration_preset && (
                <button
                  type="button"
                  onClick={() => onApplyDurationSuggestion(lastInterpretation.suggested_duration_preset!)}
                  className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                >
                  Zastosuj długość:{' '}
                  {DURATION_LABELS[lastInterpretation.suggested_duration_preset] ||
                    lastInterpretation.suggested_duration_preset}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Database Semantic Tag Facets + Match Mode */}
      <div className="space-y-2 border-t border-slate-200/80 pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 font-medium text-slate-700">
            <Layers className="h-3.5 w-3.5 text-blue-600" />
            <span>Dostępne tagi semantyczne w bazie ({displayedTags.length}):</span>
          </div>
          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label="Tryb dopasowania tagów semantycznych"
              className="inline-flex rounded-md border border-slate-200 bg-white p-0.5"
            >
              <button
                type="button"
                onClick={() => onChangeSemanticTagsMode('any')}
                className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                  semanticTagsMode === 'any'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                OR (dowolny)
              </button>
              <button
                type="button"
                onClick={() => onChangeSemanticTagsMode('all')}
                className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                  semanticTagsMode === 'all'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                AND (wszystkie)
              </button>
            </div>
            {(activeSemanticTags.length > 0 || onlyWithSemanticTags) && (
              <button
                type="button"
                onClick={() => {
                  onChangeSemanticTags('');
                  onChangeOnlyWithSemanticTags(false);
                }}
                className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
              >
                Wyczyść semantyczne
              </button>
            )}
          </div>
        </div>

        {displayedTags.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-2 text-[11px] text-slate-500">
            Brak zapisanych tagów semantycznych w katalogu. Kliknij „Generuj tagi semantyczne” powyżej lub wpisz
            zapytanie opisowe, aby Gemini dopasowało kryteria do Twoich filmów.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {displayedTags.map((opt) => {
              const selected = activeSemanticSet.has(opt.value.toLowerCase());
              return (
                <button
                  key={`sem-facet-${opt.value}`}
                  type="button"
                  onClick={() => handleToggleTag(opt.value)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    selected
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700'
                  }`}
                >
                  <span>{opt.value}</span>
                  {opt.count > 0 && (
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        selected ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      {opt.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
