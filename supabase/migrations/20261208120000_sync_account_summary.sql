-- Account milestone (Case B, guest progress → account that already has data).
--
-- sync_account_status() also reports whether the signed-in account holds a
-- pre-sync progress baseline or any campaign/monster reset. A device uses
-- this to decide, before uploading anything, whether its own history can
-- be combined exactly with the account's (src/services/sync/linking.ts,
-- mergeBlocker). Read-only; scoped to auth.uid(); no new table, grant or
-- privilege. `create or replace` keeps the existing grants (authenticated
-- only; public and anon stay revoked — re-stated below for clarity).
--
-- Additive and non-destructive: an older app ignores the extra keys, and a
-- newer app talking to a server without this migration treats the missing
-- keys as "unknown" and does not offer to combine.
--
-- Not applied by this change set: applying any migration to a Supabase
-- project requires explicit approval.

create or replace function public.sync_account_status() returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'has_data',
      exists (select 1 from public.sync_baseline where user_id = auth.uid())
      or exists (select 1 from public.sync_custom_workout where user_id = auth.uid())
      or exists (select 1 from public.sync_timer_preset where user_id = auth.uid())
      or exists (select 1 from public.sync_equipment where user_id = auth.uid())
      or exists (select 1 from public.sync_custom_hunt_preset where user_id = auth.uid())
      or exists (select 1 from public.sync_settings_account where user_id = auth.uid())
      or exists (select 1 from public.sync_hunt_result where user_id = auth.uid())
      or exists (select 1 from public.sync_custom_workout_result where user_id = auth.uid())
      or exists (select 1 from public.sync_timer_result where user_id = auth.uid())
      or exists (select 1 from public.sync_stopwatch_result where user_id = auth.uid())
      or exists (select 1 from public.sync_progress_reset where user_id = auth.uid())
      or exists (select 1 from public.sync_first_clear_claim where user_id = auth.uid())
      or exists (select 1 from public.sync_achievement where user_id = auth.uid()),
    'has_baseline', exists (select 1 from public.sync_baseline where user_id = auth.uid()),
    'has_resets',
      exists (select 1 from public.sync_progress_reset where user_id = auth.uid())
      or exists (select 1 from public.sync_hunt_result where user_id = auth.uid() and coalesce(progression_epoch, 0) > 0)
  );
$$;

revoke all on function public.sync_account_status() from public, anon;
grant execute on function public.sync_account_status() to authenticated;
