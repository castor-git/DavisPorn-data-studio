import {describe, expect, it} from 'vitest';
import {buildTokenClaimsDiagnosticSummary, isValidJwtShape} from '../src/lib/authDiagnostics.ts';
import {inspectBearerJwtStructure} from '../src/middleware/auth.ts';

function encodeSegment(obj: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

describe('authDiagnostics', () => {
  it('detects valid project audience/issuer and basic app scope mode without leaking tokens', () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const report = buildTokenClaimsDiagnosticSummary({
      attempt: 'app_login',
      uid: 'uid-123',
      email: 'user@example.com',
      emailVerified: true,
      signInProvider: 'google.com',
      expectedProjectId: 'merchant-center-1571423735302',
      claims: {
        aud: 'merchant-center-1571423735302',
        iss: 'https://securetoken.google.com/merchant-center-1571423735302',
        sub: 'uid-123',
        exp: futureExp,
        role: 'admin',
      },
      hasIdToken: true,
      userScopeMode: 'basic_app_auth',
      workspaceTokenPresent: false,
    });

    expect(report.audienceMatchesProject).toBe(true);
    expect(report.issuerMatchesProject).toBe(true);
    expect(report.isTokenExpired).toBe(false);
    expect(report.customClaimKeys).toEqual(['role']);
    expect(report.requestedScopes).toEqual(['openid', 'email', 'profile']);
    expect(Object.keys(report)).not.toContain('token');
    expect(Object.keys(report)).not.toContain('accessToken');
  });

  it('flags mismatched project audience and expired tokens while reporting workspace scope mode', () => {
    const pastExp = Math.floor(Date.now() / 1000) - 60;
    const report = buildTokenClaimsDiagnosticSummary({
      attempt: 'workspace_connect',
      uid: 'uid-456',
      email: 'user@example.com',
      emailVerified: true,
      signInProvider: 'google.com',
      expectedProjectId: 'merchant-center-1571423735302',
      claims: {
        aud: 'wrong-project-id',
        iss: 'https://securetoken.google.com/wrong-project-id',
        exp: pastExp,
      },
      hasIdToken: true,
      userScopeMode: 'google_workspace_oauth',
      workspaceTokenPresent: true,
    });

    expect(report.audienceMatchesProject).toBe(false);
    expect(report.issuerMatchesProject).toBe(false);
    expect(report.isTokenExpired).toBe(true);
    expect(report.requestedScopes.length).toBeGreaterThan(3);
    expect(report.workspaceTokenPresent).toBe(true);
  });

  it('validates JWT shapes and rejects malformed or cross-project Bearer tokens before verifyIdToken', () => {
    expect(isValidJwtShape('a.b.c')).toBe(true);
    expect(isValidJwtShape('ya29.oauth-access-token')).toBe(false);
    expect(isValidJwtShape('null')).toBe(false);

    expect(inspectBearerJwtStructure('ya29.invalid', 'gen-lang-client-0769225541')).toMatchObject({
      ok: false,
      code: 'auth/invalid-token-format',
    });

    const wrongProjectJwt = [
      encodeSegment({alg: 'RS256', kid: 'abc123'}),
      encodeSegment({
        aud: 'merchant-center-1571423735302',
        iss: 'https://securetoken.google.com/merchant-center-1571423735302',
        sub: 'uid-1',
      }),
      'sig',
    ].join('.');
    expect(inspectBearerJwtStructure(wrongProjectJwt, 'gen-lang-client-0769225541')).toMatchObject({
      ok: false,
      code: 'auth/project-mismatch',
    });

    const validShapeJwt = [
      encodeSegment({alg: 'RS256', kid: 'abc123'}),
      encodeSegment({
        aud: 'gen-lang-client-0769225541',
        iss: 'https://securetoken.google.com/gen-lang-client-0769225541',
        sub: 'uid-1',
      }),
      'sig',
    ].join('.');
    expect(inspectBearerJwtStructure(validShapeJwt, 'gen-lang-client-0769225541')).toMatchObject({
      ok: true,
      aud: 'gen-lang-client-0769225541',
      sub: 'uid-1',
    });
  });
});
