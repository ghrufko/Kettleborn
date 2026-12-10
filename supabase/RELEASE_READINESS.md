# Account + Cloud Sync — release readiness and deployment runbook

Status on 2026-12-08: implemented and tested locally (PGlite + mocks). **Nothing
is applied, deployed or enabled.** `EXPO_PUBLIC_SYNC_ENABLED` is unset in every
build. Every step below that touches the hosted project needs explicit approval.

Proven locally means: the real migration SQL running in PGlite (embedded
PostgreSQL) with a stand-in for Supabase Auth, and the Edge Function handler
under Node with fake dependencies. It is not GoTrue, PostgREST, the API gateway
or the Edge runtime, so every hosted item below must be checked again on the
project.

## 1. Migrations

The docs record `20250615120000` … `20261009150000` (five files) as applied to
`kettleborn-dev` (`PHASE_2_5_1_SYNC_READINESS.md`: `db push --dry-run` listed only
the then-new `20261010120000`). Confirm with `supabase migration list` before
anything else.

| Order | File | What it does | Kind | Re-runnable | Depends on | Grants / RLS | Existing data |
|---|---|---|---|---|---|---|---|
| — | `20261010120000_workout_results_client_id_uniqueness.sql` | Unique `(user_id, client_result_id)` on `workout_results` | — | — | — | — | **Never apply (D13).** In the working tree it has been moved to `migrations_archive/`; that move is not committed. |
| 1 | `20261111120000_cloud_sync_tables.sql` (generated) | Sequence `sync_server_seq`; tables `sync_device`, `sync_mutation`, plus 13 `sync_*` record tables; guard trigger; 13 internal `sync_apply_*` functions; RPCs `sync_push`, `sync_pull`, `sync_account_status` | Additive (only `create`) | No: a second run fails on `create table` and changes nothing (the CLI records it as applied, so it does not re-run) | `auth.users`, `auth.uid()` only | RLS on every new table. Owner-only SELECT policy for authenticated on 14 tables; `sync_mutation` has no policy. Every new table, sequence and internal function is revoked from public, anon and authenticated, then authenticated gets SELECT on 14 tables and EXECUTE on the 3 RPCs. All functions are `security definer` with `search_path = ''`. | Untouched (new tables only) |
| 2 | `20261111120100_profiles_owner_only.sql` | Replaces "every signed-in user reads every profile" with "owner only" | Changes RLS (tightens) | No: a second run fails on `create policy` and changes nothing | `public.profiles` (`20250615120000`) | Drops `profiles_select_all_authenticated`, adds `profiles_select_own`. No grants. | Preserved. The leaderboard shows "Hunter" for names it cannot read. |
| 3 | `20261208120000_sync_account_summary.sql` | `create or replace` of `sync_account_status()`, adding `has_baseline` and `has_resets` | Additive (same signature, same return type) | Yes | Migration 1 (its tables and `sync_hunt_result.progression_epoch`) | Re-states the same grants (authenticated only). No new privilege. | Read-only function |

Each file runs in its own transaction, so a failure part-way through leaves
nothing behind. Apply all three in one `db push`, in the order above. The
client tolerates a server without migration 3 (it treats combining as
unavailable), but not one without migration 1.

**Before `db push`:** commit or otherwise keep the archive move. A checkout of
the current HEAD still has `20261010120000_…` in `migrations/`, and `db push`
would apply it. `supabase db push --dry-run` must list exactly the three files
above.

Generated file: migration 1 must stay identical to `npm run generate:sync-sql`
output; `server.pglite.test.ts` checks this byte for byte.

Known server limitation (not a blocker): `sync_push` records any error raised
while applying an item as a permanent `invalid` outcome for that `device_seq`.
A transient database error would therefore quarantine that change on the
device instead of retrying it. Per-player uploads are serialised by an advisory
lock, so lock conflicts between a player's own uploads should not occur.

## 2. `delete-account` Edge Function

- **Files:** `functions/delete-account/index.ts` (Deno entry), `handler.ts`, `keys.ts`. The last two have no imports and are tested under Node. `index.ts` imports `jsr:@supabase/supabase-js@2`.
- **Authentication:** this needs a `POST` with `Authorization: Bearer <access token>`. The handler verifies the token with `auth.getUser(token)`. The user id comes only from that verification, never from the request body. It then calls `auth.admin.deleteUser(thatId)`. Every `sync_*` table, `profiles`, `workout_results` and `leaderboard_entries` reference `auth.users` with `on delete cascade`.
- **Platform check:** `verify_jwt` is left at its default (on); `config.toml` has no `[functions.delete-account]` block. **Check this at deployment:** if the project signs JWTs with the new asymmetric signing keys, the gateway's legacy `verify_jwt` check may refuse valid tokens. The handler's own `getUser` check is sufficient on its own, so turning `verify_jwt` off is acceptable only in that case, and only with approval.
- **Environment variables (injected by Supabase, never stored in the repository):**
  - `SUPABASE_URL`
  - `SUPABASE_PUBLISHABLE_KEYS`: JSON; its `default` must start with `sb_publishable_`
  - `SUPABASE_SECRET_KEYS`: JSON; its `default` must start with `sb_secret_`

  The project must therefore have a publishable key and a secret key, each named `default`. Legacy `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are never read.
- **Fail-closed:** if a variable is missing or malformed, every request gets `503 {"error":"unavailable"}`. The log names only the variable and the problem, never a value.
- **Errors:** no or invalid token gives `401 not_signed_in`. Methods other than POST give `405`. A failed deletion gives `500 delete_failed`, with no detail. CORS is `*`, which is safe because it uses bearer auth and no cookies.
- **Idempotency:** a repeat call after a successful deletion gets `401`, because the user no longer exists. If the first response is lost, the app reports a failure even though the account is gone. Local data stays intact and the install stays linked to the deleted account (sync then fails with an auth error). This edge case is acceptable; record it for the device pass.
- **Deploy:** run `supabase functions deploy delete-account`, with approval. Afterwards, check the function log for `refusing all requests`.

## 3. Hosted security checklist

Columns: L = proven locally (PGlite or Node), H = must be checked on the hosted project.

| # | Check | L | H | How (read-only) |
|---|---|---|---|---|
| 1 | Migration status | — | ✔ | `supabase migration list`. Remote must have 8 applied, and not `20261010120000`. |
| 2 | RLS on every `sync_*` table | ✔ | ✔ | `select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where nspname = 'public' and relname like 'sync\_%' and relkind = 'r';` → 15 rows, all `true` |
| 3 | Policies are SELECT, owner only | ✔ | ✔ | `select tablename, policyname, cmd, roles, qual from pg_policies where schemaname = 'public' and (tablename like 'sync\_%' or tablename = 'profiles');` → sync tables: one `SELECT` to `{authenticated}` with `(user_id = auth.uid())`. `profiles`: `profiles_select_own` plus the existing `profiles_update_own`. No `profiles_select_all_authenticated`. |
| 4 | No client write grants | ✔ | ✔ | `select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name like 'sync\_%' and grantee in ('anon', 'authenticated', 'PUBLIC');` → only `authenticated` / `SELECT`, on 14 tables (none on `sync_mutation`) |
| 5 | RPC permissions | ✔ | ✔ | `select proname, prosecdef, proconfig, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth from pg_proc p join pg_namespace n on n.oid = p.pronamespace where nspname = 'public' and proname like 'sync\_%';` → `auth = true` only for `sync_push`, `sync_pull`, `sync_account_status`. `anon = false` for all. `prosecdef = true` and `search_path=""` on every function except the trigger function `sync_guard_row`. |
| 6 | Anonymous access refused | ✔ | ✔ | Call `rpc/sync_pull` and `GET /rest/v1/sync_hunt_result` with the publishable key and no user session → permission error or empty, never rows |
| 7 | Cross-user isolation | ✔ | ✔ | Two **test** accounts, A and B. A backs up one workout. B's session: `sync_pull(0)` returns no A items, a select on `sync_hunt_result` returns 0 rows, and `sync_account_status().has_data = false`. |
| 8 | Direct table writes refused | ✔ | ✔ | Test account session: `POST /rest/v1/sync_hunt_result` and `rpc/sync_apply_hunt_result` → permission denied |
| 9 | Edge Function auth | ✔ (handler) | ✔ | No token → 401. Garbage token → 401. Publishable key as the bearer → 401. A test account's own token → 200, and that test user is gone (and only that user). |
| 10 | Server secrets present, not exposed | ✔ (fail-closed) | ✔ | Dashboard → API keys: a `default` publishable key and a `default` secret key exist. Function log: no `refusing all requests`. Never print values. |
| 11 | Client key is publishable | ✔ | ✔ | The build's `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (renamed from `EXPO_PUBLIC_SUPABASE_ANON_KEY`, which is no longer read) holds the `default` `sb_publishable_…` key, in `.env.local` and in Netlify. `config.ts` refuses anything else, and the build fails if any `EXPO_PUBLIC_` variable holds a secret key. Check the account card is not "unavailable" after the rename. |
| 12 | Credential exposure | ✔ (repo, history, bundles: 0 findings) | ✔ | **Open:** the legacy `service_role` key printed in an earlier session (`PHASE_2_4_AUTH_IMPLEMENTATION.md`) must be rotated, or legacy JWT keys disabled on the project. Then `npm run scan:bundles -- <web export> <android export>` → 0 findings. |
| 13 | Auth redirect URLs | — | ✔ | Auth → URL configuration allows `kettleborn://confirm-email`, `kettleborn://reset-password`, `<web origin>/confirm-email` and `<web origin>/reset-password`. |

## 4. Real-device test protocol

Use **new test accounts and test data only**, never an install or account that
holds personal training history. Both devices need a test build with
`EXPO_PUBLIC_SYNC_ENABLED=true`, made only after sections 1–3 pass. Record each
step as pass or fail, with a screenshot of the Account card.

Status titles in Settings → Account (exact strings, `src/services/sync/cloudStatus.ts`):
- "Playing as a guest"
- "Not backed up yet"
- "Progress found in your account"
- "Backing up…"
- "Backed up" (plus the last-backed-up time)
- "Waiting to back up"
- "Offline"
- "Sign in again"
- "Backup didn't finish"
- "Needs your attention"
- "Backup paused" (signed out, install still linked)
- "Linked to another account"

**Android phone (P)**

| # | Step | Expected | Fail if |
|---|---|---|---|
| P1 | Fresh install, no account. Complete 1 hunt and 1 stopwatch session. Force-close and reopen. | Both are in history; XP and level unchanged after the restart; Account card reads "Playing as a guest". | Anything is missing, or XP changes. |
| P2 | Create test account T1, confirm the email on the phone, sign in. | The link opens the app; signed in; the card reads "Not backed up yet" and offers "Back Up Now"; nothing is uploaded yet (`sync_hunt_result` count for T1 is 0). | Data uploads without the tap, or the link fails. |
| P3 | Tap Back Up Now. | "Backing up…", then "Backed up" with a time. The server has 1 hunt and 1 stopwatch row for T1. | "Backed up" appears before the server has the rows, or local XP changes. |
| P4 | Airplane mode. Complete 1 hunt. | Saved at once; the card reads "Waiting to back up" or "Offline"; never "Backed up". | The workout is lost, or the card says "Backed up". |
| P5 | Airplane mode off (and reopen the app). | It returns to "Backed up" within about 1 minute; the server has 2 hunts. | It stays pending for more than 15 minutes, or creates duplicates. |
| P6 | Sign out. | All local history remains; the card reads "Backup paused". | Any local data is removed. |
| P7 | Sign in as a second test account, T2. | No upload and no download; the card reads "Linked to another account". T2 has no rows on the server. | Any T1 data reaches T2, or the reverse. |
| P8 | Sign out, sign back in as T1. | Sync resumes; "Backed up". | Duplicates appear or the link is lost. |
| P9 | Uninstall, reinstall, sign in as T1, tap Restore My Progress. | 2 hunts and 1 stopwatch session; XP, level, Chronicle and monster progress match P5. | Any difference from P5. |
| P10 | Forgot password for T1 from the sign-in screen; open the email on the phone. | Opens the app's set-new-password screen; the new password works; "Password Updated". | The link opens a browser error, or the old password still works. |
| P11 | Signed in: Settings → Change Password. | The password changes, or Supabase asks for a recent sign-in. Note which. | The app crashes or shows a false success. |

**Laptop browser (L)**

| # | Step | Expected | Fail if |
|---|---|---|---|
| L1 | Fresh browser profile. Sign in as T1 and tap Restore. | The same history, XP, level and Chronicle as the phone. | Any mismatch. |
| L2 | Complete 1 custom workout or timer session. | "Backed up" within about 1 minute. | Not uploaded. |
| L3 | On the phone, bring the app to the foreground. | The laptop workout appears; XP matches the laptop. | It doesn't arrive after foregrounding plus 1 minute. |
| L4 | DevTools → Network → Offline. Complete a workout. Go back online. | Pending or offline while offline; back to "Backed up" after reconnecting, without a reload. | It is lost, duplicated, or needs a reload. |
| L5 | Edit the same custom workout on both devices while both are offline, then reconnect both. | One version wins; the other is offered under "Needs your attention"; both versions can be kept. | An edit silently disappears. |
| L6 | Leave the tab signed in for more than 1 hour, or revoke the session in the dashboard. | "Sign in again"; local data intact; signing in resumes sync. | It shows "Backed up" while unable to sync, or data is lost. |
| L7 | Password reset link for T1 opened in the browser. | The set-new-password screen; the password updates. | Any error. |
| L8 | Combine (Case B): a third test account T3 holding the phone's data, plus a new browser profile with its own guest workout. Sign in as T3. | "Progress found in your account" with Combine Progress; afterwards both histories appear on both devices with no duplicates; one first-clear bonus per stage. | Duplicates, lost workouts, or XP above the sum of the parts. |
| L9 | Delete account (test account only, last). | The account is gone from Auth and its `sync_*` rows are gone; local data stays on the device. | Another account is affected, or local data is removed. |

The release passes only if every row passes on both platforms.

## 5. Activation requirements (all, in order)

1. Credential exposure resolved: the legacy `service_role` key is rotated, or legacy JWT keys are disabled.
2. Server work committed: the 3 migrations, `functions/delete-account/`, and the archive move of `20261010120000`. Then the full suite passes on a clean checkout with 0 skipped.
3. `supabase db push --dry-run` lists exactly the three migrations, then they are applied, with approval.
4. `delete-account` is deployed, with approval, and the `verify_jwt` behaviour is checked.
5. Section 3 passes, all 13 checks.
6. A test build with the flag on passes section 4 on an Android phone and a laptop browser.
7. `scan:bundles` → 0 findings on the exact release exports.
8. The flag is turned on for a test build or a limited audience first, not for all users.

## 6. Deactivating the legacy API keys (Dashboard, done by you)

The exposed legacy `service_role` key stays valid until the legacy keys are
disabled, so do this soon, but only in this order:

1. **Switch every client to the publishable key first.**
   - Locally: in `.env.local`, rename `EXPO_PUBLIC_SUPABASE_ANON_KEY` to `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, with the `sb_publishable_…` value.
   - In Netlify: Site configuration → Environment variables, the same rename, then redeploy.
   - Rebuild native builds with `--clear`.
2. **Check that sign-in works** on the redeployed web app and on an Android build. The Account card must not say cloud accounts are unavailable. A build still using the old variable name runs in guest mode until it is fixed.
3. **Look for remaining legacy-key traffic.** Dashboard → Logs: look for API requests that still send the legacy `anon` or `service_role` JWT as their `apikey` (for example, a stale web deploy or another tool). Nothing in this repository sends them.
4. **Disable the legacy keys.** Dashboard → Project Settings → API Keys → Legacy API Keys → disable the JWT-based API keys.
   - This makes both the legacy `anon` and the exposed `service_role` key stop working.
   - It does not sign users out: their sessions are separate from API keys.
   - Read the confirmation dialog for how to re-enable them if something breaks.
5. **Check again:** sign in and sign out on web and Android. Optionally confirm a request with the old key is refused, from your own machine and without pasting the key anywhere shared.
6. **Record it.** Tick the remediation box in `PHASE_2_4_AUTH_IMPLEMENTATION.md` and item 1 of §5 above.

Not needed and not recommended for this: rotating the project's JWT signing
secret. That signs every user out. Disabling the legacy API keys already
revokes the exposed `service_role` key.
