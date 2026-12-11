import {CheckCircle2, RefreshCw, Sparkles, X} from 'lucide-react';
import {useState} from 'react';
import {buildXhamsterKeywords} from '../../shared/xhamsterFeeds';
import {apiFetch} from '../api';

interface TagCategoryPolarityTestModalProps {
  open: boolean;
  onClose: () => void;
  onNotify?: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

const SAMPLE_RAW_STRING =
  'Beach Gangbang HD Videos Cheerleader 18 Year Old Cum Swallowing Punjabi Fat Pussy Pussy Licking Indian Sex Squirting Pussy Pussy Fucking Pussies Fingering Pussy Tamil Sex Wet Pussy Hindi Sex 18 Year Old Pussy Indian Aunty Sex Black Private Films FapHouse Hairy Pussy Hot Sex Creampie Pussy';

const SAMPLE_PORNSTARS = 'Darexxhoney, Mia Star';

export function TagCategoryPolarityTestModal({open, onClose, onNotify}: TagCategoryPolarityTestModalProps) {
  const [rawText, setRawText] = useState(SAMPLE_RAW_STRING);
  const [pornstarsText, setPornstarsText] = useState(SAMPLE_PORNSTARS);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    categories: string[];
    keywords: string;
    count: number;
  } | null>(null);

  if (!open) return null;

  async function handleTestParsing() {
    setLoading(true);
    try {
      const trimmed = rawText.trim();
      const stars = pornstarsText
        .split(/[,;|]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const data = await apiFetch<{categories: string[]; count: number}>('/api/feeds/xhamster-split-test', {
        method: 'POST',
        body: JSON.stringify({raw_text: trimmed}),
      });
      const splitCats = data.categories || [];
      const computedKeywords = buildXhamsterKeywords({
        pornstars: stars,
        tags: splitCats,
        categories: splitCats,
      });

      setResult({
        categories: splitCats,
        keywords: computedKeywords,
        count: splitCats.length,
      });
      if (onNotify) onNotify(`Przetestowano polaryzację: wyodrębniono ${splitCats.length} kategorii/tagów.`, 'ok');
    } catch (err) {
      if (onNotify) onNotify(`Błąd testu parsowania: ${(err as Error).message}`, 'err');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-indigo-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
                Podgląd testowy parsowania: Polaryzacja tagów i kategorii (xHamster / VOD)
              </h2>
              <p className="text-xs text-slate-500">
                Sprawdź, jak algorytm Dynamic Programming oraz słownik taksonomii rozdzielają space-concatenated ciągi na tablice kategorii.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="test-raw-input" className="block text-xs font-semibold text-slate-700">
                Surowy ciąg wejściowy (np. pole #CHANNEL / chs ze spacjami):
              </label>
              <textarea
                id="test-raw-input"
                rows={5}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="test-pornstars-input" className="block text-xs font-semibold text-slate-700">
                Gwiazdy porno (pornstars / models) do testu keywordów:
              </label>
              <input
                id="test-pornstars-input"
                type="text"
                value={pornstarsText}
                onChange={(e) => setPornstarsText(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
              <div className="mt-4">
                <button
                  type="button"
                  disabled={loading || !rawText.trim()}
                  onClick={handleTestParsing}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
                >
                  {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  Uruchom test polaryzacji i segmentacji
                </button>
              </div>
            </div>
          </div>

          {result && (
            <div className="space-y-4 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <h3 className="text-xs font-bold text-emerald-950">
                  Wynik testu parsowania ({result.count} wyodrębnionych elementów):
                </h3>
              </div>

              <div>
                <span className="text-[11px] font-semibold text-slate-700">Rozdzielone kategorie / tagi (categories_list):</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5 max-h-40 overflow-y-auto rounded-md border border-emerald-200 bg-white p-2.5">
                  {result.categories.map((cat, idx) => (
                    <span
                      key={idx}
                      className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 font-mono text-[11px] font-medium text-indigo-900"
                    >
                      {cat}
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-[11px] font-semibold text-slate-700">Wygenerowane słowa kluczowe (gwiazda + kategoria):</span>
                <div className="mt-1 rounded-md border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-800 max-h-32 overflow-y-auto">
                  {result.keywords || '(brak)'}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Zamknij podgląd testowy
          </button>
        </div>
      </div>
    </div>
  );
}
