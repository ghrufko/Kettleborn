import type { StateCreator } from 'zustand';
import type { AppStore, SyncSlice, SyncStatus } from './types';
import { getDatabase } from '../services/db';
import { contentEngine } from '../../engines/content';
import { LOCAL_USER_ID } from '../constants/localUser';
import { onHuntEnded, syncOnce, SyncScheduler, type SyncTransport } from '../services/sync/engine';
import { enableAndSeed, enableForRestore, type QueueConnection } from '../services/sync/outbox';
import { decideLink, type LinkDecision } from '../services/sync/linking';
import { classifySyncError } from '../services/sync/cloudStatus';
import { listOpenConflicts, resolveConflict as resolveConflictInDb } from '../services/sync/conflicts';
import { getAccountDeleter, getSyncTransport, isSyncFeatureEnabled } from '../services/sync/runtime';
import { unlinkAfterAccountDeletion } from '../services/sync/accountData';
import { rebuildTotals } from '../services/projections/rebuild';
import { loadProjectionInput } from '../services/projections/load';

/**
 * Cloud Save P8 — the store side of sync: which account this install
 * belongs to (D4/D10), running sync passes, and what the screens show
 * (pending XP, last sync, conflicts, notices). With the feature flag off
 * every action is a no-op and `sync.decision` stays 'off'.
 */

const INITIAL: SyncStatus = {
  decision: 'off',
  syncing: false,
  linked: false,
  lastSyncedAt: null,
  pendingXP: 0,
  unsyncedChanges: 0,
  blockedReason: null,
  conflicts: [],
  notices: [],
  lastError: null,
  lastErrorKind: null,
  quarantined: 0,
};

function huntsTotalByMonster(): Record<string, number> {
  return Object.fromEntries(contentEngine.getAllMonsters().map((m) => [m.id, m.hunts.length]));
}

export const createSyncSlice: StateCreator<AppStore, [], [], SyncSlice> = (set, get) => {
  let scheduler: SyncScheduler | null = null;
  let authUserId: string | null = null;

  const patch = (p: Partial<SyncStatus>) => set((s) => ({ sync: { ...s.sync, ...p } }));

  /**
   * A pass skipped because a hunt was in progress (the hunt screen blocks sync, D5) is
   * run as soon as the hunt ends — when its result is saved or the screen closes —
   * instead of waiting for the next trigger.
   */
  let deferredForHunt = false;
  onHuntEnded(() => {
    if (!deferredForHunt || !scheduler) return;
    deferredForHunt = false;
    scheduler.request();
  });

  /** Foreground / focus / back-online often fire together: one pass for the burst. */
  const SOON_MS = 400;
  let soonTimer: ReturnType<typeof setTimeout> | null = null;

  /** Reloads every slice the sync can change (all read from SQLite). */
  const reloadLocalData = async () => {
    const s = get();
    await s.initializeUser?.();
    await s.initializeChronicle?.();
    await s.loadAllMonsterProgress?.();
    await s.loadAchievements?.();
    await s.loadEquipment?.();
    await s.initializeSettings?.();
    await s.loadTimerPresets?.();
    await s.loadCustomWorkouts?.();
  };

  /**
   * Signed in, but the account lookup failed (decision still 'checking'): look it up again.
   * Called by every sync request, so reconnecting, foregrounding, the minute timer and
   * "Try Again" recover without an app restart. One lookup at a time.
   */
  let rechecking = false;
  /** The account whose lookup (decideLink in handleAuthUser) is running right now. */
  let decidingFor: string | null = null;
  const recheckIfUndecided = () => {
    const userId = authUserId;
    if (rechecking || !userId || decidingFor === userId || !isSyncFeatureEnabled() || get().sync.decision !== 'checking') return;
    rechecking = true;
    void get()
      .handleAuthUser(userId)
      .catch(() => undefined)
      .finally(() => {
        rechecking = false;
      });
  };

  /**
   * Right before acting on a link offer: decides again against this install and the
   * account as they are now. If the answer changed, shows the new one and returns false.
   */
  const stillDecided = async (db: QueueConnection, allowed: LinkDecision[]): Promise<boolean> => {
    const transport = getSyncTransport();
    const userId = authUserId;
    if (!transport || !userId) return false;
    const decision = await decideLink(db, transport, LOCAL_USER_ID, userId);
    if (authUserId !== userId) return false; // the account changed while deciding
    if (allowed.includes(decision)) return true;
    patch({ decision });
    await get().refreshSyncStatus();
    return false;
  };

  const startScheduler = () => {
    const transport = getSyncTransport();
    if (!transport) return;
    scheduler?.stop();
    // The transport uses whatever session the client holds when each call is made. A pass
    // still running after a sign-out (and a sign-in to another account) must not upload this
    // install's queue to, or download into it from, that other account: every call checks
    // the account this scheduler was started for is still the signed-in one.
    const owner = authUserId;
    const ownerCheck = () => {
      if (owner === null || authUserId !== owner) throw new Error('Not signed in to the linked account; sync paused');
    };
    const guarded: SyncTransport = {
      push: async (device, items) => {
        ownerCheck();
        return transport.push(device, items);
      },
      pull: async (cursor, limit) => {
        ownerCheck();
        return transport.pull(cursor, limit);
      },
      accountStatus: async () => {
        ownerCheck();
        return transport.accountStatus();
      },
    };
    const mine: SyncScheduler = new SyncScheduler(
      async () => {
        patch({ syncing: true });
        try {
          const db = (await getDatabase()) as unknown as QueueConnection;
          return await syncOnce(db, guarded, LOCAL_USER_ID, huntsTotalByMonster());
        } finally {
          patch({ syncing: false });
        }
      },
      (outcome) => {
        if (scheduler !== mine) return; // a stopped scheduler's last pass: its account is no longer the current one
        void (async () => {
          if (outcome instanceof Error) {
            patch({ lastError: outcome.message, lastErrorKind: classifySyncError(outcome.message) });
          } else {
            if (outcome.skipped === 'hunt_active') deferredForHunt = true;
            patch({ lastError: null, lastErrorKind: null });
            if (outcome.pulled > 0 || outcome.pushed > 0) await reloadLocalData();
          }
          await get().refreshSyncStatus();
        })();
      }
    );
    scheduler = mine;
    mine.request();
  };

  return {
    sync: INITIAL,

    handleAuthUser: async (userId: string | null) => {
      authUserId = userId;
      const transport = getSyncTransport();
      if (!isSyncFeatureEnabled() || !transport) {
        patch({ decision: 'off' });
        return;
      }
      if (userId === null) {
        // D10: signing out pauses sync; local data and the queue stay.
        scheduler?.stop();
        scheduler = null;
        patch({ decision: 'signed_out' });
        await get().refreshSyncStatus();
        return;
      }
      // Until the account has been looked up, nothing about the previous state applies. If the
      // lookup fails (offline, server error, expired sign-in), 'checking' stays, the error says
      // why, and the next sync request (foreground, back online, the minute timer, "Try Again")
      // looks it up again — see recheckIfUndecided.
      // A scheduler still running belongs to the previous account (A → B without a sign-out in
      // between): stop it now rather than let it retry against an account it no longer owns.
      scheduler?.stop();
      scheduler = null;
      patch({ decision: 'checking', lastError: null, lastErrorKind: null });
      decidingFor = userId;
      try {
        const db = (await getDatabase()) as unknown as QueueConnection;
        let decision: Awaited<ReturnType<typeof decideLink>>;
        try {
          decision = await decideLink(db, transport, LOCAL_USER_ID, userId);
        } finally {
          if (decidingFor === userId) decidingFor = null;
        }
        if (authUserId !== userId) return; // the account changed while deciding: the newer call decides
        patch({ decision, lastError: null, lastErrorKind: null });
        if (decision === 'resume') startScheduler();
        if (decision === 'auto_link') await get().confirmLink();
      } catch (error) {
        if (authUserId !== userId) return;
        const message = (error as Error).message;
        patch({ lastError: message, lastErrorKind: classifySyncError(message) });
      }
      await get().refreshSyncStatus();
    },

    confirmLink: async () => {
      // Only when the account is empty (D4): never offered, and never allowed, after 'refused'.
      if (!authUserId || !getSyncTransport() || !['offer_link', 'auto_link'].includes(get().sync.decision)) return;
      const db = (await getDatabase()) as unknown as QueueConnection;
      // The offer may be old (the button stays after "Not now"): another device may have
      // backed up to this account since. Re-checked against the account as it is now.
      if (!(await stillDecided(db, ['offer_link', 'auto_link']))) return;
      await enableAndSeed(db, LOCAL_USER_ID, authUserId);
      patch({ decision: 'resume' });
      startScheduler();
    },

    confirmRestore: async () => {
      // Only when this install has no progress (D4).
      if (!authUserId || !getSyncTransport() || get().sync.decision !== 'offer_restore') return;
      const db = (await getDatabase()) as unknown as QueueConnection;
      // A restore seeds nothing: a workout recorded on this install since the offer was made
      // would never be uploaded. Re-checked now; with progress here it becomes a combine offer.
      if (!(await stillDecided(db, ['offer_restore']))) return;
      await enableForRestore(db, authUserId);
      patch({ decision: 'resume' });
      startScheduler();
    },

    confirmMerge: async () => {
      // Case B: both sides have progress. Only offered when the histories can be combined
      // exactly (linking.ts mergeBlocker); re-checked here against the account as it is now.
      if (!authUserId || !getSyncTransport() || get().sync.decision !== 'offer_merge') return;
      const db = (await getDatabase()) as unknown as QueueConnection;
      if (!(await stillDecided(db, ['offer_merge']))) return;
      // Same as backing up to an empty account: every local record is queued with its own
      // identity (nothing local is replaced or deleted); the first pass uploads them and
      // then downloads the account's records. Interrupted? The queue and the link persist,
      // and the next pass resumes where it stopped — retries are idempotent.
      await enableAndSeed(db, LOCAL_USER_ID, authUserId);
      patch({ decision: 'resume' });
      startScheduler();
    },

    requestSync: () => {
      if (scheduler) scheduler.request();
      else recheckIfUndecided();
    },

    requestSyncSoon: () => {
      if (soonTimer) return;
      soonTimer = setTimeout(() => {
        soonTimer = null;
        get().requestSync();
      }, SOON_MS);
      // Never keep a process alive on its own (Node); harmless where unref doesn't exist.
      (soonTimer as { unref?: () => void }).unref?.();
    },

    pollSync: () => {
      // The visible-app check: an idle linked install runs one pass (download + any waiting
      // upload); a running pass, a failure backoff or an unlinked install means no request.
      if (scheduler) scheduler.poll();
      else recheckIfUndecided();
    },

    requestSyncIfPending: async () => {
      if (!scheduler) {
        recheckIfUndecided();
        return;
      }
      if (get().sync.syncing) return;
      const db = (await getDatabase()) as unknown as QueueConnection;
      const queued = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE state <> 'quarantined';");
      if ((queued?.n ?? 0) > 0) scheduler.request();
    },

    stopSync: () => {
      scheduler?.stop();
      scheduler = null;
    },

    refreshSyncStatus: async () => {
      const db = (await getDatabase()) as unknown as QueueConnection;
      const state = await db.getFirstAsync<{ last_sync_at: string | null; sync_blocked_reason: string | null; linked_user_id: string | null }>(
        'SELECT last_sync_at, sync_blocked_reason, linked_user_id FROM sync_state WHERE id = 1;'
      );
      const queued = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox;');
      const quarantined = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE state = 'quarantined';");
      const notices = await db.getAllAsync<any>('SELECT * FROM sync_notice WHERE dismissed_at IS NULL ORDER BY id;');
      let pendingXP = 0;
      try {
        pendingXP = rebuildTotals(await loadProjectionInput(LOCAL_USER_ID, huntsTotalByMonster())).pendingXP;
      } catch {
        pendingXP = 0;
      }
      patch({
        linked: (state?.linked_user_id ?? null) !== null,
        lastSyncedAt: state?.last_sync_at ?? null,
        blockedReason: state?.sync_blocked_reason ?? null,
        unsyncedChanges: queued?.n ?? 0,
        quarantined: quarantined?.n ?? 0,
        pendingXP,
        conflicts: await listOpenConflicts(db),
        notices: notices.map((n) => ({ id: n.id, kind: n.kind, data: JSON.parse(n.data_json), createdAt: n.created_at })),
      });
    },

    resolveConflict: async (conflictUuid, choice) => {
      const db = (await getDatabase()) as unknown as QueueConnection;
      await resolveConflictInDb(db, LOCAL_USER_ID, conflictUuid, choice);
      await reloadLocalData();
      await get().refreshSyncStatus();
      scheduler?.request();
    },

    deleteCloudAccount: async () => {
      const deleter = getAccountDeleter();
      if (!isSyncFeatureEnabled() || !deleter) return { ok: false, error: 'Cloud accounts are not available in this build.' };
      scheduler?.stop();
      scheduler = null;
      const result = await deleter();
      if (!result.ok) return result;
      const db = (await getDatabase()) as unknown as QueueConnection;
      await unlinkAfterAccountDeletion(db, LOCAL_USER_ID, huntsTotalByMonster());
      authUserId = null;
      patch({ decision: 'signed_out' });
      await reloadLocalData();
      await get().refreshSyncStatus();
      await get().authSignOut?.();
      return result;
    },

    dismissNotice: async (id) => {
      const db = (await getDatabase()) as unknown as QueueConnection;
      await db.runAsync('UPDATE sync_notice SET dismissed_at = ? WHERE id = ?;', new Date().toISOString(), id);
      await get().refreshSyncStatus();
    },
  };
};
