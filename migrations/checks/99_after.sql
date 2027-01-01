-- 必须与 00_before 在同一连接执行，在开放流量前比较所有受保护行，不输出明细。
do $$
declare r record;
begin
 if exists(select * from pg_temp.sx_before except all select * from pg_temp.snapshot_house()) then
   raise exception 'protected row changed or missing, stop release';end if;
 if exists(select * from pg_temp.snapshot_house() where entity<>'artifact_prices' except all
           select * from pg_temp.sx_before where entity<>'artifact_prices') then
   raise exception 'unexpected new history, stop release';end if;
 if exists(select 'artifact_prices'::text, sha256(convert_to(to_jsonb(a)::text,'utf8')) from public.artifact_prices a
            where a.artifact_key not in ('冰封法印','格里斯法杖','极寒魔晶') except all select * from pg_temp.sx_before)
 then raise exception 'unexpected artifact key, stop release';end if;
 if (select count(*) from public.artifact_prices where artifact_key in ('冰封法印','格里斯法杖','极寒魔晶'))<>3
 then raise exception 'incomplete artifact mapping'; end if;
 if (select count(*) from public.equipment where name in ('寒冰法杖','冰封法印','格里斯法杖','极寒魔晶')
      or display_name in ('寒冰法杖','冰封法印','格里斯法杖','极寒魔晶'))<>4
 then raise exception 'check frost mapping and aliases';end if;
 for r in select rolname from pg_roles where rolname in ('anon','authenticated') loop
  if has_function_privilege(r.rolname,'public.sx21(text,jsonb)','execute')
    or has_function_privilege(r.rolname,'public.sx_store(text,jsonb)','execute')
    or has_table_privilege(r.rolname,'public.sx21_state','select')
    or has_function_privilege(r.rolname,'public.sx21_join(jsonb)','execute')
  then raise exception 'unexpected direct grants';end if;
 end loop;
end $$;
select 'protected rows unchanged' as result;
