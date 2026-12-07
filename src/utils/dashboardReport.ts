import {jsPDF} from 'jspdf';
import type {
  AnalyticsDashboardDto,
  ComplianceReportCheckDto,
  DashboardComplianceReportDto,
  FeedHealthResponseDto,
} from '../types';
import type {ImportForecastSummary} from './dashboardMetrics';

const PDF_CHAR_MAP: Record<string, string> = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
  Ą: 'A',
  Ć: 'C',
  Ę: 'E',
  Ł: 'L',
  Ń: 'N',
  Ó: 'O',
  Ś: 'S',
  Ź: 'Z',
  Ż: 'Z',
  '—': '-',
  '–': '-',
  '„': '"',
  '”': '"',
  '’': "'",
  '·': '*',
  '≥': '>=',
  '≤': '<=',
  '→': '->',
  '²': '2',
};

export function toPdfSafeText(input: string): string {
  return String(input || '').replace(
    /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ—–„”’·≥≤→²]/g,
    (ch) => PDF_CHAR_MAP[ch] ?? ch,
  );
}

export function buildDashboardComplianceReport(opts: {
  data: AnalyticsDashboardDto | null;
  forecast7d: Pick<
    ImportForecastSummary,
    'totalForecast7d' | 'avgForecastDaily' | 'avgHistory30d' | 'trendDirection'
  >;
  feedHealth: FeedHealthResponseDto | null;
  days: number;
  generatedAt?: string;
}): DashboardComplianceReportDto {
  const {data, forecast7d, feedHealth, days} = opts;
  const generatedAt = opts.generatedAt || new Date().toISOString();
  const overview = data?.overview ?? {
    total_videos: 0,
    active_videos: 0,
    offline_videos: 0,
    removed_videos: 0,
    hd_videos: 0,
    total_clicks: 0,
    total_jobs: 0,
    job_success_rate_pct: 100,
  };
  const feedsSummary = data?.feeds_summary ?? {
    active_feeds_count: 0,
    enabled_schedules: 0,
    total_schedules: 0,
    running_feed_jobs: 0,
    queued_feed_jobs: 0,
    active_sources: 0,
    cached_feeds: 0,
  };
  const durationStats = data?.duration_stats ?? [];
  const qualityStats = data?.quality_stats ?? [];

  const totalVideos = Math.max(0, overview.total_videos || 0);
  const missingDuration = durationStats.find((b) => b.key === 'unknown')?.count ?? 0;
  const durationKnownCount = Math.max(0, totalVideos - missingDuration);
  const durationCoveragePct =
    totalVideos > 0 ? Math.round((durationKnownCount / totalVideos) * 1000) / 10 : 100;

  const missingQuality = qualityStats.find((b) => b.key === 'unknown')?.count ?? 0;
  const qualityKnownCount = Math.max(0, totalVideos - missingQuality);
  const qualityCoveragePct =
    totalVideos > 0 ? Math.round((qualityKnownCount / totalVideos) * 1000) / 10 : 100;

  const activeRatePct =
    totalVideos > 0 ? Math.round((overview.active_videos / totalVideos) * 1000) / 10 : 100;
  const feedIssues = feedHealth
    ? feedHealth.summary.http_error_count + feedHealth.summary.stale_count
    : 0;

  const checks: ComplianceReportCheckDto[] = [
    {
      id: 'duration_completeness',
      label: 'Kompletność metadanych czasu trwania',
      passed: totalVideos === 0 || durationCoveragePct >= 80,
      value_label: `${durationCoveragePct}% (${durationKnownCount.toLocaleString('pl-PL')} / ${totalVideos.toLocaleString('pl-PL')})`,
      detail:
        missingDuration > 0
          ? `${missingDuration.toLocaleString('pl-PL')} rekordów bez określonej długości lub transmisje live.`
          : 'Wszystkie rekordy posiadają przypisaną długość.',
    },
    {
      id: 'quality_completeness',
      label: 'Kompletność metadanych jakości (SD / HD / 4K)',
      passed: totalVideos === 0 || qualityCoveragePct >= 75,
      value_label: `${qualityCoveragePct}% (${qualityKnownCount.toLocaleString('pl-PL')} / ${totalVideos.toLocaleString('pl-PL')})`,
      detail:
        missingQuality > 0
          ? `${missingQuality.toLocaleString('pl-PL')} rekordów z nieokreśloną rozdzielczością.`
          : 'Wszystkie rekordy posiadają określoną jakość wideo.',
    },
    {
      id: 'active_catalog_ratio',
      label: 'Udział aktywnych materiałów przed eksportem',
      passed: totalVideos === 0 || activeRatePct >= 70,
      value_label: `${activeRatePct}% aktywnych`,
      detail: `Aktywne: ${overview.active_videos.toLocaleString('pl-PL')} · Offline: ${overview.offline_videos.toLocaleString('pl-PL')} · Usunięte: ${overview.removed_videos.toLocaleString('pl-PL')}`,
    },
    {
      id: 'feeds_connectivity',
      label: 'Spójność i dostępność feedów źródłowych',
      passed: feedIssues === 0,
      value_label:
        feedHealth === null
          ? 'Brak danych diagnostyki'
          : feedIssues === 0
            ? 'Wszystkie feedy sprawne'
            : `${feedIssues} ostrzeżeń / błędów`,
      detail:
        feedHealth === null
          ? 'Oczekiwanie na zakończenie testu HTTP feedów.'
          : `Błędy HTTP: ${feedHealth.summary.http_error_count} · Przestarzałe (>24h): ${feedHealth.summary.stale_count}`,
    },
    {
      id: 'pipeline_reliability',
      label: 'Skuteczność zadań importu',
      passed: overview.job_success_rate_pct >= 80,
      value_label: `${overview.job_success_rate_pct}%`,
      detail: `Wykonano ${overview.total_jobs.toLocaleString('pl-PL')} zadań · Aktywnych feedów: ${feedsSummary.active_feeds_count}`,
    },
  ];

  const allPassed = checks.every((c) => c.passed);

  return {
    generated_at: generatedAt,
    period_days: days,
    compliance_status: allPassed ? 'ok' : 'warning',
    overview: {
      total_videos: overview.total_videos,
      active_videos: overview.active_videos,
      offline_videos: overview.offline_videos,
      removed_videos: overview.removed_videos,
      hd_videos: overview.hd_videos,
      duration_known_count: durationKnownCount,
      duration_coverage_pct: durationCoveragePct,
      quality_known_count: qualityKnownCount,
      quality_coverage_pct: qualityCoveragePct,
      active_feeds_count: feedsSummary.active_feeds_count,
      job_success_rate_pct: overview.job_success_rate_pct,
    },
    forecast_7d: {
      projected_total: forecast7d.totalForecast7d,
      projected_avg_daily: forecast7d.avgForecastDaily,
      historical_avg_daily: forecast7d.avgHistory30d,
      trend_direction: forecast7d.trendDirection,
    },
    duration_stats: durationStats,
    quality_stats: qualityStats,
    checks,
  };
}

function buildReportPdfDocument(report: DashboardComplianceReportDto): jsPDF {
  const doc = new jsPDF({unit: 'pt', format: 'a4'});
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  let y = 46;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 40) {
      doc.addPage();
      y = 46;
    }
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(toPdfSafeText('Davis Porn Feed Importer - Raport Zgodnosci i Statystyk Bazy'), margin, y);
  y += 18;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  const tsFormatted = report.generated_at.replace('T', ' ').slice(0, 19);
  doc.text(
    toPdfSafeText(
      `Wygenerowano: ${tsFormatted} UTC | Okres analizy: ${report.period_days} dni | Status: ${
        report.compliance_status === 'ok' ? 'ZGODNY (OK)' : 'WYMAGA UWAGI'
      }`,
    ),
    margin,
    y,
  );
  y += 12;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);
  y += 20;

  // Overview KPIs
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(toPdfSafeText('1. Podsumowanie bazy wideo i prognozy'), margin, y);
  y += 15;

  const overviewLines = [
    `Laczna liczba wideo: ${report.overview.total_videos.toLocaleString('en-US')} (Aktywne: ${report.overview.active_videos.toLocaleString('en-US')}, Offline: ${report.overview.offline_videos.toLocaleString('en-US')}, Usuniete: ${report.overview.removed_videos.toLocaleString('en-US')})`,
    `Jakosc HD/4K (is_hd): ${report.overview.hd_videos.toLocaleString('en-US')} | Aktywne feedy: ${report.overview.active_feeds_count} | Skutecznosc zadan: ${report.overview.job_success_rate_pct}%`,
    `Kompletnosc dlugosci: ${report.overview.duration_coverage_pct}% | Kompletnosc jakosci: ${report.overview.quality_coverage_pct}%`,
    `Prognoza 7-dniowa: ~${report.forecast_7d.projected_total.toLocaleString('en-US')} rekordow (sr. ${report.forecast_7d.projected_avg_daily}/dzien, trend: ${report.forecast_7d.trend_direction})`,
  ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  for (const line of overviewLines) {
    ensureSpace(16);
    doc.text(toPdfSafeText(line), margin, y);
    y += 14;
  }
  y += 10;

  // Duration Breakdown Table
  ensureSpace(60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(toPdfSafeText('2. Podzial rekordow wedlug czasu trwania'), margin, y);
  y += 16;

  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text('Przedzial czasowy', margin, y);
  doc.text('Liczba rekordow', margin + 260, y);
  doc.text('Udzial (%)', margin + 400, y);
  y += 6;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 13;

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(30, 41, 59);
  for (const row of report.duration_stats) {
    ensureSpace(16);
    doc.text(toPdfSafeText(row.label), margin, y);
    doc.text(row.count.toLocaleString('en-US'), margin + 260, y);
    doc.text(`${row.pct}%`, margin + 400, y);
    y += 14;
  }
  y += 12;

  // Quality Breakdown Table
  ensureSpace(60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(toPdfSafeText('3. Podzial rekordow wedlug jakosci (SD / HD / 4K)'), margin, y);
  y += 16;

  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text('Kategoria jakosci', margin, y);
  doc.text('Liczba rekordow', margin + 260, y);
  doc.text('Udzial (%)', margin + 400, y);
  y += 6;
  doc.line(margin, y, pageWidth - margin, y);
  y += 13;

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(30, 41, 59);
  for (const row of report.quality_stats) {
    ensureSpace(16);
    doc.text(toPdfSafeText(row.label), margin, y);
    doc.text(row.count.toLocaleString('en-US'), margin + 260, y);
    doc.text(`${row.pct}%`, margin + 400, y);
    y += 14;
  }
  y += 12;

  // Compliance Checks
  ensureSpace(70);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(toPdfSafeText('4. Kontrola zgodnosci przed eksportem'), margin, y);
  y += 16;

  doc.setFontSize(9.5);
  for (const check of report.checks) {
    ensureSpace(32);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(check.passed ? 22 : 180, check.passed ? 101 : 83, check.passed ? 52 : 9);
    doc.text(toPdfSafeText(`[${check.passed ? 'OK' : 'UWAGA'}] ${check.label} - ${check.value_label}`), margin, y);
    y += 13;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const wrapped = doc.splitTextToSize(toPdfSafeText(check.detail), pageWidth - margin * 2 - 12);
    doc.text(wrapped, margin + 10, y);
    y += wrapped.length * 12 + 4;
  }

  return doc;
}

export function generateDashboardReportPdfBytes(report: DashboardComplianceReportDto): Uint8Array {
  const doc = buildReportPdfDocument(report);
  const buf = doc.output('arraybuffer');
  return new Uint8Array(buf);
}

export function exportDashboardReportPdf(
  report: DashboardComplianceReportDto,
  filenamePrefix = 'raport_zgodnosci_bazy',
): string {
  const dateTag = report.generated_at.slice(0, 10);
  const filename = `${filenamePrefix}_${dateTag}.pdf`;
  const doc = buildReportPdfDocument(report);
  doc.save(filename);
  return filename;
}

export function exportDashboardReportJson(
  report: DashboardComplianceReportDto,
  filenamePrefix = 'raport_statystyczny_bazy',
): string {
  const dateTag = report.generated_at.slice(0, 10);
  const filename = `${filenamePrefix}_${dateTag}.json`;
  const blob = new Blob([JSON.stringify(report, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return filename;
}
