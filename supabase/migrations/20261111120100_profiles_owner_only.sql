-- Cloud Save P6 (decision D11): profiles become readable by their owner only.
--
-- Until now every signed-in user could read every profile (display name,
-- XP, level, timestamps) through "profiles_select_all_authenticated".
-- Private by default: a player can read only their own profile. The
-- leaderboard screen already falls back to "Hunter" for a name it cannot
-- read (src/services/supabase/leaderboard.ts), and synced results do not
-- feed the leaderboard in this release.
--
-- Not applied by this change set: applying any migration to a Supabase
-- project requires explicit approval (P11).

drop policy if exists "profiles_select_all_authenticated" on public.profiles;

create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);
