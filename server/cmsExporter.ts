import {listAllUserVideosForModels, listUserVideosForBatch} from '../src/db/studioRepo.ts';
import type {BatchScopeFilter} from './bulkProcessor.ts';
import {USER_AGENT} from './importer.ts';
import {aggregateModelSubpages} from './modelSubpages.ts';
import {escapeXml} from './publicCatalog.ts';
import {validateExternalFeedUrl} from './security.ts';

export function buildWordPressWxrXml(opts: {
  siteTitle: string;
  siteOrigin: string;
  rows: Array<Record<string, unknown>>;
}): string {
  const nowRfc = new Date().toUTCString();
  const base = opts.siteOrigin.replace(/\/+$/, '');
  const itemsXml = opts.rows
    .map((row, idx) => {
      const extId = String(row.external_id || `item_${idx + 1}`);
      const title = String(row.title || extId);
      const desc = String(row.description || '');
      const url = String(row.url || '');
      const embed = String(row.embed || '');
      const thumb = String(row.thumb_url || '');
      const duration = String(row.length_min || '');
      const sourceSite = String(row.source_site || '');
      const cats = String(row.categories || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const tags = String(row.keywords || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const models = String(row.pornstars || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const slug = extId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `video-${idx + 1}`;

      const taxXml = [
        ...cats.map((c) => `<category domain="category" nicename="${escapeXml(c.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}"><![CDATA[${c}]]></category>`),
        ...tags.map((t) => `<category domain="post_tag" nicename="${escapeXml(t.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}"><![CDATA[${t}]]></category>`),
        ...models.map((m) => `<category domain="models" nicename="${escapeXml(m.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}"><![CDATA[${m}]]></category>`),
      ].join('\n      ');

      const metaPairs: Array<[string, string]> = [
        ['dpfi_external_id', extId],
        ['dpfi_source_url', url],
        ['dpfi_embed_url', embed],
        ['dpfi_thumb_url', thumb],
        ['dpfi_duration', duration],
        ['dpfi_source_site', sourceSite],
      ];
      const postmetaXml = metaPairs
        .filter(([, v]) => Boolean(v))
        .map(
          ([k, v]) =>
            `<wp:postmeta><wp:meta_key>${escapeXml(k)}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`,
        )
        .join('\n      ');

      return `    <item>
      <title><![CDATA[${title}]]></title>
      <link>${escapeXml(`${base}/go/${encodeURIComponent(extId)}`)}</link>
      <pubDate>${nowRfc}</pubDate>
      <dc:creator><![CDATA[admin]]></dc:creator>
      <guid isPermaLink="false">${escapeXml(extId)}</guid>
      <description><![CDATA[${desc}]]></description>
      <content:encoded><![CDATA[${desc || title}]]></content:encoded>
      <wp:post_id>${idx + 1000}</wp:post_id>
      <wp:post_name>${escapeXml(slug)}</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      ${taxXml}
      ${postmetaXml}
    </item>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:wfw="http://wellformedweb.org/CommentAPI/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:wp="http://wordpress.org/export/1.2/"
>
  <channel>
    <title>${escapeXml(opts.siteTitle)}</title>
    <link>${escapeXml(base)}</link>
    <description>Eksport katalogu z Davis Porn Feed Importer</description>
    <pubDate>${nowRfc}</pubDate>
    <language>pl-PL</language>
    <wp:wxr_version>1.2</wp:wxr_version>
${itemsXml}
  </channel>
</rss>`;
}

export function buildKvsImportCsv(rows: Array<Record<string, unknown>>): string {
  const header = [
    'id',
    'title',
    'description',
    'duration',
    'url',
    'embed',
    'thumb_url',
    'categories',
    'tags',
    'models',
    'studio',
    'source_site',
  ].join('|');

  const cleanCell = (v: unknown) =>
    String(v ?? '')
      .replace(/[\r\n|]+/g, ' ')
      .trim();

  const lines = rows.map((r) =>
    [
      cleanCell(r.external_id),
      cleanCell(r.title),
      cleanCell(r.description),
      cleanCell(r.length_sec ?? r.length_min),
      cleanCell(r.url),
      cleanCell(r.embed),
      cleanCell(r.thumb_url),
      cleanCell(r.categories),
      cleanCell(r.keywords),
      cleanCell(r.pornstars),
      cleanCell(r.studio),
      cleanCell(r.source_site),
    ].join('|'),
  );

  return [header, ...lines].join('\n');
}

export function buildVideoSitemapXml(opts: {
  siteOrigin: string;
  rows: Array<Record<string, unknown>>;
}): string {
  const base = opts.siteOrigin.replace(/\/+$/, '');
  const urlsXml = opts.rows
    .slice(0, 50000)
    .map((row, idx) => {
      const extId = String(row.external_id || `item_${idx + 1}`);
      const title = String(row.title || extId).slice(0, 100);
      const desc = String(row.description || title).slice(0, 2048);
      const thumb = String(row.thumb_url || '');
      const durationSec = Number(row.length_sec || 0);
      const loc = `${base}/go/${encodeURIComponent(extId)}`;
      const lastmod = row.updated_at ? String(row.updated_at) : new Date().toISOString();
      const videoBlock = thumb
        ? `\n    <video:video>
      <video:thumbnail_loc>${escapeXml(thumb)}</video:thumbnail_loc>
      <video:title>${escapeXml(title)}</video:title>
      <video:description>${escapeXml(desc)}</video:description>
      <video:player_loc>${escapeXml(String(row.embed || loc))}</video:player_loc>${
        durationSec > 0 ? `\n      <video:duration>${Math.round(durationSec)}</video:duration>` : ''
      }
      <video:family_friendly>no</video:family_friendly>
    </video:video>`
        : '';
      return `  <url>
    <loc>${escapeXml(loc)}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>${videoBlock}
  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${urlsXml}
</urlset>`;
}

export async function exportCmsPayload(
  userUid: string,
  opts: {
    format: 'wordpress_wxr' | 'kvs_csv' | 'models_json' | 'sitemap_xml';
    siteTitle: string;
    siteOrigin: string;
    filter?: BatchScopeFilter;
  },
): Promise<{content: string; contentType: string; filename: string; count: number}> {
  const ts = new Date().toISOString().slice(0, 10);
  if (opts.format === 'models_json') {
    const allRows = await listAllUserVideosForModels(userUid);
    const profiles = aggregateModelSubpages(allRows);
    return {
      content: JSON.stringify({exported_at: new Date().toISOString(), count: profiles.length, models: profiles}, null, 2),
      contentType: 'application/json; charset=utf-8',
      filename: `davis_models_export_${ts}.json`,
      count: profiles.length,
    };
  }

  const rows = await listUserVideosForBatch(userUid, {
    externalIds: opts.filter?.externalIds,
    q: opts.filter?.q,
    status: opts.filter?.status || 'active',
    limit: Math.min(opts.filter?.maxRecords || 2000, 10000),
  });

  if (opts.format === 'kvs_csv') {
    return {
      content: buildKvsImportCsv(rows),
      contentType: 'text/csv; charset=utf-8',
      filename: `davis_kvs_export_${ts}.csv`,
      count: rows.length,
    };
  }

  if (opts.format === 'sitemap_xml') {
    return {
      content: buildVideoSitemapXml({
        siteOrigin: opts.siteOrigin,
        rows,
      }),
      contentType: 'application/xml; charset=utf-8',
      filename: `davis_video_sitemap_${ts}.xml`,
      count: rows.length,
    };
  }

  return {
    content: buildWordPressWxrXml({
      siteTitle: opts.siteTitle,
      siteOrigin: opts.siteOrigin,
      rows,
    }),
    contentType: 'application/xml; charset=utf-8',
    filename: `davis_wordpress_wxr_${ts}.xml`,
    count: rows.length,
  };
}

export async function pushRecordsToWebhook(
  userUid: string,
  opts: {
    webhookUrl: string;
    secretToken?: string;
    filter?: BatchScopeFilter;
  },
) {
  const parsed = await validateExternalFeedUrl(opts.webhookUrl);
  const rows = await listUserVideosForBatch(userUid, {
    externalIds: opts.filter?.externalIds,
    q: opts.filter?.q,
    status: opts.filter?.status || 'active',
    limit: Math.min(opts.filter?.maxRecords || 100, 500),
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
    };
    if (opts.secretToken && opts.secretToken.trim()) {
      headers['X-Webhook-Token'] = opts.secretToken.trim();
    }
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        source: 'Davis Porn Feed Importer',
        sent_at: new Date().toISOString(),
        count: rows.length,
        records: rows,
      }),
      signal: controller.signal,
    });
    const text = (await res.text()).slice(0, 300);
    if (!res.ok) {
      throw new Error(`Webhook odrzucił żądanie (HTTP ${res.status}): ${text}`);
    }
    return {status_code: res.status, sent_count: rows.length, response_snippet: text};
  } finally {
    clearTimeout(timeout);
  }
}
