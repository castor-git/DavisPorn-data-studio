import {type NextFunction, type Request, type Response} from 'express';
import {type DecodedIdToken} from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with {type: 'json'};
import {isTransientDbDisconnect, withTransientDbRetry} from '../db/index.ts';
import {extractPgErrorInfo, recordSystemPgError} from '../db/pgDiagnostics.ts';
import {resolveApiKeyRole} from '../db/platformRepo.ts';
import {getOrCreateUser} from '../db/users.ts';
import {adminAuth} from '../lib/firebase-admin.ts';

export type ActorRole = 'admin' | 'editor' | 'viewer';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  actorRole?: ActorRole;
  actorEmail?: string;
}

export interface BearerJwtInspection {
  ok: boolean;
  code?: 'auth/invalid-token-format' | 'auth/project-mismatch';
  detail?: string;
  aud?: string;
  iss?: string;
  sub?: string;
}

export function inspectBearerJwtStructure(
  token: string,
  expectedProjectId = firebaseConfig.projectId,
): BearerJwtInspection {
  const trimmed = token.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') {
    return {
      ok: false,
      code: 'auth/invalid-token-format',
      detail: 'Wymagane uwierzytelnienie: pusty lub nieprawidłowy token.',
    };
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    return {
      ok: false,
      code: 'auth/invalid-token-format',
      detail: 'Token autoryzacyjny ma nieprawidłowy format JWT. Zaloguj się ponownie.',
    };
  }

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Record<string, unknown>;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    const aud = typeof payload.aud === 'string' ? payload.aud : undefined;
    const iss = typeof payload.iss === 'string' ? payload.iss : undefined;
    const sub = typeof payload.sub === 'string' ? payload.sub : undefined;

    if (typeof header.kid !== 'string' || !header.kid || header.alg !== 'RS256') {
      return {
        ok: false,
        code: 'auth/invalid-token-format',
        detail: 'Token nie jest prawidłowym tokenem Firebase ID Token. Zaloguj się ponownie.',
        aud,
        iss,
        sub,
      };
    }

    if (expectedProjectId) {
      const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
      if (aud !== expectedProjectId || iss !== expectedIssuer) {
        return {
          ok: false,
          code: 'auth/project-mismatch',
          detail: 'Sesja pochodzi z innego projektu Firebase. Wyloguj się i zaloguj ponownie.',
          aud,
          iss,
          sub,
        };
      }
    }

    if (!sub || sub.length > 128) {
      return {
        ok: false,
        code: 'auth/invalid-token-format',
        detail: 'Token Firebase nie zawiera prawidłowego identyfikatora użytkownika (sub).',
        aud,
        iss,
        sub,
      };
    }

    return {ok: true, aud, iss, sub};
  } catch {
    return {
      ok: false,
      code: 'auth/invalid-token-format',
      detail: 'Nie udało się odczytać struktury tokenu autoryzacyjnego. Zaloguj się ponownie.',
    };
  }
}

const syncedUserUids = new Map<string, number>();

export function clearSyncedUserUidsCache(): void {
  syncedUserUids.clear();
}

async function syncUserSession(uid: string, email: string): Promise<void> {
  const lastSync = syncedUserUids.get(uid);
  if (lastSync && Date.now() - lastSync < 120_000) {
    return;
  }

  try {
    await getOrCreateUser(uid, email);
    syncedUserUids.set(uid, Date.now());
  } catch (err) {
    if (lastSync && isTransientDbDisconnect(err)) {
      console.warn('[requireAuth] Transient DB disconnect during user re-sync, keeping cached session for uid:', uid);
      return;
    }

    if (isTransientDbDisconnect(err)) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await getOrCreateUser(uid, email);
      syncedUserUids.set(uid, Date.now());
      return;
    }
    throw err;
  }
}

async function verifyBearerToken(
  req: AuthRequest,
  res: Response,
): Promise<DecodedIdToken | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({detail: 'Wymagane uwierzytelnienie: brak tokenu.'});
    return null;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({detail: 'Wymagane uwierzytelnienie: pusty token.'});
    return null;
  }

  const precheck = inspectBearerJwtStructure(token);
  if (!precheck.ok) {
    console.warn(
      `[AuthDiagnostics] Pre-check rejected token (${precheck.code}) on ${req.path} (aud=${precheck.aud ?? 'none'}, expected=${firebaseConfig.projectId})`,
    );
    res.status(401).json({detail: precheck.detail, code: precheck.code});
    return null;
  }

  try {
    return await adminAuth.verifyIdToken(token);
  } catch (error) {
    const errObj = error as {code?: string; message?: string} | null;
    const errCode = errObj?.code || 'auth/unauthorized';
    console.warn(
      `[AuthDiagnostics] Server verifyIdToken rejected token on ${req.path} (${errCode}): ${errObj?.message || String(error)}`,
    );
    res.status(401).json({detail: 'Sesja wygasła lub token jest nieprawidłowy.', code: errCode});
    return null;
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().startsWith('dpfi_')) {
    try {
      const resolved = await withTransientDbRetry(() => resolveApiKeyRole(apiKeyHeader.trim()), {
        maxAttempts: 3,
        baseDelayMs: 500,
      });
      if (!resolved) {
        return res.status(401).json({detail: 'Nieprawidłowy lub unieważniony klucz API.'});
      }
      req.user = {
        uid: resolved.ownerUid,
        email: resolved.memberEmail,
      } as DecodedIdToken;
      req.actorRole = resolved.role;
      req.actorEmail = resolved.memberEmail;
      if (resolved.role === 'viewer' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
        return res.status(403).json({detail: 'Klucz API z rolą viewer ma wyłącznie uprawnienia do odczytu.'});
      }
      return next();
    } catch (error) {
      const pgInfo = extractPgErrorInfo(error);
      if (pgInfo.is_pg_error) {
        recordSystemPgError({
          source: 'auth_middleware',
          endpoint: req.path,
          httpStatus: 503,
          error,
        });
        res.locals.pgErrorLogged = true;
      }
      console.error('Error verifying API key:', error);
      return res.status(401).json({detail: 'Błąd weryfikacji klucza API.'});
    }
  }

  const decodedToken = await verifyBearerToken(req, res);
  if (!decodedToken) return;

  req.user = decodedToken;
  req.actorRole = 'admin';
  req.actorEmail = decodedToken.email || decodedToken.uid;

  try {
    await syncUserSession(decodedToken.uid, decodedToken.email || '');
    next();
  } catch (error) {
    const pgInfo = extractPgErrorInfo(error);
    recordSystemPgError({
      source: 'auth_middleware',
      endpoint: req.path,
      httpStatus: 503,
      error,
    });
    res.locals.pgErrorLogged = true;
    console.error('Database unavailable during request auth:', error);
    return res.status(503).json({
      detail: 'Baza danych PostgreSQL jest tymczasowo niedostępna lub nieskonfigurowana.',
      pg_code: pgInfo.pg_code,
      pg_category: pgInfo.pg_category,
      pg_message: pgInfo.pg_message,
      pg_detail: pgInfo.pg_detail,
      pg_hint: pgInfo.pg_hint,
      pg_schema: pgInfo.pg_schema,
      pg_table: pgInfo.pg_table,
      pg_column: pgInfo.pg_column,
      remediation: pgInfo.remediation,
    });
  }
};

/**
 * Strictly verifies the Firebase ID token for admin diagnostic routes
 * while allowing the endpoint to respond even if PostgreSQL is offline.
 */
export const requireAuthAllowDbOffline = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const decodedToken = await verifyBearerToken(req, res);
  if (!decodedToken) return;

  req.user = decodedToken;
  req.actorRole = 'admin';
  req.actorEmail = decodedToken.email || decodedToken.uid;

  try {
    await syncUserSession(decodedToken.uid, decodedToken.email || '');
  } catch (error) {
    recordSystemPgError({
      source: 'auth_middleware',
      endpoint: req.path,
      httpStatus: 503,
      error,
    });
  }
  next();
};

export function requireRole(allowed: ActorRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const role = req.actorRole || 'viewer';
    if (!allowed.includes(role)) {
      return res.status(403).json({detail: `Brak uprawnień (wymagana rola: ${allowed.join(' lub ')}).`});
    }
    next();
  };
}
