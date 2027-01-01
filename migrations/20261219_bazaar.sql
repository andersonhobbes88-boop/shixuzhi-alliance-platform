-- Incremental. No data dump or seed of historical prices.
begin;
set local lock_timeout='5s';
create table if not exists public.sx21_state(
  bucket text primary key, rev bigint not null default 0, doc jsonb not null default '{}'
);
alter table public.sx21_state enable row level security;
insert into public.sx21_state(bucket) values ('market'),('mastery'),('rights'),('site') on conflict do nothing;

-- Take locks in a single order. Changing a price through any normal path
-- (including spreadsheet import) immediately returns the cell to manual.
create or replace function public.sx21_manual() returns trigger language plpgsql
set search_path=pg_catalog,public as $$
declare k text;
begin
 if current_setting('sx21.synchronizing',true)='yes' then return null; end if;
 if TG_OP='DELETE' then k:=old.material||':'||old.tier;
 else k:=new.material||':'||new.tier; end if;
 update public.sx21_state set rev=rev+1,doc=jsonb_set(doc,'{follow}',coalesce(doc->'follow','{}'::jsonb) - k)
 where bucket='market' and (doc->'follow') ? k;
 return null;
end $$;
drop trigger if exists sx21_manual on public.material_prices;
create trigger sx21_manual after insert or update of price or delete on public.material_prices
 for each row execute function public.sx21_manual();

create or replace function public.sx21(p_action text,p jsonb) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare s public.sx21_state%rowtype; x record; b text:=p->>'bucket';
begin
 if p_action='semi' then return (select coalesce(doc->'semi','{}'::jsonb) from public.sx21_state where bucket='market');end if;
 if p_action='read' then
  select * into strict s from public.sx21_state where bucket=b;
  return to_jsonb(s);
 end if;
 if p_action<>'commit' or (p->>'rev') is null or jsonb_typeof(p->'doc') is distinct from 'object' then raise exception 'invalid commit';end if;
 if b='market' then lock table public.material_prices in share row exclusive mode; end if;
 select * into strict s from public.sx21_state where bucket=b for update;
 if s.rev<>(p->>'rev')::bigint then raise exception 'stale preview'; end if;
 if p ? 'changes' then
   if b<>'market' then raise exception 'invalid bucket'; end if;
   perform set_config('sx21.synchronizing','yes',true);
   for x in select * from jsonb_to_recordset(p->'changes') as i(key text,price numeric,previous numeric) loop
     if not coalesce((s.doc->'follow'->x.key)='true'::jsonb,false) or x.price<=0 or x.price is null or x.previous<=0
       then raise exception 'manual or invalid price'; end if;
     update public.material_prices set price=x.price,updated_at=clock_timestamp()
      where material=split_part(x.key,':',1) and tier=split_part(x.key,':',2) and price=x.previous;
     if not found then raise exception 'stale price';end if;
   end loop;
   perform set_config('sx21.synchronizing','no',true);
 end if;
 update public.sx21_state set rev=rev+1,doc=p->'doc' where bucket=b;
 return jsonb_build_object('rev',s.rev+1);
end $$;
revoke all on public.sx21_state from public;
revoke all on function public.sx21(text,jsonb),public.sx21_manual() from public;
do $$ declare r text; begin
 foreach r in array array['anon','authenticated'] loop
 if exists(select from pg_roles where rolname=r) then
 execute format('revoke all on public.sx21_state from %I',r);
 execute format('revoke all on function public.sx21(text,jsonb),public.sx21_manual() from %I',r);
 end if;
 end loop;
 if exists(select from pg_roles where rolname='service_role') then
 grant select,update on public.sx21_state to service_role;
 grant execute on function public.sx21(text,jsonb) to service_role;
 end if;
end $$;
commit;