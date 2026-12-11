import {ChevronDown, ChevronUp, Terminal, Activity} from 'lucide-react';
import {useState} from 'react';
import {ImportMonitor} from './ImportMonitor';
import {LogViewer} from './LogViewer';

interface BottomLogsAndMonitorDockProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  trackedJobId?: string | null;
  refreshSignal?: number;
  onOpenQueue?: () => void;
}

export function BottomLogsAndMonitorDock({
  onNotify,
  trackedJobId = null,
  refreshSignal = 0,
  onOpenQueue,
}: BottomLogsAndMonitorDockProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <aside
      aria-label="Dolny panel monitorowania i dziennika"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-300 bg-white shadow-2xl transition-all duration-200"
    >
      {/* Slim status bar header */}
      <div className="flex h-10 items-center justify-between bg-slate-900 px-4 text-xs text-white">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 font-medium">
            <Terminal className="h-4 w-4 text-blue-400" />
            <span>Dziennik w czasie rzeczywistym</span>
          </div>
          <span className="text-slate-500">|</span>
          <div className="flex items-center gap-1.5 font-medium">
            <Activity className="h-4 w-4 text-emerald-400" />
            <span>Aktywne zadania na żywo</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 rounded bg-slate-800 px-3 py-1 font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
        >
          {expanded ? (
            <>
              <span>Zwiń pasek</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </>
          ) : (
            <>
              <span>Wysuń dziennik i monitor (2 kolumny)</span>
              <ChevronUp className="h-3.5 w-3.5" />
            </>
          )}
        </button>
      </div>

      {/* Expanded 2-column container (2/3 LogViewer + 1/3 ImportMonitor) */}
      {expanded && (
        <div className="grid grid-cols-1 gap-3 border-t border-slate-200 bg-slate-50 p-3 lg:grid-cols-3 max-h-[440px] overflow-y-auto">
          <div className="lg:col-span-2">
            <LogViewer onNotify={onNotify} />
          </div>
          <div className="lg:col-span-1">
            <ImportMonitor
              onNotify={onNotify}
              trackedJobId={trackedJobId}
              refreshSignal={refreshSignal}
              onOpenQueue={onOpenQueue}
            />
          </div>
        </div>
      )}
    </aside>
  );
}
