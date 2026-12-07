import dns from 'dns/promises';
import net from 'net';
import path from 'path';

const IDENT_RE = /^[a-z][a-z0-9_]{0,62}$/;

const RESERVED_SQLITE_WORDS = new Set([
  'select',
  'insert',
  'update',
  'delete',
  'drop',
  'table',
  'from',
  'where',
  'order',
  'group',
  'limit',
  'union',
]);

export function validateIdentifier(name: string): string {
  const cleaned = String(name || '').trim().toLowerCase();
  if (!IDENT_RE.test(cleaned) || RESERVED_SQLITE_WORDS.has(cleaned)) {
    throw new Error(`Nieprawidłowa nazwa kolumny '${name}'. Dozwolone są wyłącznie małe litery, cyfry oraz '_' (początek od litery).`);
  }
  return cleaned;
}

export function quoteIdent(name: string): string {
  const safe = validateIdentifier(name);
  return `"${safe}"`;
}

export function resolveConfinedPath(baseDir: string, fileToken: string): string {
  const safeBase = path.resolve(baseDir);
  const baseName = path.basename(String(fileToken || '').trim());
  if (!baseName || baseName === '.' || baseName === '..') {
    throw new Error('Nieprawidłowa nazwa pliku.');
  }
  const resolved = path.resolve(safeBase, baseName);
  if (!resolved.startsWith(safeBase + path.sep)) {
    throw new Error('Odmowa dostępu poza wyznaczony katalog.');
  }
  return resolved;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(lower.slice(7));
  }
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (net.isIPv6(lower)) {
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local fc00::/7
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    return false;
  }
  return true;
}

export async function validateExternalFeedUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('URL feedu jest nieprawidłowy.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL feedu musi zaczynać się od http:// lub https://.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Adresy lokalne i wewnętrzne są zablokowane.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Prywatne lub lokalne adresy IP są zablokowane.');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(host, {all: true});
    if (!records.length || records.some((r) => isPrivateOrBlockedIp(r.address))) {
      throw new Error('Docelowy host wskazuje na niedozwolony adres sieci lokalnej.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('niedozwolony')) {
      throw err;
    }
    throw new Error(`Nie udało się zweryfikować hosta '${host}': ${(err as Error).message}`);
  }

  return parsed;
}
