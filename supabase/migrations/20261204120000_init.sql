-- Fun Games score cloud.
-- Run this once in the Supabase SQL editor (or with the Supabase CLI).
--
-- Security model:
--   * anon and authenticated can SELECT leaderboard columns on scores only.
--   * They cannot read player tokens, recovery hashes, or rate-limit rows.
--   * They cannot insert, update, or delete anything.
--   * Edge Functions use the service role after they check the player's
--     secret token. service_role bypasses RLS, but a new Supabase project
--     does not grant it table writes. Those grants are explicit below.
--     Only hashes of the device secrets are stored.

create extension if not exists pgcrypto;

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 16),
  name_key text not null check (char_length(name_key) between 2 and 16),
  token_hash text not null check (char_length(token_hash) = 64),
  recovery_hash text not null check (char_length(recovery_hash) = 64),
  created_at timestamptz not null default now(),
  recovered_at timestamptz
);

create unique index if not exists players_name_key_idx on public.players (name_key);
create unique index if not exists players_token_hash_idx on public.players (token_hash);

create table if not exists public.scores (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.players (id) on delete cascade,
  player_name text not null check (char_length(player_name) between 2 and 16),
  game_slug text not null check (char_length(game_slug) between 1 and 40),
  score integer not null check (score >= 0 and score <= 1000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_submitted_at timestamptz not null default now(),
  unique (player_id, game_slug)
);

create index if not exists scores_leaderboard_idx
  on public.scores (game_slug, score desc, updated_at asc);

create table if not exists public.rate_limits (
  bucket text primary key check (char_length(bucket) between 1 and 200),
  hits integer not null default 0 check (hits >= 0),
  window_start timestamptz not null default now()
);

alter table public.players enable row level security;
alter table public.scores enable row level security;
alter table public.rate_limits enable row level security;

alter table public.players force row level security;
alter table public.scores force row level security;
alter table public.rate_limits force row level security;

-- No policies on players or rate_limits: the public roles cannot read or write them.
drop policy if exists scores_public_read on public.scores;
create policy scores_public_read
  on public.scores
  for select
  to anon, authenticated
  using (true);

revoke all on table public.players from public, anon, authenticated;
revoke all on table public.scores from public, anon, authenticated;
revoke all on table public.rate_limits from public, anon, authenticated;

grant select (game_slug, player_name, score, updated_at)
  on table public.scores to anon, authenticated;

-- New projects give service_role only REFERENCES, TRIGGER, and TRUNCATE
-- on tables created in the SQL editor. DML has to be granted by name.
-- These tables use gen_random_uuid(), so they create no sequences.
grant select, insert, update, delete on table public.players, public.scores, public.rate_limits to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Fixed window. Allows p_limit hits, then refuses until the window ends.
-- Same rule as supabase/functions/_shared/rate.js (applyRateLimit).
-- The output column is named hits, so every reference to the table column
-- must be qualified (rl.hits). A bare "hits" is ambiguous in PL/pgSQL.
create or replace function public.bump_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns table(allowed boolean, hits integer, retry_after integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_hits integer;
  v_start timestamptz;
  v_now timestamptz := now();
begin
  if p_bucket is null or char_length(p_bucket) < 1 or char_length(p_bucket) > 200
     or p_limit is null or p_limit < 1
     or p_window_seconds is null or p_window_seconds < 1 then
    return query select false, 0, 60;
    return;
  end if;

  insert into public.rate_limits as rl (bucket, hits, window_start)
  values (p_bucket, 1, v_now)
  on conflict (bucket) do update
    set
      hits = case
        when rl.window_start + make_interval(secs => p_window_seconds) <= v_now then 1
        else rl.hits + 1
      end,
      window_start = case
        when rl.window_start + make_interval(secs => p_window_seconds) <= v_now then v_now
        else rl.window_start
      end
  returning rl.hits, rl.window_start
  into v_hits, v_start;

  if v_hits > p_limit then
    return query select false, v_hits,
      greatest(1, ceil(extract(epoch from (v_start + make_interval(secs => p_window_seconds) - v_now)))::integer);
  else
    return query select true, v_hits, 0;
  end if;
end;
$$;

revoke all on function public.bump_rate_limit(text, integer, integer) from public;
revoke all on function public.bump_rate_limit(text, integer, integer) from anon;
revoke all on function public.bump_rate_limit(text, integer, integer) from authenticated;
grant execute on function public.bump_rate_limit(text, integer, integer) to service_role;
