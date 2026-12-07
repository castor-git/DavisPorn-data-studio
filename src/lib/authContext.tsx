import {GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, User} from 'firebase/auth';
import {createContext, ReactNode, useCallback, useContext, useEffect, useState} from 'react';
import {setAuthTokenProvider} from '../api';
import {auth, googleAuthProvider} from './firebase';

// In-memory cache only for the Google Workspace OAuth access token (never localStorage/sessionStorage).
let cachedWorkspaceToken: string | null = null;

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authError: string | null;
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
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(cachedWorkspaceToken);

  const getIdToken = useCallback(async () => {
    const cur = auth.currentUser;
    if (!cur) return null;
    return cur.getIdToken();
  }, []);

  useEffect(() => {
    setAuthTokenProvider(getIdToken);
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      if (!firebaseUser) {
        cachedWorkspaceToken = null;
        setWorkspaceToken(null);
      } else {
        setWorkspaceToken(cachedWorkspaceToken);
      }
      setUser(firebaseUser);
      setLoading(false);
    });
    return () => unsub();
  }, [getIdToken]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedWorkspaceToken = credential.accessToken;
        setWorkspaceToken(credential.accessToken);
      }
    } catch (err) {
      const msg = (err as Error).message || 'Logowanie przez Google nie powiodło się.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const connectWorkspace = useCallback(async () => {
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken || null;
      if (!token) {
        throw new Error('Nie udało się uzyskać tokenu dostępu Google Workspace.');
      }
      cachedWorkspaceToken = token;
      setWorkspaceToken(token);
      return token;
    } catch (err) {
      const msg = (err as Error).message || 'Autoryzacja Google Workspace nie powiodła się.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const clearWorkspaceToken = useCallback(() => {
    cachedWorkspaceToken = null;
    setWorkspaceToken(null);
  }, []);

  const logout = useCallback(async () => {
    cachedWorkspaceToken = null;
    setWorkspaceToken(null);
    await signOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authError,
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
