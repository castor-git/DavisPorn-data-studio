import {getDavispornDb, isDavispornPgConfigured} from '../src/db/index.ts';
import {getFullPerformerDetail} from '../src/db/performerRepo.ts';
import {listAllUserVideosForModels} from '../src/db/studioRepo.ts';
import type {
  FullPerformerDetailDto,
  ModelBioAttribute,
  ModelProfileDto,
  ModelSummaryDto,
} from '../src/types.ts';
import {
  type BongacamsDictBundle,
  getBongacamsDictBundle,
  translateDictValue,
} from './bongacamsDictCache.ts';

export function slugifyModelName(name: string): string {
  const normalized = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'model';
}

function parseJsonSafe(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim().startsWith('{')) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function splitTokens(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.flatMap((v) => splitTokens(v));
  }
  const str = String(raw).trim();
  if (!str || str === '[]' || str === 'null') return [];
  if (str.startsWith('[') && str.endsWith(']')) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) return splitTokens(arr);
    } catch {
      // fall through
    }
  }
  return str
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s !== '—' && s.toLowerCase() !== 'unknown');
}

function normalizeUrlField(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (!s) return null;
  if (s.startsWith('//')) return `https:${s}`;
  if (/^https?:\/\//i.test(s)) return s;
  return null;
}

function isLiveCamRow(row: Record<string, unknown>, raw: Record<string, unknown>): boolean {
  const extId = String(row.external_id || '');
  const site = String(row.source_site || raw.source_site || '').toLowerCase();
  if (
    site === 'chaturbate.com' ||
    extId.startsWith('chaturbate:') ||
    site === 'stripchat.com' ||
    extId.startsWith('stripchat:') ||
    site === 'cam4.com' ||
    extId.startsWith('cam4:') ||
    site === 'livejasmin.com' ||
    extId.startsWith('livejasmin:') ||
    site === 'myfreecams.com' ||
    extId.startsWith('myfreecams:')
  ) {
    return true;
  }
  if (site === 'bongacams.com' || extId.startsWith('bongacams:')) {
    // Exclude BongaCams Video Export items (numeric video IDs without room username/chat metadata)
    const hasCamSignals =
      Boolean(raw.username || row.username) ||
      Boolean(raw.chat_status || row.chat_status) ||
      raw.online_time !== undefined ||
      raw.members_count !== undefined ||
      Boolean(row.embed && String(row.embed).toLowerCase().includes('chat'));
    return hasCamSignals;
  }
  return false;
}

function extractRowSiteLabel(row: Record<string, unknown>, raw: Record<string, unknown>): string {
  const explicit = String(row.source_site || raw.source_site || '').trim();
  if (explicit) return explicit;
  const extId = String(row.external_id || '');
  if (extId.includes(':')) {
    const prefix = extId.split(':')[0];
    if (prefix) return prefix;
  }
  const url = String(row.url || '');
  try {
    if (url.startsWith('http')) {
      return new URL(url).hostname.replace(/^www\./, '');
    }
  } catch {
    // ignore
  }
  return 'eporner.com';
}

interface ModelAccumulator {
  key: string;
  usernames: Set<string>;
  displayNames: Set<string>;
  sourceSites: Set<string>;
  tags: Set<string>;
  categories: Set<string>;
  languages: Set<string>;
  galleryThumbs: Set<string>;
  embedUrls: Set<string>;
  socialNetworks: Record<string, string>;
  hasLiveActiveRoom: boolean;
  hasCamRoom: boolean;
  isHd: boolean;
  isVibratoy: boolean;
  gender: string | null;
  age: number | null;
  country: string | null;
  region: string | null;
  turnsOn: string | null;
  turnsOff: string | null;
  avatarUrl: string | null;
  liveThumbUrl: string | null;
  chatUrl: string | null;
  profileUrl: string | null;
  hlsUrl: string | null;
  membersCount: number;
  viewsTotal: number;
  liveRoomsCount: number;
  videosCount: number;
  updatedAt: string | null;
  bioMap: Map<string, ModelBioAttribute>;
  items: Array<Record<string, unknown>>;
}

function setBio(
  acc: ModelAccumulator,
  key: string,
  label: string,
  rawValue: unknown,
  bundle?: BongacamsDictBundle,
  dictKey?: string,
) {
  if (acc.bioMap.has(key)) return;
  const valStr = dictKey ? translateDictValue(bundle, dictKey, rawValue) : rawValue ? String(rawValue).trim() : null;
  if (!valStr) return;
  acc.bioMap.set(key, {key, label, value: valStr});
}

function extractModelKeysFromRow(
  row: Record<string, unknown>,
  raw: Record<string, unknown>,
): Array<{key: string; displayName: string; username?: string}> {
  const results = new Map<string, {key: string; displayName: string; username?: string}>();
  const isCam = isLiveCamRow(row, raw);

  if (isCam) {
    const uname = String(row.username || raw.username || '').trim();
    const dname = String(row.display_name || raw.display_name || uname).trim();
    const primary = uname || dname;
    if (primary) {
      const k = primary.toLowerCase();
      results.set(k, {key: k, displayName: dname || primary, username: uname || undefined});
    }
  }

  const isStarProfile = String(raw.record_type || '').toLowerCase() === 'star_profile';
  if (isStarProfile) {
    const starName = String(
      row.display_name || raw.star_name || raw.name || row.title || raw.title || '',
    ).trim();
    if (starName) {
      const k = starName.toLowerCase();
      if (!results.has(k)) {
        results.set(k, {key: k, displayName: starName});
      }
    }
  }

  const performerTokens = [
    ...splitTokens(row.pornstars),
    ...splitTokens(raw.models),
    ...splitTokens(raw.models_list),
  ];

  for (const tok of performerTokens) {
    const k = tok.toLowerCase();
    if (!results.has(k)) {
      results.set(k, {key: k, displayName: tok});
    }
  }

  return Array.from(results.values());
}

export function aggregateModelSubpages(
  rows: Array<Record<string, unknown>>,
  opts: {
    dictBundle?: BongacamsDictBundle;
    q?: string;
    status?: string;
    site?: string;
  } = {},
): ModelProfileDto[] {
  const bundle = opts.dictBundle;
  const byKey = new Map<string, ModelAccumulator>();

  for (const row of rows) {
    const raw = parseJsonSafe(row.raw_json);
    const modelRefs = extractModelKeysFromRow(row, raw);
    if (modelRefs.length === 0) continue;

    const isCam = isLiveCamRow(row, raw);
    const apiStatus = String(row.api_status || 'active').toLowerCase();
    const isActiveRoom = isCam && apiStatus === 'active';
    const siteLabel = extractRowSiteLabel(row, raw);
    const updatedStr = row.updated_at ? String(row.updated_at) : null;

    for (const ref of modelRefs) {
      let acc = byKey.get(ref.key);
      if (!acc) {
        acc = {
          key: ref.key,
          usernames: new Set<string>(),
          displayNames: new Set<string>(),
          sourceSites: new Set<string>(),
          tags: new Set<string>(),
          categories: new Set<string>(),
          languages: new Set<string>(),
          galleryThumbs: new Set<string>(),
          embedUrls: new Set<string>(),
          socialNetworks: {},
          hasLiveActiveRoom: false,
          hasCamRoom: false,
          isHd: false,
          isVibratoy: false,
          gender: null,
          age: null,
          country: null,
          region: null,
          turnsOn: null,
          turnsOff: null,
          avatarUrl: null,
          liveThumbUrl: null,
          chatUrl: null,
          profileUrl: null,
          hlsUrl: null,
          membersCount: 0,
          viewsTotal: 0,
          liveRoomsCount: 0,
          videosCount: 0,
          updatedAt: updatedStr,
          bioMap: new Map<string, ModelBioAttribute>(),
          items: [],
        };
        byKey.set(ref.key, acc);
      }

      if (ref.username) acc.usernames.add(ref.username);
      if (ref.displayName) acc.displayNames.add(ref.displayName);
      acc.sourceSites.add(siteLabel);

      if (updatedStr && (!acc.updatedAt || updatedStr > acc.updatedAt)) {
        acc.updatedAt = updatedStr;
      }

      const isStarProfile = String(raw.record_type || '').toLowerCase() === 'star_profile';
      if (isCam) {
        acc.hasCamRoom = true;
        acc.liveRoomsCount += 1;
        if (isActiveRoom) acc.hasLiveActiveRoom = true;
      } else if (isStarProfile) {
        for (const aliasTok of splitTokens(row.aliases)) {
          acc.displayNames.add(aliasTok);
        }
        const reportedTotal = Number(row.reported_video_count ?? raw.videos_count_all ?? raw.total_videos ?? 0);
        if (Number.isFinite(reportedTotal) && reportedTotal > 0) {
          setBio(acc, 'pornhub_videos_count', 'Filmów w katalogu źródłowym', String(Math.round(reportedTotal)));
        }
      } else {
        acc.videosCount += 1;
      }

      if (Number(row.is_hd ?? raw.is_hd ?? raw.hd_cam ?? 0) === 1) {
        acc.isHd = true;
      }
      if (Number(row.vibratoy ?? raw.vibratoy ?? raw.is_vibratoy ?? 0) === 1) {
        acc.isVibratoy = true;
      }

      const views = Number(row.views ?? raw.views ?? 0);
      if (Number.isFinite(views) && views > 0 && !isCam && !isStarProfile) {
        acc.viewsTotal += views;
      }
      const members = Number(row.members_count ?? raw.members_count ?? raw.num_users ?? 0);
      if (Number.isFinite(members) && members > acc.membersCount && isActiveRoom) {
        acc.membersCount = members;
      } else if (Number.isFinite(members) && members > 0 && acc.membersCount === 0) {
        acc.membersCount = members;
      }

      const primaryThumb = normalizeUrlField(row.thumb_url ?? raw.thumb_url);
      const profileImg = normalizeUrlField(row.profile_image ?? raw.profile_image ?? raw.star_thumb);
      const liveThumb = normalizeUrlField(
        raw.thumbnail_image_big_live ?? raw.thumbnail_image_big ?? primaryThumb,
      );
      if (isStarProfile && (profileImg || primaryThumb)) {
        acc.avatarUrl = profileImg || primaryThumb;
      } else if (!acc.avatarUrl) {
        acc.avatarUrl = profileImg || primaryThumb || liveThumb;
      }
      if (!acc.liveThumbUrl || isActiveRoom) {
        if (liveThumb) acc.liveThumbUrl = liveThumb;
      }

      for (const candidate of [
        primaryThumb,
        profileImg,
        normalizeUrlField(row.sample_frame ?? raw.video_thumb_sample),
        normalizeUrlField(raw.thumbnail_image_big_live),
        normalizeUrlField(raw.thumbnail_image_big),
        normalizeUrlField(raw.thumbnail_image_medium),
        ...splitTokens(raw.thumbs_list).map((u) => normalizeUrlField(u)),
      ]) {
        if (candidate && acc.galleryThumbs.size < 16) {
          acc.galleryThumbs.add(candidate);
        }
      }

      const rowUrl = normalizeUrlField(row.url);
      const chatUrl = normalizeUrlField(
        raw.chat_url_on_home_page ?? raw.chat_url ?? raw.chat_room_url ?? rowUrl,
      );
      const profilePageUrl = normalizeUrlField(
        row.profile_url ?? raw.profile_page_url ?? raw.star_url ?? (isStarProfile ? rowUrl : null),
      );
      if (chatUrl && (!acc.chatUrl || isActiveRoom)) acc.chatUrl = chatUrl;
      if (profilePageUrl && (!acc.profileUrl || isStarProfile)) acc.profileUrl = profilePageUrl;

      const embedUrl = normalizeUrlField(raw.embed_chat_url ?? raw.embed_url ?? raw.iframe_embed);
      if (embedUrl) acc.embedUrls.add(embedUrl);

      const hls = normalizeUrlField(raw.stream_feed_url ?? raw.m3u8 ?? row.preview_url);
      if (hls && hls.includes('.m3u8') && (!acc.hlsUrl || isActiveRoom)) {
        acc.hlsUrl = hls;
      }

      for (const t of [...splitTokens(row.keywords), ...splitTokens(raw.tags_list)]) {
        const translated = translateDictValue(bundle, 'tags', t) || t;
        acc.tags.add(translated);
      }
      for (const c of [...splitTokens(row.categories), ...splitTokens(raw.categories_list)]) {
        const translated = translateDictValue(bundle, 'gender', c) || c;
        acc.categories.add(translated);
      }

      const rawGender = row.gender ?? raw.gender;
      if (!acc.gender && rawGender) {
        acc.gender = translateDictValue(bundle, 'gender', rawGender) || String(rawGender);
      }
      const rawAge = Number(row.display_age ?? raw.display_age ?? raw.age ?? 0);
      if (!acc.age && Number.isFinite(rawAge) && rawAge >= 18 && rawAge < 120) {
        acc.age = Math.floor(rawAge);
      }
      const rawCountry = String(row.homecountry ?? raw.homecountry ?? raw.country ?? '').trim();
      if (!acc.country && rawCountry) acc.country = rawCountry;

      const rawRegion = row.region ?? raw.region;
      if (!acc.region && rawRegion) {
        acc.region = translateDictValue(bundle, 'region', rawRegion) || String(rawRegion);
      }

      const lang1 =
        translateDictValue(bundle, 'language', row.primary_language_key ?? raw.primary_language_key) ||
        (raw.primary_language ? String(raw.primary_language).trim() : null);
      const lang2 =
        translateDictValue(bundle, 'language', row.secondary_language_key ?? raw.secondary_language_key) ||
        (raw.secondary_language ? String(raw.secondary_language).trim() : null);
      if (lang1) acc.languages.add(lang1);
      if (lang2) acc.languages.add(lang2);
      for (const spLang of splitTokens(raw.spoken_languages)) {
        acc.languages.add(spLang);
      }

      if (!acc.turnsOn && raw.turns_on) acc.turnsOn = String(raw.turns_on).trim();
      if (!acc.turnsOff && raw.turns_off) acc.turnsOff = String(raw.turns_off).trim();

      if (Array.isArray(raw.social_networks_list)) {
        for (const s of raw.social_networks_list) {
          const val = String(s || '').trim();
          if (val) acc.socialNetworks[val] = val;
        }
      }

      setBio(acc, 'gender', 'Płeć / Kategoria', rawGender, bundle, 'gender');
      setBio(acc, 'age', 'Wiek', acc.age ? `${acc.age} lat` : null);
      setBio(acc, 'country', 'Kraj', acc.country);
      setBio(acc, 'hometown', 'Miasto', raw.hometown);
      setBio(acc, 'region', 'Region', rawRegion, bundle, 'region');
      setBio(acc, 'ethnicity', 'Pochodzenie', raw.ethnicity, bundle, 'ethnicity');
      setBio(acc, 'hair_color', 'Kolor włosów', raw.hair_color, bundle, 'hair_color');
      setBio(acc, 'eye_color', 'Kolor oczu', raw.eye_color, bundle, 'eye_color');
      setBio(acc, 'height', 'Wzrost', raw.height, bundle, 'height');
      setBio(acc, 'weight', 'Waga', raw.weight, bundle, 'weight');
      setBio(acc, 'bust_size', 'Biust', raw.bust_size, bundle, 'bust_size');
      setBio(acc, 'butt_size', 'Pośladki', raw.butt_size, bundle, 'butt_size');
      setBio(acc, 'bust_penis_size', 'Wymiary / Rozmiar', raw.bust_penis_size);
      setBio(acc, 'pubic_hair', 'Depilacja', raw.pubic_hair, bundle, 'pubic_hair');
      setBio(acc, 'sexual_preference', 'Preferencje', raw.sexual_preference, bundle, 'sexual_preference');
      setBio(acc, 'relationship_status', 'Stan cywilny', raw.relationship_status);

      acc.items.push(row);
    }
  }

  // Deterministic unique slugs across all models
  const sortedKeys = Array.from(byKey.keys()).sort((a, b) => a.localeCompare(b));
  const usedSlugs = new Map<string, number>();

  const profiles: ModelProfileDto[] = [];
  for (const key of sortedKeys) {
    const acc = byKey.get(key)!;
    const primaryUsername = Array.from(acc.usernames)[0] || Array.from(acc.displayNames)[0] || acc.key;
    const displayName = Array.from(acc.displayNames)[0] || primaryUsername;
    const baseSlug = slugifyModelName(primaryUsername);
    const seenCount = usedSlugs.get(baseSlug) || 0;
    usedSlugs.set(baseSlug, seenCount + 1);
    const slug = seenCount === 0 ? baseSlug : `${baseSlug}-${seenCount + 1}`;

    const aliases = Array.from(new Set([...acc.displayNames, ...acc.usernames])).filter(
      (a) => a.toLowerCase() !== displayName.toLowerCase(),
    );

    const status: 'active' | 'offline' | 'catalog' = acc.hasLiveActiveRoom
      ? 'active'
      : acc.hasCamRoom
        ? 'offline'
        : 'catalog';

    const sortedItems = [...acc.items].sort((a, b) => {
      const aLive = a.api_status === 'active' ? 0 : a.api_status === 'offline' ? 1 : 2;
      const bLive = b.api_status === 'active' ? 0 : b.api_status === 'offline' ? 1 : 2;
      if (aLive !== bLive) return aLive - bLive;
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });

    profiles.push({
      slug,
      subpage_url: `?model=${encodeURIComponent(slug)}`,
      username: primaryUsername,
      display_name: displayName,
      aliases,
      status,
      is_live: acc.hasLiveActiveRoom,
      is_hd: acc.isHd,
      is_vibratoy: acc.isVibratoy,
      gender: acc.gender,
      age: acc.age,
      country: acc.country,
      region: acc.region,
      source_sites: Array.from(acc.sourceSites),
      records_count: sortedItems.length,
      live_rooms_count: acc.liveRoomsCount,
      videos_count: acc.videosCount,
      members_count: acc.membersCount,
      views_total: acc.viewsTotal,
      avatar_url: acc.avatarUrl,
      live_thumb_url: acc.liveThumbUrl,
      chat_url: acc.chatUrl,
      profile_url: acc.profileUrl,
      tags: Array.from(acc.tags).slice(0, 30),
      categories: Array.from(acc.categories).slice(0, 20),
      updated_at: acc.updatedAt,
      bio: Array.from(acc.bioMap.values()),
      turns_on: acc.turnsOn,
      turns_off: acc.turnsOff,
      languages: Array.from(acc.languages),
      gallery_thumbs: Array.from(acc.galleryThumbs),
      embed_urls: Array.from(acc.embedUrls),
      hls_playlist_url: acc.hlsUrl,
      social_networks: acc.socialNetworks,
      items: sortedItems,
    });
  }

  let filtered = profiles;
  if (opts.status && ['active', 'offline', 'catalog'].includes(opts.status)) {
    filtered = filtered.filter((m) => m.status === opts.status);
  }
  if (opts.site && opts.site.trim()) {
    const siteTarget = opts.site.trim().toLowerCase();
    filtered = filtered.filter((m) => m.source_sites.some((s) => s.toLowerCase().includes(siteTarget)));
  }
  if (opts.q && opts.q.trim()) {
    const qLow = opts.q.trim().toLowerCase();
    filtered = filtered.filter(
      (m) =>
        m.display_name.toLowerCase().includes(qLow) ||
        m.username.toLowerCase().includes(qLow) ||
        m.slug.includes(qLow) ||
        m.tags.some((t) => t.toLowerCase().includes(qLow)) ||
        m.country?.toLowerCase().includes(qLow),
    );
  }

  filtered.sort((a, b) => {
    const rankStatus = (s: string) => (s === 'active' ? 0 : s === 'offline' ? 1 : 2);
    if (rankStatus(a.status) !== rankStatus(b.status)) return rankStatus(a.status) - rankStatus(b.status);
    if (b.members_count !== a.members_count) return b.members_count - a.members_count;
    if (b.records_count !== a.records_count) return b.records_count - a.records_count;
    return a.display_name.localeCompare(b.display_name);
  });

  return filtered;
}

export async function listUserModelSubpages(
  userUid: string,
  opts: {
    lang?: string;
    q?: string;
    status?: string;
    site?: string;
    page?: number;
    perPage?: number;
  } = {},
): Promise<{
  models: ModelSummaryDto[];
  total: number;
  page: number;
  per_page: number;
  total_pages: number;
  stats: {total_models: number; live_models: number; offline_models: number; catalog_models: number};
}> {
  const rows = await listAllUserVideosForModels(userUid);
  const lang = opts.lang === 'en' ? 'en' : 'pl';
  const hasBongacams = rows.some((r) => String(r.external_id || '').startsWith('bongacams:') || String(r.source_site || '').includes('bongacams'));
  const dictBundle = hasBongacams ? await getBongacamsDictBundle(lang, ['gender', 'region', 'language', 'tags']) : undefined;

  const allProfiles = aggregateModelSubpages(rows, {dictBundle});
  const stats = {
    total_models: allProfiles.length,
    live_models: allProfiles.filter((m) => m.status === 'active').length,
    offline_models: allProfiles.filter((m) => m.status === 'offline').length,
    catalog_models: allProfiles.filter((m) => m.status === 'catalog').length,
  };

  let filtered = allProfiles;
  if (opts.status && ['active', 'offline', 'catalog'].includes(opts.status)) {
    filtered = filtered.filter((m) => m.status === opts.status);
  }
  if (opts.site && opts.site.trim()) {
    const siteTarget = opts.site.trim().toLowerCase();
    filtered = filtered.filter((m) => m.source_sites.some((s) => s.toLowerCase().includes(siteTarget)));
  }
  if (opts.q && opts.q.trim()) {
    const qLow = opts.q.trim().toLowerCase();
    filtered = filtered.filter(
      (m) =>
        m.display_name.toLowerCase().includes(qLow) ||
        m.username.toLowerCase().includes(qLow) ||
        m.slug.includes(qLow) ||
        m.tags.some((t) => t.toLowerCase().includes(qLow)) ||
        m.country?.toLowerCase().includes(qLow),
    );
  }

  const page = Math.max(1, opts.page || 1);
  const perPage = Math.max(1, Math.min(100, opts.perPage || 24));
  const total = filtered.length;
  const sliced = filtered.slice((page - 1) * perPage, page * perPage).map(
    ({
      bio: _bio,
      turns_on: _to,
      turns_off: _tf,
      languages: _lang,
      gallery_thumbs: _gal,
      embed_urls: _emb,
      hls_playlist_url: _hls,
      social_networks: _soc,
      items: _items,
      ...summary
    }) => summary,
  );

  return {
    models: sliced,
    total,
    page,
    per_page: perPage,
    total_pages: Math.max(1, Math.ceil(total / perPage)),
    stats,
  };
}

export function computeRelatedModels(
  target: ModelProfileDto,
  allProfiles: ModelProfileDto[],
  limit = 6,
): ModelSummaryDto[] {
  const targetTags = new Set(target.tags.map((t) => t.toLowerCase()));
  const targetCats = new Set(target.categories.map((c) => c.toLowerCase()));
  const targetLangs = new Set(target.languages.map((l) => l.toLowerCase()));
  const targetSites = new Set(target.source_sites.map((s) => s.toLowerCase()));
  const targetHair = target.bio.find((b) => b.key === 'hair_color')?.value.toLowerCase() || '';

  const scored = allProfiles
    .filter((p) => p.slug !== target.slug)
    .map((candidate) => {
      let score = 0;
      if (candidate.is_live) score += 2;
      if (target.gender && candidate.gender && candidate.gender.toLowerCase() === target.gender.toLowerCase()) {
        score += 3;
      }
      if (target.country && candidate.country && candidate.country.toLowerCase() === target.country.toLowerCase()) {
        score += 3;
      }
      const candHair = candidate.bio.find((b) => b.key === 'hair_color')?.value.toLowerCase() || '';
      if (targetHair && candHair && candHair === targetHair) score += 2;
      for (const t of candidate.tags) {
        if (targetTags.has(t.toLowerCase())) score += 2;
      }
      for (const c of candidate.categories) {
        if (targetCats.has(c.toLowerCase())) score += 2;
      }
      for (const l of candidate.languages) {
        if (targetLangs.has(l.toLowerCase())) score += 1.5;
      }
      for (const s of candidate.source_sites) {
        if (targetSites.has(s.toLowerCase())) score += 1;
      }
      return {candidate, score};
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.candidate.members_count - a.candidate.members_count)
    .slice(0, limit);

  return scored.map(({candidate}) => {
    const {
      bio: _bio,
      turns_on: _to,
      turns_off: _tf,
      languages: _lang,
      gallery_thumbs: _gal,
      embed_urls: _emb,
      hls_playlist_url: _hls,
      social_networks: _soc,
      items: _items,
      related_models: _rel,
      ...summary
    } = candidate;
    return summary;
  });
}

export function convertDavispornPerformerToModelProfile(
  detail: FullPerformerDetailDto,
): ModelProfileDto {
  const p = detail.performer;
  const prof = detail.profile;
  const avatar = detail.media_assets.find((m) => m.role === 'avatar')?.url || null;
  const thumb = detail.media_assets.find((m) => m.role === 'thumbnail')?.url || null;
  const gallery = detail.media_assets
    .filter((m) => m.role === 'gallery' || m.role === 'sample_frame')
    .map((m) => m.url);
  const categories = detail.terms.filter((t) => t.kind === 'category').map((t) => t.raw_name);
  const tags = detail.terms.filter((t) => t.kind === 'tag').map((t) => t.raw_name);
  const sites = Array.from(
    new Set(detail.source_performers.map((sp) => sp.provider_name || sp.provider_code || '').filter(Boolean)),
  );

  const facts = prof?.facts || {};
  const bioAttrs: ModelBioAttribute[] = [];
  for (const [k, v] of Object.entries(facts)) {
    if (v !== undefined && v !== null && v !== '') {
      bioAttrs.push({
        key: k,
        label: k.replace(/_/g, ' '),
        value: typeof v === 'object' ? JSON.stringify(v) : String(v),
      });
    }
  }

  const primarySp = detail.source_performers[0];
  const isLive = detail.source_performers.some((sp) => sp.availability_status === 'active');

  return {
    slug: p.slug,
    subpage_url: `?model=${encodeURIComponent(p.slug)}`,
    username: primarySp?.username || p.slug,
    display_name: p.display_name,
    aliases: prof?.aliases || [],
    status: isLive ? 'active' : p.status === 'published' ? 'catalog' : 'offline',
    is_live: isLive,
    is_hd: false,
    is_vibratoy: false,
    gender: primarySp?.gender_raw ?? null,
    age: null,
    country: primarySp?.country_code ?? null,
    region: primarySp?.location_text ?? null,
    source_sites: sites,
    avatar_url: avatar,
    live_thumb_url: thumb,
    chat_url: primarySp?.profile_url ?? null,
    profile_url: prof?.canonical_url ?? primarySp?.profile_url ?? null,
    hls_playlist_url: null,
    members_count: 0,
    views_total: detail.stats.total_reported_videos,
    records_count: detail.stats.total_reported_videos || detail.source_performers.length,
    live_rooms_count: 0,
    videos_count: detail.stats.associated_videos_count,
    tags,
    categories,
    languages: primarySp?.languages || [],
    gallery_thumbs: gallery,
    embed_urls: [],
    turns_on: null,
    turns_off: null,
    social_networks: prof?.social_links || {},
    bio: bioAttrs,
    items: detail.video_links.map((vl) => ({
      external_id: vl.video_external_id || String(vl.source_video_id),
      title: vl.video_title || `Wideo ${vl.source_video_id}`,
      source_site: sites[0] || 'DavisPorn',
    })),
    updated_at: p.updated_at,
  };
}

export async function getUserModelSubpageBySlug(
  userUid: string,
  slugOrName: string,
  lang = 'pl',
): Promise<ModelProfileDto | null> {
  // First check if a canonical Davisporn performer profile exists in PostgreSQL
  if (isDavispornPgConfigured()) {
    try {
      const db = getDavispornDb();
      if (db) {
        const detail = await getFullPerformerDetail(db, slugOrName);
        if (detail) {
          return convertDavispornPerformerToModelProfile(detail);
        }
      }
    } catch {
      // fallback to studio rows
    }
  }

  const rows = await listAllUserVideosForModels(userUid);
  const cleanLang = lang === 'en' ? 'en' : 'pl';
  const hasBongacams = rows.some((r) => String(r.external_id || '').startsWith('bongacams:') || String(r.source_site || '').includes('bongacams'));
  const dictBundle = hasBongacams ? await getBongacamsDictBundle(cleanLang) : undefined;
  const profiles = aggregateModelSubpages(rows, {dictBundle});

  const targetSlug = slugifyModelName(slugOrName);
  const exact = profiles.find((p) => p.slug === slugOrName || p.slug === targetSlug);
  const found =
    exact ||
    profiles.find((p) => {
      const lower = slugOrName.trim().toLowerCase();
      return (
        p.username.toLowerCase() === lower ||
        p.display_name.toLowerCase() === lower ||
        p.aliases.some((a) => a.toLowerCase() === lower)
      );
    }) ||
    null;

  if (!found) return null;
  return {
    ...found,
    related_models: computeRelatedModels(found, profiles, 6),
  };
}
