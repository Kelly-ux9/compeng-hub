-- Analytics tables. Only the server (service_role) can touch them; the public anon key cannot.
create table if not exists public.hub_sessions(
  id uuid primary key default gen_random_uuid(),
  user_name text not null,
  device text,
  started_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  active_seconds int not null default 0);
create index if not exists hub_sessions_started on public.hub_sessions(started_at desc);
create table if not exists public.hub_sections(
  session_id uuid not null references public.hub_sessions(id) on delete cascade,
  section text not null,
  visits int not null default 0,
  seconds int not null default 0,
  primary key(session_id, section));
create table if not exists public.hub_views(
  item_id text not null,
  user_name text not null,
  source text,
  first_seen timestamptz not null default now(),
  primary key(item_id, user_name));
alter table public.hub_sessions enable row level security;
alter table public.hub_sections enable row level security;
alter table public.hub_views enable row level security;
revoke all on public.hub_sessions, public.hub_sections, public.hub_views from anon, authenticated;
grant all on public.hub_sessions, public.hub_sections, public.hub_views to service_role;

-- One heartbeat: reuse the session if it was active in the last 30 minutes, else start a new one.
create or replace function public.hub_beat(p_session uuid, p_user text, p_section text, p_seconds int, p_visit boolean, p_device text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare sid uuid;
begin
  update hub_sessions set last_seen = now(), active_seconds = active_seconds + p_seconds
   where id = p_session and user_name = p_user and last_seen > now() - interval '30 minutes'
   returning id into sid;
  if sid is null then
    insert into hub_sessions(user_name, device, active_seconds) values (p_user, p_device, p_seconds) returning id into sid;
  end if;
  insert into hub_sections(session_id, section, visits, seconds)
  values (sid, p_section, case when p_visit then 1 else 0 end, p_seconds)
  on conflict (session_id, section) do update
    set visits = hub_sections.visits + excluded.visits, seconds = hub_sections.seconds + excluded.seconds;
  return sid;
end $$;

create or replace function public.hub_view_counts(ids text[])
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_object_agg(item_id, n), '{}') from
  (select item_id, count(*) n from hub_views where item_id = any(ids) group by item_id) t $$;

create or replace function public.hub_overview(p_days int)
returns jsonb language sql stable security invoker set search_path = public as $$
with s as (select * from hub_sessions where started_at > now() - make_interval(days => p_days)),
x as (select s.user_name, h.section, sum(h.visits) visits, sum(h.seconds) seconds
      from s join hub_sections h on h.session_id = s.id group by 1, 2)
select jsonb_build_object(
 'students', coalesce((select jsonb_agg(t order by t.seconds desc) from
   (select user_name "name", count(*) sessions, sum(active_seconds) seconds, max(last_seen) last_seen from s group by 1) t), '[]'),
 'sections', coalesce((select jsonb_agg(t) from
   (select section, sum(visits) visits, sum(seconds) seconds, count(distinct user_name) people from x group by 1) t), '[]'),
 'detail', coalesce((select jsonb_agg(x) from x), '[]'),
 'recent', coalesce((select jsonb_agg(t) from
   (select user_name "name", started_at, last_seen, active_seconds seconds, device from s order by started_at desc limit 50) t), '[]'))
$$;
revoke execute on function public.hub_beat(uuid,text,text,int,boolean,text), public.hub_view_counts(text[]), public.hub_overview(int) from public, anon, authenticated;
grant execute on function public.hub_beat(uuid,text,text,int,boolean,text), public.hub_view_counts(text[]), public.hub_overview(int) to service_role;

-- Counts wrong PIN tries.
create table if not exists public.hub_fails(name text primary key, n int not null, at timestamptz not null);
alter table public.hub_fails enable row level security;
revoke all on public.hub_fails from anon, authenticated;
grant all on public.hub_fails to service_role;
