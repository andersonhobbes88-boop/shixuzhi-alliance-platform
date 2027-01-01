-- Extend the original kind check while retaining any extra values added online.
begin;
set local lock_timeout='5s';
do $$ declare n text; c text; old_expr text;
begin
 foreach n in array array['agreements','agreement_signatures'] loop
  c:=n||'_kind_check';
  select pg_get_expr(conbin,conrelid) into old_expr from pg_constraint where conname=c and conrelid=('public.'||n)::regclass and contype='c';
  if old_expr is not null and position('privacy' in old_expr)=0 then
   execute format('alter table public.%I drop constraint %I, add constraint %I check ((%s) or kind in (''privacy'',''third_party'',''about''))',n,c,c,old_expr);
  end if;
 end loop;
end $$;
-- Sign the two snapshots atomically with creation. No changes to existing users.
create or replace function public.sx21_join(p jsonb) returns integer
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare uid integer; a jsonb; latest public.agreements%rowtype; k text;
begin
 lock table public.agreements in share mode;
 insert into public.members(name,login_name,password_hash,must_change_password,level_id,level_manual,role,can_recycle)
 values(p->>'name',p->>'login_name',p->>'password_hash',false,(p->>'level_id')::integer,(p->>'level_id') is not null,'member',true) returning id into uid;
 foreach k in array array['register','privacy'] loop
  a:=p->k;
  select * into latest from public.agreements where kind=k and active order by version desc limit 1;
  if a is null or nullif(a->>'content','') is null or (a->>'version')::int is distinct from coalesce(latest.version,1)
    or (latest.id is not null and latest.content is distinct from a->>'content') then raise exception 'terms changed';end if;
  insert into public.agreement_signatures(member_id,kind,version,content_snapshot,agreed_at)
   values(uid,k,(a->>'version')::int,a->>'content',now());
 end loop;
 return uid;
end $$;
revoke all on function public.sx21_join(jsonb) from public;
do $$ declare r text;begin
foreach r in array array['anon','authenticated'] loop
 if exists(select from pg_roles where rolname=r) then execute format('revoke all on function public.sx21_join(jsonb) from %I',r);end if;
end loop;
if exists(select from pg_roles where rolname='service_role') then grant execute on function public.sx21_join(jsonb) to service_role;end if;
end $$;
commit;