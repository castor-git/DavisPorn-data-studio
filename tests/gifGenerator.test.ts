import {execFile} from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {promisify} from 'util';
import {describe, expect, it} from 'vitest';
import {
  buildFfmpegGifArgs,
  normalizeGifOptions,
  probeVideoMetadata,
  renderGifFromVideoFile,
  resolveVideoUrlFromRow,
  sanitizeGifCaption,
} from '../server/gifGenerator.ts';

const execFileAsync = promisify(execFile);

describe('gifGenerator options & filter builders', () => {
  it('clamps numeric parameters and forces even width', () => {
    const norm = normalizeGifOptions({
      startSec: -5,
      durationSec: 99,
      fps: 100,
      width: 481,
      speed: 5,
      segmentsCount: 20,
    });
    expect(norm.startSec).toBe(0);
    expect(norm.durationSec).toBe(15);
    expect(norm.fps).toBe(24);
    expect(norm.width).toBe(480);
    expect(norm.speed).toBe(2.5);
    expect(norm.segmentsCount).toBe(6);
  });

  it('sanitizes captions to prevent ffmpeg filtergraph injection', () => {
    const clean = sanitizeGifCaption("Hello: 'world'[0];split,palettegen%\nnewline");
    expect(clean).not.toMatch(/['":[\];,%]/);
    expect(clean).toBe('Hello world0splitpalettegen newline');
  });

  it('builds multi-segment highlight concat filter_complex when segmentsCount > 1', () => {
    const {args} = buildFfmpegGifArgs(
      '/tmp/in.mp4',
      '/tmp/out.gif',
      {segmentsCount: 3, durationSec: 6, fps: 12, width: 320, boomerang: true},
      30,
    );
    const fcIndex = args.indexOf('-filter_complex');
    expect(fcIndex).toBeGreaterThan(-1);
    const fc = args[fcIndex + 1];
    expect(fc).toContain('[0:v]trim=start=');
    expect(fc).toContain('concat=n=3:v=1:a=0');
    expect(fc).toContain('reverse[brev]');
    expect(fc).toContain('palettegen=stats_mode=diff');
  });

  it('resolves video URL from preview_url or raw_json fallback', () => {
    expect(
      resolveVideoUrlFromRow({
        preview_url: 'https://cdn.example.com/p.mp4',
      }),
    ).toBe('https://cdn.example.com/p.mp4');

    expect(
      resolveVideoUrlFromRow({
        raw_json: JSON.stringify({video_url: 'https://cdn.example.com/v.mp4'}),
      }),
    ).toBe('https://cdn.example.com/v.mp4');
  });
});

describe('gifGenerator real ffmpeg execution', () => {
  it('probes and renders a real animated GIF from synthetic MP4 (single & boomerang highlight)', async () => {
    const tmpVid = path.join(os.tmpdir(), `testsrc_${crypto.randomBytes(6).toString('hex')}.mp4`);
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc=duration=3:size=160x120:rate=10',
          '-pix_fmt',
          'yuv420p',
          '-y',
          tmpVid,
        ],
        {timeout: 20_000},
      );

      const probe = await probeVideoMetadata(tmpVid);
      expect(probe.durationSec).toBeGreaterThan(2);
      expect(probe.width).toBe(160);
      expect(probe.height).toBe(120);

      const single = await renderGifFromVideoFile(tmpVid, {
        startSec: 0,
        durationSec: 1.5,
        fps: 10,
        width: 160,
        captionText: 'Test 4K',
      });
      expect(single.buffer.subarray(0, 6).toString('ascii')).toMatch(/^GIF8[79]a$/);
      expect(single.width).toBe(160);
      expect(single.sizeBytes).toBeGreaterThan(1000);

      const multi = await renderGifFromVideoFile(tmpVid, {
        durationSec: 2,
        segmentsCount: 2,
        fps: 10,
        width: 160,
        boomerang: true,
        speed: 1.5,
      });
      expect(multi.buffer.subarray(0, 6).toString('ascii')).toMatch(/^GIF8[79]a$/);
      expect(multi.sizeBytes).toBeGreaterThan(1000);
    } finally {
      if (fs.existsSync(tmpVid)) fs.unlinkSync(tmpVid);
    }
  });
});
