import { AppState, Platform } from 'react-native';
import { useAppStore } from '../../store';
import { isSupabaseConfigured } from '../supabase/config';
import { createSupabaseTransport } from './supabaseTransport';
import { isSyncFeatureEnabled, setAccountDeleter, setSyncTransport } from './runtime';
import { deleteMyCloudAccount } from '../supabase/account';
import { startSyncTriggers } from './syncTriggers';

let started = false;

/**
 * Called once by App.tsx after local bootstrap succeeds. Does nothing
 * unless the build enables sync (EXPO_PUBLIC_SYNC_ENABLED=true) and
 * Supabase is configured — the public build does neither, so it is inert.
 * Follows the signed-in account (sign-in, sign-out, switch). Each saved
 * workout requests a pass itself (the store slices); the other triggers —
 * foreground, window focus, back online, and a check every 25 s while the
 * app is visible — are in syncTriggers.ts. Failed passes retry on their own
 * with backoff (SyncScheduler); the visible check never cuts a backoff short.
 */
export function startCloudSync(): void {
  if (started || !isSyncFeatureEnabled() || !isSupabaseConfigured()) return;
  started = true;
  setSyncTransport(createSupabaseTransport());
  setAccountDeleter(deleteMyCloudAccount);
  const current = () => useAppStore.getState().authUser?.id ?? null;
  let lastUser: string | null = current();
  void useAppStore.getState().handleAuthUser(lastUser);
  useAppStore.subscribe((state) => {
    const next = state.authUser?.id ?? null;
    if (next !== lastUser) {
      lastUser = next;
      void state.handleAuthUser(next);
    }
  });
  const web = Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  const store = () => useAppStore.getState();
  startSyncTriggers(
    {
      isVisible: () =>
        AppState.currentState === 'active' && (!web || typeof document === 'undefined' || document.visibilityState === 'visible'),
      onForeground: (callback) => {
        AppState.addEventListener('change', (status) => {
          if (status === 'active') callback();
        });
      },
      ...(web
        ? {
            onWindowFocus: (callback: () => void) => window.addEventListener('focus', callback),
            onOnline: (callback: () => void) => window.addEventListener('online', callback),
          }
        : {}),
      setInterval: (callback, ms) => setInterval(callback, ms),
    },
    { requestSyncSoon: () => store().requestSyncSoon(), pollSync: () => store().pollSync() }
  );
}
