import {formatGeminiErrorMessage} from '../../shared/geminiError';

export function formatUiErrorMessage(raw: string | null | undefined, fallback = ''): string {
  if (!raw || !raw.trim()) return fallback;
  const formatted = formatGeminiErrorMessage(raw);
  return formatted || raw;
}
