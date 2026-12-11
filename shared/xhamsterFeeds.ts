export type XhamsterOrientation = 'straight' | 'gay' | 'shemale' | 'custom';

export interface XhamsterFeedConfig {
  orientation: XhamsterOrientation;
  customUrl?: string;
  limit: number; // cnt preset enum: 1 (~500), 2 (~1k), 3 (~5k), 4 (~10k), 5 (~16k+)
  trailerSize: '320' | '640';
  thumbSize: '7' | '10';
  thumbCount?: '1' | '3' | '7' | '10';
  delimiter: ';' | ',' | '|';
  includeTrailer: boolean;
  includePornstars: boolean;
  includeCategories: boolean;
  includeResolution: boolean;
  includeDescription: boolean;
}

export const XHAMSTER_OFFICIAL_URLS: Record<Exclude<XhamsterOrientation, 'custom'>, string> = {
  straight:
    'https://partners.xhamster.com/export?ch=.274.424570.273.424040.4234.38298.441504.428269.441323.279.280.38299.4.5937.424482.441503.5.425444.425445.441320.424043.424046.104.239.282.424481.424049.6.424524.423653.224.425446.291.292.293.294.7.105.441530.424052.424055.425447.250.425448.299.424058.441368.423656.2999.16.60.8.424500.424525.424061.305.424064.425440.441329.441332.424067.697.257.2807.312.313.671.315.441356.424535.95.441353.12669.425662.11.425449.12.425661.425450.441502.425451.323.254.325.424523.441338.424513.142.107.441335.13.43949.108.245.424512.441326.424070.424073.424526.425452.441533.336.423658.424076.338.441528.339.83.236.233.424476.424489.14.424079.231.424082.428276.351.260.352.144.441525.424501.17.424514.425453.8455.363.364.425454.424568.424085.38301.441539.441344.441341.424088.446727.234.367.226.423659.3287.96.373.424091.109.376.425455.425456.383.18.425457.264.423661.424094.143.38296.425673.441542.145.227.438932.393.394.395.397.261.424527.423662.441347.425458.110.428275.237.441501.916.406.441535.240.424097.136.424477.424100.424103.425459.1234.425460.412.424106.4193.424528.425663.425660.425461.137.56.441541.424529.425462.424109.424485.424608.425659.97.423664.424483.424112.247.425463.21.422.424531.424516.424.424532.63.424502.424487.111.425464.434.424494.424511.112.424115.256.15.437.424118.424121.424495.441540.113.114.425391.132.424124.1428.425465.424503.424127.424606.1912.424533.424522.230.425466.424479.424569.135.116.238.424130.424133.50.446.424136.447.441350.424139.424142.424534.425441.22.424145.453.425442.48.424488.23.221.148.220.133.424504.457.425467.2125.38294.424148.424151.441500.424536.424537.424538.425468.425469.18356.424496.244.424154.428582.428705.428585.428489.428636.428588.428591.428594.428615.428597.428480.428606.428564.428600.428732.428609.428459.428570.428483.428576.428510.428435.428612.428618.428546.428465.428621.428642.428447.428555.428624.428633.428498.428627.428630.428450.428516.428639.428528.428468.428438.428456.428648.428645.428477.428444.428657.428663.428654.428660.428651.428672.428666.428492.428537.428675.428669.428579.428543.428678.428522.428684.428681.428687.428690.428573.428534.428462.428552.428531.428453.428693.428708.428567.428696.428513.428699.428561.428702.428441.428711.428714.428558.428501.428717.428507.428723.428519.428525.428603.428486.428720.428474.428495.428726.428540.428471.428729.428549.117.467.424571.98.468.469.424157.470.471.118.424160.472.87.441524.424517.441359.2563.251.424163.424539.424166.424169.424484.424172.1213.424540.120.424175.424178.478.424181.121.74540.481.424518.485.441531.428298.28.425470.424184.424187.441365.122.490.424509.424190.441374.495.496.424193.424196.497.424199.424202.424205.424208.424211.425471.123.32.424214.424217.253.424541.246.424220.139.99.223.424607.441499.424497.506.424490.509.38295.424223.441527.423667.441371.441532.512.425443.441377.263.441545.424226.424542.424543.424229.441536.441380.424232.424235.520.424238.33.424431.521.441543.522.424544.424545.124.424546.423669.424547.100.424499.424241.235.425472.527.232.529.424244.424247.530.423670.1759.424250.424253.424548.533.424549.471275.534.425473.425474.424505.538.425475.424506.43950.259.425476.42181.441537.441529.424550.249.424551.1275.38.242.101.425477.85.424552.425478.425479.424486.39.425480.560.561.425481.2220.425482.424256.441498.88.2221.441386.425483.424491.38300.424553.243.424554.424492.1053.125.424259.582.441362.424262.424265.424268.424271.424555.425484.424493.424274.441538.267.424556.424277.248.425485.19.441389.428389.425486.425487.424510.451460.42.441392.602.425488.266.424519.606.608.609.425664.425665.228.424498.425489.424520.138.423674.424280.424283.617.424286.268.222.134.425490.441383.229.90.621.424507.84.424557.424558.126.265.424530.424559.425491.424289.424560.424292.424561.425492.424295.127.128.628.629.424298.425493.424301.441395.425494.424304.425495.258.38302.635.44.146.445253.424521.1055.424478.424605.4583.441497.441398.45.642.424307.425496.424310.81.441534.425497.424313.424562.646.130.424316.425498.425499.424319.424508.649.438911.424563.423677.46.424322.441401.441404.424325.667.424564.424328.654.656.241.424565.424331.51.441526.102.42192.425500.425501.3.424566.424480.424567.424334.425502.38297.663.664.441496.423679.353.424337.269.424340.424343&content-type=1&pr=3&cnt=3&tmb=7&tcnt=10&ord=2&em=3&dlm=%3B&owner=all&trailer_size=320&tl=on&url=on&vid=on&tmbp=on&lng-en=en&chs=on&sz=on&dt=on&field-views=on&rt=on&trailer=on&pornstars=on&resolution=on&orientation=on&username=on&description=on&geo_blocking=on&full_video=on',
  gay:
    'https://partners.xhamster.com/export?ch=.425503.313729.424041.366652.428271.441324.319124.319126.150.319066.74836.425504.366664.441321.424044.313732.424047.366653.319098.319128.424578.424050.151.441519.313744.319130.319132.366656.366779.319134.424053.424056.366669.319136.424059.152.441369.423686.313717.153.154.155.424062.319138.424065.366668.441330.441333.424068.423687.156.441357.441354.106.157.319140.313719.319142.441339.319088.319068.441336.441520.158.319100.441327.424071.424074.319144.424077.319146.423691.313703.366675.424080.424083.366671.319148.319090.313709.423695.366676.319150.424086.366778.425646.441345.441342.424089.446728.319152.74837.313715.319154.159.441521.424092.423699.423700.160.313711.424095.319092.161.319094.423701.438933.313749.423702.423704.423707.441348.423708.319102.319156.319104.424098.162.424101.424104.423709.319158.424107.366654.423710.313736.424579.424110.163.424580.424572.428272.366648.424113.319112.423712.319160.424577.164.423714.424574.319070.424116.423716.313701.424119.424122.165.166.115.425392.319072.424125.424128.167.313712.319106.424131.424134.168.319162.424137.319164.441351.424140.424143.441523.313726.424146.169.313742.366670.313734.425649.423722.424149.424152.423723.319108.170.423724.424155.428583.428706.428586.428490.428637.428589.428592.428595.428616.428598.428481.428607.428565.428601.428733.428610.428460.428571.428484.428577.428511.428436.428613.428619.428547.428466.428622.428643.428448.428556.428625.428634.428499.428628.428631.428451.428517.428640.428529.428469.428439.428457.428649.428646.428478.428445.428658.428664.428655.428661.428652.428673.428667.428493.428538.428676.428670.428580.428544.428679.428523.428685.428682.428688.428691.428574.428535.428462.428552.428532.428454.428694.428709.428568.428697.428514.428700.428562.428703.428442.428712.428715.428559.428502.428718.428508.428724.428520.428526.428604.428487.428721.428475.428496.428727.428541.428472.428730.428550.313728.319166.171.319168.424158.319170.319172.319076.424161.319174.319078.441360.366655.313750.424164.424167.424170.424173.423727.319080.424176.424179.424182.366673.172.319176.366674.319178.424185.424188.441366.424575.319180.173.424191.441375.319182.424194.424197.319184.424200.424203.424206.80.424209.424212.174.175.313702.424215.424218.319110.424221.366651.423731.177.319186.424224.441372.319188.441378.178.441546.424227.424230.441381.424233.424236.319190.424239.424432.319192.313698.423736.423737.425650.366650.179.424242.313743.180.319194.424245.424248.319196.424251.424254.423741.471276.366666.319198.366659.423743.319114.423744.319116.366677.428270.366678.319200.366667.424257.366679.423747.441387.424573.319118.424576.366649.319082.424260.441363.424263.424266.424269.424272.441522.424275.424278.319120.425647.181.441390.428390.366672.451461.441393.319202.313725.74838.423754.366665.319204.319206.182.425648.313735.424281.424284.319208.424287.319210.183.441384.319212.423758.425651.423759.184.424290.424293.424296.319084.423760.319214.424299.428324.424302.441396.424305.366658.423763.313697.319096.445254.366661.441399.424308.424311.424314.319216.319086.424317.131.424320.319218.366660.313741.423765.424323.441402.441405.424326.424329.319220.366662.319122.424332.185.186.187.424335.423767.366657.188.424338.313706.424341.424344&content-type=1&pr=3&cnt=3&tmb=7&tcnt=10&ord=2&em=3&dlm=%3B&owner=all&trailer_size=320&tl=on&url=on&vid=on&tmbp=on&lng-en=en&chs=on&sz=on&dt=on&field-views=on&rt=on&trailer=on&pornstars=on&resolution=on&orientation=on&username=on&description=on&geo_blocking=on&full_video=on',
  shemale:
    'https://partners.xhamster.com/export?ch=.425652.424042.428273.441325.319125.319127.189.319067.74832.425653.366697.441322.424045.424048.366689.319099.319129.424051.313756.423775.319131.319133.319135.366706.424054.424057.366702.319137.424060.190.441370.313802.313764.191.366716.424063.319139.424066.366701.441331.441334.424069.192.425654.423781.193.194.441358.441355.217.313778.195.319141.366680.319143.441340.319089.319069.441337.366681.31&content-type=1&pr=3&cnt=3&tmb=7&tcnt=10&ord=2&em=3&dlm=%3B&owner=all&trailer_size=320&tl=on&url=on&vid=on&tmbp=on&lng-en=en&chs=on&sz=on&dt=on&field-views=on&rt=on&trailer=on&pornstars=on&resolution=on&orientation=on&username=on&description=on&geo_blocking=on&full_video=on',
};

function decodeBasicHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]{1,10});/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return named[entity.toLowerCase()] ?? full;
  });
}

export function parseMultiValueList(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];

  const collectFromArray = (arr: unknown[]): string[] =>
    arr.flatMap((entry) => {
      if (entry === undefined || entry === null) return [];
      if (typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const candidate =
          obj.tag_name ??
          obj.category_name ??
          obj.star_name ??
          obj.pornstar_name ??
          obj.name ??
          obj.title ??
          obj.category ??
          obj.label ??
          obj.id ??
          '';
        const s = decodeBasicHtmlEntities(String(candidate)).replace(/\s+/g, ' ').trim();
        return s ? [s] : [];
      }
      return parseMultiValueList(String(entry));
    });

  let rawTokens: string[];
  if (Array.isArray(raw)) {
    rawTokens = collectFromArray(raw);
  } else {
    const str = decodeBasicHtmlEntities(String(raw)).trim();
    if (!str) return [];
    if (str.startsWith('[') && str.endsWith(']')) {
      try {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) {
          rawTokens = collectFromArray(parsed);
        } else {
          rawTokens = str.split(/[,;|\r\n]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
        }
      } catch {
        rawTokens = str.split(/[,;|\r\n]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
      }
    } else {
      rawTokens = str.split(/[,;|\r\n]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    }
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const tok of rawTokens) {
    const clean = tok.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
  }
  return unique;
}

export function joinCommaValues(raw: unknown): string {
  return parseMultiValueList(raw).join(', ');
}

export function buildXhamsterKeywords(opts: {
  pornstars?: unknown;
  tags?: unknown;
  categories?: unknown;
  fallbackKeywords?: unknown;
  maxKeywords?: number;
}): string {
  const maxKeywords = Math.max(1, opts.maxKeywords ?? 120);
  const stars = parseMultiValueList(opts.pornstars);
  const tags = parseMultiValueList(opts.tags);
  const categories = parseMultiValueList(opts.categories);

  const seen = new Set<string>();
  const result: string[] = [];
  const pushUnique = (phrase: string) => {
    const clean = phrase.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    if (result.length >= maxKeywords) return;
    seen.add(key);
    result.push(clean);
  };

  if (stars.length > 0 && (tags.length > 0 || categories.length > 0)) {
    // 1. gwiazda porno + tag
    for (const star of stars) {
      for (const tag of tags) {
        if (tag.toLowerCase() === star.toLowerCase()) continue;
        pushUnique(`${star} ${tag}`);
      }
    }
    // 2. gwiazda porno + kategoria
    for (const star of stars) {
      for (const category of categories) {
        if (category.toLowerCase() === star.toLowerCase()) continue;
        pushUnique(`${star} ${category}`);
      }
    }
  }

  if (result.length === 0) {
    for (const t of tags) pushUnique(t);
    for (const c of categories) pushUnique(c);
    for (const k of parseMultiValueList(opts.fallbackKeywords)) pushUnique(k);
    for (const s of stars) pushUnique(s);
  }

  return result.join(', ');
}

export const XHAMSTER_DEFAULT_MAPPING_RULES = [
  {source_path: 'vid', target_column: 'external_id', transform: 'none', enabled: true},
  {source_path: 'tl', target_column: 'title', transform: 'none', enabled: true},
  {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
  {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
  {source_path: 'tmb', target_column: 'thumb_url', transform: 'none', enabled: true},
  {source_path: 'dt', target_column: 'length_sec', transform: 'to_int', enabled: true},
  {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
  {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
  {source_path: 'field-views', target_column: 'views', transform: 'to_int', enabled: true},
  {source_path: 'rt', target_column: 'rate', transform: 'to_float', enabled: true},
  {source_path: 'trailer', target_column: 'preview_url', transform: 'none', enabled: true},
  {source_path: 'chs', target_column: 'categories', transform: 'join_comma', enabled: true},
  {source_path: 'keywords', target_column: 'keywords', transform: 'xhamster_keywords', enabled: true},
  {source_path: 'pornstars', target_column: 'pornstars', transform: 'join_comma', enabled: true},
  {source_path: 'resolution', target_column: 'quality_max', transform: 'none', enabled: true},
  {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
  {source_path: 'orientation', target_column: 'gender', transform: 'none', enabled: true},
  {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
  {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
  {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
  {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
  {source_path: 'api_status', target_column: 'api_status', transform: 'none', enabled: true},
];

export function sanitizeXhamsterExportUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/https?:\/\/[^\s<>"']+/i);
  const extracted = (urlMatch ? urlMatch[0] : trimmed)
    .replace(/&amp;/gi, '&')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  return extracted;
}

export function hasUnsafeXhamsterCnt5(rawUrl: string): boolean {
  try {
    const parsed = new URL(sanitizeXhamsterExportUrl(rawUrl));
    return (
      parsed.hostname.toLowerCase().includes('xhamster') &&
      parsed.pathname.toLowerCase().includes('/export') &&
      parsed.searchParams.get('cnt') === '5'
    );
  } catch {
    return false;
  }
}

/**
 * Maps any arbitrary count or legacy number to xHamster's valid internal cnt enum ('1'..'5').
 * xHamster partners export does NOT accept raw integers like 100, 500, 1000, 10000;
 * passing unrecognized values or omitting cnt defaults upstream to only 100 records!
 *   cnt=1: ~500 records
 *   cnt=2: ~1,000 records
 *   cnt=3: ~5,000 records
 *   cnt=4: ~10,000 records
 *   cnt=5: All available records (~16,000+ records)
 */
export function normalizeXhamsterCnt(rawCnt: unknown): '1' | '2' | '3' | '4' | '5' {
  if (rawCnt === null || rawCnt === undefined) return '3';
  const str = String(rawCnt).trim();
  if (str === '1' || str === '2' || str === '3' || str === '4' || str === '5') {
    return str;
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) return '3';
  if (num <= 500) return '1';
  if (num <= 1000) return '2';
  if (num <= 5000) return '3';
  if (num <= 10000) return '4';
  return '5';
}

/**
 * Determines the minimum required xHamster cnt preset enum needed to supply maxRecords rows.
 */
export function mapMaxRecordsToXhamsterCnt(maxRecords: number | null | undefined): '1' | '2' | '3' | '4' | '5' {
  if (maxRecords === null || maxRecords === undefined || maxRecords <= 0) {
    return '5'; // Unbounded/all available records
  }
  if (maxRecords <= 500) return '1';
  if (maxRecords <= 1000) return '2';
  if (maxRecords <= 5000) return '3';
  if (maxRecords <= 10000) return '4';
  return '5';
}

/**
 * Inspects an xHamster partners export URL and ensures the cnt query parameter is valid
 * and sufficiently high to fulfill maxRecords. If cnt is missing or contains an invalid raw number,
 * it sets the appropriate preset ('1'..'5') instead of letting upstream default to only 100 rows.
 */
export function ensureXhamsterUrlHasOptimalCnt(rawUrl: string, maxRecords?: number | null): string {
  const sanitized = sanitizeXhamsterExportUrl(rawUrl);
  if (!sanitized) return rawUrl;

  try {
    const url = new URL(sanitized);
    const host = url.hostname.toLowerCase();
    const pathname = url.pathname.toLowerCase();
    if (!host.includes('xhamster') || !pathname.includes('/export')) {
      return rawUrl;
    }

    const currentCnt = url.searchParams.get('cnt');
    let targetCnt: '1' | '2' | '3' | '4' | '5';

    if (maxRecords !== null && maxRecords !== undefined && maxRecords > 0) {
      targetCnt = mapMaxRecordsToXhamsterCnt(maxRecords);
    } else if (currentCnt) {
      targetCnt = normalizeXhamsterCnt(currentCnt);
    } else {
      // Default to cnt=4 (~10,000 records) when cnt is absent
      targetCnt = '4';
    }

    if (currentCnt && (currentCnt === '1' || currentCnt === '2' || currentCnt === '3' || currentCnt === '4' || currentCnt === '5')) {
      if (maxRecords !== null && maxRecords !== undefined && maxRecords > 0) {
        const currentLevel = Number(currentCnt);
        const requiredLevel = Number(targetCnt);
        if (currentLevel < requiredLevel) {
          url.searchParams.set('cnt', targetCnt);
        }
      }
    } else {
      url.searchParams.set('cnt', targetCnt);
    }

    return url.toString();
  } catch {
    return rawUrl;
  }
}

export function buildXhamsterExportUrl(config: XhamsterFeedConfig): string {
  if (config.orientation === 'custom' && config.customUrl?.trim()) {
    return sanitizeXhamsterExportUrl(config.customUrl);
  }

  const base =
    config.orientation !== 'custom'
      ? XHAMSTER_OFFICIAL_URLS[config.orientation]
      : XHAMSTER_OFFICIAL_URLS.straight;

  try {
    const url = new URL(base);
    const normalizedCnt = normalizeXhamsterCnt(config.limit);
    // Upstream partners.xhamster.com/export returns HTTP 502 with cnt=5 on the huge 713-channel Straight export.
    // cnt=4 returns ~12,300 records stably without HTTP 502.
    const safeLimit =
      config.orientation === 'straight' && normalizedCnt === '5' ? '4' : normalizedCnt;
    url.searchParams.set('cnt', safeLimit);
    url.searchParams.set('trailer_size', config.trailerSize);
    url.searchParams.set('tmb', config.thumbSize);
    if (config.thumbCount) {
      url.searchParams.set('tcnt', config.thumbCount);
    }
    url.searchParams.set('dlm', config.delimiter);

    const toggle = (key: string, on: boolean) => {
      if (on) url.searchParams.set(key, 'on');
      else url.searchParams.delete(key);
    };

    toggle('trailer', config.includeTrailer);
    toggle('pornstars', config.includePornstars);
    toggle('chs', config.includeCategories);
    toggle('resolution', config.includeResolution);
    toggle('description', config.includeDescription);

    return url.toString();
  } catch {
    return base;
  }
}

export function extractXhamsterChannelCount(rawUrl: string): number {
  try {
    const parsed = new URL(sanitizeXhamsterExportUrl(rawUrl));
    if (!parsed.hostname.toLowerCase().includes('xhamster') || !parsed.pathname.toLowerCase().includes('/export')) {
      return 0;
    }
    const ch = parsed.searchParams.get('ch') || '';
    return ch.split('.').filter(Boolean).length;
  } catch {
    return 0;
  }
}

export function paginateXhamsterExportUrls(
  rawUrl: string,
  opts?: {maxChannelsPerBatch?: number; maxUrlLength?: number},
): string[] {
  const sanitized = sanitizeXhamsterExportUrl(rawUrl);
  if (!sanitized) return [];

  let parsed: URL;
  try {
    parsed = new URL(sanitized);
  } catch {
    return [sanitized];
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  if (!host.includes('xhamster') || !pathname.includes('/export')) {
    return [sanitized];
  }

  const chRaw = parsed.searchParams.get('ch') || '';
  const chIds = chRaw.split('.').filter(Boolean);
  const maxChannelsPerBatch = Math.max(10, Math.min(200, opts?.maxChannelsPerBatch ?? 60));
  const maxUrlLength = Math.max(600, opts?.maxUrlLength ?? 1800);

  if (chIds.length <= maxChannelsPerBatch && sanitized.length <= maxUrlLength) {
    return [sanitized];
  }

  if (chIds.length === 0) {
    return [sanitized];
  }

  const urls: string[] = [];
  let idx = 0;
  while (idx < chIds.length) {
    let take = Math.min(maxChannelsPerBatch, chIds.length - idx);
    while (take > 1) {
      const candidate = new URL(parsed.toString());
      candidate.searchParams.set('ch', '.' + chIds.slice(idx, idx + take).join('.'));
      if (candidate.toString().length <= maxUrlLength) {
        urls.push(candidate.toString());
        break;
      }
      take = Math.max(1, Math.floor(take / 2));
    }
    if (take === 1) {
      const candidate = new URL(parsed.toString());
      candidate.searchParams.set('ch', '.' + chIds[idx]);
      urls.push(candidate.toString());
    }
    idx += take;
  }

  return urls.length > 0 ? urls : [sanitized];
}

/**
 * Upstream partners.xhamster.com/export caps any single request with cnt=4 at 10,000 rows,
 * and consistently returns HTTP 502 for cnt=5 on large multi-channel feeds (e.g. 713-channel Straight).
 * When maxRecords > 10,000 (or null/unbounded) on a multi-channel URL (>15 channels),
 * splitting `ch=` into 15-channel batches with `cnt=4` retrieves 100,000+ unique videos cleanly.
 */
export function buildXhamsterBatchUrlsForMaxRecords(
  rawUrl: string,
  maxRecords?: number | null,
): string[] {
  const sanitized = sanitizeXhamsterExportUrl(rawUrl);
  if (!sanitized) return [];

  const needsMultiBatch =
    (maxRecords === null || maxRecords === undefined || maxRecords <= 0 || maxRecords > 10_000) &&
    extractXhamsterChannelCount(sanitized) > 15;

  if (!needsMultiBatch) {
    return [ensureXhamsterUrlHasOptimalCnt(sanitized, maxRecords)];
  }

  try {
    const batchBase = new URL(sanitized);
    batchBase.searchParams.set('cnt', '4');
    const batches = paginateXhamsterExportUrls(batchBase.toString(), {
      maxChannelsPerBatch: 15,
      maxUrlLength: 1800,
    });
    return batches.length > 0 ? batches : [ensureXhamsterUrlHasOptimalCnt(sanitized, maxRecords)];
  } catch {
    return [ensureXhamsterUrlHasOptimalCnt(sanitized, maxRecords)];
  }
}
