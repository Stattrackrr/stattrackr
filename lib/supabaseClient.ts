import { createClient } from '@supabase/supabase-js'

// Access NEXT_PUBLIC_ vars directly - they're injected at build time
// These should always be present - if not, it's a configuration error
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// Validate that required env vars are present
// NEXT_PUBLIC_ vars are injected at build time, so this check should pass
if (!supabaseUrl || !supabaseAnonKey) {
  const errorMsg = 'Missing Supabase environment variables (NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY). Please check your configuration.';
  if (typeof window !== 'undefined') {
    console.error(errorMsg);
  }
  // Throw error to fail fast - these are required
  throw new Error(errorMsg);
}

const isBrowser = typeof window !== 'undefined'
/**
 * Every tab shares one stored session. Supabase refresh tokens are single-use: tabs holding their own
 * copies invalidate each other on the first refresh. With one store, the client's cross-tab lock lets
 * one tab refresh and the others read the new token.
 */
const AUTH_NAMESPACE = 'stattrackr'
/** Earlier builds kept a copy of the session per tab under these; migrated once, then removed. */
const LEGACY_TAB_NAMESPACE_SESSION_KEY = 'stattrackr_tab_namespace'
const LEGACY_TAB_NAMESPACE_LIST_KEY = 'stattrackr_tab_namespaces'
const PERSISTENT_STORAGE_KEY = 'sb-auth-token'
const SESSION_STORAGE_KEY = 'sb-session-token'
const SIGNED_OUT_FLAG_KEY = 'stattrackr_signed_out'

type StorageAdapter = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const maybeDom = error as DOMException
  return maybeDom.name === 'QuotaExceededError' || maybeDom.code === 22 || maybeDom.code === 1014
}

const PREFERENCE_KEYS = new Set([
  'theme',
  'oddsFormat',
  SIGNED_OUT_FLAG_KEY,
  'stattrackr_remember_me',
  'stattrackr_google_login',
  'stattrackr_login_redirect',
  LEGACY_TAB_NAMESPACE_LIST_KEY,
])

function isProtectedLocalKey(key: string, namespace: string, targetKey: string): boolean {
  if (key === targetKey) return true
  if (PREFERENCE_KEYS.has(key)) return true
  if (key.startsWith(`${namespace}:`)) return true
  return false
}

function localStorageEntriesBySize(namespace: string, targetKey: string): Array<{ key: string; size: number }> {
  const entries: Array<{ key: string; size: number }> = []
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i)
    if (!key || isProtectedLocalKey(key, namespace, targetKey)) continue
    const size = window.localStorage.getItem(key)?.length ?? 0
    entries.push({ key, size })
  }
  entries.sort((a, b) => b.size - a.size)
  return entries
}

function setLocalStorageWithQuotaRecovery(namespace: string, key: string, value: string) {
  const targetKey = `${namespace}:${key}`
  const write = () => window.localStorage.setItem(targetKey, value)
  try {
    write()
    return
  } catch (error) {
    if (!isQuotaExceededError(error)) throw error
  }

  // Props and player-log caches are disposable. Drop the largest first until the session fits.
  for (const entry of localStorageEntriesBySize(namespace, targetKey)) {
    try {
      window.localStorage.removeItem(entry.key)
    } catch {
      // ignore
    }
    try {
      write()
      return
    } catch (error) {
      if (!isQuotaExceededError(error)) throw error
    }
  }
}

const isSignedOutFlagSet = (): boolean => {
  if (!isBrowser) return false
  try {
    return window.sessionStorage.getItem(SIGNED_OUT_FLAG_KEY) === '1'
  } catch {
    return false
  }
}

const markSignedOutFlag = () => {
  if (!isBrowser) return
  try {
    window.sessionStorage.setItem(SIGNED_OUT_FLAG_KEY, '1')
    window.localStorage.removeItem(SIGNED_OUT_FLAG_KEY)
  } catch {
    // ignore
  }
}

const clearSignedOutFlag = () => {
  if (!isBrowser) return
  try {
    window.sessionStorage.removeItem(SIGNED_OUT_FLAG_KEY)
    window.localStorage.removeItem(SIGNED_OUT_FLAG_KEY)
  } catch {
    // ignore
  }
}

const createNamespacedStorage = (storage: Storage, namespace: string, recoverQuota = false): StorageAdapter => ({
  getItem: (key: string) => storage.getItem(`${namespace}:${key}`),
  setItem: (key: string, value: string) => {
    // Any fresh auth write means the user signed in again — allow session persistence.
    if (
      key === PERSISTENT_STORAGE_KEY ||
      key === SESSION_STORAGE_KEY
    ) {
      clearSignedOutFlag()
    }
    if (recoverQuota && isBrowser && storage === window.localStorage) {
      setLocalStorageWithQuotaRecovery(namespace, key, value)
      return
    }
    storage.setItem(`${namespace}:${key}`, value)
  },
  removeItem: (key: string) => storage.removeItem(`${namespace}:${key}`),
})

const cleanupNamespace = (namespace: string) => {
  if (!isBrowser) return
  window.localStorage.removeItem(`${namespace}:${PERSISTENT_STORAGE_KEY}`)
  window.localStorage.removeItem(`${namespace}:${SESSION_STORAGE_KEY}`)
}

const legacyTabNamespaces = (): string[] => {
  const raw = window.localStorage.getItem(LEGACY_TAB_NAMESPACE_LIST_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/**
 * One-time move from per-tab sessions: adopt this tab's own session (else the newest tab's) into the
 * shared store unless the user just signed out, then remove every per-tab copy.
 */
const migrateLegacyTabSessions = () => {
  if (!isBrowser) return
  try {
    const own = window.sessionStorage.getItem(LEGACY_TAB_NAMESPACE_SESSION_KEY)
    const listed = legacyTabNamespaces()
    if (!own && !listed.length) return
    const sharedKey = `${AUTH_NAMESPACE}:${PERSISTENT_STORAGE_KEY}`
    if (!window.localStorage.getItem(sharedKey) && !isSignedOutFlagSet()) {
      const candidates = [own, ...[...listed].reverse()].filter((ns): ns is string => Boolean(ns))
      const token = candidates.map((ns) => window.localStorage.getItem(`${ns}:${PERSISTENT_STORAGE_KEY}`)).find(Boolean)
      if (token) setLocalStorageWithQuotaRecovery(AUTH_NAMESPACE, PERSISTENT_STORAGE_KEY, token)
    }
    for (const ns of new Set([own, ...listed])) if (ns) cleanupNamespace(ns)
    window.localStorage.removeItem(LEGACY_TAB_NAMESPACE_LIST_KEY)
    window.sessionStorage.removeItem(LEGACY_TAB_NAMESPACE_SESSION_KEY)
  } catch {
    // A failed move only means signing in again.
  }
}

migrateLegacyTabSessions()

/** Drop the stored session (shared by every tab, so all of them sign out). */
const clearAuthTokens = () => {
  if (!isBrowser) return
  cleanupNamespace(AUTH_NAMESPACE)
  try {
    window.sessionStorage.removeItem('st_viewer_profile_v1')
  } catch {
    // ignore
  }
}

if (isBrowser && window.localStorage.getItem(`${AUTH_NAMESPACE}:${PERSISTENT_STORAGE_KEY}`)) {
  try {
    window.localStorage.removeItem(SIGNED_OUT_FLAG_KEY)
  } catch {
    // ignore
  }
}

const persistentStorage = isBrowser
  ? createNamespacedStorage(window.localStorage, AUTH_NAMESPACE, true)
  : undefined

const sessionOnlyStorage = isBrowser
  ? createNamespacedStorage(window.sessionStorage, AUTH_NAMESPACE)
  : undefined

if (supabaseUrl !== 'https://placeholder.supabase.co') {
  if (process.env.NODE_ENV === 'development') {
    console.log('✅ Supabase client initialized:', {
      url: supabaseUrl,
      keyLength: supabaseAnonKey.length,
      namespace: isBrowser ? AUTH_NAMESPACE : 'server',
    });
  }
} else if (isBrowser && process.env.NODE_ENV === 'development') {
  console.warn('⚠️ Supabase URL not configured. Please set NEXT_PUBLIC_SUPABASE_URL in your .env.local file.');
}

// Only suppress Supabase auth errors during build phase, not at runtime
// This prevents build failures from known Supabase client initialization issues
// but does not hide runtime errors which are important for debugging
const isBuildPhase = typeof process !== 'undefined' && 
  (process.env.NEXT_PHASE === 'phase-production-build' || 
   process.env.NODE_ENV === 'production' && !process.env.VERCEL);

// Store original console methods at module level for restoration later
let originalConsoleError: typeof console.error | null = null;
let originalConsoleWarn: typeof console.warn | null = null;

if (!isBrowser && isBuildPhase) {
  // Only during build: suppress known Supabase auth errors that occur during static generation
  // These errors are expected when Supabase client initializes during build without a session
  originalConsoleError = console.error;
  originalConsoleWarn = console.warn;
  
  const isKnownSupabaseBuildError = (args: any[]): boolean => {
    const message = args[0]?.toString() || '';
    const errorObj = typeof args[0] === 'object' ? args[0] : null;
    const errorMessage = errorObj?.message || errorObj?.error_description || '';
    
    // Only suppress specific known Supabase build-time errors
    return (
      (message.includes('Invalid Refresh Token') || 
       message.includes('Refresh Token Not Found') ||
       message.includes('AuthApiError')) &&
      (message.includes('build') || errorMessage.includes('build'))
    );
  };

  console.error = (...args: any[]) => {
    if (isKnownSupabaseBuildError(args)) {
      // Only suppress known build-time Supabase errors
      return;
    }
    originalConsoleError!.apply(console, args);
  };
  
  console.warn = (...args: any[]) => {
    if (isKnownSupabaseBuildError(args)) {
      return;
    }
    originalConsoleWarn!.apply(console, args);
  };
}

const AUTH_FETCH_TIMEOUT_MS = 15000;

/**
 * Safari/iOS Web Locks can deadlock while a background token refresh hangs.
 * Auth storage is already tab-namespaced, so an in-process lock is enough.
 */
function createInProcessLock() {
  const chain = new Map<string, Promise<unknown>>();
  return async function inProcessLock<R>(
    name: string,
    _acquireTimeout: number,
    fn: () => Promise<R>,
  ): Promise<R> {
    const previous = chain.get(name) ?? Promise.resolve();
    let release = () => {};
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    chain.set(
      name,
      previous.then(() => current).catch(() => current),
    );
    try {
      await previous.catch(() => undefined);
      return await fn();
    } finally {
      release();
    }
  };
}

const fetchWithTimeout: typeof fetch = (input, init) => {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const isAuthRequest = url.includes('/auth/v1/');
  if (!isAuthRequest) {
    return fetch(input, init);
  }

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), AUTH_FETCH_TIMEOUT_MS);
  const userSignal = init?.signal;
  if (userSignal) {
    if (userSignal.aborted) {
      timeoutController.abort();
    } else {
      userSignal.addEventListener('abort', () => timeoutController.abort(), { once: true });
    }
  }
  return fetch(input, { ...init, signal: timeoutController.signal }).finally(() => {
    clearTimeout(timeoutId);
  });
};

function isStaleRefreshTokenError(message: string, name?: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('invalid refresh token') ||
    lower.includes('refresh token not found') ||
    (name === 'AuthApiError' && lower.includes('refresh token'))
  );
}

function isAuthNetworkError(message: string, name?: string): boolean {
  const lower = message.toLowerCase();
  return (
    name === 'TypeError' ||
    name === 'AbortError' ||
    lower.includes('load failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed')
  );
}

// Auth config - completely disabled during build/server
const authConfig = isBrowser ? {
  persistSession: true,
  storageKey: PERSISTENT_STORAGE_KEY,
  storage: persistentStorage,
  autoRefreshToken: true,
  detectSessionInUrl: true,
  flowType: 'pkce' as const,
  lock: createInProcessLock(),
} : {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
  // No storage during build - prevents refresh token errors
  storage: undefined,
};

// Browser singleton on window so all chunks share one client (avoids "Multiple GoTrueClient instances")
const WIN_SUPABASE_KEY = '__STATTACKR_SUPABASE_CLIENT__';

function getBrowserSupabase(): ReturnType<typeof createClient> | null {
  if (typeof window !== 'undefined' && (window as unknown as Record<string, unknown>)[WIN_SUPABASE_KEY]) {
    return (window as unknown as Record<string, unknown>)[WIN_SUPABASE_KEY] as ReturnType<typeof createClient>;
  }
  return null;
}

function setBrowserSupabase(client: ReturnType<typeof createClient>) {
  if (typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>)[WIN_SUPABASE_KEY] = client;
  }
}

// Only enable autoRefreshToken in browser - during build/server there's no session to refresh
// Wrap in try-catch to suppress any initialization errors during build
let supabase: ReturnType<typeof createClient>;
try {
  if (isBrowser) {
    const existing = getBrowserSupabase();
    if (existing) {
      supabase = existing;
    } else {
      supabase = createClient(supabaseUrl, supabaseAnonKey, {
        auth: authConfig,
        global: {
          fetch: fetchWithTimeout,
        },
      });
      setBrowserSupabase(supabase);
      // Set up error handler only for the client we just created (avoid duplicate listeners)
      if (typeof window !== 'undefined') {
        window.addEventListener('unhandledrejection', (event) => {
      const error = event.reason;
      const errorMessage = error?.message || error?.toString() || '';
      
      // Only clear tokens for a stale refresh. A generic "Load failed" must not wipe a valid login.
      if (isStaleRefreshTokenError(errorMessage, error?.name)) {
        event.preventDefault();
        if (persistentStorage) {
          persistentStorage.removeItem(PERSISTENT_STORAGE_KEY);
        }
        if (sessionOnlyStorage) {
          sessionOnlyStorage.removeItem(SESSION_STORAGE_KEY);
        }
        return;
      }
      if (isAuthNetworkError(errorMessage, error?.name)) {
        event.preventDefault();
        return;
      }
    });
    
    // Also suppress console errors for auth errors
    const originalConsoleError = console.error;
    console.error = (...args: any[]) => {
      const message = args[0]?.toString() || '';
      const errorObj = typeof args[0] === 'object' ? args[0] : null;
      const errorMessage = errorObj?.message || errorObj?.error_description || '';
      
      // Suppress refresh token errors and network errors in console
      if (
        message.includes('Invalid Refresh Token') ||
        message.includes('Refresh Token Not Found') ||
        message.includes('AuthApiError') ||
        message.includes('Failed to fetch') ||
        message.includes('NetworkError') ||
        message.includes('Network request failed') ||
        errorMessage.includes('refresh') ||
        errorMessage.includes('token') ||
        errorMessage.includes('Failed to fetch') ||
        errorMessage.includes('NetworkError')
      ) {
        // Silently ignore - user just needs to log in again or check network/Supabase config
        return;
      }
      originalConsoleError.apply(console, args);
    };
    
    // Override getSession to handle errors gracefully
    const originalGetSession = supabase.auth.getSession.bind(supabase.auth);
    supabase.auth.getSession = async () => {
      try {
        return await originalGetSession();
      } catch (error: any) {
        // If it's a refresh token error or network error, clear storage and return null session
        if (isStaleRefreshTokenError(error?.message || '', error?.name)) {
          if (persistentStorage) {
            persistentStorage.removeItem(PERSISTENT_STORAGE_KEY);
          }
          if (sessionOnlyStorage) {
            sessionOnlyStorage.removeItem(SESSION_STORAGE_KEY);
          }
          return { data: { session: null }, error: null };
        }
        if (isAuthNetworkError(error?.message || '', error?.name)) {
          return { data: { session: null }, error: null };
        }
        throw error;
      }
    };

      }
    }

    // Patch once per browser context (including when reusing the window singleton).
    const WIN_SIGNOUT_PATCHED = '__STATTACKR_SIGNOUT_PATCHED__';
    if (!(window as unknown as Record<string, unknown>)[WIN_SIGNOUT_PATCHED]) {
      const originalSignOut = supabase.auth.signOut.bind(supabase.auth);
      supabase.auth.signOut = async (options) => {
        const result = await originalSignOut(options);
        markSignedOutFlag();
        clearAuthTokens();
        void import('@/lib/profileSubscriptionGate')
          .then((m) => m.invalidateViewerProfileCache())
          .catch(() => {});
        return result;
      };
      (window as unknown as Record<string, unknown>)[WIN_SIGNOUT_PATCHED] = true;
    }
  } else {
    supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: authConfig,
    });
  }
} catch (error: any) {
  // During build, create a minimal client that won't cause errors
  if (!isBrowser && (error?.message?.includes('refresh') || error?.message?.includes('token'))) {
    supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storage: undefined,
      },
      global: {
        fetch: () => Promise.reject(new Error('Supabase not available during build')),
      },
    });
  } else {
    throw error;
  }
}

// Session-only export: same client as supabase to avoid "Multiple GoTrueClient instances" in the same browser context.
// Callers (e.g. useSessionManager) still check both persistent and session storage via the single client's getSession.
function getSupabaseSessionOnly(): ReturnType<typeof createClient> {
  return supabase;
}

const supabaseSessionOnly = supabase;

// Restore console methods after client creation
if (!isBrowser && originalConsoleError && originalConsoleWarn) {
  // Keep error suppression active during build to catch async errors
  // The suppression will remain until the module is fully loaded
  setTimeout(() => {
    console.error = originalConsoleError!;
    console.warn = originalConsoleWarn!;
  }, 0);
}

/** Explicit logout helper used by UI — same cleanup as the patched signOut. */
async function signOutFully(
  options: { scope?: 'global' | 'local' | 'others' } = { scope: 'local' },
) {
  const result = await supabase.auth.signOut(options);
  // Patched signOut already clears namespaces; keep this as a safe second pass.
  markSignedOutFlag();
  clearAuthTokens();
  return result;
}

export { supabase, supabaseSessionOnly, getSupabaseSessionOnly, signOutFully };

// Types for the database schema
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      bets: {
        Row: {
          id: string
          user_id: string
          date: string
          sport: string
          market: string | null
          selection: string
          stake: number
          currency: string
          odds: number
          result: 'win' | 'loss' | 'void'
          created_at: string
          player_id?: string | null
          player_name?: string | null
          team?: string | null
          opponent?: string | null
          stat_type?: string | null
          line?: number | null
          over_under?: 'over' | 'under' | null
          actual_value?: number | null
          game_date?: string | null
          status?: 'pending' | 'settled' | null
          bookmaker?: string | null
        }
        Insert: {
          id?: string
          user_id: string
          date: string
          sport: string
          market?: string | null
          selection: string
          stake: number
          currency: string
          odds: number
          result: 'win' | 'loss' | 'void'
          created_at?: string
          player_id?: string | null
          player_name?: string | null
          team?: string | null
          opponent?: string | null
          stat_type?: string | null
          line?: number | null
          over_under?: 'over' | 'under' | null
          actual_value?: number | null
          game_date?: string | null
          status?: 'pending' | 'settled' | null
          bookmaker?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          date?: string
          sport?: string
          market?: string | null
          selection?: string
          stake?: number
          currency?: string
          odds?: number
          result?: 'win' | 'loss' | 'void'
          created_at?: string
          player_id?: string | null
          player_name?: string | null
          team?: string | null
          opponent?: string | null
          stat_type?: string | null
          line?: number | null
          over_under?: 'over' | 'under' | null
          actual_value?: number | null
          game_date?: string | null
          status?: 'pending' | 'settled' | null
        }
      }
      official_picks_bets: {
        Row: {
          id: string
          date: string
          sport: string
          market: string | null
          selection: string
          stake_units: number
          odds: number
          result: 'win' | 'loss' | 'void' | 'pending'
          bookmaker: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          date: string
          sport?: string
          market?: string | null
          selection: string
          stake_units?: number
          odds: number
          result?: 'win' | 'loss' | 'void' | 'pending'
          bookmaker?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          date?: string
          sport?: string
          market?: string | null
          selection?: string
          stake_units?: number
          odds?: number
          result?: 'win' | 'loss' | 'void' | 'pending'
          bookmaker?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      tracked_props: {
        Row: {
          id: string
          user_id: string
          player_id: string
          player_name: string
          team: string
          stat_type: string
          line: number
          over_under: 'over' | 'under'
          game_date: string
          opponent: string | null
          status: 'pending' | 'hit' | 'missed' | 'void'
          actual_value: number | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          player_id: string
          player_name: string
          team: string
          stat_type: string
          line: number
          over_under: 'over' | 'under'
          game_date: string
          opponent?: string | null
          status?: 'pending' | 'hit' | 'missed' | 'void'
          actual_value?: number | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          player_id?: string
          player_name?: string
          team?: string
          stat_type?: string
          line?: number
          over_under?: 'over' | 'under'
          game_date?: string
          opponent?: string | null
          status?: 'pending' | 'hit' | 'missed' | 'void'
          actual_value?: number | null
          created_at?: string
          updated_at?: string
        }
      }
      chat_rooms: {
        Row: {
          id: string
          slug: string
          name: string
          description: string | null
          is_premium: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          slug: string
          name: string
          description?: string | null
          is_premium?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          slug?: string
          name?: string
          description?: string | null
          is_premium?: boolean
          created_at?: string
          updated_at?: string
        }
      }
      chat_messages: {
        Row: {
          id: string
          room_id: string
          user_id: string
          body: string
          display_name: string
          avatar_url: string | null
          reply_to_message_id: string | null
          pinned_at: string | null
          pinned_by: string | null
          edited_at: string | null
          created_at: string
          updated_at: string
          deleted_at: string | null
          deleted_by: string | null
        }
        Insert: {
          id?: string
          room_id: string
          user_id?: string
          body: string
          display_name?: string
          avatar_url?: string | null
          reply_to_message_id?: string | null
          pinned_at?: string | null
          pinned_by?: string | null
          edited_at?: string | null
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
        }
        Update: {
          id?: string
          room_id?: string
          user_id?: string
          body?: string
          display_name?: string
          avatar_url?: string | null
          reply_to_message_id?: string | null
          pinned_at?: string | null
          pinned_by?: string | null
          edited_at?: string | null
          created_at?: string
          updated_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
        }
      }
      chat_message_reactions: {
        Row: {
          id: string
          message_id: string
          user_id: string
          emoji: string
          created_at: string
        }
        Insert: {
          id?: string
          message_id: string
          user_id?: string
          emoji: string
          created_at?: string
        }
        Update: {
          id?: string
          message_id?: string
          user_id?: string
          emoji?: string
          created_at?: string
        }
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      soft_delete_chat_message: {
        Args: {
          target_message_id: string
        }
        Returns: {
          id: string
          room_id: string
          user_id: string
          body: string
          display_name: string
          avatar_url: string | null
          reply_to_message_id: string | null
          pinned_at: string | null
          pinned_by: string | null
          edited_at: string | null
          created_at: string
          updated_at: string
          deleted_at: string | null
          deleted_by: string | null
        }
      }
      toggle_chat_message_pin: {
        Args: {
          target_message_id: string
        }
        Returns: {
          id: string
          room_id: string
          user_id: string
          body: string
          display_name: string
          avatar_url: string | null
          reply_to_message_id: string | null
          pinned_at: string | null
          pinned_by: string | null
          edited_at: string | null
          created_at: string
          updated_at: string
          deleted_at: string | null
          deleted_by: string | null
        }
      }
      edit_chat_message: {
        Args: {
          target_message_id: string
          next_body: string
        }
        Returns: {
          id: string
          room_id: string
          user_id: string
          body: string
          display_name: string
          avatar_url: string | null
          reply_to_message_id: string | null
          pinned_at: string | null
          pinned_by: string | null
          edited_at: string | null
          created_at: string
          updated_at: string
          deleted_at: string | null
          deleted_by: string | null
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
  }
}
