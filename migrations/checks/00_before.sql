-- 使用受信的独立连接、维护窗口和同一会话。只输出表计数，校验摘要仅保存在会话临时表中。
do $$
begin
 if to_regprocedure('public.sx_store(text,jsonb)') is null then raise exception 'missing sx_store'; end if;
 if not exists(select from pg_proc where proname='apply_balance_tx' and pronamespace='public'::regnamespace)
 then raise exception 'missing apply_balance_tx'; end if;
end $$;
create temp table sx_protected_tables (relation_name text primary key);
insert into sx_protected_tables values
('members'),('member_levels'),('member_tags'),('member_tag_map'),('orders'),('order_items'),
('member_transactions'),('city_inventory'),('recycle_orders'),('material_prices'),('material_markups'),
('goods_items'),('agreements'),('agreement_signatures'),('artifact_prices'),('app_settings'),('tier_sale_switches');
create function pg_temp.snapshot_house() returns table (entity text, fingerprint bytea) language plpgsql as $$
declare t text;
begin
 for t in select relation_name from pg_temp.sx_protected_tables loop
  return query execute format('select %L::text, sha256(convert_to(to_jsonb(x)::text,''utf8'')) from public.%I x',t,t);
 end loop;
end $$;
create temp table sx_before as select * from pg_temp.snapshot_house();
select entity,count(*) as rows_before from sx_before group by 1 order by 1;
