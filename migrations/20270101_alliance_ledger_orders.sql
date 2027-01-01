-- 联盟平台积分台账、采购订单与评价。所有余额均由积分流水汇总，不保存可直接修改的余额字段。

create table if not exists public.alliance_point_entries (
  id bigserial primary key,
  account_id text not null references public.alliance_accounts(account_id) on update cascade,
  member_id integer references public.alliance_members(id) on delete set null,
  kind text not null,
  direction text not null,
  points bigint not null,
  silver_value bigint not null default 0,
  source_ref text not null default '',
  idempotency_key text not null unique,
  memo text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint alliance_point_direction_chk check (direction in ('credit','debit')),
  constraint alliance_point_kind_chk check (kind in ('silver_exchange','material_exchange','service_fee','redemption','adjustment')),
  constraint alliance_point_amount_chk check (points > 0 and silver_value >= 0)
);
create index if not exists alliance_point_account_created_idx on public.alliance_point_entries(account_id, created_at desc);
create index if not exists alliance_point_member_idx on public.alliance_point_entries(member_id, created_at desc);

create table if not exists public.alliance_service_orders (
  id text primary key,
  order_no text not null unique,
  buyer_id text not null,
  buyer_member_id integer references public.alliance_members(id) on delete set null,
  lines jsonb not null default '[]'::jsonb,
  goods_silver bigint not null default 0,
  service_fee_bps integer not null default 300,
  service_fee_silver bigint not null default 0,
  service_fee_points bigint not null default 0,
  settlement_method text not null default 'silver',
  silver_due bigint not null default 0,
  points_due bigint not null default 0,
  settlement_warning text not null default '',
  status text not null default 'open',
  assignments jsonb not null default '[]'::jsonb,
  allow_multiple_providers boolean not null default true,
  max_providers integer,
  min_claim_quantity bigint not null default 1,
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint alliance_order_settlement_chk check (settlement_method in ('silver','points')),
  constraint alliance_order_status_chk check (status in ('draft','open','partially_assigned','in_progress','delivered','completed','cancelled'))
);
alter table public.alliance_service_orders add column if not exists allow_multiple_providers boolean not null default true;
alter table public.alliance_service_orders add column if not exists max_providers integer;
alter table public.alliance_service_orders add column if not exists min_claim_quantity bigint not null default 1;
alter table public.alliance_service_orders add column if not exists revision bigint not null default 0;
alter table public.alliance_service_orders drop constraint if exists alliance_order_claim_policy_chk;
alter table public.alliance_service_orders add constraint alliance_order_claim_policy_chk check (
  min_claim_quantity > 0
  and min_claim_quantity <= 999999
  and (max_providers is null or max_providers > 0)
  and (max_providers is null or max_providers <= 100)
  and (allow_multiple_providers or max_providers is null or max_providers = 1)
);
alter table public.alliance_service_orders drop constraint if exists alliance_order_revision_chk;
alter table public.alliance_service_orders add constraint alliance_order_revision_chk check (revision >= 0);
create index if not exists alliance_order_buyer_idx on public.alliance_service_orders(buyer_id, created_at desc);
create index if not exists alliance_order_status_idx on public.alliance_service_orders(status, created_at desc);

create table if not exists public.alliance_ratings (
  id text primary key,
  order_id text not null references public.alliance_service_orders(id) on delete cascade,
  rater_id text not null,
  rater_member_id integer references public.alliance_members(id) on delete set null,
  rater_display_name text not null,
  target_id text not null,
  target_role text not null,
  stars integer not null,
  selected_templates jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  constraint alliance_rating_role_chk check (target_role in ('provider','requester')),
  constraint alliance_rating_stars_chk check (stars between 1 and 5)
);
create unique index if not exists alliance_rating_once_idx on public.alliance_ratings(order_id, rater_id, target_id);

alter table public.alliance_point_entries enable row level security;
alter table public.alliance_service_orders enable row level security;
alter table public.alliance_ratings enable row level security;
revoke all on public.alliance_point_entries from public;
revoke all on public.alliance_service_orders from public;
revoke all on public.alliance_ratings from public;

create or replace function public.alliance_append_point_entry(
  p_account_id text,
  p_member_id integer,
  p_kind text,
  p_direction text,
  p_points bigint,
  p_silver_value bigint,
  p_source_ref text,
  p_idempotency_key text,
  p_memo text,
  p_metadata jsonb default '{}'::jsonb
) returns public.alliance_point_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.alliance_point_entries;
  current_balance bigint;
begin
  -- 即使账户当前没有流水，也用账户键加锁，避免首笔发行/扣除并发竞态。
  perform pg_advisory_xact_lock(hashtextextended(p_account_id, 0));
  select * into existing from public.alliance_point_entries where idempotency_key = p_idempotency_key for update;
  if found then
    if existing.account_id <> p_account_id or existing.direction <> p_direction or existing.kind <> p_kind or existing.points <> p_points or existing.source_ref <> p_source_ref then
      raise exception 'idempotency conflict';
    end if;
    return existing;
  end if;
  if p_member_id is not null and not exists (select 1 from public.alliance_members where id = p_member_id and active) then
    raise exception 'member account not found or inactive';
  end if;
  insert into public.alliance_accounts(account_id, member_id, account_kind)
  values (p_account_id, p_member_id, 'member')
  on conflict (account_id) do update
    set member_id = coalesce(public.alliance_accounts.member_id, excluded.member_id),
        updated_at = now()
    where public.alliance_accounts.member_id is null or public.alliance_accounts.member_id = excluded.member_id;
  if p_direction = 'debit' then
    perform 1 from public.alliance_point_entries where account_id = p_account_id for update;
    select coalesce(sum(case when direction = 'credit' then points else -points end), 0)
      into current_balance from public.alliance_point_entries where account_id = p_account_id;
    if current_balance < p_points then raise exception 'insufficient points'; end if;
  end if;
  insert into public.alliance_point_entries(account_id, member_id, kind, direction, points, silver_value, source_ref, idempotency_key, memo, metadata)
  values (p_account_id, p_member_id, p_kind, p_direction, p_points, p_silver_value, p_source_ref, p_idempotency_key, coalesce(p_memo, ''), coalesce(p_metadata, '{}'::jsonb))
  returning * into existing;
  return existing;
end;
$$;
revoke all on function public.alliance_append_point_entry(text, integer, text, text, bigint, bigint, text, text, text, jsonb) from public;

create or replace function public.alliance_point_snapshot(p_account_id text)
returns table(balance bigint, credited bigint, debited bigint, entry_count bigint)
language sql
security definer
set search_path = public
as $$
  select
    coalesce(sum(case when direction = 'credit' then points else -points end), 0)::bigint as balance,
    coalesce(sum(case when direction = 'credit' then points else 0 end), 0)::bigint as credited,
    coalesce(sum(case when direction = 'debit' then points else 0 end), 0)::bigint as debited,
    count(*)::bigint as entry_count
  from public.alliance_point_entries
  where account_id = p_account_id;
$$;
revoke all on function public.alliance_point_snapshot(text) from public;

-- 订单完成与积分扣除必须在同一数据库事务内完成，避免订单已经完成但服务费未入账。
create or replace function public.alliance_complete_service_order(
  p_order_id text,
  p_actor_member_id integer
) returns public.alliance_service_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  current_order public.alliance_service_orders;
  completed_order public.alliance_service_orders;
  debit_points bigint;
  debit_kind text;
begin
  select * into current_order
    from public.alliance_service_orders
    where id = p_order_id
    for update;
  if not found then raise exception 'order not found'; end if;
  if current_order.buyer_member_id is distinct from p_actor_member_id then raise exception 'only buyer can complete order'; end if;
  if current_order.status <> 'delivered' then raise exception 'order is not ready for completion'; end if;

  if current_order.settlement_method = 'points' then
    debit_points := current_order.points_due;
    debit_kind := 'redemption';
  else
    debit_points := current_order.service_fee_points;
    debit_kind := 'service_fee';
  end if;
  if debit_points > 0 then
    perform public.alliance_append_point_entry(
      p_account_id := current_order.buyer_id,
      p_member_id := current_order.buyer_member_id,
      p_kind := debit_kind,
      p_direction := 'debit',
      p_points := debit_points,
      p_silver_value := case when current_order.settlement_method = 'points' then current_order.goods_silver + current_order.service_fee_silver else current_order.service_fee_silver end,
      p_source_ref := 'order:' || current_order.id || ':settlement',
      p_idempotency_key := 'order:' || current_order.id || ':settlement',
      p_memo := '订单完成结算',
      p_metadata := jsonb_build_object('order_id', current_order.id, 'settlement_method', current_order.settlement_method)
    );
  end if;
  update public.alliance_service_orders
    set status = 'completed', updated_at = now(), revision = current_order.revision + 1
    where id = current_order.id
    returning * into completed_order;
  return completed_order;
end;
$$;
revoke all on function public.alliance_complete_service_order(text, integer) from public;
grant execute on function public.alliance_complete_service_order(text, integer) to service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.alliance_append_point_entry(text, integer, text, text, bigint, bigint, text, text, text, jsonb) to service_role;
    grant execute on function public.alliance_point_snapshot(text) to service_role;
  end if;
end $$;


