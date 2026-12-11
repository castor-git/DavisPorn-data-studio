import {describe, expect, it} from 'vitest';
import {
  buildBoundedRejectionSnapshot,
  canAcceptEndpointForAutomatedIngest,
  computeLiveRoomEffectiveStatus,
  MAX_REJECTION_SNAPSHOT_BYTES,
  shouldBlockByTombstone,
} from '../server/davispornPipeline.ts';

describe('davisporn Two-Phase Pipeline, Rejections, Tombstones & Live TTL', () => {
  it('truncates oversized rejection snapshots safely below PostgreSQL 65536-byte limit and sets snapshot_truncated=true', () => {
    const small = buildBoundedRejectionSnapshot({id: 'v1', title: 'Ok'});
    expect(small.snapshotTruncated).toBe(false);
    expect(small.rawSnapshot).toEqual({id: 'v1', title: 'Ok'});

    const hugePayload = {
      id: 'v-huge',
      blob: 'X'.repeat(120_000),
    };
    const bounded = buildBoundedRejectionSnapshot(hugePayload, 60000);
    expect(bounded.snapshotTruncated).toBe(true);
    expect(bounded.rawSnapshot._truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(bounded.rawSnapshot), 'utf-8')).toBeLessThanOrEqual(
      MAX_REJECTION_SNAPSHOT_BYTES,
    );
  });

  it('enforces tombstones before first import and blocks older unrevoked dumps from recreating deleted items', () => {
    const confirmedAt = new Date('2026-03-01T12:00:00Z');
    const olderDump = new Date('2026-02-28T12:00:00Z');
    const newerUnrevokedDump = new Date('2026-03-05T12:00:00Z');

    expect(
      shouldBlockByTombstone({tombstone: {confirmedAt, revokedAt: null}, observedAt: olderDump}),
    ).toEqual({
      blocked: true,
      reason: 'tombstone_active_for_older_or_equal_observation',
    });

    expect(
      shouldBlockByTombstone({tombstone: {confirmedAt, revokedAt: null}, observedAt: newerUnrevokedDump}),
    ).toEqual({
      blocked: true,
      reason: 'tombstone_unrevoked',
    });

    expect(
      shouldBlockByTombstone({
        tombstone: {confirmedAt, revokedAt: new Date('2026-03-04T00:00:00Z')},
        observedAt: newerUnrevokedDump,
      }),
    ).toEqual({blocked: false});

    expect(shouldBlockByTombstone({tombstone: null, observedAt: newerUnrevokedDump})).toEqual({blocked: false});
  });

  it('blocks automated ingestion on unverified or disabled endpoints unless explicitly opted in', () => {
    expect(canAcceptEndpointForAutomatedIngest({contractStatus: 'unverified', enabled: false}).allowed).toBe(false);
    expect(canAcceptEndpointForAutomatedIngest({contractStatus: 'unverified', enabled: false}, true).allowed).toBe(
      true,
    );
    expect(canAcceptEndpointForAutomatedIngest({contractStatus: 'deprecated', enabled: true}, true).allowed).toBe(
      false,
    );
    expect(canAcceptEndpointForAutomatedIngest({contractStatus: 'verified', enabled: true}).allowed).toBe(true);
  });

  it('computes live room status as unknown after TTL expiry instead of mutating to offline', () => {
    const now = new Date('2026-06-01T12:00:00Z');
    expect(
      computeLiveRoomEffectiveStatus({liveStatus: 'online', expiresAt: new Date('2026-06-01T12:10:00Z')}, now),
    ).toBe('online');
    expect(
      computeLiveRoomEffectiveStatus({liveStatus: 'online', expiresAt: new Date('2026-06-01T11:59:00Z')}, now),
    ).toBe('unknown');
    expect(
      computeLiveRoomEffectiveStatus({liveStatus: 'private', expiresAt: new Date('2026-06-01T12:00:00Z')}, now),
    ).toBe('unknown');
  });
});
