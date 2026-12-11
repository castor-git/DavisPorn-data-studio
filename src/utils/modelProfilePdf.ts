import {jsPDF} from 'jspdf';
import type {ModelProfileDto} from '../types';
import {toPdfSafeText} from './dashboardReport';

function formatStatusLabel(status: ModelProfileDto['status'], isLive: boolean): string {
  if (isLive || status === 'active') return 'Online / Aktywna';
  if (status === 'offline') return 'Offline';
  return 'Katalog VOD';
}

function buildSafeFilename(profile: ModelProfileDto): string {
  const base = (profile.slug || profile.display_name || 'model')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return `profil_modelki_${base || 'dokument'}.pdf`;
}

export function generateModelProfilePdfDocument(profile: ModelProfileDto): jsPDF {
  const doc = new jsPDF({orientation: 'portrait', unit: 'pt', format: 'a4'});
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const contentWidth = pageWidth - margin * 2;
  let y = 50;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 48) {
      doc.addPage();
      y = 50;
    }
  };

  const drawSectionTitle = (title: string) => {
    ensureSpace(32);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(30, 64, 175);
    doc.text(toPdfSafeText(title), margin, y);
    y += 5;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.7);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
  };

  const drawKeyValue = (label: string, value: string | null | undefined) => {
    const clean = String(value ?? '').trim();
    if (!clean) return;
    ensureSpace(18);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    const labelText = toPdfSafeText(`${label}: `);
    const labelWidth = doc.getTextWidth(labelText);
    doc.text(labelText, margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(toPdfSafeText(clean), Math.max(120, contentWidth - labelWidth));
    doc.text(wrapped[0] || '', margin + labelWidth, y);
    y += 14;
    if (wrapped.length > 1) {
      for (let i = 1; i < wrapped.length; i++) {
        ensureSpace(14);
        doc.text(wrapped[i], margin, y);
        y += 14;
      }
    }
  };

  // Header banner
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, y - 20, contentWidth, 64, 6, 6, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text(toPdfSafeText(profile.display_name || profile.username || profile.slug), margin + 16, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  const subtitleParts = [
    `Slug: /${profile.slug}`,
    `Status: ${formatStatusLabel(profile.status, profile.is_live)}`,
    profile.is_hd ? 'HD' : null,
    profile.source_sites.length ? `Zrodla: ${profile.source_sites.join(', ')}` : null,
  ].filter(Boolean);
  doc.text(toPdfSafeText(subtitleParts.join('  |  ')), margin + 16, y + 26);
  y += 64;

  // Generated timestamp
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    toPdfSafeText(`Wygenerowano: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`),
    margin,
    y,
  );
  y += 18;

  // KPI strip
  const kpis: Array<{label: string; value: string}> = [
    {label: 'Rekordy lacznie', value: String(profile.records_count ?? 0)},
    {label: 'Materialy VOD', value: String(profile.videos_count ?? 0)},
    {label: 'Pokoje Live', value: String(profile.live_rooms_count ?? 0)},
    {label: 'Wyswietlenia', value: String(profile.views_total ?? 0)},
  ];
  const boxW = (contentWidth - 18) / 4;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  kpis.forEach((k, idx) => {
    const x = margin + idx * (boxW + 6);
    doc.roundedRect(x, y, boxW, 44, 4, 4, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(toPdfSafeText(k.label), x + 8, y + 15);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(toPdfSafeText(k.value), x + 8, y + 34);
  });
  y += 62;

  // Section 1: Podstawowe dane
  drawSectionTitle('1. Podstawowe dane profilu');
  drawKeyValue('Nazwa wyswietlana', profile.display_name);
  drawKeyValue('Nazwa uzytkownika', profile.username);
  if (profile.aliases.length > 0) drawKeyValue('Aliasy', profile.aliases.join(', '));
  drawKeyValue('Plec', profile.gender);
  if (profile.age) drawKeyValue('Wiek', `${profile.age} lat`);
  drawKeyValue('Kraj / Region', [profile.country, profile.region].filter(Boolean).join(' / '));
  if (profile.languages.length > 0) drawKeyValue('Jezyki', profile.languages.join(', '));
  if (profile.members_count > 0) drawKeyValue('Widzowie online', String(profile.members_count));
  drawKeyValue('Ostatnia aktualizacja', profile.updated_at ? profile.updated_at.replace('T', ' ').slice(0, 19) : null);
  y += 6;

  // Section 2: Kategorie i tagi
  if (profile.categories.length > 0 || profile.tags.length > 0) {
    drawSectionTitle('2. Kategorie i tagi');
    if (profile.categories.length > 0) {
      drawKeyValue('Kategorie', profile.categories.slice(0, 20).join(', '));
    }
    if (profile.tags.length > 0) {
      drawKeyValue('Tagi', profile.tags.slice(0, 25).join(', '));
    }
    y += 6;
  }

  // Section 3: Atrybuty bio / opis
  if (profile.bio.length > 0 || profile.turns_on || profile.turns_off) {
    drawSectionTitle('3. Parametry i preferencje');
    for (const attr of profile.bio.slice(0, 14)) {
      drawKeyValue(attr.label || attr.key, attr.value);
    }
    if (profile.turns_on) drawKeyValue('Lubi (Turns on)', profile.turns_on);
    if (profile.turns_off) drawKeyValue('Nie lubi (Turns off)', profile.turns_off);
    y += 6;
  }

  // Section 4: Linki zewnetrzne
  if (profile.profile_url || profile.chat_url) {
    drawSectionTitle('4. Linki profilu');
    drawKeyValue('URL profilu', profile.profile_url);
    drawKeyValue('URL czatu live', profile.chat_url);
    y += 6;
  }

  // Section 5: Przykladowe powiazane rekordy
  if (profile.items.length > 0) {
    drawSectionTitle(`5. Powiazane rekordy (top ${Math.min(10, profile.items.length)} z ${profile.items.length})`);
    for (const item of profile.items.slice(0, 10)) {
      ensureSpace(24);
      const extId = String(item.external_id || '—');
      const title = String(item.title || '(bez tytulu)');
      const status = String(item.api_status || 'active');
      const line = toPdfSafeText(`• [${extId}] (${status}) ${title}`);
      const wrapped = doc.splitTextToSize(line, contentWidth);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      for (const wLine of wrapped.slice(0, 2)) {
        ensureSpace(13);
        doc.text(wLine, margin, y);
        y += 13;
      }
    }
  }

  return doc;
}

export function generateModelProfilePdfBytes(profile: ModelProfileDto): Uint8Array {
  const doc = generateModelProfilePdfDocument(profile);
  const buf = doc.output('arraybuffer');
  return new Uint8Array(buf);
}

export function downloadModelProfilePdf(profile: ModelProfileDto): string {
  const doc = generateModelProfilePdfDocument(profile);
  const filename = buildSafeFilename(profile);
  doc.save(filename);
  return filename;
}
