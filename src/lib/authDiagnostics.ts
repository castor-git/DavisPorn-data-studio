import type {User} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {WORKSPACE_SCOPES} from './firebase';

export type AuthAttemptKind = 'app_login' | 'workspace_connect' | 'session_restore';

export interface AuthTokenDiagnosticsReport {
  attempt: AuthAttemptKind;
  timestamp: string;
  uid: string;
  email: string | null;
  emailVerified: boolean;
  signInProvider: string | null;
  expectedProjectId: string;
  tokenAudience: string | null;
  tokenIssuer: string | null;
  audienceMatchesProject: boolean;
  issuerMatchesProject: boolean;
  authTime: string | null;
  issuedAtTime: string | null;
  expirationTime: string | null;
  isTokenExpired: boolean;
  customClaimKeys: string[];
  userScopeMode: 'basic_app_auth' | 'google_workspace_oauth';
  requestedScopes: string[];
  workspaceTokenPresent: boolean;
  hasIdToken: boolean;
}

const STANDARD_FIREBASE_CLAIM_KEYS = new Set([
  'aud',
  'auth_time',
  'email',
  'email_verified',
  'exp',
  'firebase',
  'iat',
  'iss',
  'name',
  'picture',
  'sub',
  'user_id',
]);

export function buildTokenClaimsDiagnosticSummary(input: {
  attempt: AuthAttemptKind;
  uid: string;
  email: string | null;
  emailVerified: boolean;
  signInProvider: string | null;
  claims: Record<string, unknown>;
  authTime?: string | null;
  issuedAtTime?: string | null;
  expirationTime?: string | null;
  hasIdToken: boolean;
  userScopeMode: 'basic_app_auth' | 'google_workspace_oauth';
  workspaceTokenPresent: boolean;
  expectedProjectId?: string;
}): AuthTokenDiagnosticsReport {
  const expectedProjectId = input.expectedProjectId || firebaseConfig.projectId || '';
  const tokenAudience = typeof input.claims.aud === 'string' ? input.claims.aud : null;
  const tokenIssuer = typeof input.claims.iss === 'string' ? input.claims.iss : null;
  const expectedIssuer = expectedProjectId ? `https://securetoken.google.com/${expectedProjectId}` : '';

  const expSec = typeof input.claims.exp === 'number' ? input.claims.exp : null;
  const nowSec = Math.floor(Date.now() / 1000);
  const isTokenExpired = expSec !== null ? expSec <= nowSec : false;

  const customClaimKeys = Object.keys(input.claims).filter((k) => !STANDARD_FIREBASE_CLAIM_KEYS.has(k));

  const requestedScopes =
    input.userScopeMode === 'google_workspace_oauth'
      ? ['openid', 'email', 'profile', ...WORKSPACE_SCOPES]
      : ['openid', 'email', 'profile'];

  return {
    attempt: input.attempt,
    timestamp: new Date().toISOString(),
    uid: input.uid,
    email: input.email,
    emailVerified: input.emailVerified,
    signInProvider: input.signInProvider,
    expectedProjectId,
    tokenAudience,
    tokenIssuer,
    audienceMatchesProject: Boolean(expectedProjectId && tokenAudience === expectedProjectId),
    issuerMatchesProject: Boolean(expectedIssuer && tokenIssuer === expectedIssuer),
    authTime: input.authTime ?? null,
    issuedAtTime: input.issuedAtTime ?? null,
    expirationTime: input.expirationTime ?? null,
    isTokenExpired,
    customClaimKeys,
    userScopeMode: input.userScopeMode,
    requestedScopes,
    workspaceTokenPresent: input.workspaceTokenPresent,
    hasIdToken: input.hasIdToken,
  };
}

export function isValidJwtShape(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return false;
  const parts = trimmed.split('.');
  return parts.length === 3 && parts.every((p) => p.length > 0);
}

export function isSessionCompatibleWithProject(report: AuthTokenDiagnosticsReport | null): boolean {
  if (!report) return false;
  return report.hasIdToken && report.audienceMatchesProject && report.issuerMatchesProject && !report.isTokenExpired;
}

export async function inspectAndLogFirebaseAuthSession(
  firebaseUser: User,
  options: {
    attempt: AuthAttemptKind;
    userScopeMode: 'basic_app_auth' | 'google_workspace_oauth';
    workspaceTokenPresent: boolean;
    forceRefresh?: boolean;
  },
): Promise<AuthTokenDiagnosticsReport | null> {
  try {
    const tokenResult = await firebaseUser.getIdTokenResult(Boolean(options.forceRefresh));
    const report = buildTokenClaimsDiagnosticSummary({
      attempt: options.attempt,
      uid: firebaseUser.uid,
      email: firebaseUser.email,
      emailVerified: firebaseUser.emailVerified,
      signInProvider: tokenResult.signInProvider,
      claims: tokenResult.claims as Record<string, unknown>,
      authTime: tokenResult.authTime,
      issuedAtTime: tokenResult.issuedAtTime,
      expirationTime: tokenResult.expirationTime,
      hasIdToken: isValidJwtShape(tokenResult.token),
      userScopeMode: options.userScopeMode,
      workspaceTokenPresent: options.workspaceTokenPresent,
    });

    // Log only non-secret claim metadata and scope mode (never log raw JWT/OAuth tokens).
    console.info('[AuthDiagnostics]', report);
    return report;
  } catch (err) {
    console.warn('[AuthDiagnostics] Nie udało się odczytać roszczeń tokenu Firebase:', err);
    return null;
  }
}
