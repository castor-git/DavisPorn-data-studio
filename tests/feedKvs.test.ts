import {Readable} from 'stream';
import {describe, expect, it} from 'vitest';
import {
  buildKvsFeedUrl,
  KVS_DEFAULT_VIDEO_COLUMNS,
  PARTNER_KVS_SITES,
} from '../shared/kvsSites.ts';
import {detectFeedType, iterRemovalList} from '../server/feedImporter.ts';
import {iterKvsAutoFeed, iterKvsCsvFeed, iterKvsJsonFeed} from '../server/kvsParser.ts';

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) {
    out.push(item);
  }
  return out;
}

describe('Partner KVS Feeds (13 sites)', () => {
  it('contains all 13 documented domains', () => {
    const domains = PARTNER_KVS_SITES.map((s) => s.domain);
    expect(domains).toEqual([
      'desi-porn.tube',
      'hclips.com',
      'hdzog.com',
      'hotmovs.com',
      'manysex.com',
      'ooxxx.com',
      'pornl.com',
      'senzuri.tube',
      'tubepornclassic.com',
      'upornia.com',
      'vjav.com',
      'voyeurhit.com',
      'txxx.com',
    ]);
  });

  it('builds KVS videos_feed.php and videos_feed2.php URLs properly', () => {
    const url1 = buildKvsFeedUrl({
      domain: 'txxx.com',
      action: 'videos',
      feed_format: 'csv',
      days: '7',
      limit: '100',
      page: '2',
      only_hd: true,
      tags_mode: 'and',
      tag: 'anal,brunette,!indian',
      csv_columns: KVS_DEFAULT_VIDEO_COLUMNS,
      csv_separator: '|',
    });
    expect(url1).toContain('https://txxx.com/api/videos_feed.php?');
    expect(url1).toContain('days=7');
    expect(url1).toContain('limit=100');
    expect(url1).toContain('page=2');
    expect(url1).toContain('only_hd=1');
    expect(url1).toContain('tags_mode=and');
    expect(url1).not.toContain('csv_columns=');

    const voyeurUrl = buildKvsFeedUrl({
      domain: 'voyeurhit.com',
      action: 'videos',
      feed_format: 'csv',
      resize_from_source: true,
      resize_v2h: true,
      screenshot_format: '512x288',
    });
    expect(voyeurUrl).toContain('https://voyeurhit.com/api/videos_feed2.php?');
    expect(voyeurUrl).toContain('resize_from_source=1');
    expect(voyeurUrl).toContain('resize_v2h=1');

    const delUrl = buildKvsFeedUrl({
      domain: 'hclips.com',
      action: 'get_deleted',
      feed_format: 'csv',
      days: '7',
    });
    expect(delUrl).toBe('https://hclips.com/api/videos_feed.php?action=get_deleted&days=7');
  });

  it('auto-detects KVS CSV, JSON1, and get_deleted URLs without breaking Eporner feeds', () => {
    expect(detectFeedType('https://txxx.com/api/videos_feed.php?days=7', 'auto')).toBe('kvs_csv');
    expect(detectFeedType('https://vjav.com/api/videos_feed.php?feed_format=json1', 'auto')).toBe('kvs_json');
    expect(detectFeedType('https://hdzog.com/api/videos_feed.php?action=get_deleted&days=7', 'auto')).toBe('removals');
    expect(detectFeedType('https://www.eporner.com/feeds/eporner_feed.txt.gz', 'auto')).toBe('csv');
    expect(detectFeedType('https://www.eporner.com/feeds/removed_videos.txt', 'auto')).toBe('removals');
  });

  it('parses headerless 12-column default KVS CSV with domain ID prefixing', async () => {
    const csv = [
      '98765|Sample Video Title|Great description|2026-12-01 10:00:00|StudioOne|https://txxx.com/videos/98765/sample/|Amateur, HD|Jane Doe|345|<iframe src="https://txxx.com/embed/98765"></iframe>|https://cdn.txxx.com/1.jpg|https://cdn.txxx.com/p.mp4',
    ].join('\n');

    const rows = await collect(
      iterKvsCsvFeed(Readable.from([csv]), {
        url: 'https://txxx.com/api/videos_feed.php?days=7',
        idPrefixMode: 'domain',
      }),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].raw_id).toBe('98765');
    expect(rows[0].id).toBe('txxx:98765');
    expect(rows[0].source_site).toBe('txxx.com');
    expect(rows[0].title).toBe('Sample Video Title');
    expect(rows[0].description).toBe('Great description');
    expect(rows[0].content_source).toBe('StudioOne');
    expect(rows[0].studio).toBe('StudioOne');
    expect(rows[0].url).toBe('https://txxx.com/videos/98765/sample/');
    expect(rows[0].embed).toBe('<iframe src="https://txxx.com/embed/98765"></iframe>');
    expect(rows[0].length_sec).toBe(345);
    expect(rows[0].length_min).toBe('5:45');
    expect(rows[0].models).toBe('Jane Doe');
    expect(rows[0].thumb_url).toBe('https://cdn.txxx.com/1.jpg');
    expect(rows[0].preview_url).toBe('https://cdn.txxx.com/p.mp4');
  });

  it('parses custom csv_columns, renamed headers, static values, and custom separator', async () => {
    const csv = [
      'UniqueID;title;STATIC VALUE;resolution;video_viewed;rating',
      '555;Test Scene;PartnerTag;1080p;12500;4.85',
    ].join('\n');

    const rows = await collect(
      iterKvsCsvFeed(Readable.from([csv]), {
        siteDomain: 'hclips.com',
        csvColumns: '"UniqueID":id|title|"STATIC VALUE"|resolution|video_viewed|rating',
        csvSeparator: ';',
        idPrefixMode: 'domain',
      }),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('hclips:555');
    expect(rows[0].UniqueID).toBe('555');
    expect(rows[0].quality).toBe('1080p');
    expect(rows[0].is_hd).toBe(1);
    expect(rows[0].views).toBe(12500);
    expect(rows[0].rate).toBe(4.85);
  });

  it('parses KVS json1 and XML formats seamlessly', async () => {
    const jsonPayload = JSON.stringify([
      {
        id: 42,
        title: 'JSON Video',
        link: 'https://vjav.com/videos/42/json-video/',
        duration: '12:30',
        resolution: '720p',
        categories: ['Asian', 'HD'],
        models: ['Yumi'],
        main_screenshot: 'https://vjav.com/t/42.jpg',
      },
    ]);

    const jsonRows = await collect(
      iterKvsJsonFeed(Readable.from([jsonPayload]), {
        siteDomain: 'vjav.com',
        idPrefixMode: 'domain',
      }),
    );
    expect(jsonRows).toHaveLength(1);
    expect(jsonRows[0].id).toBe('vjav:42');
    expect(jsonRows[0].length_sec).toBe(750);
    expect(jsonRows[0].is_hd).toBe(1);
    expect(jsonRows[0].categories).toBe('Asian, HD');

    const xmlPayload = `<videos><video><id>77</id><title>XML Clip</title><link>https://hotmovs.com/videos/77/clip/</link><duration>180</duration></video></videos>`;
    const xmlRows = await collect(
      iterKvsAutoFeed(Readable.from([xmlPayload]), {
        siteDomain: 'hotmovs.com',
        idPrefixMode: 'domain',
      }),
    );
    expect(xmlRows).toHaveLength(1);
    expect(xmlRows[0].id).toBe('hotmovs:77');
    expect(xmlRows[0].title).toBe('XML Clip');
    expect(xmlRows[0].length_min).toBe('3:00');
  });

  it('parses KVS action=get_deleted pipe id|link lines cleanly', async () => {
    const deletedCsv = [
      'id|link',
      '1001|https://txxx.com/videos/1001/deleted-one/',
      '1002|https://txxx.com/videos/1002/deleted-two/',
    ].join('\n');

    const removals = await collect(
      iterRemovalList(Readable.from([deletedCsv]), {
        url: 'https://txxx.com/api/videos_feed.php?action=get_deleted&days=7',
        idPrefixMode: 'domain',
      }),
    );

    expect(removals).toHaveLength(2);
    expect(removals[0].raw_id).toBe('1001');
    expect(removals[0].id).toBe('txxx:1001');
    expect(removals[0].url).toBe('https://txxx.com/videos/1001/deleted-one/');
  });
});
