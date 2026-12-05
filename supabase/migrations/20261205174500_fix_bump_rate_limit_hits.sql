-- Fix claim-name 500s: column reference "hits" is ambiguous.
--
-- public.bump_rate_limit returns a column named hits, and public.rate_limits
-- also has a column named hits. Inside the function those names clash, so
-- Postgres rejects the upsert. This replaces the function only.
-- Output names stay allowed, hits, and retry_after, so the deployed Edge
-- Functions do not need a redeploy.
--
-- Safe to run once in the SQL editor on a database that already ran
-- 20261204120000_init.sql. It does not drop or rewrite any rows.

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
