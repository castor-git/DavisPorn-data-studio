import {Readable} from 'stream';
import {describe, expect, it} from 'vitest';
import {
  computeVideoContentChecksum,
  isVideoRecordForChecksum,
  normalizeMediaUrlForChecksum,
  StreamingChecksumTracker,
} from '../server/contentChecksum.ts';
import {iterSmartCsvFeed, parseCsvSampleFromText} from '../server/csvSmartParser.ts';
import {sanitizeSmartMapperResult} from '../server/smartMapper.ts';

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) {
    out.push(item);
  }
  return out;
}

describe('Streaming Video Content Checksum Deduplication', () => {
  it('computes identical SHA-256 checksums for duplicate videos with different IDs, whitespace, entities, or tracking URLs', () => {
    const recA = {
      external_id: 'siteA:100',
      title: '  Summer   Beach &amp; Vlog 1080p ',
      length_sec: 342,
      url: 'https://www.example.com/watch/100/?utm_source=feed&ref=abc',
    };
    const recB = {
      external_id: 'siteB:999',
      title: 'summer beach & vlog 1080p',
      length_min: '5:42',
      url: 'https://mirror.example.org/video/999',
    };
    const recDifferentDuration = {
      external_id: 'siteC:555',
      title: 'summer beach & vlog 1080p',
      length_sec: 410,
      url: 'https://mirror.example.org/video/555',
    };

    const sumA = computeVideoContentChecksum(recA);
    const sumB = computeVideoContentChecksum(recB);
    const sumC = computeVideoContentChecksum(recDifferentDuration);

    expect(sumA).toHaveLength(64);
    expect(sumA).toBe(sumB);
    expect(sumC).not.toBe(sumA);

    expect(normalizeMediaUrlForChecksum('https://www.site.com/v/12/?utm_campaign=x&viewkey=abc&aff=1')).toBe(
      'site.com/v/12?viewkey=abc',
    );
  });

  it('excludes star profiles, categories, tags, and live cam rooms from video checksum rejection', () => {
    expect(isVideoRecordForChecksum({record_type: 'star_profile'}, {}, 'feed:pornhub_db_stars')).toBe(false);
    expect(isVideoRecordForChecksum({username: 'ana', chat_status: 'public'}, {}, 'feed:chaturbate')).toBe(false);
    expect(isVideoRecordForChecksum({title: 'Hot Video', duration: '300'}, {}, 'feed:generic_csv')).toBe(true);
    expect(isVideoRecordForChecksum({title: 'VOD Clip', embed_url: 'https://b.com/e'}, {}, 'feed:bongacams')).toBe(true);
  });

  it('tracks and rejects duplicate checksums in-stream with bounded memory eviction', () => {
    const tracker = new StreamingChecksumTracker(100);
    expect(tracker.checkAndTrack('hash_1', 'vid_1')).toEqual({duplicate: false});
    expect(tracker.checkAndTrack('hash_1', 'vid_2')).toEqual({
      duplicate: true,
      existingExternalId: 'vid_1',
    });
    expect(tracker.rejectedCount).toBe(1);
    expect(tracker.checkAndTrack('hash_2', 'vid_3')).toEqual({duplicate: false});
    expect(tracker.rejectedCount).toBe(1);
  });
});

describe('Smart CSV Parser & Gemini Smart Mapper Sanitization', () => {
  it('parses unknown comma-delimited CSV feeds with quoted fields while preserving Eporner pipe-9 CSV', async () => {
    const unknownCsv = [
      'clip_uid,video_name,watch_link,duration_sec,poster_img,performer_names',
      'v_101,"Beach, Sunset & More",https://cdn.example.com/v/101,320,https://cdn.example.com/t/101.jpg,"Anna, Maria"',
      'v_102,City Night Walk,https://cdn.example.com/v/102,185,https://cdn.example.com/t/102.jpg,Eva',
    ].join('\n');

    const parsed = await parseCsvSampleFromText(unknownCsv, 5);
    expect(parsed.headers).toEqual([
      'clip_uid',
      'video_name',
      'watch_link',
      'duration_sec',
      'poster_img',
      'performer_names',
    ]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].video_name).toBe('Beach, Sunset & More');
    expect(parsed.rows[0].performer_names).toBe('Anna, Maria');

    const epornerPipe =
      'ep12345|https://www.eporner.com/video-ep12345/demo/|245|Demo Eporner|HD Porn|tag1, tag2|https://img.ep/1.jpg|1080p|Model X';
    const epornerRows = await collect(iterSmartCsvFeed(Readable.from([epornerPipe])));
    expect(epornerRows).toHaveLength(1);
    expect(epornerRows[0].id).toBe('ep12345');
    expect(epornerRows[0].is_hd).toBe(true);
    expect(epornerRows[0].length_min).toBe('4:05');
  });

  it('sanitizes LLM Smart Mapper suggestions against real schema columns and CSV headers', () => {
    const sourceFields = ['clip_uid', 'video_name', 'duration_sec', 'extra_noise'];
    const sampleRows = [
      {clip_uid: 'v_101', video_name: 'Beach Sunset', duration_sec: '320', extra_noise: 'x'},
    ];
    const targetColumns = [
      {col_name: 'external_id', display_label: 'ID', sql_type: 'TEXT'},
      {col_name: 'title', display_label: 'Tytuł', sql_type: 'TEXT'},
      {col_name: 'length_sec', display_label: 'Czas', sql_type: 'INTEGER'},
    ];

    const sanitized = sanitizeSmartMapperResult(
      {
        summary: 'Wykryto feed wideo CSV.',
        detected_entity_type: 'videos',
        suggestions: [
          {
            source_path: 'clip_uid',
            target_column: 'external_id',
            transform: 'none',
            confidence: 98,
            reason: 'Unikalny identyfikator klipu',
          },
          {
            source_path: 'video_name',
            target_column: 'title',
            transform: 'strip',
            confidence: 95,
            reason: 'Nazwa filmu',
          },
          {
            source_path: 'duration_sec',
            target_column: 'length_sec',
            transform: 'invalid_transform',
            confidence: 91,
            reason: 'Czas w sekundach',
          },
          {
            source_path: 'hallucinated_col',
            target_column: 'title',
            transform: 'none',
            confidence: 99,
            reason: 'Nieistniejące pole źródłowe',
          },
          {
            source_path: 'extra_noise',
            target_column: 'nonexistent_db_col',
            transform: 'none',
            confidence: 80,
            reason: 'Nieistniejąca kolumna SQL',
          },
        ],
      },
      sourceFields,
      sampleRows,
      targetColumns,
    );

    expect(sanitized.detected_entity_type).toBe('videos');
    expect(sanitized.suggestions).toHaveLength(3);
    expect(sanitized.suggestions[0].target_column).toBe('external_id');
    expect(sanitized.suggestions[0].sample_value).toBe('v_101');
    // Invalid transform on INTEGER falls back to to_int
    expect(sanitized.suggestions[2].transform).toBe('to_int');
    expect(sanitized.unmapped_source_fields).toEqual(['extra_noise']);
  });
});
