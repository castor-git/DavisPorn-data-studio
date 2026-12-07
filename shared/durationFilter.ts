export function normalizeDurationMinutes(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const raw = typeof value === 'string' ? value.trim().replace(',', '.') : value;
  if (raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

export function parseDurationToSeconds(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw <= 0) return null;
    return Math.round(raw);
  }

  const s = String(raw).trim();
  if (!s) return null;

  // Numeric seconds string e.g. "245" or "245.5"
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = parseFloat(s);
    return n > 0 ? Math.round(n) : null;
  }

  // HH:MM:SS or MM:SS
  const colonMatch = /^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (colonMatch) {
    if (colonMatch[3] !== undefined) {
      const h = parseInt(colonMatch[1], 10);
      const m = parseInt(colonMatch[2], 10);
      const sec = parseInt(colonMatch[3], 10);
      const total = h * 3600 + m * 60 + sec;
      return total > 0 ? total : null;
    }
    const m = parseInt(colonMatch[1], 10);
    const sec = parseInt(colonMatch[2], 10);
    const total = m * 60 + sec;
    return total > 0 ? total : null;
  }

  // Human tokens e.g. "1h 12m 30s", "5m 20s", "12 min"
  let total = 0;
  let matchedToken = false;
  const hMatch = /(\d+)\s*(?:h|hr|hrs|godz)\b/i.exec(s);
  if (hMatch) {
    total += parseInt(hMatch[1], 10) * 3600;
    matchedToken = true;
  }
  const mMatch = /(\d+)\s*(?:m|min|mins)\b/i.exec(s);
  if (mMatch) {
    total += parseInt(mMatch[1], 10) * 60;
    matchedToken = true;
  }
  const sMatch = /(\d+)\s*(?:s|sec|sek)\b/i.exec(s);
  if (sMatch) {
    total += parseInt(sMatch[1], 10);
    matchedToken = true;
  }
  if (matchedToken && total > 0) {
    return total;
  }

  return null;
}

export function extractVideoDurationSeconds(
  rawItem: Record<string, unknown>,
  mappedRecord?: Record<string, unknown> | null,
): number | null {
  const secCandidates: unknown[] = [
    mappedRecord?.length_sec,
    rawItem.length_sec,
    rawItem.duration_sec,
    rawItem.duration_seconds,
    rawItem.seconds,
  ];
  for (const c of secCandidates) {
    const parsed = parseDurationToSeconds(c);
    if (parsed !== null) return parsed;
  }

  const genericCandidates: unknown[] = [
    rawItem.duration,
    rawItem.length,
    rawItem.video_duration,
    rawItem.runtime,
    mappedRecord?.length_min,
    rawItem.length_min,
  ];
  for (const c of genericCandidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      return Math.round(c);
    }
    const str = String(c ?? '').trim();
    if (!str) continue;
    // Plain number inside length_min means minutes if <= 180 and field is length_min
    if (/^\d+(?:\.\d+)?$/.test(str) && (c === mappedRecord?.length_min || c === rawItem.length_min)) {
      const n = parseFloat(str);
      if (n > 0) return Math.round(n * 60);
    }
    const parsed = parseDurationToSeconds(str);
    if (parsed !== null) return parsed;
  }

  return null;
}

export function matchesDurationFilter(
  rawItem: Record<string, unknown>,
  mappedRecord: Record<string, unknown> | null | undefined,
  minMinutes: unknown,
  maxMinutes?: unknown,
): boolean {
  const minMin = normalizeDurationMinutes(minMinutes);
  const maxMin = normalizeDurationMinutes(maxMinutes);
  if (minMin === null && maxMin === null) return true;

  const durationSec = extractVideoDurationSeconds(rawItem, mappedRecord);
  if (durationSec === null) return false;

  if (minMin !== null && durationSec < Math.round(minMin * 60)) {
    return false;
  }
  if (maxMin !== null && durationSec > Math.round(maxMin * 60)) {
    return false;
  }
  return true;
}
