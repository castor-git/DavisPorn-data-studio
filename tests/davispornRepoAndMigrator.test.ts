import crypto from 'crypto';
import {describe, expect, it} from 'vitest';
import {buildLegacyMigrationPlan} from '../server/legacyMigrator.ts';
import {
  ALLOWED_OVERRIDE_FIELDS,
  assertAllowedOverrideField,
  isFieldLockActive,
  resolveEffectiveVideoFields,
  resolveLiveRoomEffectiveState,
  resolveRouteOutcome,
} from '../src/db/davispornRepo.ts';

describe('davisporn Overrides, Field Locks, Routes & Synthetic Migrator', () => {
  it('enforces the 9-field override allowlist and rejects unauthorized fields', () => {
    expect(ALLOWED_OVERRIDE_FIELDS).toHaveLength(9);
    for (const f of ALLOWED_OVERRIDE_FIELDS) {
      expect(assertAllowedOverrideField(f)).toBe(f);
    }
    expect(() => assertAllowedOverrideField('external_id')).toThrow();
    expect(() => assertAllowedOverrideField('raw_payload')).toThrow();
  });

  it('prevents automated ingestion from overwriting locked or manually overridden fields', () => {
    const now = new Date('2026-05-01T12:00:00Z');
    const resolved = resolveEffectiveVideoFields({
      currentValues: {
        title: 'Editorial Locked Title',
        description: 'Manual Description',
        duration_seconds: 120,
      },
      automatedIncoming: {
        title: 'Feed Overwrite Title',
        description: 'Feed Description',
        duration_seconds: 240,
      },
      overrides: [
        {
          fieldName: 'title',
          value: 'Editorial Locked Title',
          reason: 'seo_fix',
          changedBy: 'editor@example.com',
        },
        {
          fieldName: 'description',
          value: 'Manual Description',
          reason: 'copy_edit',
          changedBy: 'editor@example.com',
        },
      ],
      locks: [
        {
          fieldName: 'title',
          lockedBy: 'admin@example.com',
          reason: 'protected',
          expiresAt: new Date('2026-05-10T00:00:00Z'),
        },
        {
          fieldName: 'duration_seconds',
          lockedBy: 'admin@example.com',
          reason: 'expired_lock',
          expiresAt: new Date('2026-04-01T00:00:00Z'),
        },
      ],
      now,
    });

    expect(resolved.merged.title).toBe('Editorial Locked Title');
    expect(resolved.merged.description).toBe('Manual Description');
    expect(resolved.merged.duration_seconds).toBe(240);
    expect(resolved.blockedByLock).toEqual(['title']);
    expect(resolved.overriddenFields).toEqual(['description', 'title']);
    expect(isFieldLockActive({expiresAt: new Date('2026-04-01T00:00:00Z')}, now)).toBe(false);
    expect(isFieldLockActive({expiresAt: null}, now)).toBe(true);
  });

  it('resolves active 200, redirect 301 to canonical path, gone 410, and 404 routes cleanly', () => {
    expect(
      resolveRouteOutcome(
        {
          videoId: 10,
          sourceVideoId: 100,
          sourceSlug: 'txxx',
          slug: 'summer-clip-abc123',
          routeStatus: 'active',
          isCanonical: true,
        },
        null,
      ),
    ).toMatchObject({httpStatus: 200, canonicalPath: '/v/txxx/summer-clip-abc123'});

    expect(
      resolveRouteOutcome(
        {
          videoId: 10,
          sourceVideoId: 100,
          sourceSlug: 'txxx',
          slug: 'old-slug',
          routeStatus: 'redirect',
          isCanonical: false,
        },
        {sourceSlug: 'txxx', slug: 'new-canonical-slug'},
      ),
    ).toEqual({httpStatus: 301, videoId: 10, location: '/v/txxx/new-canonical-slug'});

    expect(
      resolveRouteOutcome(
        {
          videoId: 10,
          sourceVideoId: 100,
          sourceSlug: 'txxx',
          slug: 'deleted-clip',
          routeStatus: 'gone',
          isCanonical: false,
        },
        null,
      ),
    ).toEqual({httpStatus: 410, videoId: 10});

    expect(resolveRouteOutcome(null, null)).toEqual({httpStatus: 404});
  });

  it('marks expired live_room_state rows as unknown on read without mutating stored offline flags', () => {
    const now = new Date('2026-06-01T12:00:00Z');
    const expired = resolveLiveRoomEffectiveState(
      {id: 1, liveStatus: 'online', expiresAt: new Date('2026-06-01T11:30:00Z')},
      now,
    );
    expect(expired.is_expired).toBe(true);
    expect(expired.effective_live_status).toBe('unknown');

    const fresh = resolveLiveRoomEffectiveState(
      {id: 2, liveStatus: 'online', expiresAt: new Date('2026-06-01T12:15:00Z')},
      now,
    );
    expect(fresh.is_expired).toBe(false);
    expect(fresh.effective_live_status).toBe('online');
  });

  it('builds deterministic synthetic migration plan preserving legacy IDs, overrides, and status semantics', () => {
    const snapSha = crypto.createHash('sha256').update('synthetic-snapshot-v1').digest('hex');
    const plan = buildLegacyMigrationPlan(
      [
        {
          rowid: 1,
          external_id: 'txxx:98765',
          title: 'Synthetic Beach Scene',
          url: 'https://txxx.com/videos/98765/synthetic-beach/',
          length_sec: 420,
          views: 15000,
          thumb_url: 'https://img.txxx.com/98765.jpg',
          api_status: 'active',
          custom_data_json: JSON.stringify({manual_title: 'Edited Beach Title'}),
        },
        {
          rowid: 2,
          external_id: 'eporner:del44',
          title: 'Removed Video',
          api_status: 'removed',
        },
      ],
      snapSha,
    );

    expect(plan).toHaveLength(2);
    expect(plan[0].providerCode).toBe('txxx');
    expect(plan[0].availabilityStatus).toBe('active');
    expect(plan[0].publicationStatus).toBe('published');
    expect(plan[0].overrides).toEqual([{fieldName: 'title', value: 'Edited Beach Title'}]);
    expect(plan[0].publicId).toMatch(/^leg_[0-9a-f]{16}$/);

    expect(plan[1].availabilityStatus).toBe('deleted');
    expect(plan[1].publicationStatus).toBe('deleted');
  });
});
