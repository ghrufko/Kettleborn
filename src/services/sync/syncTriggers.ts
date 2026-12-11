/**
 * When a linked install syncs on its own (besides right after each workout save):
 *
 * - the app comes to the foreground / the browser tab becomes visible,
 * - the browser window gains focus,
 * - the browser comes back online
 *   → one pass for the burst (these often fire together: requestSyncSoon);
 * - every VISIBLE_POLL_MS while the app is visible
 *   → pollSync: one pass only if linked, idle and not backing off after a failure.
 *
 * Nothing runs while the app is hidden or in the background. No React Native
 * import here: appWiring.ts supplies the real AppState / window hooks, tests
 * supply fakes.
 */
export const VISIBLE_POLL_MS = 25_000;

export interface SyncTriggerEnv {
  /** True while the app is in the foreground and (web) the tab is visible. */
  isVisible(): boolean;
  /** Calls back when the app returns to the foreground / the tab becomes visible. */
  onForeground(callback: () => void): void;
  /** Web only: the browser window gains focus. */
  onWindowFocus?(callback: () => void): void;
  /** Web only: the browser comes back online. */
  onOnline?(callback: () => void): void;
  setInterval(callback: () => void, ms: number): unknown;
}

export interface SyncTriggerActions {
  requestSyncSoon(): void;
  pollSync(): void;
}

export function startSyncTriggers(env: SyncTriggerEnv, actions: SyncTriggerActions): void {
  env.onForeground(() => actions.requestSyncSoon());
  env.onWindowFocus?.(() => actions.requestSyncSoon());
  env.onOnline?.(() => actions.requestSyncSoon());
  env.setInterval(() => {
    if (env.isVisible()) actions.pollSync();
  }, VISIBLE_POLL_MS);
}
