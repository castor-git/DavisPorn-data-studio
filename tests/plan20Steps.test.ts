import {describe, expect, it} from 'vitest';
import {buildVideoSitemapXml} from '../server/cmsExporter.ts';
import {buildFfmpegGifArgs, normalizeGifOptions} from '../server/gifGenerator.ts';
import {applyTransform} from '../server/importer.ts';
import {renderPublicModelSubpageHtml} from '../server/publicCatalog.ts';
import {normalizeTokensWithTaxonomy} from '../server/taxonomyEngine.ts';
import {computePHashFromGray32x32, hammingDistanceHex64} from '../server/visualDedup.ts';
import {createZipBuffer} from '../server/zipBuilder.ts';
import {buildKvsFeedUrl, KVS_DEFAULT_VIDEO_COLUMNS, PARTNER_KVS_SITES} from '../shared/kvsSites.ts';
import type {StudioSettingsDto} from '../src/db/platformRepo.ts';
import type {ModelProfileDto} from '../src/types.ts';

describe('20-Step Roadmap Enhancements', () => {
  it('supports regex_extract, regex_replace, lowercase, uppercase, and slugify transforms safely', () => {
    expect(applyTransform('Video Title [1080p HD]', 'regex_extract:(\\d+p)').val).toBe('1080p');
    expect(applyTransform('Hello   World', 'regex_replace:\\s+=>-').val).toBe('Hello-World');
    expect(applyTransform('  TeSt ', 'lowercase').val).toBe('test');
    expect(applyTransform('  TeSt ', 'uppercase').val).toBe('TEST');
    expect(applyTransform('Zażółć Gęślą Jaźń 4K!', 'slugify').val).toBe('zazolc-gesla-jazn-4k');
    const bad = applyTransform('abc', 'regex_extract:[invalid');
    expect(bad.warning).toContain('Błędna składnia');
  });

  it('computes deterministic 64-bit DCT perceptual hash (pHash) for 32x32 grayscale buffers', () => {
    const imgA = Buffer.alloc(1024);
    const imgB = Buffer.alloc(1024);
    const imgDiff = Buffer.alloc(1024);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const base = Math.round(128 + 60 * Math.sin(x * 0.25) * Math.cos(y * 0.2) + 30 * Math.cos((x + y) * 0.15));
        imgA[y * 32 + x] = base;
        // Slight brightness shift (+4) preserves perceptual DCT structure
        imgB[y * 32 + x] = Math.min(255, base + 4);
        // Distinct inverted/rotated frequency pattern
        imgDiff[y * 32 + x] = Math.round(128 - 60 * Math.cos(x * 0.5) * Math.sin(y * 0.4));
      }
    }
    const hA = computePHashFromGray32x32(imgA);
    const hB = computePHashFromGray32x32(imgB);
    const hDiff = computePHashFromGray32x32(imgDiff);
    expect(hA).toHaveLength(16);
    expect(hammingDistanceHex64(hA, hB)).toBeLessThanOrEqual(4);
    expect(hammingDistanceHex64(hA, hDiff)).toBeGreaterThan(10);
  });

  it('normalizes multilingual taxonomy synonyms (DE, ES, FR, PL, EN)', () => {
    const pl = normalizeTokensWithTaxonomy('deutsch, francaise, espanola, tattoos, 60fps', {lang: 'pl'});
    expect(pl.changed).toBe(true);
    expect(pl.normalized).toBe('Niemieckie, Francuskie, Hiszpańskie, Tatuaże, 60 FPS');
  });

  it('generates FFmpeg drawtext watermark filter with opacity and corner placement', () => {
    const norm = normalizeGifOptions({
      watermarkText: 'davis.studio',
      watermarkPos: 'top_left',
      watermarkOpacity: 0.6,
    });
    expect(norm.watermarkText).toBe('davis.studio');
    expect(norm.watermarkPos).toBe('top_left');
    expect(norm.watermarkOpacity).toBe(0.6);

    const {args} = buildFfmpegGifArgs('/tmp/in.mp4', '/tmp/out.gif', {
      watermarkText: 'davis.studio',
      watermarkPos: 'bottom_right',
      watermarkOpacity: 0.75,
    });
    const filterArg = args[args.indexOf('-filter_complex') + 1] || '';
    expect(filterArg).toContain("text='davis.studio'");
    expect(filterArg).toContain('fontcolor=white@0.75');
    expect(filterArg).toContain('x=w-text_w-12:y=h-th-12');
  });

  it('builds valid Google Video Sitemap XML with video namespace', () => {
    const xml = buildVideoSitemapXml({
      siteOrigin: 'https://portal.example.com',
      rows: [
        {
          external_id: 'vid_900',
          title: 'Demo 4K Highlight',
          description: 'Opis testowy materiału',
          thumb_url: 'https://cdn.example.com/t.jpg',
          embed: 'https://cdn.example.com/embed/900',
          length_sec: 420,
          updated_at: '2026-12-04T12:00:00Z',
        },
      ],
    });
    expect(xml).toContain('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"');
    expect(xml).toContain('<video:title>Demo 4K Highlight</video:title>');
    expect(xml).toContain('<video:duration>420</video:duration>');
    expect(xml).toContain('https://portal.example.com/go/vid_900');
  });

  it('builds compressed ZIP backup archive with valid PK header', () => {
    const zip = createZipBuffer([
      {name: 'manifest.txt', data: Buffer.from('ok', 'utf-8')},
      {name: 'backup_full.json', data: Buffer.from('{"counts":{"videos":10}}', 'utf-8')},
    ]);
    expect(zip.subarray(0, 2).toString('utf-8')).toBe('PK');
    expect(zip.length).toBeGreaterThan(50);
  });

  it('renders model subpages with dynamic SEO meta tags, BreadcrumbList JSON-LD, and Video Timeline Scrubber', () => {
    const settings: StudioSettingsDto = {
      user_uid: 'test-user',
      public_catalog_enabled: true,
      brand_name: 'Davis Studio',
      brand_tagline: 'Katalog Live & VOD',
      brand_accent: '#2563eb',
      custom_domain: '',
      footer_text: 'Davis',
      affiliate_rules: {},
      webhook_settings: {enabled: false},
      taxonomy_map: {},
      updated_at: '2026-12-04T12:00:00Z',
    };
    const model: ModelProfileDto = {
      slug: 'anna-nova',
      subpage_url: '/m/anna-nova',
      username: 'anna_nova',
      display_name: 'Anna Nova',
      aliases: [],
      status: 'active',
      is_live: true,
      source_sites: ['bongacams.com'],
      records_count: 1,
      live_rooms_count: 1,
      videos_count: 0,
      members_count: 120,
      views_total: 500,
      is_hd: true,
      is_vibratoy: false,
      avatar_url: 'https://cdn.example.com/a.jpg',
      live_thumb_url: 'https://cdn.example.com/live.jpg',
      gallery_thumbs: ['https://cdn.example.com/g1.jpg', 'https://cdn.example.com/g2.jpg'],
      chat_url: 'https://bongacams.com/anna',
      profile_url: 'https://bongacams.com/anna',
      country: 'Poland',
      region: 'Europe',
      gender: 'Female',
      age: 24,
      languages: ['pl', 'en'],
      tags: ['blonde', 'hd'],
      categories: ['Live Cam'],
      bio: [],
      turns_on: null,
      turns_off: null,
      embed_urls: [],
      hls_playlist_url: null,
      social_networks: {},
      updated_at: '2026-12-04T12:00:00Z',
      items: [
        {
          external_id: 'bc_1',
          title: 'Live Highlight',
          url: 'https://bongacams.com/anna',
          embed: null,
          thumb_url: 'https://cdn.example.com/v1.jpg',
          length_min: '10:00',
          views: 100,
          rate: 4.8,
          added: '2026-12-04',
          categories: 'Live Cam',
          keywords: 'blonde',
          quality_max: '1080p',
          is_hd: 1,
          api_status: 'active',
          source_site: 'bongacams.com',
          updated_at: '2026-12-04',
        },
      ],
    };

    const html = renderPublicModelSubpageHtml({
      origin: 'https://portal.example.com',
      settings,
      model,
      relatedModels: [],
    });

    expect(html).toContain('<meta name="keywords"');
    expect(html).toContain('<meta name="robots" content="index, follow, max-image-preview:large" />');
    expect(html).toContain('BreadcrumbList');
    expect(html).toContain('js-scrub-thumb');
    expect(html).toContain('data-frames=');
  });

  it('builds valid feed URLs for all 13 partner KVS sites', () => {
    expect(PARTNER_KVS_SITES.length).toBe(13);
    for (const site of PARTNER_KVS_SITES) {
      const url = buildKvsFeedUrl({
        domain: site.domain,
        action: 'videos',
        feed_format: 'csv',
        days: '7',
        limit: '100',
        page: '1',
        sorting: 'post_date',
        orientation: '',
        categories_mode: 'or',
        tags_mode: 'or',
        player_width: '640',
        player_height: '360',
        csv_columns: KVS_DEFAULT_VIDEO_COLUMNS,
        csv_separator: '|',
      });
      expect(url.startsWith('https://')).toBe(true);
      expect(url).toContain(site.domain);
    }
  });
});
