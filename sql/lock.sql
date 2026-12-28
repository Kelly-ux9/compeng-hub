-- Run AFTER the new code is live. The browser key loses all direct access.
do $$ declare r record; begin
  for r in select schemaname s, tablename t, policyname p from pg_policies
    where (schemaname='public' and tablename in ('items','push_subs'))
       or (schemaname='storage' and tablename='objects' and (coalesce(qual,'')||coalesce(with_check,'')) like '%notes%')
  loop execute format('drop policy %I on %I.%I', r.p, r.s, r.t); end loop;
  for r in select oid::regprocedure f from pg_proc
    where pronamespace='public'::regnamespace and proname in ('register_push','unregister_push')
  loop execute format('revoke execute on function %s from public, anon, authenticated', r.f);
       execute format('grant execute on function %s to service_role', r.f); end loop;
end $$;
alter table public.items enable row level security;
alter table public.push_subs enable row level security;
revoke all on public.items, public.push_subs from anon, authenticated;
grant all on public.items, public.push_subs to service_role;
