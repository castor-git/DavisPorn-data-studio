import {ChevronDown, ChevronUp, Terminal, Activity} from 'lucide-react';
import {useState, useEffect, useRef} from 'react';
import {ImportMonitor} from './ImportMonitor';
import {LogViewer} from './LogViewer';

interface BottomLogsAndMonitorDockProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  trackedJobId?: string | null;
  refreshSignal?: number;
  onOpenQueue?: () => void;
}

const STORAGE_KEY_HEIGHT = 'davisporn_dock_height';
const STORAGE_KEY_EXPANDED = 'davisporn_dock_expanded';

export function BottomLogsAndMonitorDock({
  onNotify,
  trackedJobId = null,
  refreshSignal = 0,
  onOpenQueue,
}: BottomLogsAndMonitorDockProps) {
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_EXPANDED);
      return saved !== null ? JSON.parse(saved) : false;
    } catch {
      return false;
    }
  });

  const [height, setHeight] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_HEIGHT);
      return saved !== null ? Number(saved) : 260;
    } catch {
      return 260;
    }
  });

  const [activeTab, setActiveTab] = useState<'both' | 'logs' | 'monitor'>('both');
  const draggingRef = useRef(false);
  const startYRef = useRef(0);
  const startHeightRef = useRef(260);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_EXPANDED, JSON.stringify(expanded));
    } catch {}
  }, [expanded]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_HEIGHT, String(height));
    } catch {}
  }, [height]);

  const handleMouseDown = (e: React.MouseEvent) => {
    draggingRef.current = true;
    startYRef.current = e.clientY;
    startHeightRef.current = height;
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    e.preventDefault();
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (!draggingRef.current) return;
    const deltaY = startYRef.current - e.clientY; // dragging up increases height
    const nextH = Math.max(140, Math.min(window.innerHeight * 0.75, startHeightRef.current + deltaY));
    setHeight(nextH);
    if (!expanded && nextH > 160) {
      setExpanded(true);
    }
  };

  const handleMouseUp = () => {
    draggingRef.current = false;
    document.removeEventListener('mousemove', handleMouseMove);
    document.removeEventListener('mouseup', handleMouseUp);
  };

  return (
    <aside
      aria-label="Dolny panel monitorowania i dziennika"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-300 bg-white shadow-2xl flex flex-col transition-shadow"
      style={{height: expanded ? `${height}px` : '40px'}}
    >
      {/* Resize Handle */}
      {expanded && (
        <div
          onMouseDown={handleMouseDown}
          className="h-1.5 w-full bg-slate-200 hover:bg-blue-500 cursor-ns-resize transition-colors shrink-0"
          title="Przeciągnij w górę lub w dół, aby zmienić wysokość panelu"
        />
      )}

      {/* Unified Compact Header */}
      <div className="flex h-10 shrink-0 items-center justify-between bg-slate-900 px-3 text-xs text-white">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('both');
              setExpanded(true);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
              activeTab === 'both' && expanded ? 'bg-slate-800 text-blue-300' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Terminal className="h-3.5 w-3.5 text-blue-400" />
            <span className="hidden sm:inline">Dziennik i Monitor</span>
            <span className="sm:hidden">Logi / Monitor</span>
          </button>
          <span className="text-slate-600">|</span>
          <button
            type="button"
            onClick={() => {
              setActiveTab('logs');
              setExpanded(true);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded font-medium cursor-pointer transition-colors ${
              activeTab === 'logs' && expanded ? 'bg-slate-800 text-blue-300' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Terminal className="h-3.5 w-3.5 text-blue-400" />
            <span>LogViewer</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('monitor');
              setExpanded(true);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded font-medium cursor-pointer transition-colors ${
              activeTab === 'monitor' && expanded ? 'bg-slate-800 text-emerald-300' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>ImportMonitor</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = height === 260 ? 420 : 260;
              setHeight(next);
              setExpanded(true);
            }}
            title="Szybka zmiana wysokości (Kompakt / Rozszerzony)"
            className="hidden md:inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            <span>{height > 300 ? 'Wysoki' : 'Kompakt'}</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
          >
            {expanded ? (
              <>
                <span>Zwiń</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                <span>Rozwiń panel</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expanded Content Area with Internal Scroll */}
      {expanded && (
        <div className="flex-1 overflow-y-auto bg-slate-50 p-2.5">
          {activeTab === 'both' && (
            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <LogViewer onNotify={onNotify} compact />
              </div>
              <div className="lg:col-span-1">
                <ImportMonitor
                  onNotify={onNotify}
                  trackedJobId={trackedJobId}
                  refreshSignal={refreshSignal}
                  onOpenQueue={onOpenQueue}
                  compact
                />
              </div>
            </div>
          )}
          {activeTab === 'logs' && <LogViewer onNotify={onNotify} compact />}
          {activeTab === 'monitor' && (
            <ImportMonitor
              onNotify={onNotify}
              trackedJobId={trackedJobId}
              refreshSignal={refreshSignal}
              onOpenQueue={onOpenQueue}
              compact
            />
          )}
        </div>
      )}
    </aside>
  );
}
