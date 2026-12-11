import {Readable} from 'stream';
import {describe, expect, it} from 'vitest';
import {XVIDEOS_FEED_PRESETS} from '../shared/xvideosFeeds.ts';
import {detectFeedType, iterRemovalList} from '../server/feedImporter.ts';
import {iterXvideosCsvFeed} from '../server/xvideosParser.ts';

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) {
    out.push(item);
  }
  return out;
}

describe('XVideos DB Feeds (info.xvideos.net/db)', () => {
  it('registers all 10 official zip and gz presets', () => {
    expect(XVIDEOS_FEED_PRESETS).toHaveLength(10);
    expect(XVIDEOS_FEED_PRESETS.filter((p) => p.feed_type === 'xvideos_csv')).toHaveLength(6);
    expect(XVIDEOS_FEED_PRESETS.filter((p) => p.feed_type === 'removals')).toHaveLength(4);
  });

  it('auto-detects XVideos export and deleted URLs', () => {
    expect(
      detectFeedType('https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-week.csv.gz', 'auto'),
    ).toBe('xvideos_csv');
    expect(
      detectFeedType(
        'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-premium-full.csv.zip',
        'auto',
      ),
    ).toBe('xvideos_csv');
    expect(
      detectFeedType('https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-deleted-week.csv.gz', 'auto'),
    ).toBe('removals');
  });

  it('parses Standard 15-column XVideos export rows and decodes entities', async () => {
    const line =
      'https://www.xvideos.com/video.olpfooo17a0/reality_kings_test;REALITY KINGS - Brother&#039_s Friend&#039_s Eye;641 sec;https://thumb-cdn77.others-cdn.com/thumb.jpg;<iframe src="https://www.xvideos.com/embedframe/olpfooo17a0" frameborder=0 width=510 height=400></iframe>;cumshot,facial,POV;Lucas Frost,Scarlett Rosewood;92730709;cumshot;1080P;Reality Kings;;2026-12-01;;0';

    const rows = await collect(iterXvideosCsvFeed(Readable.from([line]), {idPrefixMode: 'domain'}));
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('xvideos:olpfooo17a0');
    expect(rows[0].raw_id).toBe('olpfooo17a0');
    expect(rows[0].numeric_id).toBe('92730709');
    expect(rows[0].title).toBe("REALITY KINGS - Brother's Friend's Eye");
    expect(rows[0].length_sec).toBe(641);
    expect(rows[0].length_min).toBe('10:41');
    expect(rows[0].quality).toBe('1080P');
    expect(rows[0].is_hd).toBe(1);
    expect(rows[0].categories).toBe('cumshot');
    expect(rows[0].keywords).toBe('cumshot, facial, POV');
    expect(rows[0].models).toBe('Lucas Frost, Scarlett Rosewood');
    expect(rows[0].studio).toBe('Reality Kings');
    expect(rows[0].added).toBe('2026-12-01');
    expect(rows[0].is_premium).toBe(0);
    expect(rows[0].embed).toContain('embedframe/olpfooo17a0');
  });

  it('parses Premium 17-column xvideos.red export rows cleanly', async () => {
    const line =
      'https://www.xvideos.red/video.olpeclb32df/winning_a_bet;Winning A Bet;1345 sec;https://thumb-cdn77.others-cdn.com/xv_15_t.jpg;https://thumb-cdn77.others-cdn.com/preview.mp4;interracial,feet;John Dough,Kim Chi;92728459;feet;1080P;2026-12-01;Askhjset Productions;https://www.xvideos.red/askhjset_productions;Askhjset Productions;;https://thumb-cdn77.others-cdn.com/xv_30_t.jpg;0';

    const rows = await collect(iterXvideosCsvFeed(Readable.from([line]), {idPrefixMode: 'domain'}));
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('xvideos:olpeclb32df');
    expect(rows[0].source_site).toBe('xvideos.red');
    expect(rows[0].preview_url).toBe('https://thumb-cdn77.others-cdn.com/preview.mp4');
    expect(rows[0].embed).toContain('xvideos.red/embedframe/olpeclb32df');
    expect(rows[0].added).toBe('2026-12-01');
    expect(rows[0].studio).toBe('Askhjset Productions');
    expect(rows[0].channel_url).toBe('https://www.xvideos.red/askhjset_productions');
    expect(rows[0].is_premium).toBe(1);
  });

  it('parses XVideos deleted CSV pipe format (xvideos|url) accurately', async () => {
    const deletedData = [
      'xvideos|https://www.xvideos.com/video.ubihfhb146f/20230130_000954.mp4',
      'xvideos|https://www.xvideos.com/video.udacitbd6be/vid-20240615-wa0071.mp4',
    ].join('\n');

    const rows = await collect(
      iterRemovalList(Readable.from([deletedData]), {
        url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-deleted-week.csv.gz',
        idPrefixMode: 'domain',
      }),
    );

    expect(rows).toHaveLength(2);
    expect(rows[0].raw_id).toBe('ubihfhb146f');
    expect(rows[0].id).toBe('xvideos:ubihfhb146f');
    expect(rows[0].url).toBe('https://www.xvideos.com/video.ubihfhb146f/20230130_000954.mp4');
    expect(rows[0].source_site).toBe('xvideos.com');
  });

  it('prioritizes Full ~3-7M database export presets at the top', () => {
    expect(XVIDEOS_FEED_PRESETS[0].id).toBe('xvideos-full-gz');
    expect(XVIDEOS_FEED_PRESETS[0].label).toContain('Pełna baza');
    expect(XVIDEOS_FEED_PRESETS[1].id).toBe('xvideos-full-zip');
    expect(XVIDEOS_FEED_PRESETS[1].label).toContain('Pełna baza');
  });
});
