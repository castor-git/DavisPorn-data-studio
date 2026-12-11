import {GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, User} from 'firebase/auth';
import {createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {setAuthTokenProvider} from '../api';
import {
  type AuthAttemptKind,
  type AuthTokenDiagnosticsReport,
  inspectAndLogFirebaseAuthSession,
  isSessionCompatibleWithProject,
  isValidJwtShape,
} from './authDiagnostics';
import {auth, basicGoogleAuthProvider, googleAuthProvider, popupRedirectResolver} from './firebase';

// In-memory cache only for the Google Workspace OAuth access token (never localStorage/sessionStorage).
let cachedWorkspaceToken: string | null = null;

function formatFirebaseAuthError(err: unknown, fallback: string): string {
  const e = err as {code?: string; message?: string} | null;
  const code = e?.code || '';
  if (code === 'auth/popup-closed-by-user') {
    return 'Okno logowania Google zostało zamknięte przed zakończeniem autoryzacji. Jeśli Google wyświetliło błąd braku uprawnień (403), sprawdź w Google Cloud / Firebase Console ekran zgody OAuth (typ External oraz listę Test users).';
  }
  if (code === 'auth/popup-blocked') {
    return 'Przeglądarka zablokowała wyskakujące okno logowania Google. Zezwól na wyskakujące okna i spróbuj ponownie.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Domena aplikacji nie jest dodana do autoryzowanych domen w Firebase Authentication.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Logowanie kontem Google jest wyłączone w ustawieniach Firebase Authentication tego projektu.';
  }
  if (code === 'auth/argument-error') {
    return 'Wykryto błąd parametrów lub niezgodną sesję Firebase Authentication. Wyloguj się, odśwież stronę i spróbuj zalogować się ponownie przez Google.';
  }
  if (code === 'auth/invalid-credential') {
    return 'Poświadczenia Google są nieprawidłowe lub wygasły. Spróbuj zalogować się ponownie.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Błąd połączenia sieciowego z usługą uwierzytelniania Google/Firebase. Sprawdź połączenie i spróbuj ponownie.';
  }
  return e?.message || fallback;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authError: string | null;
  authDiagnostics: AuthTokenDiagnosticsReport | null;
  workspaceToken: string | null;
  signInWithGoogle: () => Promise<void>;
  connectWorkspace: () => Promise<string | null>;
  clearWorkspaceToken: () => void;
  logout: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({children}: {children: ReactNode}) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authDiagnostics, setAuthDiagnostics] = useState<AuthTokenDiagnosticsReport | null>(null);
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(cachedWorkspaceToken);
  const authChangeSeqRef = useRef(0);

  const getIdToken = useCallback(async () => {
    const cur = auth.currentUser;
    if (!cur) return null;
    try {
      const token = await cur.getIdToken();
      return isValidJwtShape(token) ? token : null;
    } catch {
      return null;
    }
  }, []);

  const logEnhancedSessionDiagnostics = useCallback(
    async (
      firebaseUser: User,
      attempt: AuthAttemptKind,
      userScopeMode: 'basic_app_auth' | 'google_workspace_oauth',
      hasWorkspaceToken: boolean,
      forceRefresh = false,
    ) => {
      const tokenResult = await firebaseUser.getIdTokenResult(forceRefresh);
      const claims = tokenResult.claims as Record<string, unknown>;
      const report = await inspectAndLogFirebaseAuthSession(firebaseUser, {
        attempt,
        userScopeMode,
        workspaceTokenPresent: hasWorkspaceToken,
        forceRefresh,
      });

      const customClaims = Object.fromEntries(
        Object.entries(claims).filter(
          ([key]) =>
            ![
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
            ].includes(key),
        ),
      );

      console.info('[AuthProvider:Diagnostics]', {
        attempt,
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        authenticationScope: {
          mode: userScopeMode,
          scopes: report?.requestedScopes ?? ['openid', 'email', 'profile'],
          workspaceTokenPresent: hasWorkspaceToken,
        },
        projectCheck: {
          expectedProjectId: report?.expectedProjectId ?? null,
          tokenAudience: claims.aud ?? null,
          tokenIssuer: claims.iss ?? null,
          audienceMatchesProject: report?.audienceMatchesProject ?? false,
          issuerMatchesProject: report?.issuerMatchesProject ?? false,
        },
        decodedClaims: {
          aud: claims.aud ?? null,
          iss: claims.iss ?? null,
          sub: claims.sub ?? null,
          email: claims.email ?? null,
          email_verified: claims.email_verified ?? false,
          auth_time: claims.auth_time ?? null,
          iat: claims.iat ?? null,
          exp: claims.exp ?? null,
          signInProvider: tokenResult.signInProvider ?? null,
          customClaims,
          hasCustomClaims: Object.keys(customClaims).length > 0,
        },
      });

      if (report) {
        setAuthDiagnostics(report);
      }
      return report;
    },
    [],
  );

  useEffect(() => {
    setAuthTokenProvider(getIdToken);
    let cancelled = false;
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      const seq = ++authChangeSeqRef.current;
      if (!firebaseUser) {
        cachedWorkspaceToken = null;
        setWorkspaceToken(null);
        setAuthDiagnostics(null);
        setUser(null);
        setLoading(false);
        return;
      }

      const hasWsToken = Boolean(cachedWorkspaceToken);
      const scopeMode = hasWsToken ? 'google_workspace_oauth' : 'basic_app_auth';
      setWorkspaceToken(cachedWorkspaceToken);

      void (async () => {
        try {
          let report = await logEnhancedSessionDiagnostics(firebaseUser, 'session_restore', scopeMode, hasWsToken);
          if (!isSessionCompatibleWithProject(report)) {
            report = await logEnhancedSessionDiagnostics(firebaseUser, 'session_restore', scopeMode, hasWsToken, true);
          }
          if (cancelled || seq !== authChangeSeqRef.current) return;

          if (!isSessionCompatibleWithProject(report)) {
            console.warn('[AuthProvider] Wylogowanie niezgodnej lub wygasłej sesji Firebase przed wywołaniami API.', {
              expectedProjectId: report?.expectedProjectId ?? null,
              tokenAudience: report?.tokenAudience ?? null,
              hasIdToken: report?.hasIdToken ?? false,
            });
            cachedWorkspaceToken = null;
            setWorkspaceToken(null);
            setAuthDiagnostics(null);
            setAuthError('Poprzednia sesja logowania była nieaktualna lub pochodziła z innego projektu. Zaloguj się ponownie.');
            await signOut(auth).catch(() => {});
            if (!cancelled && seq === authChangeSeqRef.current) {
              setUser(null);
              setLoading(false);
            }
            return;
          }

          setUser(firebaseUser);
          setLoading(false);
        } catch (err) {
          if (cancelled || seq !== authChangeSeqRef.current) return;
          console.warn('[AuthProvider:Diagnostics] Błąd odczytu tokenu podczas inicjalizacji sesji:', err);
          cachedWorkspaceToken = null;
          setWorkspaceToken(null);
          setAuthDiagnostics(null);
          setUser(null);
          setLoading(false);
        }
      })();
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [getIdToken, logEnhancedSessionDiagnostics]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, basicGoogleAuthProvider, popupRedirectResolver);
      const report = await logEnhancedSessionDiagnostics(
        result.user,
        'app_login',
        'basic_app_auth',
        Boolean(cachedWorkspaceToken),
      );
      if (!isSessionCompatibleWithProject(report)) {
        await signOut(auth).catch(() => {});
        throw new Error('Otrzymany token uwierzytelniania nie odpowiada bieżącej konfiguracji projektu.');
      }
    } catch (err) {
      console.warn('[AuthProvider:Diagnostics] Nieudana próba logowania do aplikacji:', {
        code: (err as {code?: string})?.code ?? 'unknown',
        scopeMode: 'basic_app_auth',
      });
      const msg = formatFirebaseAuthError(err, 'Logowanie przez Google nie powiodło się.');
      setAuthError(msg);
      throw err;
    }
  }, [logEnhancedSessionDiagnostics]);

  const connectWorkspace = useCallback(async () => {
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider, popupRedirectResolver);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken || null;
      if (!token) {
        throw new Error('Nie udało się uzyskać tokenu dostępu Google Workspace.');
      }
      cachedWorkspaceToken = token;
      setWorkspaceToken(token);
      await logEnhancedSessionDiagnostics(result.user, 'workspace_connect', 'google_workspace_oauth', true);
      return token;
    } catch (err) {
      console.warn('[AuthProvider:Diagnostics] Nieudana próba połączenia Google Workspace:', {
        code: (err as {code?: string})?.code ?? 'unknown',
        scopeMode: 'google_workspace_oauth',
      });
      const msg = formatFirebaseAuthError(err, 'Autoryzacja Google Workspace nie powiodła się.');
      setAuthError(msg);
      throw err;
    }
  }, [logEnhancedSessionDiagnostics]);

  const clearWorkspaceToken = useCallback(() => {
    cachedWorkspaceToken = null;
    setWorkspaceToken(null);
  }, []);

  const logout = useCallback(async () => {
    cachedWorkspaceToken = null;
    setWorkspaceToken(null);
    setAuthDiagnostics(null);
    setAuthError(null);
    await signOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authError,
        authDiagnostics,
        workspaceToken,
        signInWithGoogle,
        connectWorkspace,
        clearWorkspaceToken,
        logout,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
