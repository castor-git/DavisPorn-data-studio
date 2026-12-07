import {Readable} from 'stream';
import {describe, expect, it} from 'vitest';
import {applyAffiliateTrackingToUrl, sanitizeHttpUrl} from '../server/affiliateEngine.ts';
import {
  iterStripchatStream,
  iterUnifiedCamPartnerStream,
  iterVodPartnerStream,
} from '../server/camVodParsers.ts';
import {buildKvsImportCsv, buildWordPressWxrXml} from '../server/cmsExporter.ts';
import {computeRelatedModels} from '../server/modelSubpages.ts';
import {
  renderModelsSitemapXml,
  renderPublicCatalogHtml,
  renderPublicModelSubpageHtml,
  renderRobotsTxt,
  renderSitemapIndexXml,
} from '../server/publicCatalog.ts';
import {normalizeTokensWithTaxonomy} from '../server/taxonomyEngine.ts';
import {
  clusterVisualHashes,
  computeDHashFromGray9x8,
  hammingDistanceHex64,
} from '../server/visualDedup.ts';
import type {StudioSettingsDto} from '../src/db/platformRepo.ts';
import type {ModelProfileDto} from '../src/types.ts';

const MOCK_SETTINGS: StudioSettingsDto = {
  user_uid: 'mock_user_uid',
  brand_name: 'Davis Porn Feed Importer',
  brand_tagline: 'Katalog Live i VOD',
  brand_accent: '#2563eb',
  custom_domain: '',
  public_catalog_enabled: true,
  footer_text: 'Davis Studio',
  affiliate_rules: {
    'chaturbate.com': {
      enabled: true,
      param_name: 'wm',
      param_value: 'davis99',
      extra_query: 'tour=dT8X',
    },
    'stripchat.com': {
      enabled: true,
      param_name: 'userId',
      param_value: 'sc_777',
    },
  },
  webhook_settings: {
    enabled: true,
    telegram_bot_token: '',
    telegram_chat_id: '',
    discord_webhook_url: '',
    custom_webhook_url: '',
    alert_on_schedule_fail: true,
    alert_on_high_dead_ratio: true,
    dead_ratio_threshold_pct: 25,
  },
  taxonomy_map: {},
  updated_at: '2026-12-04T00:00:00.000Z',
};

describe('Affiliate Engine & Safe URL Sanitization', () => {
  it('injects affiliate params for matching domain & subdomain and extra query params', () => {
    const cb = applyAffiliateTrackingToUrl(
      'https://pl.chaturbate.com/luna_star/?wm=old',
      MOCK_SETTINGS.affiliate_rules,
    );
    expect(cb).toContain('wm=davis99');
    expect(cb).toContain('tour=dT8X');

    const scFresh = applyAffiliateTrackingToUrl(
      'https://stripchat.com/bella_live',
      MOCK_SETTINGS.affiliate_rules,
    );
    expect(scFresh).toContain('userId=sc_777');
  });

  it('blocks non-http(s) schemes such as javascript: and data:', () => {
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeHttpUrl('https://example.com/room')).toBe('https://example.com/room');
  });
});

describe('Public SSR Catalog, Model Subpage SEO, Sitemaps & Robots', () => {
  const sampleModel: ModelProfileDto = {
    slug: 'luna-star',
    subpage_url: '/models/luna-star',
    username: 'luna_star',
    display_name: 'Luna <script>alert(1)</script> Star',
    aliases: ['luna_star'],
    status: 'active',
    is_live: true,
    source_sites: ['stripchat.com'],
    records_count: 2,
    live_rooms_count: 1,
    videos_count: 1,
    members_count: 420,
    views_total: 12000,
    avatar_url: 'https://cdn.example.com/luna.jpg',
    live_thumb_url: 'https://cdn.example.com/luna_live.jpg',
    country: 'Poland',
    region: null,
    age: 24,
    gender: 'female',
    is_hd: true,
    is_vibratoy: true,
    tags: ['blonde', 'hd'],
    categories: ['female'],
    updated_at: '2026-12-04T01:00:00.000Z',
    chat_url: 'https://stripchat.com/luna_star',
    profile_url: 'https://stripchat.com/luna_star',
    embed_urls: [],
    hls_playlist_url: null,
    social_networks: {},
    languages: ['Polish', 'English'],
    turns_on: 'Music',
    turns_off: 'Rude chat',
    bio: [{key: 'country', label: 'Kraj', value: 'Poland'}],
    gallery_thumbs: ['https://cdn.example.com/luna.jpg'],
    items: [
      {
        external_id: 'stripchat:luna_star',
        title: 'Live show <img src=x onerror=alert(1)>',
        api_status: 'active',
        views: 420,
        url: 'https://stripchat.com/luna_star',
      },
    ],
  };

  it('escapes untrusted HTML/script tags and embeds Schema.org JSON-LD', () => {
    const catalogHtml = renderPublicCatalogHtml({
      origin: 'https://portal.example.com',
      settings: MOCK_SETTINGS,
      models: [sampleModel],
      stats: {total_models: 1, live_models: 1, offline_models: 0, catalog_models: 0},
      page: 1,
      totalPages: 1,
    });
    expect(catalogHtml).toContain('application/ld+json');
    expect(catalogHtml).toContain('CollectionPage');
    expect(catalogHtml).not.toContain('<script>alert(1)</script>');
    expect(catalogHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    const modelHtml = renderPublicModelSubpageHtml({
      origin: 'https://portal.example.com',
      settings: MOCK_SETTINGS,
      model: sampleModel,
      relatedModels: [],
    });
    expect(modelHtml).toContain('"@type":"Person"');
    expect(modelHtml).toContain('og:title');
    expect(modelHtml).toContain('/go-model/luna-star');
    expect(modelHtml).not.toContain('<img src=x onerror=alert(1)>');
  });

  it('generates valid XML sitemaps and robots.txt', () => {
    const idx = renderSitemapIndexXml('https://portal.example.com');
    expect(idx).toContain('https://portal.example.com/sitemap-models.xml');
    expect(idx).toContain('https://portal.example.com/sitemap-videos.xml');

    const modelsXml = renderModelsSitemapXml('https://portal.example.com', [sampleModel]);
    expect(modelsXml).toContain('<loc>https://portal.example.com/models/luna-star</loc>');

    const robots = renderRobotsTxt('https://portal.example.com');
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toContain('Sitemap: https://portal.example.com/sitemap.xml');
  });
});

describe('New Cam & VOD Partner Parsers', () => {
  it('parses Stripchat API v4 JSON payload', async () => {
    const payload = JSON.stringify({
      models: [
        {
          username: 'EvaNova',
          displayName: 'Eva Nova',
          viewersCount: 315,
          isHd: true,
          isLovense: true,
          gender: 'girls',
          tags: ['blonde', 'lovense'],
          country: 'PL',
          snapshotUrl: 'https://img.stripchat.com/eva.jpg',
          modelsRoomUrl: 'https://stripchat.com/EvaNova',
        },
      ],
    });
    const out: Record<string, unknown>[] = [];
    for await (const rec of iterStripchatStream(Readable.from([payload]), {idPrefixMode: 'domain'})) {
      out.push(rec);
    }
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('stripchat:evanova');
    expect(out[0].source_site).toBe('stripchat.com');
    expect(out[0].members_count).toBe(315);
    expect(out[0].vibratoy).toBe(1);
  });

  it('parses CAM4 JSON and LiveJasmin XML via unified cam adapter', async () => {
    const cam4Json = JSON.stringify([
      {
        nickname: 'MilaCam4',
        viewers: 180,
        gender: 'female',
        hd: true,
        snapshot: 'https://cdn.cam4.com/mila.jpg',
        room_url: 'https://www.cam4.com/MilaCam4',
        tags: ['latina', 'hd'],
      },
    ]);
    const cam4Out: Record<string, unknown>[] = [];
    for await (const rec of iterUnifiedCamPartnerStream(Readable.from([cam4Json]), {
      siteDomain: 'cam4.com',
      idPrefixMode: 'domain',
    })) {
      cam4Out.push(rec);
    }
    expect(cam4Out).toHaveLength(1);
    expect(cam4Out[0].id).toBe('cam4:milacam4');
    expect(cam4Out[0].source_site).toBe('cam4.com');

    const ljXml = `<models><model><username>SiennaLJ</username><display_name>Sienna</display_name><viewers>95</viewers><thumb>https://cdn.livejasmin.com/sienna.jpg</thumb><chat_url>https://livejasmin.com/sienna</chat_url></model></models>`;
    const ljOut: Record<string, unknown>[] = [];
    for await (const rec of iterUnifiedCamPartnerStream(Readable.from([ljXml]), {
      siteDomain: 'livejasmin.com',
      idPrefixMode: 'domain',
    })) {
      ljOut.push(rec);
    }
    expect(ljOut).toHaveLength(1);
    expect(ljOut[0].id).toBe('livejasmin:siennalj');
    expect(ljOut[0].members_count).toBe(95);
  });

  it('parses RedTube JSON and xHamster CSV via VOD partner adapter', async () => {
    const redtubeJson = JSON.stringify({
      videos: [
        {
          video: {
            video_id: '998877',
            title: 'RedTube Demo Clip',
            duration: '12:30',
            views: 5500,
            rating: 94.5,
            url: 'https://www.redtube.com/998877',
            default_thumb: 'https://img.redtube.com/998877.jpg',
            tags: [{tag_name: 'HD'}, {tag_name: 'Blonde'}],
          },
        },
      ],
    });
    const rtOut: Record<string, unknown>[] = [];
    for await (const rec of iterVodPartnerStream(Readable.from([redtubeJson]), {
      siteDomain: 'redtube.com',
      idPrefixMode: 'domain',
    })) {
      rtOut.push(rec);
    }
    expect(rtOut).toHaveLength(1);
    expect(rtOut[0].id).toBe('redtube:998877');
    expect(rtOut[0].length_sec).toBe(750);
    expect(rtOut[0].keywords).toBe('HD, Blonde');

    const xhCsv = [
      'id|url|title|duration|thumb_url|categories|tags|models',
      'xh123|https://xhamster.com/videos/xh123|xHamster Demo|08:10|https://img.xh.com/1.jpg|Amateur|pov,hd|Mia',
    ].join('\n');
    const xhOut: Record<string, unknown>[] = [];
    for await (const rec of iterVodPartnerStream(Readable.from([xhCsv]), {
      siteDomain: 'xhamster.com',
      idPrefixMode: 'domain',
    })) {
      xhOut.push(rec);
    }
    expect(xhOut).toHaveLength(1);
    expect(xhOut[0].id).toBe('xhamster:xh123');
    expect(xhOut[0].models).toBe('Mia');
  });
});

describe('Taxonomy Normalizer, Visual dHash & CMS Exporters', () => {
  it('normalizes multi-source category synonyms into canonical PL/EN and applies custom overrides', () => {
    const pl = normalizeTokensWithTaxonomy('bigtits, busty, pov, amateur, custom_tag', {
      lang: 'pl',
      customMap: {custom_tag: 'Własna Kategoria'},
    });
    expect(pl.changed).toBe(true);
    expect(pl.normalized).toBe('Duże piersi, POV, Amatorskie, Własna Kategoria');

    const en = normalizeTokensWithTaxonomy('blonde, big_ass', {lang: 'en'});
    expect(en.normalized).toBe('Blonde, Big Ass');
  });

  it('computes 64-bit perceptual dHash, Hamming distance and clusters visually similar items', () => {
    const bufA = Buffer.alloc(72);
    const bufB = Buffer.alloc(72);
    const bufC = Buffer.alloc(72);
    for (let i = 0; i < 72; i++) {
      const col = i % 9;
      bufA[i] = col * 25;
      bufB[i] = col * 25 + (i === 10 ? 1 : 0);
      bufC[i] = (8 - col) * 25;
    }
    const hA = computeDHashFromGray9x8(bufA);
    const hB = computeDHashFromGray9x8(bufB);
    const hC = computeDHashFromGray9x8(bufC);
    expect(hA).toHaveLength(16);
    expect(hammingDistanceHex64(hA, hB)).toBeLessThanOrEqual(2);
    expect(hammingDistanceHex64(hA, hC)).toBeGreaterThan(30);

    const clusters = clusterVisualHashes(
      [
        {external_id: 'eporner:1', title: 'Clip A', source_site: 'eporner.com', thumb_url: null, dhash: hA},
        {external_id: 'xvideos:2', title: 'Clip A Mirror', source_site: 'xvideos.com', thumb_url: null, dhash: hB},
        {external_id: 'pornhub:3', title: 'Different', source_site: 'pornhub.com', thumb_url: null, dhash: hC},
      ],
      8,
    );
    expect(clusters).toHaveLength(1);
    expect(clusters[0].canonical_external_id).toBe('eporner:1');
    expect(clusters[0].duplicate_external_ids).toEqual(['xvideos:2']);
  });

  it('builds WordPress WXR XML and KVS pipe CSV exports cleanly', () => {
    const rows = [
      {
        external_id: 'eporner:abc1',
        title: 'Demo Video 4K',
        description: 'Opis testowy',
        url: 'https://www.eporner.com/video-abc1',
        embed: 'https://www.eporner.com/embed/abc1',
        thumb_url: 'https://cdn.eporner.com/abc1.jpg',
        length_min: '10:20',
        categories: '4K UHD, Blonde',
        keywords: 'hd, solo',
        pornstars: 'Luna Star',
        source_site: 'eporner.com',
      },
    ];
    const wxr = buildWordPressWxrXml({
      siteTitle: 'Davis Portal',
      siteOrigin: 'https://portal.example.com',
      rows,
    });
    expect(wxr).toContain('<wp:wxr_version>1.2</wp:wxr_version>');
    expect(wxr).toContain('<wp:meta_key>dpfi_external_id</wp:meta_key>');
    expect(wxr).toContain('domain="models"');

    const csv = buildKvsImportCsv(rows);
    expect(csv.split('\n')).toHaveLength(2);
    expect(csv).toContain('eporner:abc1|Demo Video 4K|');
  });

  it('scores related models by shared categories, tags, country and live status', () => {
    const base: ModelProfileDto = {
      slug: 'alpha',
      subpage_url: '/models/alpha',
      username: 'alpha',
      display_name: 'Alpha',
      aliases: [],
      status: 'active',
      is_live: true,
      source_sites: ['chaturbate.com'],
      records_count: 1,
      live_rooms_count: 1,
      videos_count: 0,
      members_count: 200,
      views_total: 200,
      avatar_url: null,
      live_thumb_url: null,
      country: 'Poland',
      region: null,
      age: 22,
      gender: 'female',
      is_hd: true,
      is_vibratoy: false,
      tags: ['blonde', 'lovense', 'polish'],
      categories: ['female'],
      updated_at: null,
      chat_url: null,
      profile_url: null,
      embed_urls: [],
      hls_playlist_url: null,
      social_networks: {},
      languages: ['Polish', 'English'],
      turns_on: null,
      turns_off: null,
      bio: [{key: 'hair_color', label: 'Włosy', value: 'Blonde'}],
      gallery_thumbs: [],
      items: [],
    };
    const similar: ModelProfileDto = {
      ...base,
      slug: 'beta',
      display_name: 'Beta',
      tags: ['blonde', 'lovense'],
    };
    const unrelated: ModelProfileDto = {
      ...base,
      slug: 'gamma',
      display_name: 'Gamma',
      status: 'catalog',
      is_live: false,
      country: 'Japan',
      gender: 'male',
      tags: ['vintage'],
      categories: ['men'],
      languages: ['Japanese'],
      bio: [{key: 'hair_color', label: 'Włosy', value: 'Black'}],
    };

    const related = computeRelatedModels(base, [base, unrelated, similar], 2);
    expect(related[0].slug).toBe('beta');
  });
});
