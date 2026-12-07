import type {StudioSettingsDto} from '../src/db/platformRepo.ts';
import type {ModelProfileDto, ModelSummaryDto} from '../src/types.ts';
import {applyAffiliateTrackingToUrl, sanitizeHttpUrl} from './affiliateEngine.ts';

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function safeJsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function safeAccentHex(hex?: string | null): string {
  return hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#2563eb';
}

export function renderPublicCatalogHtml(opts: {
  origin: string;
  settings: StudioSettingsDto;
  models: ModelSummaryDto[];
  stats: {total_models: number; live_models: number; offline_models: number; catalog_models: number};
  q?: string;
  status?: string;
  page: number;
  totalPages: number;
}): string {
  const brand = opts.settings.brand_name || 'Davis Porn Feed Importer';
  const tagline = opts.settings.brand_tagline || 'Katalog modelek live, baz VOD i profili partnerskich';
  const accent = safeAccentHex(opts.settings.brand_accent);
  const canonical = `${opts.origin.replace(/\/+$/, '')}/catalog`;
  const title = `${brand} — Katalog Modelek Live i VOD (${opts.stats.total_models})`;
  const description = `${tagline}. Aktywnych live: ${opts.stats.live_models}, wszystkich profili modelek: ${opts.stats.total_models}.`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url: canonical,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: opts.models.length,
      itemListElement: opts.models.slice(0, 24).map((m, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: m.display_name,
        url: `${opts.origin.replace(/\/+$/, '')}/models/${encodeURIComponent(m.slug)}`,
      })),
    },
  };

  const cardsHtml = opts.models.length
    ? opts.models
        .map((m) => {
          const thumb = sanitizeHttpUrl(m.live_thumb_url || m.avatar_url);
          const statusLabel = m.status === 'active' ? 'LIVE' : m.status === 'offline' ? 'OFFLINE' : 'VOD';
          const statusColor =
            m.status === 'active' ? '#059669' : m.status === 'offline' ? '#0284c7' : '#475569';
          return `<article class="card">
            <a href="/models/${encodeURIComponent(m.slug)}" class="thumb-link">
              ${
                thumb
                  ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(m.display_name)}" loading="lazy" referrerpolicy="no-referrer" />`
                  : `<div class="thumb-empty">${escapeHtml(m.display_name.slice(0, 2).toUpperCase())}</div>`
              }
              <span class="status-badge" style="background:${statusColor}">${statusLabel}</span>
            </a>
            <div class="card-body">
              <h2><a href="/models/${encodeURIComponent(m.slug)}">${escapeHtml(m.display_name)}</a></h2>
              <p class="meta">${escapeHtml(m.source_sites.join(' · '))}${m.country ? ` · ${escapeHtml(m.country)}` : ''}${m.age ? ` · ${m.age} lat` : ''}</p>
              <div class="counts">
                <span>Rekordy: <strong>${m.records_count}</strong></span>
                ${m.members_count > 0 ? `<span>Widzowie: <strong>${m.members_count}</strong></span>` : ''}
              </div>
            </div>
          </article>`;
        })
        .join('\n')
    : `<div class="empty">Brak profili modelek spełniających kryteria. Zaimportuj feedy w panelu administracyjnym.</div>`;

  return `<!doctype html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${escapeHtml(brand)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <script type="application/ld+json">${safeJsonLdScript(jsonLd)}</script>
  <style>
    :root { --accent: ${accent}; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.5; }
    a { color: inherit; text-decoration: none; }
    header { background: #fff; border-bottom: 1px solid #e2e8f0; position: sticky; top: 0; z-index: 20; }
    .wrap { max-width: 1280px; margin: 0 auto; padding: 0 20px; }
    .nav { display: flex; align-items: center; justify-content: space-between; min-height: 60px; gap: 16px; flex-wrap: wrap; padding: 10px 0; }
    .brand { font-weight: 700; font-size: 16px; display: flex; align-items: center; gap: 10px; }
    .brand-dot { width: 28px; height: 28px; border-radius: 7px; background: var(--accent); color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 700; }
    .hero { padding: 28px 0 18px; }
    .hero h1 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
    .hero p { margin: 6px 0 0; color: #475569; font-size: 14px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 18px 0 22px; }
    .kpi { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; }
    .kpi-l { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; font-weight: 600; }
    .kpi-v { font-size: 22px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .filters { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 20px; align-items: center; }
    .filters input, .filters select { border: 1px solid #cbd5e1; border-radius: 8px; padding: 9px 12px; font-size: 13px; background: #fff; }
    .filters button { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 9px 16px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 16px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; transition: border-color .15s; }
    .card:hover { border-color: var(--accent); }
    .thumb-link { position: relative; aspect-ratio: 16/10; background: #0f172a; display: block; overflow: hidden; }
    .thumb-link img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumb-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: #94a3b8; font-size: 26px; font-weight: 700; }
    .status-badge { position: absolute; top: 8px; left: 8px; color: #fff; font-size: 10px; font-weight: 700; padding: 3px 7px; border-radius: 5px; letter-spacing: 0.05em; }
    .card-body { padding: 12px; display: flex; flex-direction: column; gap: 6px; }
    .card-body h2 { margin: 0; font-size: 15px; line-height: 1.3; }
    .meta { margin: 0; font-size: 12px; color: #64748b; }
    .counts { display: flex; justify-content: space-between; font-size: 12px; color: #334155; padding-top: 6px; border-top: 1px solid #f1f5f9; }
    .empty { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 40px 20px; text-align: center; color: #64748b; }
    .pager { display: flex; justify-content: center; gap: 10px; margin: 28px 0; font-size: 13px; }
    .pager a { background: #fff; border: 1px solid #cbd5e1; padding: 7px 14px; border-radius: 7px; font-weight: 600; }
    footer { border-top: 1px solid #e2e8f0; background: #fff; padding: 20px 0; margin-top: 40px; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <a href="/catalog" class="brand">
        <span class="brand-dot">${escapeHtml(brand.slice(0, 1).toUpperCase())}</span>
        <span>${escapeHtml(brand)}</span>
      </a>
      <div style="display:flex;gap:14px;font-size:13px;font-weight:600;color:#475569;">
        <a href="/catalog">Katalog</a>
        <a href="/sitemap.xml">Sitemap XML</a>
        <a href="/">Panel Studio</a>
      </div>
    </div>
  </header>
  <main class="wrap">
    <section class="hero">
      <h1>${escapeHtml(brand)} — Katalog Modelek</h1>
      <p>${escapeHtml(tagline)}</p>
    </section>
    <section class="kpis">
      <div class="kpi"><div class="kpi-l">Wszystkie profile</div><div class="kpi-v">${opts.stats.total_models}</div></div>
      <div class="kpi"><div class="kpi-l">Online / Live</div><div class="kpi-v" style="color:#059669">${opts.stats.live_models}</div></div>
      <div class="kpi"><div class="kpi-l">Offline</div><div class="kpi-v" style="color:#0284c7">${opts.stats.offline_models}</div></div>
      <div class="kpi"><div class="kpi-l">Katalog VOD</div><div class="kpi-v">${opts.stats.catalog_models}</div></div>
    </section>
    <form method="GET" action="/catalog" class="filters">
      <input type="text" name="q" value="${escapeHtml(opts.q || '')}" placeholder="Szukaj modelki, tagu, kraju..." style="flex:1;min-width:200px" />
      <select name="status">
        <option value="">Wszystkie statusy</option>
        <option value="active"${opts.status === 'active' ? ' selected' : ''}>Online / Live</option>
        <option value="offline"${opts.status === 'offline' ? ' selected' : ''}>Offline</option>
        <option value="catalog"${opts.status === 'catalog' ? ' selected' : ''}>Katalog VOD</option>
      </select>
      <button type="submit">Filtruj</button>
    </form>
    <section class="grid">${cardsHtml}</section>
    ${
      opts.totalPages > 1
        ? `<nav class="pager">
            ${opts.page > 1 ? `<a href="/catalog?page=${opts.page - 1}${opts.q ? `&q=${encodeURIComponent(opts.q)}` : ''}${opts.status ? `&status=${encodeURIComponent(opts.status)}` : ''}">← Poprzednia</a>` : ''}
            <span style="padding:7px 10px;color:#64748b">Strona ${opts.page} z ${opts.totalPages}</span>
            ${opts.page < opts.totalPages ? `<a href="/catalog?page=${opts.page + 1}${opts.q ? `&q=${encodeURIComponent(opts.q)}` : ''}${opts.status ? `&status=${encodeURIComponent(opts.status)}` : ''}">Następna →</a>` : ''}
          </nav>`
        : ''
    }
  </main>
  <footer>
    <div class="wrap">${escapeHtml(opts.settings.footer_text || brand)} · <a href="/robots.txt">robots.txt</a> · <a href="/sitemap.xml">sitemap.xml</a></div>
  </footer>
</body>
</html>`;
}

export function renderPublicModelSubpageHtml(opts: {
  origin: string;
  settings: StudioSettingsDto;
  model: ModelProfileDto;
  relatedModels: ModelSummaryDto[];
}): string {
  const {model, settings} = opts;
  const brand = settings.brand_name || 'Davis Porn Feed Importer';
  const accent = safeAccentHex(settings.brand_accent);
  const baseOrigin = opts.origin.replace(/\/+$/, '');
  const canonical = `${baseOrigin}/models/${encodeURIComponent(model.slug)}`;
  const statusText = model.is_live ? 'LIVE teraz' : model.status === 'offline' ? 'Offline' : 'Katalog VOD';
  const pageTitle = `${model.display_name} (${statusText}) — ${brand}`;
  const metaDesc = `Profil modelki ${model.display_name} (${model.source_sites.join(', ')}). ${
    model.bio
      .slice(0, 4)
      .map((b) => `${b.label}: ${b.value}`)
      .join(', ') || `Liczba materiałów: ${model.records_count}`
  }.`.slice(0, 160);

  const heroImage = sanitizeHttpUrl(model.live_thumb_url || model.avatar_url);
  const directChatTracked = model.chat_url
    ? applyAffiliateTrackingToUrl(model.chat_url, settings.affiliate_rules, model.source_sites[0])
    : '';
  const cloakedModelUrl = `${baseOrigin}/go-model/${encodeURIComponent(model.slug)}`;

  const personJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: model.display_name,
    alternateName: model.aliases.length ? model.aliases : undefined,
    url: canonical,
    image: heroImage || undefined,
    nationality: model.country || undefined,
    knowsLanguage: model.languages.length ? model.languages : undefined,
    description: metaDesc,
  };

  const videoListJsonLd = model.items
    .filter((it) => it.title && (it.thumb_url || it.url))
    .slice(0, 8)
    .map((it) => ({
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: String(it.title),
      description: String(it.description || it.title),
      thumbnailUrl: sanitizeHttpUrl(String(it.thumb_url || '')) || heroImage || undefined,
      uploadDate: String(it.added || it.updated_at || new Date().toISOString()),
      contentUrl: `${baseOrigin}/go/${encodeURIComponent(String(it.external_id || ''))}?model=${encodeURIComponent(model.slug)}`,
    }));

  const bioHtml = model.bio.length
    ? `<dl class="bio-grid">${model.bio
        .map((b) => `<div><dt>${escapeHtml(b.label)}</dt><dd>${escapeHtml(b.value)}</dd></div>`)
        .join('')}</dl>`
    : '<p class="muted">Brak dodatkowych atrybutów bio dla tej modelki.</p>';

  const galleryHtml = model.gallery_thumbs.length
    ? `<section class="panel">
        <h2>Galeria (${model.gallery_thumbs.length})</h2>
        <div class="gallery">${model.gallery_thumbs
          .map((u) => {
            const safe = sanitizeHttpUrl(u);
            return safe
              ? `<img src="${escapeHtml(safe)}" alt="${escapeHtml(model.display_name)}" loading="lazy" referrerpolicy="no-referrer" />`
              : '';
          })
          .join('')}</div>
      </section>`
    : '';

  const seoKeywords = Array.from(
    new Set([model.display_name, ...model.source_sites, ...model.tags.slice(0, 12), model.country || ''].filter(Boolean)),
  ).join(', ');

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Katalog',
        item: `${baseOrigin}/catalog`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: model.display_name,
        item: canonical,
      },
    ],
  };

  const scrubPool = model.gallery_thumbs
    .map((u) => sanitizeHttpUrl(u))
    .filter((u): u is string => Boolean(u))
    .slice(0, 8);

  const itemsHtml = model.items
    .slice(0, 30)
    .map((it) => {
      const extId = String(it.external_id || '');
      const title = String(it.title || extId);
      const goHref = `${baseOrigin}/go/${encodeURIComponent(extId)}?model=${encodeURIComponent(model.slug)}`;
      const thumb = sanitizeHttpUrl(String(it.thumb_url || ''));
      const duration = it.length_min ? String(it.length_min) : '';
      const frames = Array.from(new Set([thumb, ...scrubPool].filter((u): u is string => Boolean(u)))).slice(0, 6);
      const framesAttr = frames.length > 1 ? ` data-frames="${escapeHtml(JSON.stringify(frames))}"` : '';
      return `<article class="vid-row">
        <a href="${escapeHtml(goHref)}" rel="nofollow noopener" class="vid-thumb js-scrub-thumb"${framesAttr}>
          ${thumb ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(title)}" loading="lazy" referrerpolicy="no-referrer" />` : `<div class="thumb-empty">VOD</div>`}
          ${frames.length > 1 ? `<div class="scrub-bar" aria-hidden="true"><span class="scrub-fill"></span></div>` : ''}
        </a>
        <div class="vid-info">
          <h3><a href="${escapeHtml(goHref)}" rel="nofollow noopener">${escapeHtml(title)}</a></h3>
          <p class="meta">${escapeHtml(String(it.source_site || model.source_sites[0] || ''))}${duration ? ` · ${escapeHtml(duration)}` : ''}${it.quality_max ? ` · ${escapeHtml(String(it.quality_max))}` : ''}</p>
        </div>
        <a href="${escapeHtml(goHref)}" rel="nofollow noopener" class="btn-sm">Otwórz ↗</a>
      </article>`;
    })
    .join('');

  const relatedHtml = opts.relatedModels.length
    ? `<section class="panel">
        <h2>Podobne modelki</h2>
        <div class="rel-grid">${opts.relatedModels
          .map((rm) => {
            const thumb = sanitizeHttpUrl(rm.live_thumb_url || rm.avatar_url);
            return `<a href="/models/${encodeURIComponent(rm.slug)}" class="rel-card">
              ${thumb ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(rm.display_name)}" loading="lazy" referrerpolicy="no-referrer" />` : `<div class="thumb-empty">${escapeHtml(rm.display_name.slice(0, 2).toUpperCase())}</div>`}
              <div class="rel-body">
                <strong>${escapeHtml(rm.display_name)}</strong>
                <span>${rm.is_live ? 'LIVE' : rm.status.toUpperCase()} · ${escapeHtml(rm.source_sites[0] || '')}</span>
              </div>
            </a>`;
          })
          .join('')}</div>
      </section>`
    : '';

  return `<!doctype html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}" />
  ${seoKeywords ? `<meta name="keywords" content="${escapeHtml(seoKeywords)}" />` : ''}
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta property="og:type" content="profile" />
  <meta property="og:locale" content="pl_PL" />
  <meta property="og:site_name" content="${escapeHtml(brand)}" />
  <meta property="og:title" content="${escapeHtml(pageTitle)}" />
  <meta property="og:description" content="${escapeHtml(metaDesc)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  ${heroImage ? `<meta property="og:image" content="${escapeHtml(heroImage)}" /><meta property="og:image:alt" content="${escapeHtml(model.display_name)}" />` : ''}
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(pageTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(metaDesc)}" />
  ${heroImage ? `<meta name="twitter:image" content="${escapeHtml(heroImage)}" />` : ''}
  <script type="application/ld+json">${safeJsonLdScript(personJsonLd)}</script>
  <script type="application/ld+json">${safeJsonLdScript(breadcrumbJsonLd)}</script>
  ${videoListJsonLd.length ? `<script type="application/ld+json">${safeJsonLdScript(videoListJsonLd)}</script>` : ''}
  <style>
    :root { --accent: ${accent}; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.5; }
    a { color: inherit; text-decoration: none; }
    header { background: #fff; border-bottom: 1px solid #e2e8f0; }
    .wrap { max-width: 1180px; margin: 0 auto; padding: 0 20px; }
    .nav { display: flex; align-items: center; justify-content: space-between; min-height: 58px; gap: 12px; flex-wrap: wrap; }
    .brand { font-weight: 700; font-size: 15px; display: flex; align-items: center; gap: 8px; }
    .brand-dot { width: 26px; height: 26px; border-radius: 6px; background: var(--accent); color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; }
    .profile-hero { display: grid; grid-template-columns: 320px 1fr; gap: 24px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin: 22px 0; }
    @media (max-width: 760px) { .profile-hero { grid-template-columns: 1fr; } }
    .hero-img { aspect-ratio: 16/10; border-radius: 8px; overflow: hidden; background: #0f172a; }
    .hero-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumb-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: #94a3b8; font-weight: 700; }
    .status-line { display: inline-block; font-size: 11px; font-weight: 700; padding: 3px 9px; border-radius: 6px; color: #fff; background: ${model.is_live ? '#059669' : model.status === 'offline' ? '#0284c7' : '#475569'}; margin-bottom: 8px; }
    h1 { margin: 0; font-size: 26px; letter-spacing: -0.02em; }
    .meta { color: #64748b; font-size: 13px; margin: 6px 0 0; }
    .cta-row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
    .btn { background: var(--accent); color: #fff; padding: 10px 16px; border-radius: 8px; font-size: 13px; font-weight: 600; display: inline-block; }
    .btn-out { border: 1px solid #cbd5e1; background: #fff; color: #0f172a; padding: 10px 16px; border-radius: 8px; font-size: 13px; font-weight: 600; display: inline-block; }
    .btn-sm { border: 1px solid #cbd5e1; background: #fff; padding: 6px 11px; border-radius: 6px; font-size: 12px; font-weight: 600; white-space: nowrap; }
    .panel { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px 20px; margin: 18px 0; }
    .panel h2 { margin: 0 0 14px; font-size: 16px; }
    .bio-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; margin: 0; }
    .bio-grid div { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; }
    .bio-grid dt { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 600; }
    .bio-grid dd { margin: 3px 0 0; font-size: 13px; font-weight: 600; }
    .gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; }
    .gallery img { width: 100%; aspect-ratio: 16/10; object-fit: cover; border-radius: 8px; border: 1px solid #e2e8f0; }
    .vid-row { display: flex; align-items: center; gap: 14px; padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
    .vid-row:last-child { border-bottom: 0; }
    .vid-thumb { position: relative; width: 132px; aspect-ratio: 16/10; border-radius: 6px; overflow: hidden; background: #0f172a; flex-shrink: 0; display: block; }
    .vid-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .scrub-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: rgba(15,23,42,0.55); opacity: 0; transition: opacity .15s; }
    .vid-thumb:hover .scrub-bar { opacity: 1; }
    .scrub-fill { display: block; height: 100%; width: 0%; background: var(--accent); transition: width .08s linear; }
    .vid-info { flex: 1; min-width: 0; }
    .vid-info h3 { margin: 0; font-size: 14px; }
    .rel-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(185px, 1fr)); gap: 12px; }
    .rel-card { border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; display: block; background: #fff; }
    .rel-card img { width: 100%; aspect-ratio: 16/10; object-fit: cover; display: block; }
    .rel-body { padding: 9px; display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
    .rel-body span { color: #64748b; font-size: 11px; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
    .tag { font-size: 11px; background: #f1f5f9; border: 1px solid #e2e8f0; padding: 3px 8px; border-radius: 5px; color: #334155; }
    footer { border-top: 1px solid #e2e8f0; background: #fff; padding: 18px 0; margin-top: 32px; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <a href="/catalog" class="brand"><span class="brand-dot">${escapeHtml(brand.slice(0, 1).toUpperCase())}</span>${escapeHtml(brand)}</a>
      <div style="display:flex;gap:14px;font-size:13px;font-weight:600;color:#475569;">
        <a href="/catalog">← Wróć do katalogu</a>
        <a href="/?model=${encodeURIComponent(model.slug)}">Otwórz w Studio</a>
      </div>
    </div>
  </header>
  <main class="wrap">
    <section class="profile-hero">
      <div class="hero-img">
        ${heroImage ? `<img src="${escapeHtml(heroImage)}" alt="${escapeHtml(model.display_name)}" referrerpolicy="no-referrer" />` : `<div class="thumb-empty">${escapeHtml(model.display_name.slice(0, 2).toUpperCase())}</div>`}
      </div>
      <div>
        <span class="status-line">${escapeHtml(statusText)}${model.is_hd ? ' · HD' : ''}${model.is_vibratoy ? ' · Interactive Toy' : ''}</span>
        <h1>${escapeHtml(model.display_name)}</h1>
        <p class="meta">Źródła: ${escapeHtml(model.source_sites.join(', '))} · Materiały: ${model.records_count}${model.members_count > 0 ? ` · Widzowie: ${model.members_count}` : ''}</p>
        ${model.tags.length ? `<div class="tags">${model.tags.slice(0, 14).map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
        <div class="cta-row">
          ${directChatTracked ? `<a href="${escapeHtml(cloakedModelUrl)}" rel="nofollow noopener" class="btn">${model.is_live ? 'Wejdź do pokoju LIVE ↗' : 'Otwórz profil partnerski ↗'}</a>` : ''}
          <a href="/catalog" class="btn-out">Przeglądaj więcej modelek</a>
        </div>
      </div>
    </section>

    <section class="panel">
      <h2>Profil i atrybuty</h2>
      ${bioHtml}
    </section>

    ${galleryHtml}

    <section class="panel">
      <h2>Powiązane materiały i transmisje (${model.items.length})</h2>
      ${itemsHtml || '<p class="meta">Brak powiązanych materiałów.</p>'}
    </section>

    ${relatedHtml}
  </main>
  <footer>
    <div class="wrap">${escapeHtml(settings.footer_text || brand)} · <a href="/sitemap.xml">sitemap.xml</a></div>
  </footer>
  <script>
    (function(){
      document.querySelectorAll('.js-scrub-thumb[data-frames]').forEach(function(el){
        var img = el.querySelector('img');
        var fill = el.querySelector('.scrub-fill');
        if (!img) return;
        var frames = [];
        try { frames = JSON.parse(el.getAttribute('data-frames') || '[]'); } catch(e) { return; }
        if (!Array.isArray(frames) || frames.length < 2) return;
        var origSrc = img.getAttribute('src');
        el.addEventListener('mousemove', function(ev){
          var rect = el.getBoundingClientRect();
          var ratio = Math.max(0, Math.min(0.999, (ev.clientX - rect.left) / Math.max(1, rect.width)));
          var idx = Math.floor(ratio * frames.length);
          if (frames[idx] && img.getAttribute('src') !== frames[idx]) img.setAttribute('src', frames[idx]);
          if (fill) fill.style.width = Math.round(((idx + 1) / frames.length) * 100) + '%';
        });
        el.addEventListener('mouseleave', function(){
          if (origSrc) img.setAttribute('src', origSrc);
          if (fill) fill.style.width = '0%';
        });
      });
    })();
  </script>
</body>
</html>`;
}

export function renderSitemapIndexXml(origin: string): string {
  const base = origin.replace(/\/+$/, '');
  const now = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${escapeXml(`${base}/sitemap-models.xml`)}</loc><lastmod>${now}</lastmod></sitemap>
  <sitemap><loc>${escapeXml(`${base}/sitemap-videos.xml`)}</loc><lastmod>${now}</lastmod></sitemap>
</sitemapindex>`;
}

export function renderModelsSitemapXml(origin: string, models: ModelSummaryDto[]): string {
  const base = origin.replace(/\/+$/, '');
  const urls = [
    `<url><loc>${escapeXml(`${base}/catalog`)}</loc><changefreq>hourly</changefreq><priority>0.9</priority></url>`,
    ...models.slice(0, 5000).map((m) => {
      const lastmod = m.updated_at ? `<lastmod>${escapeXml(m.updated_at)}</lastmod>` : '';
      const priority = m.is_live ? '0.9' : '0.7';
      return `<url><loc>${escapeXml(`${base}/models/${encodeURIComponent(m.slug)}`)}</loc>${lastmod}<changefreq>${m.is_live ? 'hourly' : 'daily'}</changefreq><priority>${priority}</priority></url>`;
    }),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;
}

export function renderVideosSitemapXml(
  origin: string,
  rows: Array<{external_id: string; updated_at?: string | null; api_status?: string | null}>,
): string {
  const base = origin.replace(/\/+$/, '');
  const urls = rows
    .filter((r) => String(r.api_status || 'active').toLowerCase() !== 'removed')
    .slice(0, 10000)
    .map((r) => {
      const lastmod = r.updated_at ? `<lastmod>${escapeXml(r.updated_at)}</lastmod>` : '';
      return `<url><loc>${escapeXml(`${base}/go/${encodeURIComponent(r.external_id)}`)}</loc>${lastmod}<changefreq>weekly</changefreq><priority>0.5</priority></url>`;
    });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;
}

export function renderRobotsTxt(origin: string): string {
  const base = origin.replace(/\/+$/, '');
  return `User-agent: *\nAllow: /catalog\nAllow: /models/\nDisallow: /api/\n\nSitemap: ${base}/sitemap.xml\n`;
}
