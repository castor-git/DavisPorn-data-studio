import {AlertTriangle, Home, RotateCcw} from 'lucide-react';
import {Component, type ErrorInfo, type ReactNode} from 'react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number;
  title?: string;
  onReset?: () => void;
  onReturnHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Nieznany błąd renderowania interfejsu.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary] Caught render error:', error, info?.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({hasError: false, errorMessage: ''});
    }
  }

  private handleReset = () => {
    this.setState({hasError: false, errorMessage: ''});
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="mx-auto my-6 max-w-xl rounded-xl border border-rose-200 bg-white p-6 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-slate-900">
              {this.props.title || 'Wystąpił problem podczas wyświetlania widoku'}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Zabezpieczenie przechwyciło błąd komponentu, aby zapobiec zawieszeniu lub białemu ekranowi aplikacji.
            </p>
            {this.state.errorMessage && (
              <p className="mt-2.5 rounded-lg border border-rose-100 bg-rose-50/70 px-3 py-2 font-mono text-[11px] text-rose-900 break-words">
                {this.state.errorMessage}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Spróbuj ponownie
              </button>
              {this.props.onReturnHome && (
                <button
                  type="button"
                  onClick={() => {
                    this.setState({hasError: false, errorMessage: ''});
                    this.props.onReturnHome?.();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Home className="h-3.5 w-3.5" />
                  Wróć do Dashboardu
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
}
