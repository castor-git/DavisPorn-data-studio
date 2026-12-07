export type CollisionType = 'external_id' | 'url' | 'checksum' | 'in_feed_duplicate';

export interface FeedValidationCollisionDto {
  index: number;
  collision_types: CollisionType[];
  incoming: {
    external_id: string | null;
    title: string | null;
    url: string | null;
  };
  existing: {
    external_id: string;
    title: string | null;
    url: string | null;
    api_status: string | null;
  } | null;
}

export interface FeedValidationResultDto {
  source: string;
  scanned_count: number;
  filtered_out_count: number;
  valid_candidate_count: number;
  new_records_count: number;
  db_collisions_count: number;
  in_feed_duplicates_count: number;
  collisions_truncated: boolean;
  collisions: FeedValidationCollisionDto[];
}

export interface ValidationCandidate {
  index: number;
  external_id: string | null;
  title: string | null;
  url: string | null;
  content_checksum: string | null;
}

export interface ExistingVideoMatchRow {
  external_id: string;
  title: string | null;
  url: string | null;
  api_status: string | null;
  content_checksum: string | null;
}

function normalizeStringOrNull(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s ? s : null;
}

export function normalizeUrlKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\/+$/, '');
}

export function evaluateFeedCollisions(
  candidates: ValidationCandidate[],
  existingRows: ExistingVideoMatchRow[],
  maxCollisionsReturned = 100,
): Omit<FeedValidationResultDto, 'source' | 'scanned_count' | 'filtered_out_count'> {
  const byExternalId = new Map<string, ExistingVideoMatchRow>();
  const byUrl = new Map<string, ExistingVideoMatchRow>();
  const byChecksum = new Map<string, ExistingVideoMatchRow>();

  for (const row of existingRows) {
    const extId = normalizeStringOrNull(row.external_id);
    if (extId && !byExternalId.has(extId)) {
      byExternalId.set(extId, row);
    }
    const urlKey = normalizeUrlKey(row.url);
    if (urlKey && !byUrl.has(urlKey)) {
      byUrl.set(urlKey, row);
    }
    const checksum = normalizeStringOrNull(row.content_checksum);
    if (checksum && !byChecksum.has(checksum)) {
      byChecksum.set(checksum, row);
    }
  }

  const seenExternalIds = new Set<string>();
  const seenUrls = new Set<string>();
  const seenChecksums = new Set<string>();

  const collisions: FeedValidationCollisionDto[] = [];
  let totalCollisions = 0;
  let dbCollisionsCount = 0;
  let inFeedDuplicatesCount = 0;
  let newRecordsCount = 0;

  for (const candidate of candidates) {
    const extId = normalizeStringOrNull(candidate.external_id);
    const title = normalizeStringOrNull(candidate.title);
    const url = normalizeStringOrNull(candidate.url);
    const urlKey = normalizeUrlKey(url);
    const checksum = normalizeStringOrNull(candidate.content_checksum);

    const types: CollisionType[] = [];
    let matchedExisting: ExistingVideoMatchRow | null = null;

    if (extId && byExternalId.has(extId)) {
      types.push('external_id');
      matchedExisting = byExternalId.get(extId)!;
    }
    if (urlKey && byUrl.has(urlKey)) {
      types.push('url');
      if (!matchedExisting) matchedExisting = byUrl.get(urlKey)!;
    }
    if (checksum && byChecksum.has(checksum)) {
      types.push('checksum');
      if (!matchedExisting) matchedExisting = byChecksum.get(checksum)!;
    }

    const isInFeedDup = Boolean(
      (extId && seenExternalIds.has(extId)) ||
        (urlKey && seenUrls.has(urlKey)) ||
        (checksum && seenChecksums.has(checksum)),
    );

    if (isInFeedDup) {
      types.push('in_feed_duplicate');
      inFeedDuplicatesCount += 1;
    }

    if (extId) seenExternalIds.add(extId);
    if (urlKey) seenUrls.add(urlKey);
    if (checksum) seenChecksums.add(checksum);

    if (matchedExisting) {
      dbCollisionsCount += 1;
    }

    if (types.length === 0) {
      newRecordsCount += 1;
      continue;
    }

    totalCollisions += 1;
    if (collisions.length < maxCollisionsReturned) {
      collisions.push({
        index: candidate.index,
        collision_types: types,
        incoming: {
          external_id: extId,
          title,
          url,
        },
        existing: matchedExisting
          ? {
              external_id: matchedExisting.external_id,
              title: matchedExisting.title,
              url: matchedExisting.url,
              api_status: matchedExisting.api_status,
            }
          : null,
      });
    }
  }

  return {
    valid_candidate_count: candidates.length,
    new_records_count: newRecordsCount,
    db_collisions_count: dbCollisionsCount,
    in_feed_duplicates_count: inFeedDuplicatesCount,
    collisions_truncated: totalCollisions > maxCollisionsReturned,
    collisions,
  };
}
