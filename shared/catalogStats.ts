import {extractVideoDurationSeconds, parseDurationToSeconds} from './durationFilter.ts';
import {extractVideoQualityHeight} from './qualityFilter.ts';

export interface CatalogStatBucket {
  key: string;
  label: string;
  count: number;
  pct: number;
}

export interface CatalogVideoStatsInput {
  lengthSec?: number | null;
  lengthMin?: string | null;
  qualityMax?: string | null;
  isHd?: number | null;
  customDataJson?: string | null;
}

function pctOf(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

export function computeCatalogRecordBuckets(rows: CatalogVideoStatsInput[]): {
  duration_stats: CatalogStatBucket[];
  quality_stats: CatalogStatBucket[];
} {
  const durationCounts = {
    under_1m: 0,
    '1_2m': 0,
    '2_5m': 0,
    '5_15m': 0,
    '15_30m': 0,
    over_30m: 0,
    unknown: 0,
  };

  const qualityCounts = {
    sd: 0,
    hd_720: 0,
    fhd_1080: 0,
    uhd_4k: 0,
    unknown: 0,
  };

  for (const r of rows) {
    let customData: Record<string, unknown> = {};
    if (r.customDataJson) {
      try {
        const parsed = JSON.parse(r.customDataJson);
        if (parsed && typeof parsed === 'object') {
          customData = parsed as Record<string, unknown>;
        }
      } catch {
        // ignore malformed json
      }
    }

    // Duration bucket
    let sec: number | null =
      typeof r.lengthSec === 'number' && Number.isFinite(r.lengthSec) && r.lengthSec > 0
        ? Math.round(r.lengthSec)
        : null;
    if (sec === null && r.lengthMin) {
      const trimmed = String(r.lengthMin).trim();
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const m = parseFloat(trimmed);
        if (m > 0) sec = Math.round(m * 60);
      } else {
        sec = parseDurationToSeconds(trimmed);
      }
    }
    if (sec === null) {
      sec = extractVideoDurationSeconds(customData, null);
    }

    if (sec === null) {
      durationCounts.unknown += 1;
    } else if (sec < 60) {
      durationCounts.under_1m += 1;
    } else if (sec < 120) {
      durationCounts['1_2m'] += 1;
    } else if (sec < 300) {
      durationCounts['2_5m'] += 1;
    } else if (sec < 900) {
      durationCounts['5_15m'] += 1;
    } else if (sec < 1800) {
      durationCounts['15_30m'] += 1;
    } else {
      durationCounts.over_30m += 1;
    }

    // Quality bucket
    const qualityHeight = extractVideoQualityHeight(customData, {
      quality_max: r.qualityMax ?? customData.quality_max ?? null,
      is_hd: r.isHd ?? customData.is_hd ?? null,
    });

    if (qualityHeight === null) {
      qualityCounts.unknown += 1;
    } else if (qualityHeight >= 2160) {
      qualityCounts.uhd_4k += 1;
    } else if (qualityHeight >= 1080) {
      qualityCounts.fhd_1080 += 1;
    } else if (qualityHeight >= 720) {
      qualityCounts.hd_720 += 1;
    } else {
      qualityCounts.sd += 1;
    }
  }

  const total = rows.length;

  return {
    duration_stats: [
      {key: 'under_1m', label: 'Poniżej 1 min', count: durationCounts.under_1m, pct: pctOf(durationCounts.under_1m, total)},
      {key: '1_2m', label: '1–2 min', count: durationCounts['1_2m'], pct: pctOf(durationCounts['1_2m'], total)},
      {key: '2_5m', label: '2–5 min', count: durationCounts['2_5m'], pct: pctOf(durationCounts['2_5m'], total)},
      {key: '5_15m', label: '5–15 min', count: durationCounts['5_15m'], pct: pctOf(durationCounts['5_15m'], total)},
      {key: '15_30m', label: '15–30 min', count: durationCounts['15_30m'], pct: pctOf(durationCounts['15_30m'], total)},
      {key: 'over_30m', label: 'Powyżej 30 min', count: durationCounts.over_30m, pct: pctOf(durationCounts.over_30m, total)},
      {key: 'unknown', label: 'Brak czasu / Live', count: durationCounts.unknown, pct: pctOf(durationCounts.unknown, total)},
    ],
    quality_stats: [
      {key: 'sd', label: 'SD (< 720p)', count: qualityCounts.sd, pct: pctOf(qualityCounts.sd, total)},
      {key: 'hd_720', label: 'HD (720p)', count: qualityCounts.hd_720, pct: pctOf(qualityCounts.hd_720, total)},
      {key: 'fhd_1080', label: 'Full HD (1080p)', count: qualityCounts.fhd_1080, pct: pctOf(qualityCounts.fhd_1080, total)},
      {key: 'uhd_4k', label: '4K / UHD (2160p+)', count: qualityCounts.uhd_4k, pct: pctOf(qualityCounts.uhd_4k, total)},
      {key: 'unknown', label: 'Nieokreślona', count: qualityCounts.unknown, pct: pctOf(qualityCounts.unknown, total)},
    ],
  };
}
