import sax from 'sax';

const IFRAME_SRC_RE = /<iframe[^>]+src=["']([^"']+)["']/i;
const MAX_CHATURBATE_FEED_BYTES = 32 * 1024 * 1024;

const GENDER_LABEL_MAP: Record<string, string> = {
  f: 'Female',
  m: 'Male',
  c: 'Couple',
  s: 'Trans',
};

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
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

function extractTagsList(rawTags: unknown): string[] {
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => cleanStr(t)).filter(Boolean);
  }
  const s = cleanStr(rawTags);
  if (!s) return [];
  return s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function extractLanguages(rawLangs: unknown): string {
  if (Array.isArray(rawLangs)) {
    return rawLangs.map((l) => cleanStr(l)).filter(Boolean).join(', ');
  }
  return cleanStr(rawLangs);
}

function normalizeChaturbateRoom(
  room: Record<string, unknown>,
  prefixMode: 'domain' | 'raw',
): Record<string, unknown> | null {
  const username = cleanStr(room.username || room.display_name);
  if (!username) return null;

  const displayName = cleanStr(room.display_name) || username;
  const genderCode = cleanStr(room.gender).toLowerCase();
  const genderLabel = GENDER_LABEL_MAP[genderCode] || (genderCode ? genderCode.toUpperCase() : '');

  const roomSubject = cleanStr(room.room_subject);
  const title = roomSubject || `${displayName}${genderLabel ? ` (${genderLabel})` : ''}`;

  const tagsList = extractTagsList(room.tags);
  const categoriesList = genderLabel ? [genderLabel] : [];
  const modelsList = [displayName];

  const isHd = parseBoolFlag(room.is_hd);
  const isNew = parseBoolFlag(room.is_new);
  const recorded = parseBoolFlag(room.recorded);
  const secondsOnline = parseIntOrNull(room.seconds_online);
  const numUsers = parseIntOrNull(room.num_users);
  const numFollowers = parseIntOrNull(room.num_followers);
  const age = parseIntOrNull(room.age);

  const canonicalUrl =
    cleanStr(room.chat_room_url_revshare) ||
    cleanStr(room.chat_room_url) ||
    `https://chaturbate.com/${encodeURIComponent(username)}/`;

  const iframeRaw = cleanStr(room.iframe_embed_revshare) || cleanStr(room.iframe_embed);
  const iframeSrcMatch = iframeRaw ? IFRAME_SRC_RE.exec(iframeRaw) : null;
  const embedUrl =
    (iframeSrcMatch ? iframeSrcMatch[1].trim() : null) ||
    `https://chaturbate.com/embed/${encodeURIComponent(username)}/`;
  const embed =
    iframeRaw ||
    `<iframe src="${embedUrl}" height="528" width="850" frameborder="0" class="code" scrolling="no"></iframe>`;

  const imageUrl = cleanStr(room.image_url) || null;
  const thumbUrl = cleanStr(room.image_url_360x270) || imageUrl;

  const effectiveId =
    prefixMode === 'raw'
      ? username
      : username.startsWith('chaturbate:')
        ? username
        : `chaturbate:${username}`;

  return {
    raw_id: username,
    id: effectiveId,
    username,
    display_name: displayName,
    source_site: 'chaturbate.com',
    url: canonicalUrl,
    link: canonicalUrl,
    embed,
    embed_url: embedUrl,
    title,
    description: roomSubject,
    models: modelsList.join(', '),
    models_list: modelsList,
    categories: categoriesList.join(', '),
    categories_list: categoriesList,
    keywords: tagsList.join(', '),
    tags: tagsList.join(', '),
    tags_list: tagsList,
    thumb_url: thumbUrl,
    image_url: imageUrl,
    length_sec: secondsOnline,
    length_min: formatLengthMin(secondsOnline),
    views: numUsers,
    num_users: numUsers,
    num_followers: numFollowers,
    is_hd: isHd ? 1 : 0,
    quality: isHd ? 'HD' : 'SD',
    is_new: isNew ? 1 : 0,
    recorded: recorded ? 1 : 0,
    room_status: cleanStr(room.current_show) || null,
    gender: genderCode || null,
    age,
    country: cleanStr(room.country) || null,
    location: cleanStr(room.location) || null,
    spoken_languages: extractLanguages(room.spoken_languages) || null,
    birthday: cleanStr(room.birthday) || null,
    studio: 'Chaturbate',
    content_source: 'Chaturbate',
  };
}

async function readStreamText(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_CHATURBATE_FEED_BYTES) {
      throw new Error('Odpowiedź Chaturbate API przekroczyła maksymalny limit 32 MB.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseChaturbateXmlRooms(xmlText: string): Array<Record<string, unknown>> {
  const parser = sax.parser(false, {trim: true, lowercase: true});
  const rooms: Array<Record<string, unknown>> = [];

  let currentRoom: Record<string, unknown> | null = null;
  let currentTag = '';
  let insideTagsWrapper = false;
  let collectedTags: string[] = [];
  let currentTagItemText = '';
  let rootChecked = false;

  parser.onopentag = (node) => {
    const name = node.name.includes(':') ? node.name.split(':').pop() || node.name : node.name;
    if (!rootChecked) {
      rootChecked = true;
      if (name === 'html') {
        throw new Error(
          'Chaturbate zwróciło stronę HTML zamiast danych API (sprawdź parametry lub ochronę Cloudflare).',
        );
      }
    }

    if (name === 'room' || name === 'item') {
      currentRoom = {};
      currentTag = '';
      insideTagsWrapper = false;
      collectedTags = [];
      currentTagItemText = '';
      return;
    }

    if (!currentRoom) return;

    if (name === 'tags') {
      insideTagsWrapper = true;
      currentTag = 'tags';
    } else if (insideTagsWrapper && (name === 'tag' || name === 'item')) {
      currentTag = '__tag_item__';
      currentTagItemText = '';
    } else {
      currentTag = name;
    }
  };

  const appendText = (txt: string) => {
    if (!currentRoom || !currentTag) return;
    if (currentTag === '__tag_item__') {
      currentTagItemText += txt;
      return;
    }
    const prev = typeof currentRoom[currentTag] === 'string' ? (currentRoom[currentTag] as string) : '';
    currentRoom[currentTag] = prev + txt;
  };

  parser.ontext = appendText;
  parser.oncdata = appendText;

  parser.onclosetag = (tagName) => {
    const name = tagName.includes(':') ? tagName.split(':').pop() || tagName : tagName;
    if (!currentRoom) return;

    if (name === 'room' || name === 'item') {
      if (collectedTags.length > 0) {
        currentRoom.tags = collectedTags;
      }
      rooms.push(currentRoom);
      currentRoom = null;
      currentTag = '';
      insideTagsWrapper = false;
      collectedTags = [];
      return;
    }

    if (currentTag === '__tag_item__' && (name === 'tag' || name === 'item')) {
      const val = currentTagItemText.trim();
      if (val) collectedTags.push(val);
      currentTagItemText = '';
      currentTag = '';
      return;
    }

    if (name === 'tags') {
      insideTagsWrapper = false;
    }
    currentTag = '';
  };

  parser.onerror = (err) => {
    throw new Error(`Nieprawidłowy XML z Chaturbate API: ${err.message}`);
  };

  parser.write(xmlText).close();
  return rooms;
}

function formatChaturbateApiErrors(errorsObj: Record<string, unknown>): string {
  const details: string[] = [];
  for (const [field, rawVal] of Object.entries(errorsObj)) {
    if (Array.isArray(rawVal) && rawVal.length > 0) {
      const first = rawVal[0] as Record<string, unknown> | string;
      const msg = typeof first === 'string' ? first : cleanStr(first?.message || first?.code || 'nieprawidłowa wartość');
      details.push(`${field}: ${msg}`);
    } else if (rawVal) {
      details.push(`${field}: ${cleanStr(rawVal)}`);
    }
  }
  return details.join('; ') || 'Nieprawidłowe parametry zapytania.';
}

/**
 * Parses Chaturbate Affiliates Online Rooms API payloads:
 * - v1 JSON (`https://chaturbate.com/affiliates/api/onlinerooms/?format=json&wm=...`) -> top-level array `[...]`
 * - v1 XML (`https://chaturbate.com/affiliates/api/onlinerooms/?format=xml&wm=...`) -> `<response><room>...</room></response>`
 * - v2 JSON (`https://chaturbate.com/api/public/affiliates/onlinerooms/?wm=...&client_ip=request_ip`) -> `{ count, results: [...] }`
 */
export async function* iterChaturbateFeed(
  stream: NodeJS.ReadableStream,
  opts: {idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const prefixMode = opts.idPrefixMode === 'raw' ? 'raw' : 'domain';
  const rawText = (await readStreamText(stream)).replace(/^\uFEFF/, '').trim();
  if (!rawText) return;

  let rawRooms: Array<Record<string, unknown>> = [];

  if (rawText.startsWith('<')) {
    rawRooms = parseChaturbateXmlRooms(rawText);
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error('Nie udało się sparsować odpowiedzi JSON/XML z Chaturbate API.');
    }

    if (Array.isArray(parsed)) {
      rawRooms = parsed.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (obj.errors && typeof obj.errors === 'object') {
        throw new Error(`Błąd Chaturbate API: ${formatChaturbateApiErrors(obj.errors as Record<string, unknown>)}`);
      }
      if (Array.isArray(obj.results)) {
        rawRooms = obj.results.filter(
          (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
        );
      } else if (Array.isArray(obj.rooms)) {
        rawRooms = obj.rooms.filter(
          (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
        );
      } else {
        throw new Error('Nieoczekiwany format odpowiedzi JSON z Chaturbate API (oczekiwano tablicy lub obiektu z polem results).');
      }
    }
  }

  for (const room of rawRooms) {
    const normalized = normalizeChaturbateRoom(room, prefixMode);
    if (normalized) {
      yield normalized;
    }
  }
}
