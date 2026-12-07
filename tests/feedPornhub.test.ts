import {Readable} from 'stream';
import zlib from 'zlib';
import {describe, expect, it, vi} from 'vitest';
import {
  buildPornhubWebmastersUrl,
  isPornhubPaginatedApiUrl,
  PORNHUB_FEED_PRESETS,
} from '../shared/pornhubFeeds.ts';
import {
  buildFeedRequestHeaders,
  detectFeedType,
  iterRemovalList,
  iterRssFeed,
  openDecompressedStream,
  openStreamingZipFirstEntry,
} from '../server/feedImporter.ts';
import {mapRecord} from '../server/importer.ts';
import {aggregateModelSubpages} from '../server/modelSubpages.ts';
import {
  buildPornhubHtmlBlockError,
  iterPornhubApiFeed,
  iterPornhubCsvFeed,
  iterPornhubDbStarsFeed,
  parsePornhubStarCatalogFromJsonText,
} from '../server/pornhubParser.ts';
import type {SchemaColumnDto} from '../src/db/studioRepo.ts';

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) {
    out.push(item);
  }
  return out;
}

function buildMinimalDeflateZip(filename: string, content: string): Buffer {
  const nameBuf = Buffer.from(filename, 'utf8');
  const deflated = zlib.deflateRawSync(Buffer.from(content, 'utf8'));
  const header = Buffer.alloc(30 + nameBuf.length);
  header.writeUInt32LE(0x04034b50, 0); // local file header sig
  header.writeUInt16LE(20, 4); // version needed
  header.writeUInt16LE(0, 6); // flags
  header.writeUInt16LE(8, 8); // method = DEFLATE
  header.writeUInt32LE(deflated.length, 18);
  header.writeUInt32LE(Buffer.byteLength(content, 'utf8'), 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28); // extra len
  nameBuf.copy(header, 30);
  return Buffer.concat([header, deflated]);
}

describe('Pornhub Webmasters Feeds & JSON API (pl.pornhub.com/webmasters)', () => {
  it('registers all 13 official Pornhub Webmasters presets including pornhub-db-stars and JSON API endpoints', () => {
    expect(PORNHUB_FEED_PRESETS).toHaveLength(13);
    const ids = PORNHUB_FEED_PRESETS.map((p) => p.id);
    expect(ids).toContain('pornhub-db-stars');
    expect(ids).toContain('pornhub-stars-detailed');
    expect(ids).toContain('pornhub-stars-list');
    expect(ids).toContain('pornhub-api-search');
    expect(ids).toContain('pornhub-api-video-by-id');
    expect(ids).toContain('pornhub-api-embed-code');
    expect(ids).toContain('pornhub-api-is-active');
    expect(ids).toContain('pornhub-api-deleted-videos');
    expect(ids).toContain('pornhub-api-categories');
    expect(ids).toContain('pornhub-api-tags');
    expect(ids).toContain('pornhub-db-zip');
    expect(ids).toContain('pornhub-deleted-csv');
    expect(ids).toContain('pornhub-rss-added');
  });

  it('auto-detects Pornhub DB dump, JSON API endpoints, deleted lists, and RSS URLs', () => {
    expect(detectFeedType('https://www.pornhub.com/files/pornhub.com-db.zip', 'auto')).toBe('pornhub_csv');
    expect(detectFeedType('pornhub.com-db.csv', 'auto')).toBe('pornhub_csv');
    expect(detectFeedType('https://www.pornhub.com/webmasters/stars_detailed', 'auto')).toBe('pornhub_api');
    expect(detectFeedType('https://www.pornhub.com/webmasters/stars', 'auto')).toBe('pornhub_api');
    expect(detectFeedType('https://www.pornhub.com/webmasters/search?ordering=newest&page=1', 'auto')).toBe('pornhub_api');
    expect(detectFeedType('https://www.pornhub.com/webmasters/categories', 'auto')).toBe('pornhub_api');
    expect(detectFeedType('https://www.pornhub.com/webmasters/deleted_videos?page=1', 'auto')).toBe('removals');
    expect(detectFeedType('https://www.pornhub.com/files/deleted.csv', 'auto')).toBe('removals');
    expect(detectFeedType('https://www.pornhub.com/video/webmasterss', 'auto')).toBe('rss');
    expect(isPornhubPaginatedApiUrl('https://www.pornhub.com/webmasters/search?page=1')).toBe(true);
    expect(isPornhubPaginatedApiUrl('https://www.pornhub.com/webmasters/deleted_videos?page=2')).toBe(true);
    expect(isPornhubPaginatedApiUrl('https://www.pornhub.com/webmasters/stars_detailed')).toBe(false);
  });

  it('builds valid Pornhub Webmasters API URLs for search, video_by_id, tags, and stars_detailed', () => {
    const searchUrl = buildPornhubWebmastersUrl({
      endpoint: 'search',
      search: 'blonde 4k',
      category: 'hd-porn',
      tags: 'pov, amateur',
      stars: 'Lana Rhoades',
      ordering: 'mostviewed',
      period: 'monthly',
      thumbsize: 'large_hd',
      page: '3',
    });
    expect(searchUrl).toContain('https://www.pornhub.com/webmasters/search?');
    expect(searchUrl).toContain('search=blonde+4k');
    expect(searchUrl).toContain('category=hd-porn');
    expect(searchUrl).toContain('ordering=mostviewed');
    expect(searchUrl).toContain('page=3');

    expect(buildPornhubWebmastersUrl({endpoint: 'stars_detailed'})).toBe(
      'https://www.pornhub.com/webmasters/stars_detailed',
    );
    expect(buildPornhubWebmastersUrl({endpoint: 'video_by_id', videoId: 'ph5f3a1234', thumbsize: 'large_hd'})).toBe(
      'https://www.pornhub.com/webmasters/video_by_id?id=ph5f3a1234&thumbsize=large_hd',
    );
    expect(buildPornhubWebmastersUrl({endpoint: 'tags', tagListLetter: 'Z'})).toBe(
      'https://www.pornhub.com/webmasters/tags?list=z',
    );
  });

  it('parses /webmasters/stars_detailed and aggregates official star avatar & profile into Model Subpages', async () => {
    const starsJson = JSON.stringify({
      stars: [
        {
          star: {
            star_name: 'Lana Rhoades',
            star_thumb: 'https://ei.phncdn.com/pics/pornstars/lana.jpg',
            star_url: 'https://www.pornhub.com/pornstar/lana-rhoades',
            gender: 'female',
            videos_count_all: '412',
          },
        },
        {
          star: {
            star_name: 'Johnny Sins',
            star_thumb: 'https://ei.phncdn.com/pics/pornstars/johnny.jpg',
            star_url: 'https://www.pornhub.com/pornstar/johnny-sins',
            gender: 'male',
            videos_count_all: 980,
          },
        },
      ],
    });

    const rows = await collect(iterPornhubApiFeed(Readable.from([starsJson]), {idPrefixMode: 'domain'}));
    expect(rows).toHaveLength(2);
    expect(rows[0].id).toBe('pornhub:star:lana-rhoades');
    expect(rows[0].record_type).toBe('star_profile');
    expect(rows[0].models).toBe('Lana Rhoades');
    expect(rows[0].thumb_url).toBe('https://ei.phncdn.com/pics/pornstars/lana.jpg');
    expect(rows[0].profile_page_url).toBe('https://www.pornhub.com/pornstar/lana-rhoades');
    expect(rows[0].gender).toBe('female');
    expect(rows[0].videos_count_all).toBe(412);

    const profiles = aggregateModelSubpages(
      rows.map((r) => ({
        external_id: r.id,
        title: r.title,
        pornstars: r.models,
        url: r.url,
        thumb_url: r.thumb_url,
        source_site: r.source_site,
        categories: r.categories,
        keywords: r.keywords,
        api_status: 'active',
        raw_json: JSON.stringify(r),
      })),
    );
    expect(profiles).toHaveLength(2);
    const lana = profiles.find((p) => p.slug === 'lana-rhoades');
    expect(lana?.avatar_url).toBe('https://ei.phncdn.com/pics/pornstars/lana.jpg');
    expect(lana?.profile_url).toBe('https://www.pornhub.com/pornstar/lana-rhoades');
    expect(lana?.gender).toBe('female');
    expect(lana?.bio.some((b) => b.key === 'pornhub_videos_count' && b.value === '412')).toBe(true);
  });

  it('parses /webmasters/search, video_by_id, video_embed_code, is_video_active, categories, tags, and JSON deleted_videos', async () => {
    const searchJson = JSON.stringify({
      videos: [
        {
          video_id: 'ph60123abc',
          title: 'Demo &amp; HD Clip',
          duration: '14:30',
          views: '125000',
          rating: 94.5,
          ratings: 1200,
          url: 'https://www.pornhub.com/view_video.php?viewkey=ph60123abc',
          default_thumb: 'https://ei.phncdn.com/thumb.jpg',
          publish_date: '2026-12-01 10:00:00',
          tags: [{tag_name: 'hd'}, {tag_name: 'blonde'}],
          categories: [{category: 'HD Porn'}],
          pornstars: [{pornstar_name: 'Eva Elfie'}],
        },
      ],
    });
    const searchRows = await collect(iterPornhubApiFeed(Readable.from([searchJson]), {idPrefixMode: 'domain'}));
    expect(searchRows).toHaveLength(1);
    expect(searchRows[0].id).toBe('pornhub:ph60123abc');
    expect(searchRows[0].title).toBe('Demo & HD Clip');
    expect(searchRows[0].length_sec).toBe(870);
    expect(searchRows[0].models).toBe('Eva Elfie');
    expect(searchRows[0].is_hd).toBe(1);

    const embedJson = JSON.stringify({
      embed: {code: '<iframe src="https://www.pornhub.com/embed/ph60123abc" frameborder="0"></iframe>'},
    });
    const embedRows = await collect(iterPornhubApiFeed(Readable.from([embedJson])));
    expect(embedRows[0].id).toBe('pornhub:ph60123abc');
    expect(embedRows[0].embed_url).toBe('https://www.pornhub.com/embed/ph60123abc');

    const activeJson = JSON.stringify({active: {video_id: 'ph60123abc', is_active: '0'}});
    const activeRows = await collect(iterPornhubApiFeed(Readable.from([activeJson])));
    expect(activeRows[0].api_status).toBe('removed');

    const catsJson = JSON.stringify({categories: [{id: 38, category: 'HD Porn'}]});
    const catRows = await collect(iterPornhubApiFeed(Readable.from([catsJson])));
    expect(catRows[0].id).toBe('pornhub:cat:38');
    expect(catRows[0].title).toBe('HD Porn');

    const tagsJson = JSON.stringify({tags: ['amateur', 'anal']});
    const tagRows = await collect(iterPornhubApiFeed(Readable.from([tagsJson])));
    expect(tagRows).toHaveLength(2);
    expect(tagRows[0].id).toBe('pornhub:tag:amateur');

    const deletedJson = JSON.stringify({videos: [{vkey: 'ph_dead_1'}, {vskey: 'ph_dead_2'}]});
    const deletedRows = await collect(
      iterRemovalList(Readable.from([deletedJson]), {
        url: 'https://www.pornhub.com/webmasters/deleted_videos?page=1',
        idPrefixMode: 'domain',
      }),
    );
    expect(deletedRows).toHaveLength(2);
    expect(deletedRows[0].id).toBe('pornhub:ph_dead_1');
    expect(deletedRows[1].id).toBe('pornhub:ph_dead_2');
  });

  it('parses real 13-column pipe-delimited pornhub.com-db.csv rows accurately', async () => {
    const row1 =
      '<iframe src="https://www.pornhub.com/embed/0a308ae49c7def7d967b" frameborder="0" height="481" width="608" scrolling="no"></iframe>|https://ei.phncdn.com/videos/201010/27/77114/original/(m=eaf8GgaaaWavb)(mh=21Xbm0eckDZ2S7b9)15.jpg|https://ei.phncdn.com/videos/201010/27/77114/original/(m=eaf8GgaaaWavb)(mh=21Xbm0eckDZ2S7b9)1.jpg;https://ei.phncdn.com/videos/201010/27/77114/original/(m=eaf8GgaaaWavb)(mh=21Xbm0eckDZ2S7b9)2.jpg|Alicia Rhodes &#039;Hot&#039; interracial &amp; more!|brazzers.com;pornstar;blonde;hd-porn|Blonde;Interracial;Pornstar;HD Porn|Alicia Rhodes;Boz|1340|927783|1284|254|https://ei.phncdn.com/videos/201010/27/77114/original/(m=eaAaGwObaaamqv)(mh=QUxEFvllVqfQcdwU)15.jpg|https://ei.phncdn.com/videos/201010/27/77114/original/(m=eaAaGwObaaamqv)(mh=QUxEFvllVqfQcdwU)1.jpg;https://ei.phncdn.com/videos/201010/27/77114/original/(m=eaAaGwObaaamqv)(mh=QUxEFvllVqfQcdwU)2.jpg';

    const rows = await collect(iterPornhubCsvFeed(Readable.from([row1]), {idPrefixMode: 'domain'}));
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('pornhub:0a308ae49c7def7d967b');
    expect(rows[0].raw_id).toBe('0a308ae49c7def7d967b');
    expect(rows[0].numeric_id).toBe('77114');
    expect(rows[0].added).toBe('2010-10-27');
    expect(rows[0].source_site).toBe('pornhub.com');
    expect(rows[0].url).toBe('https://www.pornhub.com/view_video.php?viewkey=0a308ae49c7def7d967b');
    expect(rows[0].embed_url).toBe('https://www.pornhub.com/embed/0a308ae49c7def7d967b');
    expect(rows[0].title).toBe("Alicia Rhodes 'Hot' interracial & more!");
    expect(rows[0].keywords).toBe('brazzers.com, pornstar, blonde, hd-porn');
    expect(rows[0].categories).toBe('Blonde, Interracial, Pornstar, HD Porn');
    expect(rows[0].models).toBe('Alicia Rhodes, Boz');
    expect(rows[0].length_sec).toBe(1340);
    expect(rows[0].length_min).toBe('22:20');
    expect(rows[0].views).toBe(927783);
    expect(rows[0].likes).toBe(1284);
    expect(rows[0].dislikes).toBe(254);
    expect(rows[0].rate).toBe(83.49);
    expect(rows[0].is_hd).toBe(1);
    expect(rows[0].thumb_url).toContain('mh=QUxEFvllVqfQcdwU');
  });

  it('supports raw viewkey ID mode and titles containing pipe characters', async () => {
    const rowWithPipe =
      '<iframe src="https://www.pornhub.com/embed/c3dbc9a5d726288d8a4b"></iframe>|https://ei.phncdn.com/t1.jpg|https://ei.phncdn.com/t1.jpg|Part A | Part B|tag1;tag2|Cat1||185|1000|90|10|https://ei.phncdn.com/l1.jpg|https://ei.phncdn.com/l1.jpg';

    const rows = await collect(iterPornhubCsvFeed(Readable.from([rowWithPipe]), {idPrefixMode: 'raw'}));
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('c3dbc9a5d726288d8a4b');
    expect(rows[0].title).toBe('Part A | Part B');
    expect(rows[0].rate).toBe(90);
    expect(rows[0].models).toBe('');
  });

  it('parses Pornhub deleted.csv comma-separated format cleanly', async () => {
    const deletedCsv = [
      '299,6c95bd2b32ed45989c61,https://www.pornhub.com/view_video.php?viewkey=6c95bd2b32ed45989c61',
      '329,0ef399b63a72d0e4ab57,https://www.pornhub.com/view_video.php?viewkey=0ef399b63a72d0e4ab57',
    ].join('\n');

    const rows = await collect(
      iterRemovalList(Readable.from([deletedCsv]), {
        url: 'https://www.pornhub.com/files/deleted.csv',
        idPrefixMode: 'domain',
      }),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].raw_id).toBe('6c95bd2b32ed45989c61');
    expect(rows[0].numeric_id).toBe('299');
    expect(rows[0].id).toBe('pornhub:6c95bd2b32ed45989c61');
    expect(rows[0].url).toBe('https://www.pornhub.com/view_video.php?viewkey=6c95bd2b32ed45989c61');
    expect(rows[0].source_site).toBe('pornhub.com');
  });

  it('parses Pornhub RSS XML items and rejects HTML age-gate responses clearly', async () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
        <channel>
          <item>
            <title>Sample PH Video</title>
            <link>https://www.pornhub.com/view_video.php?viewkey=ph5f3a1234abcd</link>
            <pubDate>Thu, 03 Dec 2026 12:00:00 +0000</pubDate>
            <description>tagA, tagB</description>
            <media:thumbnail url="https://ei.phncdn.com/sample.jpg" />
          </item>
        </channel>
      </rss>`;
    const rssRows = await collect(iterRssFeed(Readable.from([rssXml])));
    expect(rssRows).toHaveLength(1);
    expect(rssRows[0].id).toBe('pornhub:ph5f3a1234abcd');
    expect(rssRows[0].embed).toBe('https://www.pornhub.com/embed/ph5f3a1234abcd');
    expect(rssRows[0].source_site).toBe('pornhub.com');

    const htmlGate = '<!DOCTYPE html><html><head><title>Pornhub</title></head><body>Age gate</body></html>';
    await expect(collect(iterRssFeed(Readable.from([htmlGate])))).rejects.toThrow(/bramkę wiekową/i);
    await expect(collect(iterPornhubApiFeed(Readable.from([htmlGate])))).rejects.toThrow(/bramka wiekowa/i);
  });

  it('streams DEFLATE-compressed ZIP entries on-the-fly without disk buffering', async () => {
    const payload =
      '<iframe src="https://www.pornhub.com/embed/f943adac0381c880e0ad"></iframe>|https://ei.phncdn.com/s.jpg|https://ei.phncdn.com/s.jpg|Stream Zip Test|t1|Cat1|Model A|120|500|40|10|https://ei.phncdn.com/l.jpg|https://ei.phncdn.com/l.jpg\n';
    const zipBuf = buildMinimalDeflateZip('pornhub.com-db.csv', payload);
    const chunks = [zipBuf.subarray(0, 18), zipBuf.subarray(18, 45), zipBuf.subarray(45)];
    const opened = await openStreamingZipFirstEntry(Readable.from(chunks));
    expect(opened.kind).toBe('stream');
    if (opened.kind === 'stream') {
      expect(opened.entryName).toBe('pornhub.com-db.csv');
      const rows = await collect(iterPornhubCsvFeed(opened.stream, {idPrefixMode: 'domain'}));
      opened.cleanup();
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe('pornhub:f943adac0381c880e0ad');
      expect(rows[0].title).toBe('Stream Zip Test');
    }
  });

  it('extracts deduplicated star_profile rows from pornhub.com-db.csv via iterPornhubDbStarsFeed', async () => {
    const rowsCsv = [
      '<iframe src="https://www.pornhub.com/embed/v1"></iframe>|https://ei.phncdn.com/s1.jpg|https://ei.phncdn.com/s1.jpg|Clip 1|t1|Cat1|Gen Padova;Boz|120|500|40|10|https://ei.phncdn.com/l1.jpg|https://ei.phncdn.com/l1.jpg',
      '<iframe src="https://www.pornhub.com/embed/v2"></iframe>|https://ei.phncdn.com/s2.jpg|https://ei.phncdn.com/s2.jpg|Clip 2|t2|Cat1|Gen Padova;Mandy May|140|800|50|5|https://ei.phncdn.com/l2.jpg|https://ei.phncdn.com/l2.jpg',
    ].join('\n');

    const stars = await collect(iterPornhubDbStarsFeed(Readable.from([rowsCsv]), {idPrefixMode: 'domain'}));
    expect(stars).toHaveLength(3);
    expect(stars.map((s) => s.id)).toEqual([
      'pornhub:star:gen-padova',
      'pornhub:star:boz',
      'pornhub:star:mandy-may',
    ]);
    expect(stars[0].record_type).toBe('star_profile');
    expect(stars[0].profile_page_url).toBe('https://www.pornhub.com/pornstar/gen-padova');
    expect(stars[0].thumb_url).toBe('https://ei.phncdn.com/l1.jpg');
  });

  it('detects UK/EU sfw-page geo redirects and attaches Pornhub age-gate cookies to requests', () => {
    const geoHtml = '<!DOCTYPE html><html><body class="sfw-page logged-out"><script>var countryCode="GB";</script></body></html>';
    const msg = buildPornhubHtmlBlockError(geoHtml);
    expect(msg).toContain('CountryCode=GB / sfw-page');
    expect(msg).toContain('pornhub.com-db.zip');

    const phHeaders = buildFeedRequestHeaders('https://www.pornhub.com/webmasters/stars_detailed');
    expect(phHeaders.Cookie).toContain('accessAgeDisclaimerPH=1');
    expect(phHeaders.Cookie).toContain('age_verified=1');
    expect(phHeaders.Referer).toBe('https://www.pornhub.com/webmasters');

    const otherHeaders = buildFeedRequestHeaders('https://example.com/feed.csv');
    expect(otherHeaders.Cookie).toBeUndefined();
  });

  it('cleans leading commas in star_name, filters numeric/zero-video stubs, repairs videos_ov URLs, and puts letter names first', async () => {
    const dirtyStarsJson = JSON.stringify({
      stars: [
        {
          star: {
            star_name: ', Arietta Adams',
            star_thumb: 'https://ei.phncdn.com/arietta.jpg',
            star_url: 'https://www.pornhub.com/pornstar/arietta-adams',
            gender: 'female',
            videos_count_all: '140',
          },
        },
        {
          star: {
            star_name: '033120 mpp2',
            star_thumb: 'https://ei.phncdn.com/empty.jpg',
            star_url: 'https://www.pornhub.com/pornstar/videos_ov',
            gender: 'female',
            videos_count_all: '0',
          },
        },
        {
          star: {
            star_name: '491729281',
            star_thumb: 'https://ei.phncdn.com/num.jpg',
            star_url: 'https://www.pornhub.com/pornstar/videos_ov',
            gender: 'female',
            videos_count_all: '3',
          },
        },
        {
          star: {
            star_name: '2 Pretty 4 Porn',
            star_thumb: 'https://ei.phncdn.com/2p4p.jpg',
            star_url: 'https://www.pornhub.com/pornstar/2-pretty-4-porn',
            gender: 'female',
            videos_count_all: '18',
          },
        },
        {
          star: {
            star_name: 'Abella Danger',
            star_thumb: 'https://ei.phncdn.com/abella.jpg',
            star_url: 'https://www.pornhub.com/pornstar/videos_ov',
            gender: 'female',
            videos_count_all: '250',
          },
        },
      ],
    });

    const rows = await collect(iterPornhubApiFeed(Readable.from([dirtyStarsJson]), {idPrefixMode: 'domain'}));
    expect(rows.map((r) => r.title)).toEqual(['Arietta Adams', 'Abella Danger', '2 Pretty 4 Porn']);
    expect(rows[0].id).toBe('pornhub:star:arietta-adams');
    expect(rows[0].models).toBe('Arietta Adams');
    expect(rows[1].url).toBe('https://www.pornhub.com/pornstar/abella-danger');
  });

  it('automatically falls back to pornhub.com-db.zip when /webmasters/stars_detailed returns UK HTML geo-block', async () => {
    const sampleCsv =
      '<iframe src="https://www.pornhub.com/embed/abc123"></iframe>|https://ei.phncdn.com/s.jpg|https://ei.phncdn.com/s.jpg|Clip|tag1|Cat1|Arietta Adams;Lana Rhoades|120|500|40|10|https://ei.phncdn.com/l.jpg|https://ei.phncdn.com/l.jpg\n';
    const zipBuf = buildMinimalDeflateZip('pornhub.com-db.csv', sampleCsv);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (target.includes('/webmasters/stars_detailed')) {
        return new Response(
          '<!DOCTYPE html><html><body class="sfw-page"><script>var countryCode="GB";</script></body></html>',
          {status: 200, headers: {'content-type': 'text/html; charset=UTF-8'}},
        );
      }
      if (target.includes('pornhub.com-db.zip')) {
        return new Response(new Uint8Array(zipBuf), {
          status: 200,
          headers: {'content-type': 'application/zip'},
        });
      }
      throw new Error(`Unexpected fetch URL in test: ${target}`);
    });

    try {
      const opened = await openDecompressedStream({
        url: 'https://www.pornhub.com/webmasters/stars_detailed',
        compression: 'plain',
      });
      try {
        expect(opened.overrideFeedType).toBe('pornhub_db_stars');
        expect(opened.fallbackWarning).toContain('pornhub.com-db.zip');
        const stars = await collect(iterPornhubDbStarsFeed(opened.stream, {idPrefixMode: 'domain'}));
        expect(stars.map((s) => s.title)).toEqual(['Arietta Adams', 'Lana Rhoades']);
      } finally {
        opened.cleanup();
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('preserves Mandy May star_thumb, pl.pornhub.com ?pornstar= star_url, and auto-detects gender during mapping & local file detection', async () => {
    expect(detectFeedType('stars_detailed.json', 'auto')).toBe('pornhub_api');
    expect(detectFeedType('a1b2c3_stars_detailed (1).json', 'auto')).toBe('pornhub_api');

    const mandyJson = JSON.stringify({
      stars: [
        {
          star: {
            star_name: 'Mandy May',
            star_thumb:
              'https://ei.phncdn.com/pics/pornstars/000/002/676/(m=lciuhScOb_c)(mh=8L1cSK6NsMphlB9S)thumb_495142.jpg',
            star_url: 'https://pl.pornhub.com/pornstar/videos_overview?pornstar=mandy-may',
            gender: 'female',
            videos_count_all: '10',
          },
        },
      ],
    });

    const rows = await collect(iterPornhubApiFeed(Readable.from([mandyJson]), {idPrefixMode: 'domain'}));
    expect(rows).toHaveLength(1);
    const mandy = rows[0];
    expect(mandy.star_thumb).toBe(
      'https://ei.phncdn.com/pics/pornstars/000/002/676/(m=lciuhScOb_c)(mh=8L1cSK6NsMphlB9S)thumb_495142.jpg',
    );
    expect(mandy.thumb_url).toBe(mandy.star_thumb);
    expect(mandy.profile_image).toBe(mandy.star_thumb);
    expect(mandy.url).toBe('https://pl.pornhub.com/pornstar/videos_overview?pornstar=mandy-may');
    expect(mandy.gender).toBe('female');
    expect(mandy.views).toBe(10);

    const colMap: Record<string, SchemaColumnDto> = {
      external_id: {
        id: 1,
        col_name: 'external_id',
        display_label: 'ID',
        sql_type: 'TEXT',
        nullable: 0,
        default_value: null,
        is_visible: 1,
        is_system: 1,
        sort_order: 0,
        created_at: '2026-12-06 00:00:00',
      },
      title: {
        id: 2,
        col_name: 'title',
        display_label: 'Tytuł',
        sql_type: 'TEXT',
        nullable: 1,
        default_value: null,
        is_visible: 1,
        is_system: 1,
        sort_order: 1,
        created_at: '2026-12-06 00:00:00',
      },
      thumb_url: {
        id: 3,
        col_name: 'thumb_url',
        display_label: 'Miniatura',
        sql_type: 'TEXT',
        nullable: 1,
        default_value: null,
        is_visible: 1,
        is_system: 1,
        sort_order: 2,
        created_at: '2026-12-06 00:00:00',
      },
      gender: {
        id: 4,
        col_name: 'gender',
        display_label: 'Płeć',
        sql_type: 'TEXT',
        nullable: 1,
        default_value: null,
        is_visible: 1,
        is_system: 0,
        sort_order: 3,
        created_at: '2026-12-06 00:00:00',
      },
    };

    // Even when mapping rules omit `gender`, mapRecord must auto-detect it into `mapped.gender`
    const {mapped, warnings} = mapRecord(
      mandy,
      [
        {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
        {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
        {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      ],
      colMap,
    );
    expect(warnings).toHaveLength(0);
    expect(mapped.gender).toBe('female');
    expect(mapped.thumb_url).toBe(
      'https://ei.phncdn.com/pics/pornstars/000/002/676/(m=lciuhScOb_c)(mh=8L1cSK6NsMphlB9S)thumb_495142.jpg',
    );
  });

  it('never leaks /videos/ frame URLs into profile_image on pornhub_db_stars and enriches from stars_detailed catalog when present', async () => {
    const csvRows =
      '<iframe src="https://www.pornhub.com/embed/v99"></iframe>|https://ei.phncdn.com/videos/202001/01/99/s.jpg|https://ei.phncdn.com/videos/202001/01/99/s.jpg|Scene 1|t1|Cat1|Mandy May;Unknown Star|140|800|50|5|https://ei.phncdn.com/videos/202001/01/99/l.jpg|https://ei.phncdn.com/videos/202001/01/99/l.jpg';

    // Without starCatalog: profile_image and star_thumb must be null (NEVER /videos/*)
    const unenriched = await collect(iterPornhubDbStarsFeed(Readable.from([csvRows]), {idPrefixMode: 'domain'}));
    expect(unenriched).toHaveLength(2);
    expect(unenriched[0].profile_image).toBeNull();
    expect(unenriched[0].star_thumb).toBeNull();
    expect(unenriched[0].video_thumb_sample).toBe('https://ei.phncdn.com/videos/202001/01/99/l.jpg');

    // With starCatalog: profile_image, star_thumb, thumb_url, and gender are populated from /pics/pornstars/*
    const catalog = parsePornhubStarCatalogFromJsonText(
      JSON.stringify({
        stars: [
          {
            star: {
              star_name: 'Mandy May',
              star_thumb:
                'https://ei.phncdn.com/pics/pornstars/000/002/676/(m=lciuhScOb_c)(mh=8L1cSK6NsMphlB9S)thumb_495142.jpg',
              star_url: 'https://pl.pornhub.com/pornstar/videos_overview?pornstar=mandy-may',
              gender: 'female',
              videos_count_all: '10',
            },
          },
        ],
      }),
    );

    const enriched = await collect(
      iterPornhubDbStarsFeed(Readable.from([csvRows]), {idPrefixMode: 'domain', starCatalog: catalog}),
    );
    expect(enriched[0].profile_image).toBe(
      'https://ei.phncdn.com/pics/pornstars/000/002/676/(m=lciuhScOb_c)(mh=8L1cSK6NsMphlB9S)thumb_495142.jpg',
    );
    expect(enriched[0].star_thumb).toBe(enriched[0].profile_image);
    expect(enriched[0].thumb_url).toBe(enriched[0].profile_image);
    expect(enriched[0].gender).toBe('female');
    expect(enriched[1].profile_image).toBeNull();
  });
});
