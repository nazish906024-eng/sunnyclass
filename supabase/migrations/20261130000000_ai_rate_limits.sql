-- Sunny AI: atomic daily usage limit (30 requests per authenticated Firebase user).
create table if not exists public.sunny_ai_daily_usage (
  user_id text not null,
  usage_date date not null default (timezone('utc', now())::date),
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, usage_date)
);

alter table public.sunny_ai_daily_usage enable row level security;
revoke all on table public.sunny_ai_daily_usage from anon, authenticated;
grant all on table public.sunny_ai_daily_usage to service_role;

create or replace function public.consume_sunny_ai_quota(p_user_id text, p_daily_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_count integer;
begin
  if p_user_id is null or length(p_user_id) < 1 or length(p_user_id) > 128
     or p_daily_limit < 1 or p_daily_limit > 100 then
    return false;
  end if;

  insert into public.sunny_ai_daily_usage (user_id, usage_date, request_count)
  values (p_user_id, timezone('utc', now())::date, 1)
  on conflict (user_id, usage_date)
  do update set request_count = public.sunny_ai_daily_usage.request_count + 1
  where public.sunny_ai_daily_usage.request_count < p_daily_limit
  returning request_count into updated_count;

  return found;
end;
$$;

revoke all on function public.consume_sunny_ai_quota(text, integer) from public, anon, authenticated;
grant execute on function public.consume_sunny_ai_quota(text, integer) to service_role;
