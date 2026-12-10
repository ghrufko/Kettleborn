import type { QueueConnection } from './outbox';
import type { SyncTransport } from './engine';

/**
 * Cloud Save P8 — what happens when a signed-in account meets this install
 * (decisions D4, D10). Sync never deletes or replaces local progress.
 *
 * - resume:        this install already belongs to this account.
 * - other_account: it belongs to a different account → no sync.
 * - blocked:       its history could not be reconstructed (C1) → no sync.
 * - offer_link:    account empty, device has progress → ask to back it up.
 * - auto_link:     both empty → link quietly (nothing to lose either way).
 * - offer_restore: device has no progress, account has data → ask to restore.
 * - offer_merge:   both have progress and the histories can be combined
 *                  (mergeBlocker() finds nothing) → ask to combine them.
 * - refused:       both have progress that can't be combined safely; no sync.
 *
 * Combining (Case B, Account milestone): every record keeps its own
 * identity, so the union of both histories is uploaded and downloaded with
 * no duplicates. It is refused — and nothing changes on either side — when
 * either side has a campaign or monster reset (a reset from one history
 * would retroactively void the other history's hunts), or when BOTH sides
 * carry a pre-sync progress baseline (two summarised histories cannot be
 * added together exactly).
 */
export type LinkDecision =
  | 'resume'
  | 'other_account'
  | 'blocked'
  | 'offer_link'
  | 'auto_link'
  | 'offer_restore'
  | 'offer_merge'
  | 'refused';

/** What the server reports about the signed-in account (sync_account_status). */
export interface AccountSummary {
  has_data: boolean;
  /** Added by migration 20261208120000; absent on an older server → combining is not attempted. */
  has_baseline?: boolean;
  has_resets?: boolean;
}

/** Why two histories can't be combined, or null when they can. */
export type MergeBlocker = 'resets' | 'two_baselines' | 'unknown_account';

/** Tables whose rows mean "this install has progress" (default bells and settings don't). */
const PROGRESS_TABLES = [
  'progress_baseline',
  'workout_result',
  'custom_workout',
  'custom_workout_result',
  'timer_preset',
  'timer_result',
  'stopwatch_result',
  'achievement',
  'custom_hunt_preset',
  'progress_reset',
];

export async function localHasProgress(db: QueueConnection, userId: string): Promise<boolean> {
  for (const table of PROGRESS_TABLES) {
    const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?;`, userId);
    if ((row?.n ?? 0) > 0) return true;
  }
  return false;
}

async function count(db: QueueConnection, sql: string, userId: string): Promise<number> {
  return (await db.getFirstAsync<{ n: number }>(sql, userId))?.n ?? 0;
}

/** Whether this install's history and the account's can be combined exactly (see the header). */
export async function mergeBlocker(db: QueueConnection, userId: string, account: AccountSummary): Promise<MergeBlocker | null> {
  if (typeof account.has_baseline !== 'boolean' || typeof account.has_resets !== 'boolean') return 'unknown_account';
  const localResets = await count(db, 'SELECT COUNT(*) AS n FROM progress_reset WHERE user_id = ?;', userId);
  const localEpoch = await count(db, 'SELECT COALESCE(MAX(progression_epoch), 0) AS n FROM user WHERE id = ?;', userId);
  if (account.has_resets || localResets > 0 || localEpoch > 0) return 'resets';
  const localBaseline = await count(db, 'SELECT COUNT(*) AS n FROM progress_baseline WHERE user_id = ?;', userId);
  if (account.has_baseline && localBaseline > 0) return 'two_baselines';
  return null;
}

export async function decideLink(
  db: QueueConnection,
  transport: SyncTransport,
  userId: string,
  authUserId: string
): Promise<LinkDecision> {
  const state = await db.getFirstAsync<{ linked_user_id: string | null; sync_blocked_reason: string | null }>(
    'SELECT linked_user_id, sync_blocked_reason FROM sync_state WHERE id = 1;'
  );
  if (!state) throw new Error('sync_state row missing');
  if (state.linked_user_id === authUserId) return 'resume';
  if (state.linked_user_id !== null) return 'other_account';
  if (state.sync_blocked_reason !== null) return 'blocked';
  const local = await localHasProgress(db, userId);
  const account = (await transport.accountStatus()) as AccountSummary;
  if (!account.has_data) return local ? 'offer_link' : 'auto_link';
  if (!local) return 'offer_restore';
  return (await mergeBlocker(db, userId, account)) === null ? 'offer_merge' : 'refused';
}
