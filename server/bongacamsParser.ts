import sax from 'sax';

const MAX_BONGACAMS_FEED_BYTES = 48 * 1024 * 1024;
const HREF_RE = /<a\b[^>]*href\s*=\s*["']([^"']+)["']/i;
const IMG_SRC_RE = /<img\b[^>]*src\s*=\s*["']([^"']+)["']/gi;
const TUBECHAT_RE = /\/tubechat\/([^/?&#]+)\/v(\d+)/i;

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normalizeUrl(raw: unknown): string | null {
  let s = cleanStr(raw);
  if (!s) return null;
  if (s.startsWith('https%3A') || s.startsWith('http%3A') || s.startsWith('%2F%2F')) {
    try {
      s = decodeURIComponent(s);
    } catch {
      // keep raw
    }
  }
  if (s.startsWith('//')) {
    return `https:${s}`;
  }
  return s;
}

function decodeHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim();
}

function parseIntOrNull(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.floor(val) : null;
  }
  const s = cleanStr(val);
  if (!s || !/^-?\d+$/.test(s)) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function parseFloatOrNull(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const s = cleanStr(val);
  if (!s || !/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

function parseBoolFlag(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const s = cleanStr(val).toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function formatLengthMin(lengthSec: number | null): string | null {
  if (lengthSec === null || lengthSec < 0) return null;
  const mins = Math.floor(lengthSec / 60);
  const secs = lengthSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function parseBongacamsDurationSec(raw: string): number | null {
  const s = cleanStr(raw).toLowerCase();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const hmsMatch = /(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?/.exec(s);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const h = hmsMatch[1] ? parseInt(hmsMatch[1], 10) : 0;
    const m = hmsMatch[2] ? parseInt(hmsMatch[2], 10) : 0;
    const sec = hmsMatch[3] ? parseInt(hmsMatch[3], 10) : 0;
    return h * 3600 + m * 60 + sec;
  }
  const colonMatch = /^(\d+):(\d{2})$/.exec(s);
  if (colonMatch) {
    return parseInt(colonMatch[1], 10) * 60 + parseInt(colonMatch[2], 10);
  }
  return null;
}

function extractTagsFromRoom(rawTags: unknown): string[] {
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => cleanStr(t)).filter(Boolean);
  }
  if (rawTags && typeof rawTags === 'object') {
    const vals = Object.values(rawTags as Record<string, unknown>)
      .map((v) => cleanStr(v))
      .filter(Boolean);
    return Array.from(new Set(vals));
  }
  const s = cleanStr(rawTags);
  if (!s) return [];
  return s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function extractVideoMetaFromUrl(rawUrl: string | null): {model: string | null; videoId: string | null} {
  if (!rawUrl) return {model: null, videoId: null};
  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    // ignore
  }
  const m = TUBECHAT_RE.exec(decoded);
  if (m) {
    return {model: m[1] || null, videoId: m[2] || null};
  }
  return {model: null, videoId: null};
}

interface BongacamsRootMeta {
  onlineModels: number | null;
  randomChatUrl: string | null;
  popularChatUrl: string | null;
}

function normalizeBongacamsRoom(
  room: Record<string, unknown>,
  prefixMode: 'domain' | 'raw',
  rootMeta?: BongacamsRootMeta,
): Record<string, unknown> | null {
  const username = cleanStr(room.username || room.display_name);
  if (!username) return null;

  const displayName = cleanStr(room.display_name) || username;
  const gender = cleanStr(room.gender);
  const chatTopic = cleanStr(room.chat_topic);
  const turnsOn = cleanStr(room.turns_on);
  const title = chatTopic || `${displayName}${gender ? ` (${gender})` : ''}`;

  const profileImagesObj =
    room.profile_images && typeof room.profile_images === 'object'
      ? (room.profile_images as Record<string, unknown>)
      : {};
  const liveImagesObj =
    room.live_images && typeof room.live_images === 'object'
      ? (room.live_images as Record<string, unknown>)
      : {};

  const profileImage = normalizeUrl(room.profile_image ?? profileImagesObj.profile_image);
  const thumbBig = normalizeUrl(room.thumbnail_image_big ?? profileImagesObj.thumbnail_image_big);
  const thumbMedium = normalizeUrl(room.thumbnail_image_medium ?? profileImagesObj.thumbnail_image_medium);
  const thumbSmall = normalizeUrl(room.thumbnail_image_small ?? profileImagesObj.thumbnail_image_small);
  const thumbBigLive = normalizeUrl(
    room.thumbnail_image_big_live ?? profileImagesObj.thumbnail_image_big_live ?? liveImagesObj.thumbnail_image_big,
  );
  const thumbMediumLive = normalizeUrl(
    room.thumbnail_image_medium_live ??
      profileImagesObj.thumbnail_image_medium_live ??
      liveImagesObj.thumbnail_image_medium,
  );
  const thumbSmallLive = normalizeUrl(
    room.thumbnail_image_small_live ??
      profileImagesObj.thumbnail_image_small_live ??
      liveImagesObj.thumbnail_image_small,
  );

  const primaryThumb = thumbBigLive || thumbBig || thumbMediumLive || thumbMedium || profileImage || thumbSmall;
  const thumbsList = Array.from(
    new Set(
      [thumbBigLive, thumbBig, thumbMediumLive, thumbMedium, profileImage, thumbSmall, thumbSmallLive].filter(
        (u): u is string => Boolean(u),
      ),
    ),
  );

  const chatUrl = normalizeUrl(room.chat_url);
  const chatUrlHome = normalizeUrl(room.chat_url_on_home_page);
  const profilePageUrl = normalizeUrl(room.profile_page_url);
  const directChatUrl = normalizeUrl(room.direct_chat_url);
  const embedChatUrl =
    normalizeUrl(room.embed_chat_url) ||
    directChatUrl ||
    `https://bongacams.com/chat-popup/${encodeURIComponent(username)}`;

  const canonicalUrl =
    chatUrlHome ||
    chatUrl ||
    profilePageUrl ||
    directChatUrl ||
    `https://bongacams.com/${encodeURIComponent(username)}`;

  const embedHtml = `<iframe src="${embedChatUrl}" width="850" height="528" frameborder="0" scrolling="no"></iframe>`;

  const onlineTime = parseIntOrNull(room.online_time);
  const membersCount = parseIntOrNull(room.members_count);
  const isHd = parseBoolFlag(room.hd_cam ?? room.is_hd);
  const isVibratoy = parseBoolFlag(room.vibratoy ?? room.is_vibratoy);
  const tagsList = extractTagsFromRoom(room.tags);
  const categoriesList = gender ? [gender] : [];
  const modelsList = [displayName];
  const socialNetworksList = Array.isArray(room.social_networks)
    ? room.social_networks.map((item) => cleanStr(item)).filter(Boolean)
    : [];

  const lastUpdateDate = cleanStr(room.last_update_date) || null;
  const lastOnlineDate = cleanStr(room.last_online_date) || null;
  const signupDate = cleanStr(room.signup_date) || null;
  const bustSize = cleanStr(room.bust_size) || null;
  const buttSize = cleanStr(room.butt_size) || null;
  const bustPenisSize = cleanStr(room.bust_penis_size || room.bust_size || room.penis_size) || null;

  const effectiveId =
    prefixMode === 'raw'
      ? username
      : username.startsWith('bongacams:')
        ? username
        : `bongacams:${username}`;

  return {
    raw_id: username,
    id: effectiveId,
    source_site: 'bongacams.com',
    url: canonicalUrl,
    link: canonicalUrl,
    embed: embedHtml,
    embed_url: embedChatUrl,
    title,
    description: chatTopic || turnsOn,
    models: modelsList.join(', '),
    models_list: modelsList,
    categories: categoriesList.join(', '),
    categories_list: categoriesList,
    keywords: tagsList.join(', '),
    tags: tagsList.join(', '),
    tags_list: tagsList,
    thumb_url: primaryThumb,
    thumbs: thumbsList.join(', '),
    thumbs_list: thumbsList,
    preview_url: normalizeUrl(room.stream_feed_url) || thumbBigLive,
    length_sec: onlineTime,
    length_min: formatLengthMin(onlineTime),
    views: membersCount,
    is_hd: isHd ? 1 : 0,
    quality: isHd ? 'HD' : 'SD',
    added: lastUpdateDate || lastOnlineDate || signupDate || null,
    studio: 'BongaCams',
    content_source: 'BongaCams',
    // Full BongaCams API v1 & v2 fields
    username,
    gender: gender || null,
    display_name: displayName,
    display_age: parseIntOrNull(room.display_age),
    height: cleanStr(room.height) || null,
    height_value: parseFloatOrNull(room.heightValue),
    height_unit: cleanStr(room.heightUnit) || null,
    weight: cleanStr(room.weight) || null,
    weight_value: parseFloatOrNull(room.weightValue),
    weight_unit: cleanStr(room.weightUnit) || null,
    ethnicity: cleanStr(room.ethnicity) || null,
    nymphomaniac: cleanStr(room.nymphomaniac) || null,
    relationship_status: cleanStr(room.relationship_status) || null,
    sexual_preference: cleanStr(room.sexual_preference) || null,
    hair_color: cleanStr(room.hair_color) || null,
    eye_color: cleanStr(room.eye_color) || null,
    bust_size: bustSize,
    butt_size: buttSize,
    bust_penis_size: bustPenisSize,
    pubic_hair: cleanStr(room.pubic_hair) || null,
    hometown: cleanStr(room.hometown) || null,
    homecountry: cleanStr(room.homecountry) || null,
    region: cleanStr(room.region) || null,
    primary_language: cleanStr(room.primary_language) || null,
    primary_language_key: cleanStr(room.primary_language_key) || null,
    secondary_language: cleanStr(room.secondary_language) || null,
    secondary_language_key: cleanStr(room.secondary_language_key) || null,
    seven_days_live_time: parseFloatOrNull(room.seven_days_live_time),
    thirty_days_live_time: parseFloatOrNull(room.thirty_days_live_time),
    turns_on: turnsOn || null,
    turns_off: cleanStr(room.turns_off) || null,
    signup_date: signupDate,
    last_update_date: lastUpdateDate,
    last_online_date: lastOnlineDate,
    profile_page_url: profilePageUrl,
    profile_images: profileImagesObj,
    live_images: liveImagesObj,
    profile_image: profileImage,
    thumbnail_image_big: thumbBig,
    thumbnail_image_medium: thumbMedium,
    thumbnail_image_small: thumbSmall,
    thumbnail_image_big_live: thumbBigLive,
    thumbnail_image_medium_live: thumbMediumLive,
    thumbnail_image_small_live: thumbSmallLive,
    status: room.status !== undefined ? parseBoolFlag(room.status) : null,
    chat_status: cleanStr(room.chat_status) || null,
    online_time: onlineTime,
    chat_url: chatUrl,
    embed_chat_url: embedChatUrl,
    random_chat_url: normalizeUrl(room.random_chat_url) || rootMeta?.randomChatUrl || null,
    popular_chat_url: normalizeUrl(room.popular_chat_url) || rootMeta?.popularChatUrl || null,
    chat_url_on_home_page: chatUrlHome,
    direct_chat_url: directChatUrl,
    members_count: membersCount,
    vibratoy: isVibratoy ? 1 : 0,
    is_vibratoy: isVibratoy ? 1 : 0,
    hd_cam: isHd ? 1 : 0,
    is_geo: parseBoolFlag(room.is_geo) ? 1 : 0,
    photos_count: parseIntOrNull(room.photos_count),
    videos_count: parseIntOrNull(room.videos_count),
    social_networks: socialNetworksList.join(', ') || null,
    social_networks_list: socialNetworksList,
    online_models: rootMeta?.onlineModels ?? null,
    stream_feed_url: normalizeUrl(room.stream_feed_url),
    chat_topic: chatTopic || null,
  };
}

function buildBongacamsVideoRecord(
  opts: {
    videoId: string;
    thumbs: string[];
    url: string;
    title: string;
    categoriesRaw: string;
    durationRaw: string;
    added: string | null;
    modelName?: string | null;
  },
  prefixMode: 'domain' | 'raw',
): Record<string, unknown> {
  const videoId = cleanStr(opts.videoId);
  const urlMeta = extractVideoMetaFromUrl(opts.url);
  const modelName = cleanStr(opts.modelName) || urlMeta.model;
  const modelsList = modelName ? [modelName] : [];
  const categoriesList = cleanStr(opts.categoriesRaw)
    .split(/[,;]/)
    .map((c) => c.trim())
    .filter(Boolean);
  const lengthSec = parseBongacamsDurationSec(opts.durationRaw);
  const uniqueThumbs = Array.from(new Set(opts.thumbs.map((t) => t.trim()).filter(Boolean)));
  const primaryThumb = uniqueThumbs[0] || null;
  const cleanVideoId = videoId || urlMeta.videoId || opts.url;
  const effectiveId =
    prefixMode === 'raw'
      ? cleanVideoId
      : cleanVideoId.startsWith('bongacams:')
        ? cleanVideoId
        : `bongacams:${cleanVideoId}`;

  return {
    raw_id: cleanVideoId,
    id: effectiveId,
    source_site: 'bongacams.com',
    url: opts.url,
    link: opts.url,
    title: cleanStr(opts.title) || (modelName ? `${modelName} Video #${cleanVideoId}` : `BongaCams #${cleanVideoId}`),
    description: categoriesList.join(', '),
    categories: categoriesList.join(', '),
    categories_list: categoriesList,
    models: modelsList.join(', '),
    models_list: modelsList,
    thumb_url: primaryThumb,
    thumbs: uniqueThumbs.join(', '),
    thumbs_list: uniqueThumbs,
    length_sec: lengthSec,
    length_min: formatLengthMin(lengthSec) || (cleanStr(opts.durationRaw) || null),
    added: cleanStr(opts.added) || null,
    studio: 'BongaCams',
    content_source: 'BongaCams',
  };
}

function parseYamlScalar(raw: string): unknown {
  const s = raw.trim();
  if (!s || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === '[]') return [];
  if (s === '{}') return {};
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
  return s;
}

function splitYamlKeyValue(content: string): [string, string] | null {
  const idx = content.indexOf(':');
  if (idx <= 0) return null;
  const key = content.slice(0, idx).trim().replace(/^['"]|['"]$/g, '');
  const val = content.slice(idx + 1).trim();
  return [key, val];
}

export function parseBongacamsYamlRooms(yamlText: string): Array<Record<string, unknown>> {
  const rooms: Array<Record<string, unknown>> = [];
  const lines = yamlText.split(/\r?\n/);

  let currentRoom: Record<string, unknown> | null = null;
  let activeNestedKey: string | null = null;
  let activeNestedIndent = 0;

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#') || rawLine.trim() === '---') {
      continue;
    }

    const indent = rawLine.length - rawLine.trimStart().length;
    const trimmed = rawLine.trim();

    if (indent === 0 && trimmed.startsWith('-')) {
      if (currentRoom) rooms.push(currentRoom);
      currentRoom = {};
      activeNestedKey = null;
      const rest = trimmed.slice(1).trim();
      if (rest) {
        const kv = splitYamlKeyValue(rest);
        if (kv) {
          currentRoom[kv[0]] = kv[1] === '' ? {} : parseYamlScalar(kv[1]);
          if (kv[1] === '') {
            activeNestedKey = kv[0];
            activeNestedIndent = 2;
          }
        }
      }
      continue;
    }

    if (!currentRoom) continue;

    if (activeNestedKey && indent >= activeNestedIndent) {
      if (trimmed.startsWith('-')) {
        const arr = Array.isArray(currentRoom[activeNestedKey])
          ? (currentRoom[activeNestedKey] as unknown[])
          : [];
        arr.push(parseYamlScalar(trimmed.slice(1).trim()));
        currentRoom[activeNestedKey] = arr;
        continue;
      }
      const kv = splitYamlKeyValue(trimmed);
      if (kv) {
        const target =
          currentRoom[activeNestedKey] &&
          typeof currentRoom[activeNestedKey] === 'object' &&
          !Array.isArray(currentRoom[activeNestedKey])
            ? (currentRoom[activeNestedKey] as Record<string, unknown>)
            : {};
        target[kv[0]] = parseYamlScalar(kv[1]);
        currentRoom[activeNestedKey] = target;
        continue;
      }
    }

    activeNestedKey = null;
    const kv = splitYamlKeyValue(trimmed);
    if (kv) {
      if (kv[1] === '') {
        currentRoom[kv[0]] = {};
        activeNestedKey = kv[0];
        activeNestedIndent = indent + 1;
      } else {
        currentRoom[kv[0]] = parseYamlScalar(kv[1]);
      }
    }
  }

  if (currentRoom) rooms.push(currentRoom);
  return rooms;
}

function parseBongacamsXmlApiRooms(xmlText: string): Array<Record<string, unknown>> {
  const parser = sax.parser(false, {trim: true, lowercase: true});
  const rooms: Array<Record<string, unknown>> = [];

  let currentRoom: Record<string, unknown> | null = null;
  let currentSubMapKey: 'profile_images' | 'tags' | null = null;
  let currentField = '';

  parser.onopentag = (node) => {
    const name = node.name.includes(':') ? node.name.split(':').pop() || node.name : node.name;
    if (name === 'model') {
      currentRoom = {profile_images: {}, tags: {}};
      currentSubMapKey = null;
      currentField = '';
      return;
    }
    if (!currentRoom) return;
    if (name === 'profile_images' || name === 'tags') {
      currentSubMapKey = name;
      currentField = '';
      return;
    }
    currentField = name;
  };

  const appendText = (txt: string) => {
    if (!currentRoom || !currentField) return;
    if (currentSubMapKey) {
      const sub = currentRoom[currentSubMapKey] as Record<string, unknown>;
      const prev = typeof sub[currentField] === 'string' ? (sub[currentField] as string) : '';
      sub[currentField] = prev + txt;
      return;
    }
    const prev = typeof currentRoom[currentField] === 'string' ? (currentRoom[currentField] as string) : '';
    currentRoom[currentField] = prev + txt;
  };

  parser.ontext = appendText;
  parser.oncdata = appendText;

  parser.onclosetag = (tagName) => {
    const name = tagName.includes(':') ? tagName.split(':').pop() || tagName : tagName;
    if (!currentRoom) return;
    if (name === 'model') {
      rooms.push(currentRoom);
      currentRoom = null;
      currentSubMapKey = null;
      currentField = '';
      return;
    }
    if (name === 'profile_images' || name === 'tags') {
      currentSubMapKey = null;
      currentField = '';
      return;
    }
    currentField = '';
  };

  parser.onerror = (err) => {
    throw new Error(`Nieprawidłowy XML z BongaCams API: ${err.message}`);
  };

  parser.write(xmlText).close();
  return rooms;
}

function parseBongacamsVideoXmlOrRss(
  xmlText: string,
  prefixMode: 'domain' | 'raw',
): Array<Record<string, unknown>> {
  const parser = sax.parser(false, {trim: true, lowercase: true});
  const rawItems: Array<{title: string; link: string; description: string; pubDate: string}> = [];

  let insideItem = false;
  let currentTag = '';
  let currentItem: {title: string; link: string; description: string; pubDate: string} | null = null;

  parser.onopentag = (node) => {
    const name = node.name.includes(':') ? node.name.split(':').pop() || node.name : node.name;
    if (name === 'item') {
      insideItem = true;
      currentItem = {title: '', link: '', description: '', pubDate: ''};
      currentTag = '';
      return;
    }
    if (insideItem) currentTag = name;
  };

  const appendText = (txt: string) => {
    if (!insideItem || !currentItem || !currentTag) return;
    if (currentTag === 'title') currentItem.title += txt;
    else if (currentTag === 'link') currentItem.link += txt;
    else if (currentTag === 'description') currentItem.description += txt;
    else if (currentTag === 'pubdate') currentItem.pubDate += txt;
  };

  parser.ontext = appendText;
  parser.oncdata = appendText;

  parser.onclosetag = (tagName) => {
    const name = tagName.includes(':') ? tagName.split(':').pop() || tagName : tagName;
    if (name === 'item' && insideItem && currentItem) {
      rawItems.push(currentItem);
      insideItem = false;
      currentItem = null;
      currentTag = '';
    } else if (insideItem) {
      currentTag = '';
    }
  };

  parser.onerror = (err) => {
    throw new Error(`Nieprawidłowy XML/RSS BongaCams: ${err.message}`);
  };

  parser.write(xmlText).close();

  const grouped = new Map<
    string,
    {
      videoId: string;
      thumbs: string[];
      url: string;
      title: string;
      categoriesRaw: string;
      durationRaw: string;
      added: string | null;
    }
  >();

  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    const desc = decodeHtmlEntities(item.description);
    const hrefMatch = HREF_RE.exec(desc);
    const url = normalizeUrl(item.link || (hrefMatch ? hrefMatch[1] : '')) || '';
    const thumbs: string[] = [];
    let imgMatch: RegExpExecArray | null;
    IMG_SRC_RE.lastIndex = 0;
    while ((imgMatch = IMG_SRC_RE.exec(desc)) !== null) {
      const normalizedImg = normalizeUrl(imgMatch[1]);
      if (normalizedImg) thumbs.push(normalizedImg);
    }

    const idMatch = /\bID:\s*(\d+)/i.exec(desc);
    const chanMatch = /\bChannels:\s*([^<\r\n]*)/i.exec(desc);
    const durMatch = /\bDuration:\s*([^<\r\n]*)/i.exec(desc);
    const addedMatch = /\bAdded:\s*(\d{4}-\d{2}-\d{2})/i.exec(desc);

    const urlMeta = extractVideoMetaFromUrl(url);
    const videoId = (idMatch ? idMatch[1] : urlMeta.videoId) || `item_${i + 1}`;
    const key = videoId;

    const existing = grouped.get(key);
    if (existing) {
      for (const t of thumbs) {
        if (!existing.thumbs.includes(t)) existing.thumbs.push(t);
      }
      continue;
    }

    grouped.set(key, {
      videoId,
      thumbs,
      url,
      title: decodeHtmlEntities(item.title),
      categoriesRaw: chanMatch ? chanMatch[1].trim() : '',
      durationRaw: durMatch ? durMatch[1].trim() : '',
      added: addedMatch ? addedMatch[1] : null,
    });
  }

  return Array.from(grouped.values()).map((entry) => buildBongacamsVideoRecord(entry, prefixMode));
}

function parseBongacamsCsvText(
  rawText: string,
  prefixMode: 'domain' | 'raw',
): Array<Record<string, unknown>> {
  let cleaned = rawText
    .replace(/^<pre[^>]*>/i, '')
    .replace(/<\/pre>\s*$/i, '')
    .trim();
  cleaned = decodeHtmlEntities(cleaned);
  // BongaCash CSV with ve[one_line]=1 concatenates `YYYY-MM-DD` directly to the next numeric `video_id|` without newline
  cleaned = cleaned.replace(/(\d{4}-\d{2}-\d{2})(?=\d+\|)/g, '$1\n');

  const lines = cleaned.split(/\r?\n/);
  const grouped = new Map<
    string,
    {
      videoId: string;
      thumbs: string[];
      url: string;
      title: string;
      categoriesRaw: string;
      durationRaw: string;
      added: string | null;
    }
  >();

  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    const parts = s.split('|');
    if (parts.length < 3) continue;

    const videoId = parts[0].trim();
    if (!videoId || videoId.toLowerCase() === 'video_id' || videoId.toLowerCase() === 'id') continue;

    const thumbsRaw = (parts[1] || '').trim();
    const thumbs = thumbsRaw
      .split(';')
      .map((t) => normalizeUrl(t))
      .filter((t): t is string => Boolean(t));
    const url = normalizeUrl(parts[2] || '') || '';
    const title = (parts[3] || '').trim();
    const categoriesRaw = (parts[4] || '').trim();
    const durationRaw = (parts[5] || '').trim();
    const added = (parts[6] || '').trim() || null;

    const existing = grouped.get(videoId);
    if (existing) {
      for (const t of thumbs) {
        if (!existing.thumbs.includes(t)) existing.thumbs.push(t);
      }
      continue;
    }

    grouped.set(videoId, {
      videoId,
      thumbs,
      url,
      title,
      categoriesRaw,
      durationRaw,
      added,
    });
  }

  return Array.from(grouped.values()).map((entry) => buildBongacamsVideoRecord(entry, prefixMode));
}

async function readStreamText(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BONGACAMS_FEED_BYTES) {
      throw new Error('Odpowiedź BongaCams przekroczyła maksymalny limit 48 MB.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Parses all BongaCams / BongaCash affiliate feeds:
 * - Online API (`type=api&api_v=1`): `api_type=json`, `api_type=xml` (`<online_models>`), `api_type=yaml`
 * - Video Content Export (`type=video_export`): `ve[format]=csv`, `ve[format]=xml` (`<items>`), `ve[format]=rss` (`<rss>`)
 */
export async function* iterBongacamsFeed(
  stream: NodeJS.ReadableStream,
  opts: {idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const prefixMode = opts.idPrefixMode === 'raw' ? 'raw' : 'domain';
  const rawText = (await readStreamText(stream)).replace(/^\uFEFF/, '').trim();
  if (!rawText) return;

  const lowHead = rawText.slice(0, 400).toLowerCase();

  // 1. Video Content Export CSV wrapped in <pre>...</pre>
  if (lowHead.startsWith('<pre')) {
    for (const row of parseBongacamsCsvText(rawText, prefixMode)) {
      yield row;
    }
    return;
  }

  // 2. JSON API (v1 array or v2 `{ models, online_models, random_chat_url, popular_chat_url }`)
  if (rawText.startsWith('[') || rawText.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error('Nie udało się sparsować odpowiedzi JSON z BongaCams API.');
    }
    let items: unknown[] = [];
    let rootMeta: BongacamsRootMeta | undefined;
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const parsedObj = parsed as Record<string, unknown>;
      if (Array.isArray(parsedObj.models)) {
        items = parsedObj.models;
        rootMeta = {
          onlineModels: parseIntOrNull(parsedObj.online_models),
          randomChatUrl: normalizeUrl(parsedObj.random_chat_url),
          popularChatUrl: normalizeUrl(parsedObj.popular_chat_url),
        };
      } else if (typeof parsedObj.message === 'string' && parsedObj.message.trim()) {
        throw new Error(`Błąd BongaCams API v2: ${parsedObj.message.trim()}`);
      }
    }
    for (const item of items) {
      if (item && typeof item === 'object') {
        const normalized = normalizeBongacamsRoom(item as Record<string, unknown>, prefixMode, rootMeta);
        if (normalized) yield normalized;
      }
    }
    return;
  }

  // 3. XML / RSS formats
  if (rawText.startsWith('<')) {
    if (lowHead.includes('<html') && !lowHead.includes('<items') && !lowHead.includes('<rss')) {
      throw new Error('BongaCams zwróciło stronę HTML zamiast danych API/feedu.');
    }
    if (lowHead.includes('<online_models')) {
      for (const room of parseBongacamsXmlApiRooms(rawText)) {
        const normalized = normalizeBongacamsRoom(room, prefixMode);
        if (normalized) yield normalized;
      }
      return;
    }
    if (lowHead.includes('<rss') || lowHead.includes('<items')) {
      for (const row of parseBongacamsVideoXmlOrRss(rawText, prefixMode)) {
        yield row;
      }
      return;
    }
  }

  // 4. YAML API (`-  username:` or `---\n-`)
  if (/^(?:---\s*\r?\n)?-\s+(?:username|profile_page_url|[a-z_]+\s*:)/i.test(rawText)) {
    for (const room of parseBongacamsYamlRooms(rawText)) {
      const normalized = normalizeBongacamsRoom(room, prefixMode);
      if (normalized) yield normalized;
    }
    return;
  }

  // 5. Fallback: plain delimited CSV
  for (const row of parseBongacamsCsvText(rawText, prefixMode)) {
    yield row;
  }
}
