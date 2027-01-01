-- 2026-12-16 · 增量安装。无旧单回填。仅启用 SX_OPERATIONS 的服务端调用。
-- 前置条件：现站 apply_balance_tx 与 city_inventory 自增、唯一约束已经验收。
begin;
create table if not exists public.sx_sales(
  order_id int primary key references public.orders(id),
  actor int not null, request_id uuid not null, request_body jsonb not null,
  phase text not null default 'reserved' check(phase in ('reserved','made','external','closed')),
  started_at timestamptz, delivered_at timestamptz, supply_review boolean not null default false,
  unique (actor,request_id)
);
create table if not exists public.sx_lines(
  item_id int primary key references public.order_items(id),
  order_id int not null references public.sx_sales(order_id),
  need jsonb not null, actual numeric check(actual>=0), reserve_loss numeric not null default 0 check(reserve_loss>=0),
  review boolean not null default false, note text, recorded_by int, recorded_at timestamptz
);
create index if not exists sx_lines_order_idx on public.sx_lines(order_id);
create table if not exists public.sx_stock(
  item_id int not null references public.sx_lines(item_id), city text not null,
  material text not null, tier text not null, units int not null check(units>0),
  state text not null default 'held' check(state in ('held','used','released')),
  changed_at timestamptz default now(), primary key(item_id,city,material,tier)
);
create table if not exists public.sx_returns(
  recycle_id int primary key references public.recycle_orders(id), received_city text,
  received_at timestamptz, received_by int, detail jsonb
);
create table if not exists public.sx_log(
  seq bigint generated always as identity primary key, event text not null, doc_id int,
  actor int, info jsonb, happened_at timestamptz not null default now()
);
create or replace function public.sx_store(p_action text, p jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog,public as $$
declare
  oid int:=(p->>'id')::int; actor_id int:=(p->>'actor')::int;
  acting text:=p->>'actorName'; next_status text:=p->>'status';
  head jsonb:=p->'header'; o public.orders%rowtype; li public.order_items%rowtype;
  sale public.sx_sales%rowtype; rec public.recycle_orders%rowtype;
  gear public.equipment%rowtype; added int:=0; changed int:=0;
  x jsonb; part jsonb; ware record; line_id int; available int; wanted int; take int; discount numeric;
  reward int; amount numeric; mid int; result jsonb; city_key text:=p->>'city';
begin
  if p_action='equipment' then
    -- 一批装备在同一事务核对、保存，遇到并发改动整批撤销。
    lock table public.equipment in share row exclusive mode;
    for x in select value from jsonb_array_elements(p->'rows') loop
      gear:=jsonb_populate_record(null::public.equipment,x->'row');
      if (x->'before'->>'id') is not null then
        update public.equipment e set category=gear.category,alias=gear.alias,
          material1=gear.material1,amount1=gear.amount1,material2=gear.material2,amount2=gear.amount2,
          artifact_key=gear.artifact_key,artifact_amount=gear.artifact_amount,image_url=gear.image_url
          where e.id=(x->'before'->>'id')::int and e.name=gear.name and e.part=gear.part
            and e.display_name=gear.display_name and to_jsonb(e) @> (x->'before');
        if not found then raise exception 'stale catalog'; end if;
        changed:=changed+1;
      else
        if exists(select from public.equipment where (name=gear.name and part=gear.part) or display_name=gear.display_name)
          then raise exception 'duplicate equipment'; end if;
        insert into public.equipment(category,part,name,display_name,alias,material1,amount1,material2,amount2,
          artifact_key,artifact_amount,sort_order,image_url)
        values(gear.category,gear.part,gear.name,gear.display_name,gear.alias,gear.material1,gear.amount1,gear.material2,gear.amount2,
          gear.artifact_key,gear.artifact_amount,gear.sort_order,gear.image_url);
        added:=added+1;
      end if;
    end loop;
    return jsonb_build_object('updated',changed,'inserted',added,'skipped','[]'::jsonb);
  elsif p_action='stock' then
    return coalesce((select jsonb_agg(to_jsonb(a)) from
      (select city,material,tier,sum(units) as held from public.sx_stock where state='held' group by 1,2,3) a),'[]'::jsonb);
  elsif p_action='summary' then
    return coalesce((select jsonb_agg(to_jsonb(a)) from (
      select s.order_id, ord.order_no, i.id item_id, i.equipment_name, i.level, i.quantity, i.price_total, ord.promo_reward,
             s.phase,s.delivered_at,l.actual,l.reserve_loss,l.review,i.status,l.note,i.cost_total as quoted_cost,
             (ord.invited_by is not null) as promoted,l.recorded_at,s.supply_review,
             coalesce((select jsonb_agg(jsonb_build_object('city',st.city,'material',st.material,'tier',st.tier,'units',st.units,'state',st.state)) from public.sx_stock st where st.item_id=i.id),'[]') as picks
      from public.sx_sales s join public.sx_lines l using(order_id)
      join public.orders ord on ord.id=s.order_id join public.order_items i on i.id=l.item_id
      where l.review or (i.status='cancelled' and l.actual is not null and l.recorded_at>=now()-interval '28 days'
            and s.started_at is not null and l.note is not null)
         or (i.status='active' and (s.delivered_at is null or s.delivered_at>=now()-interval '28 days'))
      order by i.id desc) a),'[]'::jsonb);
  end if;
  -- 串行化同一批库存与扣账操作，防止两个订单同时拿到同一份库存。
  perform pg_advisory_xact_lock(261216,7);
  if p_action='place' then
    if actor_id is null or p->>'requestId' is null or coalesce(jsonb_array_length(p->'lines'),0)=0 then raise exception 'invalid order'; end if;
    select * into sale from public.sx_sales where actor=actor_id and request_id=(p->>'requestId')::uuid;
    if found then
      if sale.request_body is distinct from p->'intent' then raise exception 'request changed'; end if;
      return jsonb_build_object('id',sale.order_id,'replay',true);
    end if;
    mid:=(head->>'member_id')::int;
    amount:=(head->>'total_price')::numeric;
    if amount<=0 or amount<>(select sum((j->>'price_total')::numeric) from jsonb_array_elements(p->'lines') j) then raise exception 'invalid total'; end if;
    if mid is not null then
      select ml.markup into discount from public.members m left join public.member_levels ml on m.level_id=ml.id where m.id=mid for update of m;
      if not found or coalesce(discount,0.65)<>(head->>'markup')::numeric then raise exception 'price changed'; end if;
    end if;
    insert into public.orders(order_no,buyer_name,member_id,price_tier,payment_method,level_id,level_name,markup,
        operator_id,operator_name,total_cost,total_price,charged,source,remark,invited_by)
    values(head->>'order_no',head->>'buyer_name',mid,head->>'price_tier',head->>'payment_method',(head->>'level_id')::int,
        head->>'level_name',(head->>'markup')::numeric,actor_id,acting,(head->>'total_cost')::numeric,amount,(head->>'charged')::boolean,
        head->>'source',coalesce(head->>'remark',''),(head->>'invited_by')::int) returning * into o;
    oid:=o.id;
    insert into public.sx_sales(order_id,actor,request_id,request_body,supply_review)
      values(oid,actor_id,(p->>'requestId')::uuid,p->'intent',coalesce((p->>'review')::boolean,false));
    for x in select * from jsonb_array_elements(p->'lines') loop
      insert into public.order_items(order_id,equipment_id,equipment_name,level,quantity,material_cost,artifact_cost,cost_total,price_total)
      values(oid,(x->>'equipment_id')::int,x->>'equipment_name',x->>'level',(x->>'quantity')::int,
        (x->>'material_cost')::numeric,(x->>'artifact_cost')::numeric,(x->>'cost_total')::numeric,(x->>'price_total')::numeric) returning id into line_id;
      insert into public.sx_lines(item_id,order_id,need) values(line_id,oid,x->'need');
    end loop;
  elsif p_action='recycle' then
    insert into public.recycle_orders(member_id,member_name,order_no,lines,total,payout_method,status,delivery_place,delivery_time,note)
      values((head->>'member_id')::int,head->>'member_name',head->>'order_no',head->'lines',(head->>'total')::numeric,
      head->>'payout_method','pending',head->>'delivery_place',head->>'delivery_time',coalesce(head->>'note','')) returning * into rec;
    insert into public.sx_returns(recycle_id) values(rec.id);
    return to_jsonb(rec);
  elsif p_action='receive' then
    if city_key is null or city_key not in ('yellow','red','green','white') then raise exception 'invalid city'; end if;
    select * into rec from public.recycle_orders where id=oid for update;
    if not found or not exists(select from public.sx_returns where recycle_id=oid) then raise exception 'legacy receipt'; end if;
    if exists(select from public.sx_returns where recycle_id=oid and received_at is not null) then
      if exists(select from public.sx_returns where recycle_id=oid and received_city<>city_key) then raise exception 'city changed';end if;
      return to_jsonb(rec);
    end if;
    if rec.status<>'confirmed' or rec.balance_applied or rec.total<=0 or jsonb_array_length(rec.lines)=0 then raise exception 'receipt not confirmed'; end if;
    for part in select * from jsonb_array_elements(rec.lines) loop
      if coalesce((part->>'quantity')::int,0)<=0 or coalesce((part->>'unitPrice')::numeric,0)<=0 then raise exception 'invalid receipt';end if;
      insert into public.city_inventory(city,kind,material,tier,quantity)
        values(city_key,part->>'kind',part->>'material',part->>'tier',(part->>'quantity')::int)
        on conflict(city,kind,material,tier) do update set quantity=city_inventory.quantity+excluded.quantity,updated_at=now();
    end loop;
    if rec.payout_method='balance' then
      perform public.apply_balance_tx(rec.member_id,'recharge',rec.total,null,actor_id,acting,'材料回收结付 '||rec.order_no,null);
    end if;
    update public.sx_returns set received_city=city_key,received_at=now(),received_by=actor_id,detail=rec.lines where recycle_id=oid;
    update public.recycle_orders set status='done', balance_applied=(payout_method='balance'),operator_id=actor_id,operator_name=acting,updated_at=now() where id=oid returning * into rec;
    insert into public.sx_log(event,doc_id,actor,info) values('receive',oid,actor_id,jsonb_build_object('city',city_key));
    return to_jsonb(rec);
  elsif p_action='cost' then
    if not exists(select from public.sx_lines l join public.order_items i on i.id=l.item_id where l.item_id=oid and
      (i.status='active' or (l.review and (not (p->>'resolve')::boolean or (p->>'actual') is not null)))) then raise exception 'check writeoff';end if;
    update public.sx_lines set actual=(p->>'actual')::numeric,reserve_loss=coalesce((p->>'reserve')::numeric,0),
       review=case when (p->>'resolve')::boolean and length(trim(p->>'note'))>0 then false else review end,
       note=p->>'note',recorded_at=now(),recorded_by=actor_id where item_id=oid;
    if not found then raise exception 'missing item'; end if;
    insert into public.sx_log(event,doc_id,actor,info) values('cost',oid,actor_id,p-'actorName');
    return jsonb_build_object('id',oid);
  elsif p_action='change' then
    select * into sale from public.sx_sales where order_id=oid for update;
    if not found then raise exception 'legacy order'; end if;
    select * into o from public.orders where id=oid for update;
    if (p->>'self')::boolean and (o.status<>'pending' or o.member_id is distinct from actor_id) then raise exception 'cannot cancel';end if;
    if o.status='cancelled' and next_status is distinct from 'cancelled' then raise exception 'closed order';end if;
    if next_status='pending' and o.status<>'pending' or next_status='processing' and o.status='completed' then raise exception 'cannot rewind';end if;
    for li in select * from public.order_items where order_id=oid and status='active'
       and (next_status='cancelled' or id in (select value::int from jsonb_array_elements_text(p->'cancel'))) for update loop
      if o.charged and not li.refunded then
        perform public.apply_balance_tx(o.member_id,'refund',li.price_total,oid,actor_id,acting,'取消退款 '||o.order_no,null);
      end if;
      update public.order_items set status='cancelled',refunded=(refunded or o.charged) where id=li.id;
      update public.sx_stock set state='released',changed_at=now() where item_id=li.id and state='held';
      update public.sx_lines set review=(sale.started_at is not null),reserve_loss=0,
        recorded_at=null where item_id=li.id;
    end loop;
    if not exists(select from public.order_items where order_id=oid and status='active') then next_status:='cancelled';end if;
    next_status:=coalesce(next_status,o.status);
    if next_status='cancelled' then
      update public.sx_sales set phase='closed' where order_id=oid;
    elsif next_status in ('processing','completed') and sale.phase='reserved' then
      update public.sx_stock st set state='released',changed_at=now() from public.sx_lines l where st.item_id=l.item_id and l.order_id=oid and st.state='held';
      if coalesce((p->>'external')::boolean,false) then
        update public.sx_sales set phase='external',started_at=now() where order_id=oid;
      end if;
    end if;
  else raise exception 'unknown operation';
  end if;
  if p_action='place' or (next_status in ('processing','completed') and sale.phase='reserved' and not coalesce((p->>'external')::boolean,false)) then
    for x in select jsonb_build_object('id',l.item_id,'need',l.need)
       from public.sx_lines l join public.order_items i on i.id=l.item_id where l.order_id=oid and i.status='active' order by i.id loop
      for part in select * from jsonb_array_elements(x->'need') loop
        wanted:=(part->>'amount')::int;
        if coalesce(wanted,0)<=0 then raise exception 'invalid stock';end if;
        for ware in select * from public.city_inventory where kind='semi' and tier=part->>'tier' and material=part->>'material'
          order by array_position(array['yellow','red','green','white'],city) for update loop
          select ware.quantity-coalesce(sum(units),0) into available from public.sx_stock
           where city=ware.city and material=ware.material and tier=ware.tier and state='held';
          take:=least(wanted,available);
          if take<=0 then continue;end if;
          if p_action='change' then
            update public.city_inventory set quantity=quantity-take,updated_at=now() where id=ware.id;
          end if;
          insert into public.sx_stock(item_id,city,material,tier,units,state)
            values((x->>'id')::int,ware.city,ware.material,ware.tier,take,case when p_action='place' then 'held' else 'used' end)
            on conflict(item_id,city,material,tier) do update set units=case when sx_stock.state=excluded.state then sx_stock.units+excluded.units else excluded.units end,
            changed_at=now(),state=excluded.state;
          wanted:=wanted-take;
          exit when wanted=0;
        end loop;
        if wanted>0 and (p_action='change' or not coalesce((p->>'delay')::boolean,false)) then raise exception 'stock shortage';end if;
      end loop;
    end loop;
    if p_action='change' then update public.sx_sales set phase='made',started_at=now() where order_id=oid;end if;
  end if;
  if p_action='place' and o.charged then
    perform public.apply_balance_tx(mid,'consume',-amount,oid,actor_id,acting,'采购订单 '||o.order_no,(p->>'floor')::numeric);
  end if;
  if p_action='change' then
    reward:=0;
    if next_status='completed' then
      update public.sx_sales set delivered_at=coalesce(delivered_at,now()) where order_id=oid;
      if o.invited_by is not null then
        select floor(coalesce(sum(price_total),0)*0.03)::int into reward from public.order_items where order_id=oid and status='active';
      end if;
    end if;
    if reward<>o.promo_reward and o.invited_by is not null then
      perform public.apply_balance_tx(o.invited_by,'promo',(reward-o.promo_reward)::numeric,oid,actor_id,acting,'推广差额 '||o.order_no,case when reward<o.promo_reward then 0::numeric else null end);
    end if;
    update public.orders set status=next_status,promo_reward=reward where id=oid;
  end if;
  insert into public.sx_log(event,doc_id,actor,info) values(p_action,oid,actor_id,
    jsonb_build_object('status',next_status,'cancel',p->'cancel','external',p->'external','delay',p->'delay'));
  return jsonb_build_object('id',oid);
end;
$$;
revoke all on function public.sx_store(text,jsonb) from public;
do $$
declare r text; t text;
begin
  foreach t in array array['sx_sales','sx_lines','sx_stock','sx_returns','sx_log'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public',t);
    foreach r in array array['anon','authenticated'] loop
      if exists(select from pg_roles where rolname=r) then
        execute format('revoke all on table public.%I from %I',t,r);
        execute format('revoke all on function public.sx_store(text,jsonb) from %I',r);
      end if;
    end loop;
    if exists(select from pg_roles where rolname='service_role') then
      execute format('grant select,insert,update on public.%I to service_role',t);
    end if;
  end loop;
  if exists(select from pg_roles where rolname='service_role') then
    grant execute on function public.sx_store(text,jsonb) to service_role;
    grant usage on sequence public.sx_log_seq_seq to service_role;
  end if;
end;
$$;
commit;
