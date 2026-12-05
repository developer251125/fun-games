-- Fix "permission denied for table players" on new Supabase projects.
--
-- service_role bypasses row level security, but it still needs table
-- privileges. On current projects a new table only receives REFERENCES,
-- TRIGGER, and TRUNCATE for service_role. The Edge Functions read and
-- write these tables with that role.
--
-- Already applied on the live database. Running it again only repeats
-- the same grants. It does not change rows.
-- These tables use gen_random_uuid(), so there are no sequences to own.
-- The sequence grant matches that live fix and is a no-op until one exists.

grant select, insert, update, delete on table public.players, public.scores, public.rate_limits to service_role;
grant usage, select on all sequences in schema public to service_role;
