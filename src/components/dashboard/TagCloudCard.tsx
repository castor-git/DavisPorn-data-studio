import {
  Download,
  Filter,
  Image,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {useMemo, useRef, useState} from 'react';

export interface TagCloudItemDto {
  value: string;
  count: number;
}

export interface TagCloudCardProps {
  topKeywords?: TagCloudItemDto[];
  loading?: boolean;
  onSelectTag?: (tag: string) => void;
  onGoToDatabase?: (filterTag?: string) => void;
  onNotify?: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type TagSortMode = 'most_frequent' | 'rare_long_tail' | 'alphabetical';

export function TagCloudCard({
  topKeywords = [],
  loading = false,
  onSelectTag,
  onGoToDatabase,
  onNotify,
}: TagCloudCardProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [sortMode, setSortMode] = useState<TagSortMode>('most_frequent');
  const [minCountFilter, setMinCountFilter] = useState<number>(0);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const [exportingPng, setExportingPng] = useState(false);

  const filteredKeywords = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    let list = topKeywords;

    if (minCountFilter > 0) {
      list = list.filter((k) => k.count >= minCountFilter);
    }

    if (q) {
      list = list.filter((k) => k.value.toLowerCase().includes(q));
    }

    return [...list].sort((a, b) => {
      if (sortMode === 'most_frequent') {
        return b.count - a.count || a.value.localeCompare(b.value);
      }
      if (sortMode === 'rare_long_tail') {
        return a.count - b.count || a.value.localeCompare(b.value);
      }
      return a.value.localeCompare(b.value);
    });
  }, [topKeywords, filterQuery, sortMode, minCountFilter]);

  const maxCount = useMemo(() => {
    if (!topKeywords.length) return 1;
    return Math.max(...topKeywords.map((k) => k.count), 1);
  }, [topKeywords]);

  const totalOccurrences = useMemo(() => {
    return filteredKeywords.reduce((acc, k) => acc + k.count, 0);
  }, [filteredKeywords]);

  function handleTagClick(tag: string) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        void navigator.clipboard.writeText(tag);
        setCopiedTag(tag);
        window.setTimeout(() => setCopiedTag(null), 1500);
      }
    } catch {
      // ignore
    }

    if (onSelectTag) {
      onSelectTag(tag);
    } else if (onGoToDatabase) {
      onGoToDatabase(tag);
    }
  }

  function handleExportPng() {
    if (filteredKeywords.length === 0) return;
    setExportingPng(true);
    try {
      const canvas = document.createElement('canvas');
      const width = 1200;
      const padding = 40;
      const tagHeight = 36;
      const tagPaddingX = 14;
      const tagGap = 10;

      // Measure layout first to determine dynamic height
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Nie można utworzyć kontekstu 2D canvas');

      ctx.font = '14px system-ui, -apple-system, sans-serif';

      let currentX = padding;
      let currentY = 140; // start after header
      const maxWidth = width - padding;

      const itemsToRender: Array<{
        text: string;
        countText: string;
        x: number;
        y: number;
        pillWidth: number;
        ratio: number;
      }> = [];

      for (const item of filteredKeywords.slice(0, 120)) {
        const text = item.value;
        const countText = String(item.count);
        const textWidth = ctx.measureText(text).width;
        const countWidth = ctx.measureText(countText).width + 12;
        const pillWidth = textWidth + countWidth + tagPaddingX * 2 + 8;

        if (currentX + pillWidth > maxWidth) {
          currentX = padding;
          currentY += tagHeight + tagGap;
        }

        const ratio = Math.max(0.2, Math.min(1.0, item.count / maxCount));
        itemsToRender.push({
          text,
          countText,
          x: currentX,
          y: currentY,
          pillWidth,
          ratio,
        });

        currentX += pillWidth + tagGap;
      }

      const totalHeight = currentY + tagHeight + padding + 40;
      canvas.width = width;
      canvas.height = totalHeight;

      // Redraw background & contents with calibrated dimensions
      const drawCtx = canvas.getContext('2d')!;
      drawCtx.fillStyle = '#0f172a'; // slate-900 dark modern theme
      drawCtx.fillRect(0, 0, width, totalHeight);

      // Gradient accent top bar
      const grad = drawCtx.createLinearGradient(0, 0, width, 0);
      grad.addColorStop(0, '#2563eb');
      grad.addColorStop(0.5, '#7c3aed');
      grad.addColorStop(1, '#06b6d4');
      drawCtx.fillStyle = grad;
      drawCtx.fillRect(0, 0, width, 6);

      // Title
      drawCtx.fillStyle = '#ffffff';
      drawCtx.font = 'bold 24px system-ui, -apple-system, sans-serif';
      drawCtx.fillText('Davis Porn Feed Importer · Chmura Tagów i Słów Kluczowych', padding, 50);

      // Subtitle
      drawCtx.fillStyle = '#94a3b8';
      drawCtx.font = '13px system-ui, -apple-system, sans-serif';
      const nowStr = new Date().toLocaleDateString('pl-PL', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
      drawCtx.fillText(
        `Wyświetlono ${itemsToRender.length} tagów (łącznie ${totalOccurrences.toLocaleString('pl-PL')} wystąpień) · Wygenerowano: ${nowStr}`,
        padding,
        78,
      );

      // Divider
      drawCtx.strokeStyle = '#334155';
      drawCtx.lineWidth = 1;
      drawCtx.beginPath();
      drawCtx.moveTo(padding, 98);
      drawCtx.lineTo(width - padding, 98);
      drawCtx.stroke();

      // Render tags
      for (const item of itemsToRender) {
        // Pill background
        drawCtx.beginPath();
        const r = 8;
        const x = item.x;
        const y = item.y;
        const w = item.pillWidth;
        const h = tagHeight;
        drawCtx.roundRect(x, y, w, h, r);

        if (item.ratio > 0.75) {
          drawCtx.fillStyle = '#2563eb'; // vibrant blue
        } else if (item.ratio > 0.45) {
          drawCtx.fillStyle = '#1e293b'; // slate-800
          drawCtx.strokeStyle = '#3b82f6';
          drawCtx.lineWidth = 1;
          drawCtx.stroke();
        } else {
          drawCtx.fillStyle = '#1e293b';
          drawCtx.strokeStyle = '#334155';
          drawCtx.lineWidth = 1;
          drawCtx.stroke();
        }
        drawCtx.fill();

        // Tag label
        drawCtx.fillStyle = '#ffffff';
        drawCtx.font = item.ratio > 0.75 ? 'bold 14px system-ui' : '13px system-ui';
        drawCtx.fillText(item.text, x + tagPaddingX, y + 23);

        // Count badge pill
        const countX = x + w - tagPaddingX - (drawCtx.measureText(item.countText).width + 8);
        const countY = y + 7;
        const countW = drawCtx.measureText(item.countText).width + 10;
        const countH = 20;
        drawCtx.beginPath();
        drawCtx.roundRect(countX, countY, countW, countH, 10);
        drawCtx.fillStyle = item.ratio > 0.75 ? '#1d4ed8' : '#334155';
        drawCtx.fill();

        drawCtx.fillStyle = item.ratio > 0.75 ? '#ffffff' : '#94a3b8';
        drawCtx.font = 'bold 11px system-ui';
        drawCtx.fillText(item.countText, countX + 5, countY + 14);
      }

      // Footer
      drawCtx.fillStyle = '#64748b';
      drawCtx.font = '11px system-ui';
      drawCtx.fillText(
        'Eksport z modułu Dashboard · Kliknij tag w aplikacji, aby natychmiast przejść do Eksploratora Bazy.',
        padding,
        totalHeight - 16,
      );

      // Trigger download
      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `chmura_tagow_${new Date().toISOString().slice(0, 10)}.png`;
      link.href = dataUrl;
      link.click();

      if (onNotify) {
        onNotify('Wyeksportowano chmurę tagów do pliku graficznego PNG!', 'ok');
      }
    } catch (err) {
      if (onNotify) {
        onNotify(`Błąd generowania PNG: ${(err as Error).message}`, 'err');
      }
    } finally {
      setExportingPng(false);
    }
  }

  return (
    <section
      aria-label="Chmura słów kluczowych i tagów"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-blue-600 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900">
              Interaktywna Chmura Tagów i Słów Kluczowych
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Najczęściej występujące słowa kluczowe w zaimportowanych filmach — kliknij dowolny tag, aby
            natychmiast przefiltrować bazę danych
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPng}
            disabled={filteredKeywords.length === 0 || exportingPng}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            title="Eksportuj wyrenderowaną chmurę do pliku PNG"
          >
            <Download className="h-3.5 w-3.5 text-blue-600" />
            {exportingPng ? 'Generowanie PNG...' : 'Eksportuj PNG'}
          </button>

          {onGoToDatabase && (
            <button
              type="button"
              onClick={() => onGoToDatabase()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Filter className="h-3.5 w-3.5 text-blue-600" />
              Eksplorator bazy
            </button>
          )}
        </div>
      </div>

      {/* Search and Advanced Long-Tail Filters Bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        {/* Quick Search */}
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Szukaj tagu lub słowa kluczowego..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-8 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-hidden"
          />
          {filterQuery && (
            <button
              type="button"
              onClick={() => setFilterQuery('')}
              className="absolute right-2.5 top-2.5 rounded p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Sort Presets (Including Rare / Long-Tail) */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate-500">Kolejność:</span>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setSortMode('most_frequent')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sortMode === 'most_frequent'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TrendingUp className="h-3 w-3" />
              Najczęstsze
            </button>
            <button
              type="button"
              onClick={() => setSortMode('rare_long_tail')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sortMode === 'rare_long_tail'
                  ? 'bg-white text-purple-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Pokaż rzadkie słowa kluczowe (long-tail)"
            >
              <TrendingDown className="h-3 w-3" />
              Rzadkie (long-tail)
            </button>
            <button
              type="button"
              onClick={() => setSortMode('alphabetical')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sortMode === 'alphabetical'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              A-Z
            </button>
          </div>

          {/* Min count selector */}
          <select
            value={minCountFilter}
            onChange={(e) => setMinCountFilter(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-hidden"
          >
            <option value={0}>Wszystkie (w tym count = 1)</option>
            <option value={2}>Min. 2 wystąpienia</option>
            <option value={5}>Min. 5 wystąpień</option>
            <option value={10}>Min. 10 wystąpień</option>
          </select>
        </div>
      </div>

      {/* Results Count Banner */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span className="tabular-nums font-mono">
          Wyświetlono: <strong className="text-slate-800">{filteredKeywords.length}</strong> z{' '}
          <strong className="text-slate-800">{topKeywords.length}</strong> tagów (łączna liczba
          wystąpień:{' '}
          <strong className="text-blue-700">{totalOccurrences.toLocaleString('pl-PL')}</strong>)
        </span>
        {copiedTag && (
          <span className="font-semibold text-emerald-700 animate-fadeIn">
            ✓ Skopiowano „{copiedTag}” do schowka i przefiltrowano
          </span>
        )}
      </div>

      {/* Cloud Display Box */}
      <div className="mt-3 min-h-[170px] rounded-xl border border-slate-100 bg-slate-50/70 p-4">
        {loading && !topKeywords.length ? (
          <div className="flex h-36 items-center justify-center text-xs text-slate-400">
            <RefreshCw className="mr-2 h-4 w-4 animate-spin text-blue-500" />
            Ładowanie chmury tagów z bazy danych...
          </div>
        ) : filteredKeywords.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center text-center text-xs text-slate-500">
            <Tag className="mb-2 h-6 w-6 text-slate-300" />
            <p>Brak tagów pasujących do kryteriów wyszukiwania.</p>
            <p className="mt-1 text-[11px] text-slate-400">
              Zmień frazę wyszukiwania lub zresetuj filtr częstotliwości.
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 items-center">
            {filteredKeywords.map((item) => {
              const weightRatio = Math.max(0.2, Math.min(1.0, item.count / maxCount));
              const isHighFreq = weightRatio > 0.75;
              const isMidFreq = weightRatio > 0.45;
              const isLowFreq = weightRatio <= 0.25;

              const styleClasses = isHighFreq
                ? 'text-sm font-bold px-3 py-1.5 bg-blue-600 text-white shadow-xs hover:bg-blue-700 hover:scale-105'
                : isMidFreq
                  ? 'text-xs font-semibold px-2.5 py-1 bg-blue-100 text-blue-900 hover:bg-blue-200 hover:scale-102'
                  : isLowFreq && sortMode === 'rare_long_tail'
                    ? 'text-xs font-medium px-2.5 py-1 bg-purple-50 text-purple-800 border border-purple-200 hover:bg-purple-100'
                    : 'text-xs font-normal px-2.5 py-1 bg-white text-slate-700 border border-slate-200 hover:bg-slate-100';

              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => handleTagClick(item.value)}
                  title={`Kliknij, aby przefiltrować bazę dla tagu „${item.value}” (${item.count} filmów)`}
                  className={`inline-flex items-center gap-1.5 rounded-lg transition-all cursor-pointer ${styleClasses}`}
                >
                  <span>{item.value}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono ${
                      isHighFreq
                        ? 'bg-blue-700 text-white/95'
                        : isLowFreq && sortMode === 'rare_long_tail'
                          ? 'bg-purple-200 text-purple-900'
                          : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
