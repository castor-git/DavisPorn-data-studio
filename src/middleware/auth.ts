import {type NextFunction, type Request, type Response} from 'express';
import {type DecodedIdToken} from 'firebase-admin/auth';
import {resolveApiKeyRole} from '../db/platformRepo.ts';
import {getOrCreateUser} from '../db/users.ts';
import {adminAuth} from '../lib/firebase-admin.ts';

export type ActorRole = 'admin' | 'editor' | 'viewer';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  actorRole?: ActorRole;
  actorEmail?: string;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().startsWith('dpfi_')) {
    try {
      const resolved = await resolveApiKeyRole(apiKeyHeader.trim());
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
      console.error('Error verifying API key:', error);
      return res.status(401).json({detail: 'Błąd weryfikacji klucza API.'});
    }
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({detail: 'Wymagane uwierzytelnienie: brak tokenu.'});
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({detail: 'Wymagane uwierzytelnienie: pusty token.'});
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = decodedToken;
    req.actorRole = 'admin';
    req.actorEmail = decodedToken.email || decodedToken.uid;
    await getOrCreateUser(decodedToken.uid, decodedToken.email || '');
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return res.status(401).json({detail: 'Sesja wygasła lub token jest nieprawidłowy.'});
  }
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
