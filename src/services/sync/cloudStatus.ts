/**
 * Account milestone — what the Account card says about saving and backup.
 * Pure: derived from the auth state, the sync status and whether this
 * build can sync at all, so every combination is unit-tested without
 * rendering a screen.
 *
 * Honesty rules:
 * - "Backed up" only after the server confirmed a sync pass AND nothing is
 *   waiting to upload. Never while syncing, offline, failing or pending.
 * - Local saving is always stated separately: progress is saved on this
 *   device in every state, signed in or not, online or not.
 */

export type SyncErrorKind = 'offline' | 'auth' | 'server';

/** Classifies a failed sync pass from its error message (transport errors carry the platform's wording). */
export function classifySyncError(message: string | null | undefined): SyncErrorKind | null {
  if (!message) return null;
  const m = message.toLowerCase();
  if (
    m.includes('failed to fetch') ||
    m.includes('network request failed') ||
    m.includes('networkerror') ||
    m.includes('network error') ||
    m.includes('fetch failed') ||
    m.includes('load failed') ||
    m.includes('timed out') ||
    m.includes('timeout') ||
    m.includes('offline') ||
    m.includes('enotfound') ||
    m.includes('econnrefused') ||
    m.includes('econnreset') ||
    m.includes('network dropped')
  ) {
    return 'offline';
  }
  if (
    m.includes('jwt') ||
    m.includes('not signed in') ||
    m.includes('invalid refresh token') ||
    m.includes('refresh token') ||
    m.includes('session') ||
    m.includes('401') ||
    m.includes('permission denied') ||
    m.includes('pgrst301')
  ) {
    return 'auth';
  }
  return 'server';
}

export type CloudState =
  | 'unavailable' // this build has no cloud accounts
  | 'guest' // not signed in, never linked
  | 'signed_out_linked' // not signed in; this device belongs to an account
  | 'checking' // signed in, deciding what to do
  | 'backup_off' // signed in, but this build does not back up yet
  | 'choice' // signed in; waiting for the player (back up / restore / combine)
  | 'not_syncing' // signed in; this device can't sync with this account (refused / other account / blocked)
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'offline'
  | 'session_expired'
  | 'error'
  | 'attention'; // some changes were rejected or conflict and need the player

export type CloudTone = 'neutral' | 'good' | 'working' | 'warning' | 'error';

export interface CloudStatusInput {
  authAvailable: boolean;
  signedIn: boolean;
  syncFeatureEnabled: boolean;
  sync: {
    decision: string;
    syncing: boolean;
    linked: boolean;
    lastSyncedAt: string | null;
    unsyncedChanges: number;
    quarantined?: number;
    conflicts: unknown[];
    lastError: string | null;
    lastErrorKind?: SyncErrorKind | null;
  };
}

export interface CloudStatusView {
  state: CloudState;
  tone: CloudTone;
  /** Short status, e.g. "Backed up". */
  title: string;
  /** One or two plain sentences. */
  detail: string;
  /** Offer "Sync now" / "Try again". */
  canRetry: boolean;
}

export const LOCAL_SAVE_LINE = 'Your progress is saved on this device.';

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Last backed up 3 Dec, 14:05" — local time, no technical wording. */
export function lastBackedUpLine(lastSyncedAt: string | null, now: Date = new Date()): string | null {
  if (!lastSyncedAt) return null;
  const at = new Date(lastSyncedAt);
  if (Number.isNaN(at.getTime())) return null;
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return 'Last backed up just now';
  if (minutes < 60) return `Last backed up ${plural(minutes, 'minute', 'minutes')} ago`;
  const sameDay = at.toDateString() === now.toDateString();
  const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Last backed up today at ${time}`;
  return `Last backed up ${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}

export function deriveCloudStatus(input: CloudStatusInput): CloudStatusView {
  const { sync } = input;
  const view = (state: CloudState, tone: CloudTone, title: string, detail: string, canRetry = false): CloudStatusView => ({
    state,
    tone,
    title,
    detail,
    canRetry,
  });

  if (!input.authAvailable) {
    return view('unavailable', 'neutral', 'Saved on this device', `${LOCAL_SAVE_LINE} Cloud accounts aren't available in this build.`);
  }
  if (!input.signedIn) {
    if (input.syncFeatureEnabled && sync.linked) {
      return view(
        'signed_out_linked',
        'warning',
        'Backup paused',
        `${LOCAL_SAVE_LINE} This device is linked to an account — sign in with it to resume backup.` +
          (sync.unsyncedChanges > 0 ? ` ${plural(sync.unsyncedChanges, 'change is', 'changes are')} waiting to upload.` : '')
      );
    }
    return view(
      'guest',
      'neutral',
      'Playing as a guest',
      input.syncFeatureEnabled
        ? `${LOCAL_SAVE_LINE} Creating an account is optional — it backs up your progress and lets you continue on another device.`
        : `${LOCAL_SAVE_LINE} An account is optional.`
    );
  }
  if (!input.syncFeatureEnabled || sync.decision === 'off') {
    return view('backup_off', 'neutral', 'Saved on this device', `${LOCAL_SAVE_LINE} Cloud backup isn't switched on in this version yet.`);
  }

  switch (sync.decision) {
    case 'checking':
      // The account lookup failed: say why. It is retried on the next sync request.
      if (sync.lastErrorKind === 'offline') {
        return view('offline', 'warning', 'Offline', `${LOCAL_SAVE_LINE} Your account will be checked when you're back online.`, true);
      }
      if (sync.lastErrorKind === 'auth') {
        return view('session_expired', 'error', 'Sign in again', `${LOCAL_SAVE_LINE} Your sign-in has expired, so your account couldn't be checked.`);
      }
      if (sync.lastError) {
        return view('error', 'error', "Couldn't check your account", `${LOCAL_SAVE_LINE} Nothing was changed. It will try again shortly.`, true);
      }
      return view('checking', 'working', 'Checking your account…', LOCAL_SAVE_LINE);
    case 'signed_out':
      return view('checking', 'working', 'Checking your account…', LOCAL_SAVE_LINE);
    case 'offer_link':
      return view('choice', 'warning', 'Not backed up yet', `${LOCAL_SAVE_LINE} Back it up to your account to keep it safe and use it on other devices.`);
    case 'offer_restore':
      return view('choice', 'warning', 'Progress found in your account', 'Restore it to continue on this device.');
    case 'offer_merge':
      return view(
        'choice',
        'warning',
        'Progress on both sides',
        'This device and your account both have progress. Combine them to keep every workout from both.'
      );
    case 'refused':
      return view(
        'not_syncing',
        'warning',
        'Not syncing on this device',
        `${LOCAL_SAVE_LINE} It can't be combined with your account's progress automatically, so nothing was changed on either side.`
      );
    case 'other_account':
      return view('not_syncing', 'warning', 'Linked to another account', `${LOCAL_SAVE_LINE} Sign in with the account this device is linked to, to sync.`);
    case 'blocked':
      return view('not_syncing', 'warning', 'Not syncing on this device', `${LOCAL_SAVE_LINE} Its history can't be synced yet; the game works normally.`);
    default:
      break;
  }

  // Linked and active ('resume' / 'auto_link').
  const waiting = sync.unsyncedChanges - (sync.quarantined ?? 0);
  if (sync.syncing) {
    return view('syncing', 'working', 'Backing up…', waiting > 0 ? `${plural(waiting, 'change', 'changes')} uploading.` : 'Checking for changes from your other devices.');
  }
  const kind = sync.lastErrorKind ?? classifySyncError(sync.lastError);
  if (kind === 'offline') {
    return view(
      'offline',
      'warning',
      'Offline',
      `${LOCAL_SAVE_LINE} ${waiting > 0 ? `${plural(waiting, 'change', 'changes')} will upload` : 'Backup resumes'} when you're back online.`,
      true
    );
  }
  if (kind === 'auth') {
    return view('session_expired', 'error', 'Sign in again', `${LOCAL_SAVE_LINE} Your sign-in has expired, so backup is paused until you sign in again.`);
  }
  if (kind === 'server') {
    return view('error', 'error', "Backup didn't finish", `${LOCAL_SAVE_LINE} The server couldn't be reached properly. It retries automatically, or try again now.`, true);
  }
  if ((sync.quarantined ?? 0) > 0 || sync.conflicts.length > 0) {
    const parts: string[] = [];
    if (sync.conflicts.length > 0) parts.push(`${plural(sync.conflicts.length, 'change was', 'changes were')} also made on another device — review them on the Hunter screen.`);
    if ((sync.quarantined ?? 0) > 0) parts.push(`${plural(sync.quarantined ?? 0, 'change', 'changes')} couldn't be backed up and stay on this device.`);
    return view('attention', 'warning', 'Needs your attention', parts.join(' '), true);
  }
  if (waiting > 0) {
    return view('pending', 'working', 'Waiting to back up', `${plural(waiting, 'change', 'changes')} will upload shortly.`, true);
  }
  if (sync.lastSyncedAt) {
    return view('synced', 'good', 'Backed up', 'Your progress is saved on this device and in your account.', true);
  }
  return view('pending', 'working', 'Waiting to back up', 'The first backup starts shortly.', true);
}
