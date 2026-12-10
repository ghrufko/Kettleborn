# Account, Local Save & Cloud Sync — behaviour, conflict policy, release gate

Status (2026-12-08): **implemented and tested locally; not deployed; not enabled.**
`EXPO_PUBLIC_SYNC_ENABLED` is unset in every build, so the app behaves as an
offline, local-only install. Nothing here has been applied to a hosted
Supabase project.

## 1. Local save (guest mode — always on)

- One source of truth: the device's SQLite database (expo-sqlite on Android,
  SQLite WASM in the browser). Cloud data is only ever *applied into* it.
- Every result (hunt, custom workout, interval timer, stopwatch) is written in
  one transaction together with its upload-queue entry; a failed write leaves
  nothing behind and can be retried. Hunt completion additionally updates XP,
  Chronicle, monster progress, first-clear claim and achievements atomically
  and refuses concurrent completion.
- Results carry a stable `uuid` (the sync identity) and a primary-key `id`;
  saving the same result twice is rejected, never duplicated.
- Save failures are shown on the Custom Workout, Interval Timer and Stopwatch
  screens; the player can retry.

## 2. Linking an account to a device

Decided in `src/services/sync/linking.ts` when a player signs in:

| This device | Account | Decision | What happens |
|---|---|---|---|
| no progress | empty | link quietly | nothing to lose either way |
| progress | empty | **Case A** — ask "Back up" | every local record queued and uploaded |
| no progress | has data | **Case E** — ask "Restore" | account downloaded; nothing uploaded |
| progress | has data, combinable | **Case B** — ask "Combine" | union of both histories (below) |
| progress | has data, not combinable | refused | nothing changes on either side |
| linked to another account | — | other account | no upload, no download |

Nothing is uploaded or downloaded before the player agrees, and nothing local
is ever deleted or replaced by signing in.

**Combinable** (`mergeBlocker`): no campaign or monster reset on either side
(a reset from one history would retroactively void the other history's
hunts), and not *both* sides carrying a pre-sync progress baseline (two
summarised histories can't be added exactly). The account side is read from
`sync_account_status()` (migration `20261208120000`); a server without it is
treated as "not combinable".

## 3. Conflict policy

Workout history is **immutable and additive**. Records merge by identity;
there is no last-write-wins over the player database.

| Situation | Rule |
|---|---|
| Same workout uploaded twice / retried / delivered twice | Same identity → server returns the original outcome (`sync_mutation`) or `duplicate`. Never a second row. |
| Different histories on two devices (incl. Case B combine) | Union. Every hunt/session from both sides is kept once. Statistics, streaks and totals are rebuilt from the facts. |
| First-clear bonus for the same stage on two devices | One bonus per stage per account: the first claim the server accepted wins permanently. The other device's result is kept, its bonus leaves confirmed XP (atomically, with a "already earned on another device" notice). |
| Progression changed offline | XP/level/Chronicle are derived from facts, never uploaded as a snapshot, so offline progress can't overwrite anything. Confirmed XP never decreases except by a campaign reset or a lost first-clear bonus; any other decrease aborts the whole sync step. |
| Same setting / custom workout / timer / kettlebell edited on two devices | Versioned per record: the first change to reach the server wins; the other is kept in a conflict record and shown to the player ("Keep other device's version" / "Use this device's version"). Identical content (only bookkeeping differs, e.g. the default kettlebells) is not a conflict. A deleted custom workout is never undeleted — the other version is saved as a copy. |
| Hunt notes / effort (RPE) edited on two devices | Per-field versions; same rule as settings. |
| Old device reconnecting after a long time | Its queued changes upload as additions or base-checked edits; a stale edit can't replace newer server data (it becomes a conflict). It then downloads everything after its cursor. |
| Campaign reset on another device | Applies on all linked devices; hunts finished elsewhere before it move to history (kept, never deleted), with a notice. |
| Sign-out | Sync pauses; all local data and queued changes stay. Signing back in with the same account resumes; another account can't sync this device. |

## 4. Sync engine

Upload queue (`sync_outbox`) → `sync_push` in batches of ≤100; then
incremental download from the stored cursor (`sync_pull`, 500 per page) —
never the whole history on launch. Runs on sign-in, after each hunt, when the
app returns to the foreground, when the browser comes back online, and once
a minute **only if** changes are waiting. Failures retry with backoff (5 s →
15 min). Nothing runs during an active hunt. A crash mid-upload resends the
same rows with the same identities.

Account card status: guest · saved on this device · backup off in this
build · not backed up yet · backing up · backed up (only after a confirmed
pass with nothing waiting) · waiting to back up · offline · sign in again
(expired session) · backup didn't finish (server error) · needs attention
(conflicts / rejected changes).

## 5. Server security

- 13 `sync_*` tables, primary key `(user_id, entity_key)`, `user_id` set from
  `auth.uid()` only, `ON DELETE CASCADE` from `auth.users`.
- RLS on every table: owner-only SELECT. No client INSERT/UPDATE/DELETE grant;
  all writes go through `sync_push` (security definer, `search_path=''`,
  per-player advisory lock, batch limits). Internal apply functions are not
  executable by clients. Anonymous callers are refused.
- Guard trigger: identity and facts are immutable (except notes/RPE).
- `delete-account` Edge Function: the only server code with a secret key,
  read from Supabase's function environment; deletes only the caller's own
  account (token verified server-side).
- The client accepts only a publishable key and rejects secret/legacy JWT keys.

## 6. Release gate (all required before setting `EXPO_PUBLIC_SYNC_ENABLED=true`)

The step-by-step runbook, hosted checklist and device test protocol are in
`supabase/RELEASE_READINESS.md`.

0. Resolve the credential exposure recorded in `PHASE_2_4_AUTH_IMPLEMENTATION.md`
   (legacy `service_role` key printed in a session transcript): rotate it, or
   confirm legacy JWT-based keys are disabled on the project. Not recorded as
   done anywhere in this repository.
0b. Commit the server work together: the three migrations, `functions/delete-account/`,
   and the move of `20261010120000_…` to `migrations_archive/` — otherwise
   `supabase db push` from a clean checkout would also apply that archived migration.
1. Apply migrations to the project (`supabase db push`, with approval):
   `20261111120000_cloud_sync_tables.sql`, `20261111120100_profiles_owner_only.sql`,
   `20261208120000_sync_account_summary.sql`.
2. Deploy `delete-account` (with approval).
3. Re-run the RLS/isolation checks against the hosted project with two real
   test accounts.
4. `npm run scan:bundles -- <web export> <android export>` → 0 findings.
5. Real-device pass: Android phone + desktop browser on one account — guest →
   back up, combine, restore after reinstall, offline hunt → reconnect,
   sign-out/sign-in, password reset link on both platforms.
6. Enable for a test build first, not for all users.
